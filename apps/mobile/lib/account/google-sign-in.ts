import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";

/** Fallback only: the server's auth.googleClient gives the redirect it exchanges codes with. */
export const GOOGLE_REDIRECT_URI = "https://www.tibyanquran.com/api/auth/google/callback";

export type GoogleCompletion = { ticket: string; fullName: string; email: string; provider?: "google" | "apple" };

export type GoogleSignInResult =
  | { status: "login"; token: string; role: string; name: string }
  | ({ status: "complete" } & GoogleCompletion)
  | { status: "existing"; message: string }
  | { status: "cancelled" }
  | { status: "error"; message: string };

let pendingCompletion: GoogleCompletion | null = null;

export function holdGoogleCompletion(value: GoogleCompletion) {
  pendingCompletion = value;
}

export function takeGoogleCompletion(): GoogleCompletion | null {
  const value = pendingCompletion;
  pendingCompletion = null;
  return value;
}

export function googleAuthUrl(clientId: string, state: string) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** Opens Google and returns before any Tabyan session is stored. */
export async function openGoogleSignIn(clientId: string): Promise<GoogleSignInResult> {
  const state = `app.${Crypto.randomUUID()}`;
  const result = await WebBrowser.openAuthSessionAsync(googleAuthUrl(clientId, state), "tabyan://auth/google");
  if (result.type !== "success") return { status: "cancelled" };
  const url = new URL(result.url);
  if (url.searchParams.get("state") !== state) {
    return { status: "error", message: "تعذر تأكيد حساب جوجل" };
  }
  const status = url.searchParams.get("status");
  if (status === "login") {
    const token = url.searchParams.get("token") ?? "";
    const role = url.searchParams.get("role") ?? "";
    const name = url.searchParams.get("name") ?? "";
    if (!token || !role) return { status: "error", message: "تعذر الدخول بجوجل" };
    return { status: "login", token, role, name };
  }
  if (status === "complete") {
    const ticket = url.searchParams.get("ticket") ?? "";
    const email = url.searchParams.get("email") ?? "";
    if (!ticket || !email) return { status: "error", message: "تعذر إكمال التسجيل بجوجل" };
    return { status: "complete", ticket, fullName: url.searchParams.get("name") ?? "", email };
  }
  return {
    status: status === "existing" ? "existing" : "error",
    message: url.searchParams.get("message") || "تعذر الدخول بجوجل",
  };
}
