import { useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Updates from "expo-updates";
import { palette, useTheme } from "../../lib/theme";
import { otaNoticeState } from "../../lib/updates/ota-notice";

/** Checks the installed binary's EAS channel and offers a restart once the new bundle is on device. */
export function OtaUpdateNotice({ splashVisible }: { splashVisible: boolean }) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [dismissed, setDismissed] = useState(false);
  const updates = Updates.useUpdates();
  const fetchedId = useRef<string | null>(null);

  useEffect(() => {
    if (!Updates.isEnabled || Platform.OS === "web") return;
    const check = () => {
      void Updates.checkForUpdateAsync().catch((error) => {
        console.warn("Could not check for an app update.", error);
      });
    };
    check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!Updates.isEnabled || !updates.isUpdateAvailable || updates.isUpdatePending || updates.isDownloading) return;
    const updateId = updates.availableUpdate?.updateId ?? "available";
    if (fetchedId.current === updateId) return;
    fetchedId.current = updateId;
    void Updates.fetchUpdateAsync().catch((error) => {
      fetchedId.current = null;
      console.warn("Could not download the app update.", error);
    });
  }, [updates.availableUpdate?.updateId, updates.isDownloading, updates.isUpdateAvailable, updates.isUpdatePending]);

  const state = otaNoticeState({
    enabled: Updates.isEnabled,
    platform: Platform.OS,
    splashVisible,
    dismissed,
    downloading: updates.isDownloading,
    pending: updates.isUpdatePending,
  });
  if (state === "hidden") return null;

  const restart = () => {
    void Updates.reloadAsync().catch((error) => {
      console.warn("Could not restart into the app update.", error);
    });
  };

  return (
    <View pointerEvents="box-none" style={[styles.host, { bottom: Math.max(insets.bottom, 12) }]}>
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, shadowColor: isDark ? "#000" : palette.burgundy }]}>
        <Text style={[styles.title, { color: colors.text }]}>{state === "ready" ? "تحديث جاهز" : "جاري تنزيل التحديث"}</Text>
        <Text style={[styles.body, { color: colors.muted }]}>
          {state === "ready"
            ? "نسخة جديدة من تبيان على الجهاز. أعد التشغيل لتطبيقها الآن، أو ستُطبَّق عند فتح التطبيق مرة أخرى."
            : "تبيان ينزّل النسخة الجديدة في الخلفية."}
        </Text>
        {state === "ready" ? (
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={() => setDismissed(true)} style={styles.later}>
              <Text style={[styles.laterText, { color: colors.muted }]}>لاحقًا</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={restart} style={[styles.restart, { backgroundColor: colors.primary }]}>
              <Text style={[styles.restartText, { color: colors.primaryText }]}>تحديث الآن</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", left: 16, right: 16, zIndex: 40, elevation: 40, alignItems: "center" },
  card: { width: "100%", maxWidth: 520, borderRadius: 18, borderWidth: 1, borderRightWidth: 4, borderRightColor: palette.gold, paddingVertical: 14, paddingHorizontal: 16, shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  title: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 16, lineHeight: 24, textAlign: "right" },
  body: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 13, lineHeight: 21, textAlign: "right", marginTop: 4 },
  actions: { flexDirection: "row-reverse", justifyContent: "flex-start", gap: 8, marginTop: 12 },
  later: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  laterText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 14, lineHeight: 20 },
  restart: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 12 },
  restartText: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 14, lineHeight: 20 },
});
