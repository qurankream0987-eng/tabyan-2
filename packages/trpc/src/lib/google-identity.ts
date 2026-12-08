import { createHmac, createPublicKey, createVerify, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { eq, sql } from "drizzle-orm";
import { db, authTokens, users } from "@workspace/db";

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// www is served by Railway directly; the bare domain goes through a separate proxy.
export const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI?.trim() || "https://www.tibyanquran.com/api/auth/google/callback";
const WEB_ORIGIN = new URL(GOOGLE_REDIRECT_URI).origin;
const TICKET_TTL_MS = 30 * 60 * 1000;
const CERT_TTL_MS = 60 * 60 * 1000;

export type GoogleProfile = {
  sub: string;
  email: string;
  name: string;
};

export type GoogleContinueResult =
  | { status: "login"; token: string; role: "student" | "teacher"; name: string }
  | { status: "complete"; ticket: string; fullName: string; email: string }
  | { status: "existing"; message: string };

type GoogleCert = {
  kid?: string;
  kty: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
};
type CertCache = { keys: GoogleCert[]; fetchedAt: number };

let certCache: CertCache | null = null;

function googleClientId(): string {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دخول جوجل غير متاح الآن" });
  return clientId;
}

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دخول جوجل غير متاح الآن" });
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

async function googleCerts(): Promise<GoogleCert[]> {
  if (certCache && Date.now() - certCache.fetchedAt < CERT_TTL_MS) return certCache.keys;
  const response = await fetch(GOOGLE_CERTS_URL);
  if (!response.ok) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر التحقق من حساب جوجل" });
  const body = await response.json() as { keys?: GoogleCert[] };
  if (!body.keys?.length) throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر التحقق من حساب جوجل" });
  certCache = { keys: body.keys, fetchedAt: Date.now() };
  return body.keys;
}

/** Confirms the ID token was signed by Google for this app and the email is verified. */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleProfile> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب جوجل" });
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJson<{ alg?: string; kid?: string }>(encodedHeader);
  const payload = decodeJson<{
    aud?: string | string[];
    iss?: string;
    exp?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    name?: string;
  }>(encodedPayload);
  if (header.alg !== "RS256" || !header.kid) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب جوجل" });
  }
  const cert = (await googleCerts()).find((key) => key.kid === header.kid);
  if (!cert) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب جوجل" });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();
  const signed = verifier.verify(
    createPublicKey({ key: cert as never, format: "jwk" }),
    decodeBase64Url(encodedSignature),
  );
  if (!signed) throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب جوجل" });

  const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const issuerOk = payload.iss === "https://accounts.google.com" || payload.iss === "accounts.google.com";
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (!issuerOk || !audience.includes(googleClientId()) || !payload.exp || payload.exp * 1000 <= Date.now()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب جوجل" });
  }
  if (!emailVerified || !payload.email || !payload.sub) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "حساب جوجل لازم يكون فيه بريد مؤكد" });
  }
  return {
    sub: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: (payload.name ?? "").trim().slice(0, 100),
  };
}

export async function exchangeGoogleCode(code: string): Promise<GoogleProfile> {
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientSecret) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دخول جوجل غير متاح الآن" });
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: googleClientId(),
      client_secret: clientSecret,
      redirect_uri: GOOGLE_REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  const body = await response.json() as { id_token?: string };
  if (!response.ok || !body.id_token) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر التحقق من حساب جوجل" });
  }
  return verifyGoogleIdToken(body.id_token);
}

export function signGoogleTicket(profile: GoogleProfile): string {
  const payload = Buffer.from(JSON.stringify({
    sub: profile.sub,
    email: profile.email,
    name: profile.name,
    exp: Date.now() + TICKET_TTL_MS,
  })).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function readGoogleTicket(ticket: string): GoogleProfile {
  const [payload, signature, extra] = ticket.split(".");
  if (!payload || !signature || extra) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت خطوة جوجل — ابدأ المتابعة بجوجل من جديد" });
  }
  const expected = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت خطوة جوجل — ابدأ المتابعة بجوجل من جديد" });
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    provider?: string;
    sub?: string;
    email?: string;
    name?: string;
    exp?: number;
  };
  if (data.provider === "apple" || !data.sub || !data.email || !data.exp || data.exp <= Date.now()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "انتهت خطوة جوجل — ابدأ المتابعة بجوجل من جديد" });
  }
  return { sub: data.sub, email: data.email, name: data.name ?? "" };
}

/**
 * A finished account signs in. A new Google account only gets a short-lived
 * ticket for the profile form — no session exists until that form is saved.
 */
export async function continueGoogleAccount(profile: GoogleProfile): Promise<GoogleContinueResult> {
  const [linked] = await db.select().from(users).where(eq(users.googleId, profile.sub)).limit(1);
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
    ticket: signGoogleTicket(profile),
    fullName: profile.name,
    email: profile.email,
  };
}

export function googleReturnUrl(state: string, payload: Record<string, string>): string {
  if (state.startsWith("app.")) {
    const query = new URLSearchParams({ ...payload, state });
    return `tabyan://auth/google?${query.toString()}`;
  }
  const hash = encodeURIComponent(JSON.stringify({ ...payload, state }));
  return `${WEB_ORIGIN}/#google=${hash}`;
}
