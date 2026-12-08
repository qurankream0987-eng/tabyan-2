import { adhkarFor, dhikrCountLabel, type AdhkarPeriod } from "@workspace/tabyan-domain/islamic-content";
import { pageOfAyah } from "@workspace/tabyan-domain/mushaf-page-index";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, Vibration, View } from "react-native";
import { StudentScreen } from "../../components/student/student-screen";
import { Button, Card, PageHero, SvgIcon } from "../../components/ui";
import { palette, useTheme } from "../../lib/theme";

const DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const ar = (n: number) => String(n).replace(/[0-9]/g, (d) => DIGITS[Number(d)]);

/** Morning until early afternoon, evening after — when the page is opened without a period. */
const periodNow = (): AdhkarPeriod => (new Date().getHours() < 14 ? "morning" : "evening");

export default function Adhkar() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ period?: string }>();
  const [period, setPeriod] = useState<AdhkarPeriod>(params.period === "evening" || params.period === "morning" ? params.period : periodNow());
  // Opening another reminder while the page is mounted switches to its period.
  useEffect(() => {
    if (params.period === "morning" || params.period === "evening") setPeriod(params.period);
  }, [params.period]);
  const items = useMemo(() => adhkarFor(period), [period]);
  const [done, setDone] = useState<Record<string, number>>({});
  useEffect(() => { setDone({}); }, [period]);

  const finished = items.filter((item) => (done[item.id] ?? 0) >= item.count).length;
  const accent = isDark ? palette.gold : palette.burgundy;

  const tap = (id: string, count: number) => {
    const current = done[id] ?? 0;
    if (current >= count) return;
    if (current + 1 >= count) Vibration.vibrate(30);
    setDone((prev) => ({ ...prev, [id]: current + 1 }));
  };
  const openVerse = (verse: string) => {
    const [surah, ayah] = verse.split(":").map(Number);
    router.push(`/student/mushaf?page=${pageOfAyah(surah, ayah)}&verse=${verse}` as never);
  };

  return (
    <StudentScreen title={period === "morning" ? "أذكار الصباح" : "أذكار المساء"} subtitle="من حصن المسلم">
      <PageHero icon={period === "morning" ? "sun" : "moon"} title={period === "morning" ? "أذكار الصباح" : "أذكار المساء"} subtitle="اضغط على الذكر بعد قوله ليُحسب" />

      <View style={[styles.segment, { backgroundColor: colors.input, borderColor: colors.border }]}>
        {(["morning", "evening"] as const).map((p) => {
          const selected = p === period;
          return (
            <Pressable key={p} accessibilityRole="button" accessibilityState={{ selected }} testID={`adhkar-${p}`} onPress={() => setPeriod(p)}
              style={[styles.segmentItem, selected && { backgroundColor: accent }]}>
              <SvgIcon name={p === "morning" ? "sun" : "moon"} size={16} color={selected ? "#fff" : colors.muted} />
              <Text style={[styles.segmentText, { color: selected ? "#fff" : colors.muted }]}>{p === "morning" ? "الصباح" : "المساء"}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.progressRow}>
        <Text style={[styles.progressText, { color: colors.muted }]}>أتممت {ar(finished)} من {ar(items.length)}</Text>
        {finished > 0 ? <Pressable onPress={() => setDone({})} hitSlop={8}><Text style={[styles.reset, { color: accent }]}>إعادة البدء</Text></Pressable> : null}
      </View>
      <View style={[styles.bar, { backgroundColor: colors.border }]}>
        <View style={[styles.barFill, { backgroundColor: accent, width: `${items.length ? (finished / items.length) * 100 : 0}%` }]} />
      </View>

      {items.map((item) => {
        const count = done[item.id] ?? 0;
        const complete = count >= item.count;
        return (
          <Pressable key={item.id} onPress={() => tap(item.id, item.count)} accessibilityRole="button"
            accessibilityHint={complete ? "اكتمل" : `اضغط بعد قوله، بقي ${item.count - count}`}>
            <Card style={[styles.card, complete && { opacity: 0.55 }]}>
              <Text style={[styles.dhikr, { color: colors.text }]}>{item.said}</Text>
              <Text style={[styles.source, { color: colors.muted }]}>{item.source}</Text>
              <View style={styles.footer}>
                <View style={[styles.counter, { borderColor: accent, backgroundColor: complete ? accent : "transparent" }]}>
                  {complete
                    ? <SvgIcon name="check" size={16} color="#fff" />
                    : <Text style={[styles.counterText, { color: accent }]}>{item.count > 1 ? `${ar(count)} / ${ar(item.count)}` : "مرة"}</Text>}
                </View>
                <Text style={[styles.countLabel, { color: colors.muted }]}>{dhikrCountLabel(item.count)}</Text>
                {item.verse ? <Button label="افتح في المصحف" icon="quran" variant="quiet" onPress={() => openVerse(item.verse!)} /> : null}
              </View>
            </Card>
          </Pressable>
        );
      })}

      {finished === items.length && items.length > 0 ? (
        <Card style={styles.card}>
          <Text style={[styles.doneTitle, { color: accent }]}>تقبّل الله منك</Text>
          <Text style={[styles.source, { color: colors.muted, textAlign: "center" }]}>أتممت {period === "morning" ? "أذكار الصباح" : "أذكار المساء"}.</Text>
        </Card>
      ) : null}
    </StudentScreen>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: "row-reverse", borderWidth: 1, borderRadius: 14, padding: 4, gap: 4, marginBottom: 12 },
  segmentItem: { flex: 1, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 9, borderRadius: 10 },
  segmentText: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 14 },
  progressRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  progressText: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 13 },
  reset: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 13 },
  bar: { height: 6, borderRadius: 3, overflow: "hidden", marginBottom: 14 },
  barFill: { height: 6, borderRadius: 3 },
  card: { marginBottom: 10 },
  dhikr: { fontFamily: "Amiri_400Regular", fontSize: 19, lineHeight: 36, textAlign: "right", writingDirection: "rtl" },
  source: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 12, textAlign: "right", marginTop: 6 },
  footer: { flexDirection: "row-reverse", alignItems: "center", gap: 10, marginTop: 10 },
  counter: { minWidth: 58, height: 34, borderRadius: 17, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  counterText: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 14 },
  countLabel: { flex: 1, fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, textAlign: "right" },
  doneTitle: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 17, textAlign: "center" },
});
