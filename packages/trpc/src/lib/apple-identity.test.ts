import { createSign, generateKeyPairSync } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:5432/unused";
  process.env.SESSION_SECRET ??= "apple-ticket-test-secret-value";
});

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString("base64url");
}

describe("apple signup ticket", () => {
  it("round-trips the Apple account and rejects a Google-shaped or changed ticket", async () => {
    const { readAppleTicket, signAppleTicket } = await import("./apple-identity");
    const ticket = signAppleTicket({ sub: "apple-sub", email: "student@privaterelay.appleid.com", name: "محمد أحمد علي" });
    expect(readAppleTicket(ticket)).toMatchObject({
      sub: "apple-sub",
      email: "student@privaterelay.appleid.com",
      name: "محمد أحمد علي",
    });

    const [payload, signature] = ticket.split(".");
    expect(() => readAppleTicket(`${payload}.${signature.slice(0, -1)}x`)).toThrow(/أبل/);
    const googlePayload = base64url(JSON.stringify({
      sub: "google-sub",
      email: "student@gmail.com",
      name: "محمد",
      exp: Date.now() + 60_000,
    }));
    expect(() => readAppleTicket(`${googlePayload}.${signature}`)).toThrow(/أبل/);
  });

  it("accepts an Apple identity token signed for this app and this nonce", async () => {
    const { appleNonceHash, verifyAppleIdentityToken } = await import("./apple-identity");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" }) as { kid?: string; kty: string; n?: string; e?: string };
    jwk.kid = "test-apple-key";
    const rawNonce = "nonce-for-this-sign-in";
    const header = base64url(JSON.stringify({ alg: "RS256", kid: jwk.kid }));
    const body = base64url(JSON.stringify({
      iss: "https://appleid.apple.com",
      aud: "app.replit.tbyan",
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "001234.apple.subject",
      email: "Student@privaterelay.appleid.com",
      email_verified: true,
      nonce: appleNonceHash(rawNonce),
    }));
    const signature = createSign("RSA-SHA256").update(`${header}.${body}`).end().sign(privateKey);
    const token = `${header}.${body}.${base64url(signature)}`;

    await expect(verifyAppleIdentityToken(token, rawNonce, [jwk])).resolves.toMatchObject({
      sub: "001234.apple.subject",
      email: "student@privaterelay.appleid.com",
    });
    await expect(verifyAppleIdentityToken(token, "other-nonce", [jwk])).rejects.toThrow(/أبل/);
  });
});
