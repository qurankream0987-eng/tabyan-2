import { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import { useTheme } from "../../lib/theme";

/**
 * Apple's own Continue button, shown only where Sign in with Apple is available.
 * It sits ahead of Google so the system account is at least as prominent.
 */
export function AppleAuthButton({ onPress, disabled = false, testID }: {
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const { isDark } = useTheme();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let active = true;
    void AppleAuthentication.isAvailableAsync().then((available) => {
      if (active) setReady(available);
    });
    return () => { active = false; };
  }, []);
  if (!ready) return null;
  return (
    <View testID={testID} style={[styles.wrap, disabled ? styles.disabled : null]} pointerEvents={disabled ? "none" : "auto"}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={isDark
          ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
          : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={25}
        style={styles.button}
        onPress={onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: "100%", height: 50 },
  disabled: { opacity: 0.55 },
  button: { width: "100%", height: 50 },
});
