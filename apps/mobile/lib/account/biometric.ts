import { Platform } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

/**
 * Sign-in with fingerprint / face (Android) or Face ID / Touch ID (iOS).
 *
 * The server gives this phone a random secret (it keeps only a hash). The secret lives in the
 * OS secure storage (Keychain / Keystore), is never backed up or moved to another phone, and the
 * app reads it only after the system biometric prompt succeeds. Every sign-in swaps the secret.
 * Signing out keeps it — that is the point: the next sign-in is a fingerprint, not a password.
 */

const KEY = "tabyan.biometric.v1";
const STORE_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export type BiometricCredential = { deviceId: string; secret: string; accountId: string; name: string; role: "student" | "teacher" };
export type BiometricSupport = { available: boolean; label: string; icon: "fingerprint" | "user" };

/** Whether the phone can do it now (hardware present and a fingerprint/face enrolled), and what to call it. */
export async function biometricSupport(): Promise<BiometricSupport> {
  const none: BiometricSupport = { available: false, label: "البصمة", icon: "fingerprint" };
  if (Platform.OS === "web") return none;
  try {
    const [hardware, enrolled, types] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);
    const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const finger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    const label = Platform.OS === "ios"
      ? (face ? "Face ID" : "Touch ID")
      : (face && !finger ? "بصمة الوجه" : face ? "البصمة أو الوجه" : "البصمة");
    return { available: hardware && enrolled, label, icon: face && Platform.OS === "ios" ? "user" : "fingerprint" };
  } catch {
    return none;
  }
}

/** The OS prompt. Device passcode is not accepted in place of the biometric. */
export async function confirmBiometric(promptMessage: string): Promise<"ok" | "cancelled" | "failed"> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: "إلغاء",
      fallbackLabel: "",
      disableDeviceFallback: true,
    });
    if (result.success) return "ok";
    return result.error === "user_cancel" || result.error === "system_cancel" || result.error === "app_cancel" ? "cancelled" : "failed";
  } catch {
    return "failed";
  }
}

/** "بالبصمة" / "بـFace ID": the label with the Arabic preposition attached. */
export function withBiometric(label: string): string {
  return label.startsWith("ال") ? `ب${label}` : `بـ${label}`;
}

/** The login screen asks by itself once per app launch; after a sign-out the button is enough. */
let autoPromptUsed = false;
export function takeAutoPrompt(): boolean {
  if (autoPromptUsed) return false;
  autoPromptUsed = true;
  return true;
}

export async function readBiometricCredential(): Promise<BiometricCredential | null> {
  if (Platform.OS === "web") return null;
  try {
    const raw = await SecureStore.getItemAsync(KEY, STORE_OPTIONS);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<BiometricCredential>;
    if (typeof value.deviceId !== "string" || typeof value.secret !== "string" || typeof value.accountId !== "string" || (value.role !== "student" && value.role !== "teacher")) return null;
    return { deviceId: value.deviceId, secret: value.secret, accountId: value.accountId, name: typeof value.name === "string" ? value.name : "", role: value.role };
  } catch {
    return null;
  }
}

export async function saveBiometricCredential(credential: BiometricCredential): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(credential), STORE_OPTIONS);
}

export async function clearBiometricCredential(): Promise<void> {
  try { await SecureStore.deleteItemAsync(KEY, STORE_OPTIONS); } catch { /* nothing stored */ }
}
