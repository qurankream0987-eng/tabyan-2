import { createHash, createHmac, createPublicKey, createVerify, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { eq, sql } from "drizzle-orm";
import { db, authTokens, users } from "@workspace/db";

const APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys";
const APPLE_ISSUER = "https://appleid.apple.com";
const DEFAULT_AUDIENCE = "app.replit.tbyan";
const TICKET_TTL_MS = 30 * 60 * 1000;
const CERT_TTL_MS = 60 * 60 * 1000;

export type AppleProfile = {
  sub: string;
  email: string;
  name: string;
};

export type AppleContinueResult =
  | { status: "login"; token: string; role: "student" | "teacher"; name: string }
  | { status: "complete"; ticket: string; fullName: string; email: string }
  | { status: "existing"; message: string };

type AppleCert = {
  kid?: string;
  kty: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
};
type CertCache = { keys: AppleCert[]; fetchedAt: number };

let certCache: CertCache | null = null;

function appleAudience(): string {
  return process.env.APPLE_AUDIENCE?.trim() || DEFAULT_AUDIENCE;
}

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دخول أبل غير متاح الآن" });
  }
  return secret;
}

function decodeBase64Url(value: string): Buffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

function decodeJson<T>(value: string): T {
  return JSON.parse(decodeBase64Url(value).toString("utf8")) as T;
}

export function appleNonceHash(rawNonce: string): string {
  return createHash("sha256").update(rawNonce).digest("hex");
}

async function appleCerts(force = false): Promise<AppleCert[]> {
  if (!force && certCache && Date.now() - certCache.fetchedAt < CERT_TTL_MS) return certCache.keys;
  const response = await fetch(APPLE_KEYS_URL);
  if (!response.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر التحقق من حساب أبل" });
  const body = await response.json() as { keys?: AppleCert[] };
  if (!body.keys?.length) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر التحقق من حساب أبل" });
  certCache = { keys: body.keys, fetchedAt: Date.now() };
  return body.keys;
}

/**
 * Confirms Apple signed the identity token for this app. The email is present
 * on the first authorization; later logins are matched by the stable subject.
 */
export async function verifyAppleIdentityToken(
  idToken: string,
  rawNonce: string,
  keys: AppleCert[],
  audience = appleAudience(),
): Promise<Omit<AppleProfile, "name"> & { name?: string }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب أبل" });
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJson<{ alg?: string; kid?: string }>(encodedHeader);
  const payload = decodeJson<{
    aud?: string | string[];
    iss?: string;
    exp?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    nonce?: string;
  }>(encodedPayload);
  if (header.alg !== "RS256" || !header.kid) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب أبل" });
  }
  const cert = keys.find((key) => key.kid === header.kid);
  if (!cert) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب أبل" });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();
  const signed = verifier.verify(
    createPublicKey({ key: cert as never, format: "jwk" }),
    decodeBase64Url(encodedSignature),
  );
  if (!signed) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب أبل" });

  const tokenAudience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const nonceOk = payload.nonce === appleNonceHash(rawNonce);
  if (payload.iss !== APPLE_ISSUER || !tokenAudience.includes(audience) || !nonceOk || !payload.exp || payload.exp * 1000 <= Date.now()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب أبل" });
  }
  if (!payload.sub) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب أبل" });
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (payload.email && !emailVerified) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "حساب أبل لازم يكون فيه بريد مؤكد" });
  }
  return {
    sub: payload.sub,
    email: payload.email?.trim().toLowerCase() ?? "",
  };
}

export async function verifyAppleIdToken(idToken: string, rawNonce: string): Promise<Omit<AppleProfile, "name"> & { name?: string }> {
  let keys = await appleCerts();
  const header = decodeJson<{ kid?: string }>(idToken.split(".")[0] ?? "");
  if (header.kid && !keys.some((key) => key.kid === header.kid)) keys = await appleCerts(true);
  return verifyAppleIdentityToken(idToken, rawNonce, keys);
}

export function signAppleTicket(profile: AppleProfile): string {
  const payload = Buffer.from(JSON.stringify({
    provider: "apple",
    sub: profile.sub,
    email: profile.email,
    name: profile.name,
    exp: Date.now() + TICKET_TTL_MS,
  })).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function readAppleTicket(ticket: string): AppleProfile {
  const [payload, signature, extra] = ticket.split(".");
  if (!payload || !signature || extra) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت خطوة أبل — ابدأ المتابعة بأبل من جديد" });
  }
  const expected = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت خطوة أبل — ابدأ المتابعة بأبل من جديد" });
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    provider?: string;
    sub?: string;
    email?: string;
    name?: string;
    exp?: number;
  };
  if (data.provider !== "apple" || !data.sub || !data.email || !data.exp || data.exp <= Date.now()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت خطوة أبل — ابدأ المتابعة بأبل من جديد" });
  }
  return { sub: data.sub, email: data.email, name: data.name ?? "" };
}

/**
 * A finished account signs in. A new Apple account only gets a short-lived
 * ticket for the profile form — no session exists until that form is saved.
 */
export async function continueAppleAccount(profile: AppleProfile): Promise<AppleContinueResult> {
  const [linked] = await db.select().from(users).where(eq(users.appleId, profile.sub)).limit(1);
  if (linked) {
    if (!linked.isActive || (linked.bannedUntil && linked.bannedUntil > new Date())) {
      throw new TRPCError({ code: "FORBIDDEN", message: "حسابك موقوف — تواصل مع الإدارة" });
    }
    if (linked.role !== "student" && linked.role !== "teacher") {
      throw new TRPCError({ code: "FORBIDDEN", message: "استخدم اسم المستخدم وكلمة السر الخاصة بحسابك" });
    }
    const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
    await db.insert(authTokens).values({
      id: crypto.randomUUID(),
      userId: linked.id,
      token,
      role: linked.role,
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    });
    return { status: "login", token, role: linked.role, name: linked.fullName };
  }

  if (!profile.email) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "أبل ما رجّعتش البريد. من إعدادات أبل احذف تبيان من التطبيقات المستخدمة ثم حاول مرة أخرى",
    });
  }

  const [sameEmail] = await db.select({ id: users.id }).from(users)
    .where(sql`lower(${users.email}) = ${profile.email}`).limit(1);
  if (sameEmail) {
    return {
      status: "existing",
      message: "هذا البريد مرتبط بحساب تبيان. سجّل الدخول برقم الهاتف أو البريد وكلمة السر.",
    };
  }

  return {
    status: "complete",
    ticket: signAppleTicket(profile),
    fullName: profile.name,
    email: profile.email,
  };
}
