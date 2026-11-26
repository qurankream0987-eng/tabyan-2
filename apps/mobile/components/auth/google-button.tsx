import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../../lib/theme";

/** Google's four-colour "G", as its sign-in branding asks: never recoloured or stretched. */
export function GoogleLogo({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

/**
 * "Continue with Google" in Google's neutral style: a white (dark: near-black) pill with a grey
 * outline and the logo at the start of the label, so it reads as Google's and not one of ours.
 */
export function GoogleButton({ onPress, busy = false, disabled = false, testID, style }: {
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { isDark } = useTheme();
  const palette = isDark
    ? { background: "#131314", border: "#8E918F", text: "#E3E3E3" }
    : { background: "#FFFFFF", border: "#DADCE0", text: "#1F1F1F" };
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel="المتابعة باستخدام Google"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: palette.background, borderColor: palette.border, opacity: disabled ? 0.55 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      <View style={styles.logo}>
        {busy ? <ActivityIndicator size="small" color={palette.text} /> : <GoogleLogo size={20} />}
      </View>
      <Text style={[styles.label, { color: palette.text }]}>{busy ? "جارٍ فتح Google…" : "المتابعة باستخدام Google"}</Text>
    </Pressable>
  );
}

/** «أو» between the password form and the Google button. */
export function OrDivider({ color, lineColor }: { color: string; lineColor: string }) {
  return (
    <View style={styles.divider} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.line, { backgroundColor: lineColor }]} />
      <Text style={[styles.or, { color }]}>أو</Text>
      <View style={[styles.line, { backgroundColor: lineColor }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 18,
  },
  logo: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  label: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 15 },
  divider: { flexDirection: "row-reverse", alignItems: "center", gap: 12, marginVertical: 14 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
  or: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 13 },
});
