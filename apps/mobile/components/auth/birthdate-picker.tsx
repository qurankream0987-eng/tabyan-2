import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Icon, SoftPressable } from "../ui";
import { palette, useTheme } from "../../lib/theme";
import { getStudentRegistrationAge } from "@workspace/tabyan-trpc/registration-validation";
import {
  BIRTH_MONTH_NAMES,
  birthDays,
  birthMonths,
  birthYears,
  clampBirthParts,
  defaultBirthParts,
  formatBirthdate,
} from "../../lib/account/birthdate-options";

const ROW = 46;
const ROWS = 5;

export type BirthdatePickerHandle = { focus: () => void };

type Parts = { year: string; month: string; day: string };

export const BirthdatePicker = forwardRef<BirthdatePickerHandle, {
  year: string;
  month: string;
  day: string;
  hasError?: boolean;
  onChange: (parts: Parts) => void;
}>(function BirthdatePicker({ year, month, day, hasError = false, onChange }, ref) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Parts>(() => defaultBirthParts());
  const openedAt = useRef(new Date());

  const openSheet = () => {
    const now = new Date();
    openedAt.current = now;
    setDraft(year && month && day ? clampBirthParts({ year, month, day }, now) : defaultBirthParts(now));
    setOpen(true);
  };

  useImperativeHandle(ref, () => ({ focus: openSheet }));

  const selected = Boolean(year && month && day);
  const label = selected ? formatBirthdate(year, month, day) : "اختر اليوم والشهر والسنة";
  const sheet = isDark ? "#451322" : "#FFFCF5";
  const band = isDark ? "rgba(212,175,55,0.16)" : "rgba(128,0,32,0.08)";
  const bandBorder = isDark ? "rgba(212,175,55,0.45)" : "rgba(128,0,32,0.22)";

  const commit = () => {
    onChange(clampBirthParts(draft, openedAt.current));
    setOpen(false);
  };

  return (
    <>
      <SoftPressable
        testID="register-birthdate"
        accessibilityRole="button"
        accessibilityLabel={selected ? `تاريخ الميلاد ${label}` : "اختيار تاريخ الميلاد"}
        onPress={openSheet}
        style={[styles.field, {
          backgroundColor: colors.input,
          borderColor: hasError ? colors.danger : selected ? (isDark ? palette.gold : palette.burgundy) : colors.border,
        }]}
      >
        <View style={[styles.icon, { backgroundColor: isDark ? "rgba(212,175,55,0.14)" : "rgba(128,0,32,0.08)" }]}>
          <Icon name="calendar" size={20} color={isDark ? palette.gold : palette.burgundy} />
        </View>
        <View style={styles.copy}>
          <Text style={[styles.caption, { color: colors.muted }]}>تاريخ الميلاد</Text>
          <Text style={[styles.value, { color: selected ? colors.text : colors.muted }]} numberOfLines={1}>{label}</Text>
        </View>
        <Icon name="chevron-down" size={18} color={colors.muted} />
      </SoftPressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable accessibilityLabel="إغلاق" style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={[styles.sheet, { backgroundColor: sheet, paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={[styles.grabber, { backgroundColor: colors.border }]} />
            <Text style={[styles.title, { color: colors.text }]}>متى وُلدت؟</Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>حرّك العجلات حتى يظهر اليوم والشهر والسنة</Text>
            <View style={styles.frame}>
              <View pointerEvents="none" style={[styles.band, { backgroundColor: band, borderColor: bandBorder }]} />
              <View style={styles.columns}>
                <Wheel
                  testID="register-birthdate-day"
                  label="اليوم"
                  items={birthDays(Number(draft.year), Number(draft.month), openedAt.current).map((value) => ({
                    value: String(value),
                    label: String(value),
                  }))}
                  value={draft.day}
                  onChange={(value) => setDraft((current) => clampBirthParts({ ...current, day: value }, openedAt.current))}
                />
                <Wheel
                  testID="register-birthdate-month"
                  label="الشهر"
                  items={birthMonths(Number(draft.year), openedAt.current).map((value) => ({
                    value: String(value),
                    label: BIRTH_MONTH_NAMES[value - 1],
                  }))}
                  value={draft.month}
                  onChange={(value) => setDraft((current) => clampBirthParts({ ...current, month: value }, openedAt.current))}
                />
                <Wheel
                  testID="register-birthdate-year"
                  label="السنة"
                  items={birthYears(openedAt.current).map((value) => ({ value: String(value), label: String(value) }))}
                  value={draft.year}
                  onChange={(value) => setDraft((current) => clampBirthParts({ ...current, year: value }, openedAt.current))}
                />
              </View>
            </View>
            <AgeLine year={draft.year} month={draft.month} day={draft.day} now={openedAt.current} />
            <Button testID="register-birthdate-confirm" label="تم" onPress={commit} style={styles.confirm} />
          </View>
        </View>
      </Modal>
    </>
  );
});

function AgeLine({ year, month, day, now }: Parts & { now: Date }) {
  const { colors } = useTheme();
  const age = getStudentRegistrationAge(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`, now);
  if (age === null || age < 4 || age > 100) return null;
  return <Text style={[styles.age, { color: colors.primary }]}>العمر: {age} سنة{age >= 40 ? " — مسار تصحيح التلاوة متاح لك 🌟" : ""}</Text>;
}

function Wheel({ testID, label, items, value, onChange }: {
  testID: string;
  label: string;
  items: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  const scrollY = useRef(new Animated.Value(0)).current;
  const scroller = useRef<Animated.ScrollView>(null);
  const index = Math.max(0, items.findIndex((item) => item.value === value));
  const signature = useMemo(() => items.map((item) => item.value).join(","), [items]);

  useEffect(() => {
    scroller.current?.scrollTo({ y: index * ROW, animated: false });
  }, [index, signature]);

  const settle = (offset: number) => {
    if (!items.length) return;
    const next = Math.max(0, Math.min(items.length - 1, Math.round(offset / ROW)));
    const picked = items[next]?.value;
    if (picked && picked !== value) onChange(picked);
  };

  return (
    <View style={styles.column} testID={testID} accessibilityLabel={label}>
      <Text style={[styles.columnLabel, { color: colors.muted }]}>{label}</Text>
      <View style={styles.window}>
        <Animated.ScrollView
          ref={scroller}
          showsVerticalScrollIndicator={false}
          snapToInterval={ROW}
          decelerationRate="fast"
          disableIntervalMomentum
          nestedScrollEnabled
          contentContainerStyle={styles.wheelPad}
          scrollEventThrottle={16}
          onContentSizeChange={() => { scroller.current?.scrollTo({ y: index * ROW, animated: false }); }}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: scrollY } } }],
            { useNativeDriver: true },
          )}
          onMomentumScrollEnd={(event: NativeSyntheticEvent<NativeScrollEvent>) => settle(event.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
            if (Math.abs(event.nativeEvent.velocity?.y ?? 0) < 0.05) settle(event.nativeEvent.contentOffset.y);
          }}
        >
          {items.map((item, itemIndex) => {
            const opacity = scrollY.interpolate({
              inputRange: [(itemIndex - 2) * ROW, (itemIndex - 1) * ROW, itemIndex * ROW, (itemIndex + 1) * ROW, (itemIndex + 2) * ROW],
              outputRange: [0.28, 0.55, 1, 0.55, 0.28],
              extrapolate: "clamp",
            });
            const scale = scrollY.interpolate({
              inputRange: [(itemIndex - 1) * ROW, itemIndex * ROW, (itemIndex + 1) * ROW],
              outputRange: [0.94, 1, 0.94],
              extrapolate: "clamp",
            });
            return (
              <Animated.View key={item.value} style={{ height: ROW, opacity, transform: [{ scale }] }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${label} ${item.label}`}
                  onPress={() => {
                    scroller.current?.scrollTo({ y: itemIndex * ROW, animated: true });
                    onChange(item.value);
                  }}
                  style={styles.row}
                >
                  <Text style={[styles.rowText, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{item.label}</Text>
                </Pressable>
              </Animated.View>
            );
          })}
        </Animated.ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    minHeight: 68,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 12,
    marginBottom: 10,
  },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, alignItems: "flex-end" },
  caption: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 11, textAlign: "right" },
  value: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 16, textAlign: "right", marginTop: 2 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 10 },
  grabber: { alignSelf: "center", width: 42, height: 4, borderRadius: 2, marginBottom: 14 },
  title: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 20, textAlign: "center" },
  subtitle: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 12, lineHeight: 20, textAlign: "center", marginTop: 4, marginBottom: 16 },
  frame: { position: "relative", justifyContent: "flex-end" },
  band: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: ROW * 2,
    height: ROW,
    borderRadius: 14,
    borderWidth: 1,
  },
  columns: { flexDirection: "row-reverse" },
  column: { flex: 1 },
  columnLabel: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 12, textAlign: "center", marginBottom: 6 },
  window: { height: ROW * ROWS, overflow: "hidden" },
  wheelPad: { paddingVertical: ROW * 2 },
  row: { height: ROW, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  rowText: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 18, textAlign: "center" },
  age: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13, textAlign: "center", marginTop: 12, marginBottom: 4 },
  confirm: { marginTop: 12, width: "100%" },
});
