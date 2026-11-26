import { Modal, StyleSheet, Text, View } from "react-native";
import { Button } from "../ui";
import { palette, useTheme } from "../../lib/theme";

const POINTS = [
  "يُحفظ صوت تسميعك على خوادم تبيان، ويُستخدم فقط لتحسين دقة التعرّف على التلاوة في التطبيق.",
  "لا يُنشر التسجيل ولا يُعطى لأي جهة خارج فريق تبيان.",
  "يمكنك إيقاف ذلك في أي وقت من «حسابي»، فتُحذف تسجيلاتك المحفوظة خلال ساعة.",
  "رفضك لا يغيّر شيئاً في التسميع.",
];

/**
 * Asked once, before the first recitation. Either answer goes on to the recitation;
 * declining never blocks it.
 */
export function TrainingConsentSheet({ visible, busy, onDecide }: { visible: boolean; busy: boolean; onDecide: (consented: boolean) => void }) {
  const { colors, isDark } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={() => { if (!busy) onDecide(false); }}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: isDark ? `${palette.gold}40` : `${palette.burgundy}26` }]}>
          <Text style={[styles.title, { color: isDark ? palette.gold : palette.burgundy }]}>ساعدنا نحسّن التسميع</Text>
          <Text style={[styles.lead, { color: colors.text }]}>هل تسمح بحفظ تسجيلات تسميعك لنُدرّب نظام التعرّف على التلاوة فيصبح أدق مع الطلاب؟</Text>
          {POINTS.map((point) => (
            <View key={point} style={styles.point}>
              <View style={[styles.dot, { backgroundColor: palette.gold }]} />
              <Text style={[styles.pointText, { color: colors.muted }]}>{point}</Text>
            </View>
          ))}
          <Text style={[styles.guardian, { color: colors.text }]}>إن كان عمرك أقل من 18 سنة، فاطلب من وليّ أمرك أن يقرّر.</Text>
          <View style={styles.actions}>
            <Button label="أوافق" onPress={() => onDecide(true)} loading={busy} style={styles.action} />
            <Button label="لا، شكراً" variant="secondary" onPress={() => onDecide(false)} disabled={busy} style={styles.action} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: 18 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, maxWidth: 520, width: "100%", alignSelf: "center" },
  title: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 18, lineHeight: 28, textAlign: "right" },
  lead: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 14, lineHeight: 23, textAlign: "right", marginTop: 6, marginBottom: 8 },
  point: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 8, marginTop: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 9 },
  pointText: { flex: 1, fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 13, lineHeight: 21, textAlign: "right" },
  guardian: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12.5, lineHeight: 20, textAlign: "right", marginTop: 10 },
  actions: { gap: 10, marginTop: 16 },
  action: { alignSelf: "stretch" },
});
