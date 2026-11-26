import { createSign } from "node:crypto";

/**
 * Firebase Cloud Messaging (HTTP v1) with the project's service account, read from
 * FIREBASE_SERVICE_ACCOUNT (the JSON key, or the same JSON in base64). Without it, push
 * is off and in-app notifications keep working.
 */
type ServiceAccount = { project_id: string; client_email: string; private_key: string };

let account: ServiceAccount | null | undefined;
let accessToken: { value: string; expiresAt: number } | null = null;

function serviceAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (!raw) return (account = null);
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(json) as Partial<ServiceAccount>;
    account = parsed.project_id && parsed.client_email && parsed.private_key ? parsed as ServiceAccount : null;
  } catch {
    account = null;
  }
  return account;
}

export function pushConfigured(): boolean {
  return serviceAccount() !== null;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

async function token(): Promise<string> {
  if (accessToken && accessToken.expiresAt > Date.now() + 60_000) return accessToken.value;
  const sa = serviceAccount();
  if (!sa) throw new Error("push not configured");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }))}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${base64url(signature)}`,
    }),
  });
  const body = await response.json() as { access_token?: string; expires_in?: number };
  if (!response.ok || !body.access_token) throw new Error(`fcm auth failed: ${response.status}`);
  accessToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return accessToken.value;
}

export type PushMessage = { title: string; body?: string | null; data?: Record<string, string> };

/** "ok", "unregistered" (the token is dead: forget it) or "error" with a short reason. */
export type PushResult = { status: "ok" } | { status: "unregistered" } | { status: "error"; reason: string };

export async function sendPush(deviceToken: string, message: PushMessage): Promise<PushResult> {
  const sa = serviceAccount();
  if (!sa) return { status: "error", reason: "not_configured" };
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
    body: JSON.stringify({
      message: {
        token: deviceToken,
        notification: { title: message.title, ...(message.body ? { body: message.body.slice(0, 900) } : {}) },
        data: message.data ?? {},
        android: { priority: "HIGH", notification: { channel_id: "default", sound: "default" } },
        apns: { payload: { aps: { sound: "default" } } },
      },
    }),
  });
  if (response.ok) return { status: "ok" };
  const body = await response.json().catch(() => null) as { error?: { status?: string; details?: Array<{ errorCode?: string }> } } | null;
  const code = body?.error?.details?.find((detail) => detail.errorCode)?.errorCode ?? body?.error?.status ?? String(response.status);
  if (code === "UNREGISTERED" || (response.status === 404 && code === "NOT_FOUND")) return { status: "unregistered" };
  if (response.status === 401) accessToken = null;
  return { status: "error", reason: code.slice(0, 120) };
}
