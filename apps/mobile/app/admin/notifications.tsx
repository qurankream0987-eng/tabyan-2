import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { AdminFrame, AdminSelect } from "../../components/admin/admin-common";
import { AdminSheet, FormError, SheetFooter, useAdminFeedback, useDirtyState } from "../../components/admin/admin-ui";
import { Badge, Button, Card, EmptyState, ErrorState, Icon, LoadingState } from "../../components/ui";
import { trpc } from "../../lib/trpc";
import { useTheme } from "../../lib/theme";
import { userFacingErrorMessage } from "../../lib/user-facing-error";

const AUDIENCES = [
  ["all_users", "كل المستخدمين"],
  ["all_students", "كل الطلاب"],
  ["all_teachers", "كل المعلمين"],
  ["specific_level", "مستوى محدد"],
  ["specific_users", "مستخدمون محددون"],
] as const;
const AUDIENCE_LABEL: Record<string, string> = { ...Object.fromEntries(AUDIENCES), specific_user: "مستخدم محدد" };
const TYPES = [
  ["general", "عام"], ["reminder", "تذكير"], ["result", "نتيجة"], ["activity", "نشاط"],
  ["ayah_day", "آية اليوم"], ["hadith_day", "حديث اليوم"], ["ibn_qayyim", "درر ابن القيم"],
  ["session", "حصة"], ["fatwa", "فتوى"], ["recording", "تسجيل"],
] as const;
const PATTERNS = [
  ["daily_morning", "يومياً 6 صباحاً"], ["daily_noon", "يومياً 12 ظهراً"], ["daily_evening", "يومياً 9 مساءً"], ["weekly", "أسبوعياً 6 صباحاً"],
] as const;
const PATTERN_LABEL: Record<string, string> = Object.fromEntries(PATTERNS);

/** Scheduling on the phone: a few clear choices instead of a date-time picker. */
const WHEN = [
  ["now", "الآن"], ["1h", "بعد ساعة"], ["3h", "بعد 3 ساعات"], ["tomorrow_9", "غداً 9 صباحاً"], ["tomorrow_18", "غداً 6 مساءً"],
] as const;
function scheduledTime(when: (typeof WHEN)[number][0]): string | undefined {
  if (when === "now") return undefined;
  const date = new Date();
  if (when === "1h") date.setHours(date.getHours() + 1);
  else if (when === "3h") date.setHours(date.getHours() + 3);
  else { date.setDate(date.getDate() + 1); date.setHours(when === "tomorrow_9" ? 9 : 18, 0, 0, 0); }
  return date.toISOString();
}
const when = (value: string | Date | null | undefined) => value ? new Date(value).toLocaleString("ar-SA") : "—";

type Tab = "create" | "log" | "recurring";
type Picked = { id: string; fullName: string };

export default function Notifications() {
  const { colors } = useTheme();
  const router = useRouter();
  const api = trpc.admin;
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<Tab>("create");
  const [creating, setCreating] = useState(false);
  const notify = useAdminFeedback();
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number][0]>("all_users");
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [type, setType] = useState<(typeof TYPES)[number][0]>("general");
  const [recurring, setRecurring] = useState(false);
  const [pattern, setPattern] = useState("daily_morning");
  const [sendWhen, setSendWhen] = useState<(typeof WHEN)[number][0]>("now");
  const [resultMessage, setResultMessage] = useState("");
  const dirty = useDirtyState(creating ? { audience, target, picked, title, body, type, recurring, pattern, sendWhen } : null);

  const templates = api.notificationsTemplates.useQuery();
  const log = api.notificationsLog.useQuery();
  const recurringList = api.notificationsRecurring.useQuery();
  const levels = api.levelThresholds.useQuery();
  const reach = api.notificationPushReach.useQuery();
  const userSearch = api.usersList.useQuery({ query: search.trim() }, { enabled: audience === "specific_users" && search.trim().length >= 2 });
  const refresh = () => { void utils.admin.notificationsLog.invalidate(); void utils.admin.notificationsRecurring.invalidate(); };
  const create = api.notificationCreate.useMutation({
    onSuccess: (result) => {
      setTitle(""); setBody(""); setTarget(""); setPicked([]); setSearch(""); setRecurring(false); setSendWhen("now"); setCreating(false);
      const message = result.scheduled ? `سيُرسل الإشعار في ${when(result.scheduledAt)}` : `أُرسل الإشعار إلى ${result.sentCount} مستخدم`;
      setResultMessage(message);
      notify(message);
      refresh();
    },
  });
  const toggle = api.notificationToggleRecurring.useMutation({
    onSuccess: () => { setResultMessage("أُوقف الإشعار المتكرر"); refresh(); },
    onError: (error) => setResultMessage(userFacingErrorMessage(error, "تعذر تحديث الإشعار المتكرر. حاول مرة أخرى.")),
  });
  const cancelScheduled = api.notificationCancelScheduled.useMutation({
    onSuccess: () => { setResultMessage("أُلغي الإشعار المجدول"); refresh(); },
    onError: (error) => setResultMessage(userFacingErrorMessage(error, "تعذر إلغاء الإشعار. حاول مرة أخرى.")),
  });

  const inputStyle = [styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.input }];
  const levelsData = (levels.data ?? []) as Array<{ id: number | string; name?: string }>;
  const templatesData = templates.data ?? [];
  const logData = log.data ?? [];
  const recurringData = recurringList.data ?? [];
  const missingTarget = (audience === "specific_level" && !target) || (audience === "specific_users" && !picked.length);
  const togglePick = (user: Picked) => setPicked((current) => current.some((item) => item.id === user.id)
    ? current.filter((item) => item.id !== user.id) : [...current, user]);
  const send = () => {
    if (create.isPending || title.trim().length < 3 || missingTarget) return;
    create.mutate({
      audienceType: audience,
      audienceTarget: audience === "specific_level" ? target : undefined,
      audienceUserIds: audience === "specific_users" ? picked.map((user) => user.id) : undefined,
      title: title.trim(), body: body.trim() || undefined, type,
      isRecurring: recurring, recurrencePattern: recurring ? pattern : undefined,
      scheduledAt: scheduledTime(sendWhen),
    });
  };

  return (
    <AdminFrame title="مركز الإشعارات">
      <Button label="الإشعارات التلقائية" icon="bell" variant="secondary" style={styles.autoLink} onPress={() => router.push("/admin/auto-notifications" as never)} />
      <View style={styles.tabs}>
        {([["create", "إنشاء"], ["log", "السجل"], ["recurring", "المتكررة"]] as const).map(([key, label]) => (
          <Pressable key={key} onPress={() => setTab(key)} style={[styles.tab, { backgroundColor: tab === key ? colors.primary : colors.input }]}>
            <Text style={[styles.tabText, { color: tab === key ? colors.primaryText : colors.text }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {resultMessage ? <Text accessibilityRole="alert" style={[styles.success, { color: colors.text }]}>{resultMessage}</Text> : null}

      {tab === "create" ? (
        <ScrollView showsVerticalScrollIndicator={false}>
          {reach.data ? (
            <Text style={[styles.reach, { color: reach.data.pushConfigured ? colors.muted : colors.danger, backgroundColor: colors.input }]}>
              {reach.data.pushConfigured
                ? `يصل الإشعار داخل التطبيق لكل المستهدفين، وعلى الموبايل لمن فعّل الإشعارات (${reach.data.users} مستخدم حالياً).`
                : "إشعارات الموبايل غير مفعّلة على الخادم بعد — يصل الإشعار داخل التطبيق فقط."}
            </Text>
          ) : null}
          <Button label="إشعار جديد" icon="plus" onPress={() => { create.reset(); setCreating(true); }} />
          <AdminSheet visible={creating} title="إشعار جديد" onClose={() => setCreating(false)} dirty={dirty} busy={create.isPending}
            footer={(requestClose) => <SheetFooter primaryLabel={sendWhen === "now" ? "إرسال الآن" : "جدولة الإرسال"} onSecondary={requestClose} loading={create.isPending}
              disabled={title.trim().length < 3 || missingTarget} onPrimary={send} />}>
            <FormError message={create.error ? userFacingErrorMessage(create.error, "تعذر إرسال الإشعار. تحقق من البيانات وحاول مرة أخرى.") : null} />
            <AdminSelect label="الجمهور" value={audience} options={AUDIENCES.map(([value, label]) => ({ value, label }))} onChange={(value) => { setAudience(value as (typeof AUDIENCES)[number][0]); setTarget(""); setResultMessage(""); }} />
            {audience === "specific_level" ? <View><Text style={[styles.label, { color: colors.muted }]}>المستوى</Text><View style={styles.choiceGrid}>{levelsData.map((level) => <Pressable key={String(level.id)} onPress={() => setTarget(String(level.id))} style={[styles.choice, { backgroundColor: target === String(level.id) ? colors.primary : colors.input }]}><Text style={{ color: target === String(level.id) ? colors.primaryText : colors.text, fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 11 }}>{level.name ?? String(level.id)}</Text></Pressable>)}</View></View> : null}
            {audience === "specific_users" ? (
              <View>
                <TextInput value={search} onChangeText={setSearch} placeholder="ابحث بالاسم أو رقم الهاتف…" placeholderTextColor={colors.muted} style={inputStyle} textAlign="right" />
                {picked.length ? <View style={styles.choiceGrid}>{picked.map((user) => (
                  <Pressable key={user.id} onPress={() => togglePick(user)} style={[styles.chip, { backgroundColor: colors.primary }]}>
                    <Text style={[styles.chipText, { color: colors.primaryText }]}>{user.fullName}</Text>
                    <Icon name="x" size={12} color={colors.primaryText} />
                  </Pressable>
                ))}</View> : null}
                {search.trim().length >= 2 ? (
                  userSearch.isLoading ? <Text style={[styles.templateBody, { color: colors.muted }]}>جارٍ البحث…</Text>
                  : !(userSearch.data ?? []).length ? <Text style={[styles.templateBody, { color: colors.muted }]}>لا نتائج</Text>
                  : (userSearch.data ?? []).filter((user) => user.role !== "admin").slice(0, 20).map((user) => {
                    const on = picked.some((item) => item.id === user.id);
                    return (
                      <Pressable key={user.id} onPress={() => togglePick({ id: user.id, fullName: user.fullName })}
                        style={[styles.userRow, { borderBottomColor: colors.border, backgroundColor: on ? colors.input : "transparent" }]}>
                        <Text style={[styles.templateTitle, { color: colors.text, flex: 1 }]}>{user.fullName}<Text style={[styles.templateBody, { color: colors.muted }]}>  {user.role === "teacher" ? "معلم" : "طالب"}</Text></Text>
                        {on ? <Icon name="check" size={16} color={colors.primary} /> : null}
                      </Pressable>
                    );
                  })
                ) : null}
              </View>
            ) : null}
            <TextInput value={title} onChangeText={(value) => { setTitle(value); setResultMessage(""); }} placeholder="العنوان *" placeholderTextColor={colors.muted} maxLength={200} style={inputStyle} textAlign="right" />
            <TextInput value={body} onChangeText={(value) => { setBody(value); setResultMessage(""); }} placeholder="النص…" placeholderTextColor={colors.muted} maxLength={1000} multiline style={[...inputStyle, styles.textarea]} textAlign="right" />
            <AdminSelect label="نوع الإشعار" value={type} options={TYPES.map(([value, label]) => ({ value, label }))} onChange={(value) => setType(value as (typeof TYPES)[number][0])} />
            <AdminSelect label="وقت الإرسال" value={sendWhen} options={WHEN.map(([value, label]) => ({ value, label }))} onChange={(value) => setSendWhen(value as (typeof WHEN)[number][0])} />
            <Pressable onPress={() => setRecurring((current) => !current)} style={styles.checkRow}><View style={[styles.checkbox, { borderColor: recurring ? colors.primary : colors.border, backgroundColor: recurring ? colors.primary : "transparent" }]} /><Text style={[styles.checkText, { color: colors.text }]}>إشعار متكرر</Text></Pressable>
            {recurring ? <AdminSelect label="نمط التكرار (بتوقيت الكويت)" value={pattern} options={PATTERNS.map(([value, label]) => ({ value, label }))} onChange={setPattern} /> : null}
          </AdminSheet>
          <Card>
            <Text style={[styles.heading, { color: colors.text }]}>قوالب جاهزة</Text>
            {templates.isLoading ? <LoadingState /> : templates.error ? <ErrorState onRetry={() => void templates.refetch()} /> : templatesData.map((template) => <Pressable key={template.key} onPress={() => { setTitle(template.title); setBody(template.body); setType(template.type as (typeof TYPES)[number][0]); create.reset(); setCreating(true); }} style={[styles.template, { borderBottomColor: colors.border }]}><Text style={[styles.templateTitle, { color: colors.text }]}>{template.title}</Text><Text style={[styles.templateBody, { color: colors.muted }]} numberOfLines={2}>{template.body}</Text></Pressable>)}
          </Card>
        </ScrollView>
      ) : tab === "log" ? (
        log.isLoading ? <LoadingState /> : log.error ? <ErrorState onRetry={() => void log.refetch()} /> : logData.length ? logData.map((item) => {
          const waiting = !item.dispatchedAt;
          return (
            <Card key={item.id}>
              <Text style={[styles.templateTitle, { color: colors.text }]}>{item.title}</Text>
              <Text style={[styles.templateBody, { color: colors.muted }]}>{item.body ?? "—"}</Text>
              <View style={[styles.meta, { flexWrap: "wrap" }]}>
                <Badge label={TYPES.find(([key]) => key === item.notificationType)?.[1] ?? "عام"} />
                <Badge label={AUDIENCE_LABEL[item.audienceType] ?? "غير محدد"} tone="muted" />
                {waiting ? <Badge label="مجدول" tone="gold" /> : null}
                {item.isRecurring ? <Badge label="متكرر" tone="muted" /> : null}
              </View>
              <Text style={[styles.templateBody, { color: colors.muted }]}>
                {waiting ? `يُرسل في ${when(item.scheduledAt)}` : when(item.sentAt)} · بواسطة {item.adminName ?? "—"}
                {item.recipientsCount != null ? ` · وصل إلى ${item.recipientsCount} مستخدم` : ""}
              </Text>
              {waiting ? <Button label="إلغاء الإرسال" variant="danger" loading={cancelScheduled.isPending} disabled={cancelScheduled.isPending} onPress={() => cancelScheduled.mutate({ id: item.id })} /> : null}
            </Card>
          );
        }) : <EmptyState title="لا إشعارات مرسلة" />
      ) : recurringList.isLoading ? <LoadingState /> : recurringList.error ? <ErrorState onRetry={() => void recurringList.refetch()} /> : recurringData.length ? recurringData.map((item) => <Card key={item.id}><View style={styles.recurringRow}><View style={styles.recurringCopy}><Text style={[styles.templateTitle, { color: colors.text }]}>{item.title}</Text><Text style={[styles.templateBody, { color: colors.muted }]}>{PATTERN_LABEL[item.recurrencePattern ?? ""] ?? item.recurrencePattern ?? "—"}</Text>{item.body ? <Text style={[styles.templateBody, { color: colors.muted }]}>{item.body}</Text> : null}</View><Button label="إيقاف التكرار" variant="danger" loading={toggle.isPending} disabled={toggle.isPending} onPress={() => toggle.mutate({ id: item.id, isRecurring: false })} /></View></Card>) : <EmptyState title="لا إشعارات متكررة" description="أنشئ إشعارًا متكررًا من تبويب إنشاء." />}
    </AdminFrame>
  );
}

const styles = StyleSheet.create({
  autoLink: { marginBottom: 10 },
  tabs: { flexDirection: "row-reverse", gap: 8, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 11, borderRadius: 14, alignItems: "center" },
  tabText: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 12 },
  heading: { fontFamily: "Amiri_700Bold", fontSize: 19, textAlign: "right", marginBottom: 11 },
  label: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 11, textAlign: "right", marginTop: 10, marginBottom: 6 },
  reach: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, lineHeight: 20, textAlign: "right", borderRadius: 12, padding: 10, marginBottom: 10 },
  choiceGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 7, marginBottom: 8 },
  choice: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 9 },
  chip: { flexDirection: "row-reverse", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  chipText: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 11 },
  userRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, paddingVertical: 10, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, marginBottom: 10, fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 13 },
  textarea: { minHeight: 90, paddingTop: 12 },
  checkRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginVertical: 9 },
  checkbox: { width: 19, height: 19, borderRadius: 5, borderWidth: 1 },
  checkText: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12 },
  template: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  templateTitle: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 14, textAlign: "right" },
  templateBody: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 11, lineHeight: 18, textAlign: "right", marginTop: 3 },
  meta: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 7, marginTop: 8 },
  recurringRow: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  recurringCopy: { flex: 1 },
  success: { textAlign: "right", fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 12, marginTop: 8 },
});
