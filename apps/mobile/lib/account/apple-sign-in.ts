import * as AppleAuthentication from "expo-apple-authentication";
import * as Crypto from "expo-crypto";

export type AppleCredential = {
  identityToken: string;
  rawNonce: string;
  fullName: string;
};

export type AppleSignInResult =
  | ({ status: "credential" } & AppleCredential)
  | { status: "cancelled" }
  | { status: "error"; message: string };

/** Opens the system Apple sheet. The identity token is only useful after the server verifies it. */
export async function openAppleSignIn(): Promise<AppleSignInResult> {
  const available = await AppleAuthentication.isAvailableAsync();
  if (!available) return { status: "error", message: "تسجيل أبل غير متاح على هذا الجهاز" };
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  try {
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });
    if (!credential.identityToken) return { status: "error", message: "تعذر التحقق من حساب أبل" };
    const fullName = [credential.fullName?.givenName, credential.fullName?.middleName, credential.fullName?.familyName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ");
    return { status: "credential", identityToken: credential.identityToken, rawNonce, fullName };
  } catch (caught) {
    const code = caught && typeof caught === "object" && "code" in caught ? String(caught.code) : "";
    if (code === "ERR_REQUEST_CANCELED") return { status: "cancelled" };
    return { status: "error", message: "تعذر الدخول بأبل" };
  }
}
