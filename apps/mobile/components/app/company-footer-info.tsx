import { COMPANY_INFO } from "@workspace/tabyan-domain";
import { Linking, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../lib/theme";

/** The operating company's details at the foot of the public screens: copyright, address, phone, email. */
export function CompanyFooterInfo({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const open = (url: string) => { void Linking.openURL(url).catch(() => undefined); };
  return (
    <View style={[styles.box, style]}>
      <Text selectable style={[styles.line, { color: colors.muted }]}>{COMPANY_INFO.copyright}</Text>
      <Text selectable style={[styles.line, { color: colors.muted }]}>Address: {COMPANY_INFO.address}</Text>
      <Text style={[styles.line, { color: colors.muted }]}>
        Phone:{" "}
        <Text accessibilityRole="link" onPress={() => open(COMPANY_INFO.phoneHref)} style={[styles.link, { color: colors.primary }]}>{COMPANY_INFO.displayPhone}</Text>
        {"  |  "}Email:{" "}
        <Text accessibilityRole="link" onPress={() => open(COMPANY_INFO.emailHref)} style={[styles.link, { color: colors.primary }]}>{COMPANY_INFO.email}</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 4, alignItems: "center", paddingHorizontal: 8 },
  // English legal text: left-to-right, centred.
  line: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 11, lineHeight: 17, textAlign: "center", writingDirection: "ltr" },
  link: { textDecorationLine: "underline" },
});
