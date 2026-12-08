import { useCallback, useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  biometricSupport, clearBiometricCredential, withBiometric, confirmBiometric, readBiometricCredential, saveBiometricCredential,
  type BiometricCredential, type BiometricSupport,
} from "../../lib/account/biometric";
import { palette, useTheme } from "../../lib/theme";
import { toast } from "../../lib/toast";
import { trpc } from "../../lib/trpc";
import { userFacingErrorMessage } from "../../lib/user-facing-error";
import { SvgIcon } from "../ui";

/** Turns biometric sign-in on for the signed-in account (OS prompt first, then the server). */
export function useBiometricEnrollment() {
  const enroll = trpc.auth.biometricEnroll.useMutation();
  return useCallback(async (support: BiometricSupport, previous: BiometricCredential | null): Promise<BiometricCredential | null> => {
    const confirmed = await confirmBiometric(`تفعيل الدخول ${withBiometric(support.label)}`);
    if (confirmed !== "ok") {
      if (confirmed === "failed") toast(`تعذر التحقق ${withBiometric(support.label)}`, "error");
      return null;
    }
    const result = await enroll.mutateAsync({
      platform: Platform.OS === "ios" ? "ios" : "android",
      deviceName: `${Platform.OS === "ios" ? "iPhone" : "Android"} ${String(Platform.Version)}`.slice(0, 120),
      replaceDeviceId: previous?.deviceId,
    });
    const credential: BiometricCredential = { deviceId: result.deviceId, secret: result.secret, accountId: result.userId, name: result.name, role: result.role };
    await saveBiometricCredential(credential);
    return credential;
  }, [enroll]);
}

/**
 * «الدخول بالبصمة» switch for account settings. Hidden on phones without a fingerprint/face set up.
 * `accountId` is the signed-in account: another account's stored credential counts as off here.
 */
export function BiometricSetting({ accountId }: { accountId: string | null | undefined }) {
  const { colors } = useTheme();
  const [support, setSupport] = useState<BiometricSupport | null>(null);
  const [credential, setCredential] = useState<BiometricCredential | null>(null);
  const [pending, setPending] = useState(false);
  const enable = useBiometricEnrollment();
  const disable = trpc.auth.biometricDisable.useMutation();

  useEffect(() => {
    let cancelled = false;
    void Promise.all([biometricSupport(), readBiometricCredential()]).then(([s, c]) => {
      if (cancelled) return;
      setSupport(s);
      setCredential(c);
    });
    return () => { cancelled = true; };
  }, []);

  if (!support?.available || !accountId) return null;
  const on = credential?.accountId === accountId;

  const toggle = async () => {
    setPending(true);
    try {
      if (on && credential) {
        await disable.mutateAsync({ deviceId: credential.deviceId }).catch(() => undefined);
        await clearBiometricCredential();
        setCredential(null);
        toast(`أُوقف الدخول ${withBiometric(support.label)}`, "success");
      } else {
        const created = await enable(support, credential?.accountId === accountId ? credential : null);
        if (created) {
          setCredential(created);
          toast(`فُعّل الدخول ${withBiometric(support.label)}`, "success");
        }
      }
    } catch (error) {
      toast(userFacingErrorMessage(error, "تعذر حفظ الإعداد"), "error");
    } finally {
      setPending(false);
    }
  };

  return (
    <Pressable
      testID="setting-biometric"
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: pending }}
      disabled={pending}
      onPress={() => void toggle()}
      style={[styles.row, { opacity: pending ? 0.6 : 1 }]}
    >
      <View style={[styles.switch, { backgroundColor: on ? palette.gold : colors.input, borderColor: on ? palette.gold : colors.border }]}>
        <View style={[styles.thumb, { backgroundColor: on ? colors.primaryText : colors.muted, alignSelf: on ? "flex-end" : "flex-start" }]} />
      </View>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <SvgIcon name={support.icon} size={16} color={colors.primary} />
          <Text style={[styles.label, { color: colors.text }]}>الدخول {withBiometric(support.label)}</Text>
        </View>
        <Text style={[styles.hint, { color: colors.muted }]}>
          {pending ? "جارٍ الحفظ…" : `ادخل حسابك على هذا الجهاز ${withBiometric(support.label)} بدل كتابة كلمة السر`}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 10 },
  body: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  label: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 13, textAlign: "right" },
  hint: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 11, lineHeight: 17, textAlign: "right", marginTop: 2 },
  switch: { width: 48, height: 25, borderRadius: 14, borderWidth: 1, padding: 2, justifyContent: "center", marginTop: -2 },
  thumb: { width: 19, height: 19, borderRadius: 10 },
});
