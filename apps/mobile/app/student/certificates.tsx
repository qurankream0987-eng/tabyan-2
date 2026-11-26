import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useAuth } from "../../lib/auth";
import { trpc } from "../../lib/trpc";
import { StudentScreen, LoadingState, ErrorState, Card } from "../../components/student/student-screen";
import { Button, Icon } from "../../components/ui";
import { palette, useTheme } from "../../lib/theme";
import { resolveLibraryAsset } from "../../lib/media/library-media";

const IJAZA_STATUS: Record<string, string> = { pending: "قيد المراجعة", approved: "معتمدة", rejected: "مرفوضة" };
const dateText = (value: unknown) => (value ? new Date(String(value)).toLocaleDateString("ar-SA-u-nu-latn") : "");

/** The student's ijaza (with its review status) and every Sharia level certificate they earned. */
export default function Certificates() {
  const { token } = useAuth();
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const ijazat = trpc.student.myIjazat.useQuery(undefined, { enabled: !!token });
  const sharia = trpc.sharia.myCertificates.useQuery(undefined, { enabled: !!token });
  const title = "إجازاتي وشهاداتي";

  if (ijazat.isLoading || sharia.isLoading) return <StudentScreen title={title}><LoadingState /></StudentScreen>;
  if (ijazat.error || sharia.error) {
    return <StudentScreen title={title}><ErrorState onRetry={() => { void ijazat.refetch(); void sharia.refetch(); }} /></StudentScreen>;
  }
  const ijazaRows = (ijazat.data ?? []) as Array<{ id: string; status: string; certificateUrl?: string | null; reviewNotes?: string | null; createdAt?: unknown }>;
  const certificates = sharia.data ?? [];
  const accent = isDark ? palette.gold : palette.burgundy;

  return (
    <StudentScreen title={title} subtitle="إجازتك في القراءات وشهادات المستويات التي اجتزتها">
      <Text style={[styles.section, { color: accent }]}>إجازة القراءات</Text>
      {ijazaRows.length ? ijazaRows.map((row) => (
        <Card key={row.id}>
          <View style={styles.row}>
            <Icon name="certificate" size={22} color={accent} />
            <Text style={[styles.cardTitle, { color: colors.text }]}>إجازة برواية حفص عن عاصم</Text>
          </View>
          <Text style={[styles.status, { color: row.status === "approved" ? colors.success : row.status === "rejected" ? colors.danger : colors.primary }]}>
            {IJAZA_STATUS[row.status] ?? "حالة غير معروفة"}
          </Text>
          {row.reviewNotes ? <Text style={[styles.meta, { color: colors.muted }]}>ملاحظة المراجع: {row.reviewNotes}</Text> : null}
          {row.createdAt ? <Text style={[styles.meta, { color: colors.muted }]}>تاريخ الإرسال: {dateText(row.createdAt)}</Text> : null}
          {row.certificateUrl ? (
            <Text accessibilityRole="link" onPress={() => void Linking.openURL(resolveLibraryAsset(String(row.certificateUrl), token))} style={[styles.link, { color: colors.primary }]}>
              فتح الإجازة
            </Text>
          ) : null}
        </Card>
      )) : (
        <Card>
          <Text style={[styles.meta, { color: colors.muted }]}>لم ترفع إجازة بعد.</Text>
          <Button label="تقديم الإجازة" icon="certificate" variant="secondary" style={styles.action} onPress={() => router.push("/student/ijazat" as never)} />
        </Card>
      )}

      <Text style={[styles.section, { color: accent }]}>شهادات الدروس الشرعية</Text>
      {certificates.length ? certificates.map((row) => (
        <Pressable
          key={row.levelId}
          accessibilityRole="button"
          accessibilityLabel={`شهادة ${row.subjectName} — ${row.levelName}`}
          onPress={() => router.push(`/student/sharia/${row.subjectKey}/certificate?levelId=${row.levelId}` as never)}
          style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1 })}
        >
          <Card>
            <View style={styles.row}>
              <Icon name="certificate" size={22} color={accent} />
              <View style={styles.grow}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>{row.subjectName} — {row.levelName}</Text>
                <Text style={[styles.meta, { color: colors.muted }]}>التقدير: {row.grade} · {dateText(row.issuedAt)}</Text>
              </View>
              <Icon name="arrow-left" size={17} color={colors.muted} />
            </View>
          </Card>
        </Pressable>
      )) : (
        <Card><Text style={[styles.meta, { color: colors.muted }]}>تظهر هنا شهادة كل مستوى تجتاز اختباره في الدروس الشرعية.</Text></Card>
      )}
    </StudentScreen>
  );
}

const styles = StyleSheet.create({
  section: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 15, textAlign: "right", marginTop: 6, marginBottom: 8 },
  row: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  grow: { flex: 1, minWidth: 0 },
  cardTitle: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 14, textAlign: "right", flexShrink: 1 },
  status: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 13, textAlign: "right", marginTop: 8 },
  meta: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 12.5, lineHeight: 20, textAlign: "right", marginTop: 4 },
  link: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 13, textAlign: "right", marginTop: 8 },
  action: { marginTop: 10 },
});
