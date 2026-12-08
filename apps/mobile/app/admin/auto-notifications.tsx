import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@workspace/tabyan-trpc/types";
import {
  ADHKAR, SERIES_AUDIENCE_LABEL, SERIES_FREQUENCY_LABEL, SERIES_TYPE_LABEL, WEEKDAY_LABEL, dhikrCountLabel, kuwaitHourLabel, parseSeriesLines,
} from "@workspace/tabyan-domain/islamic-content";
import { AdminFrame, AdminSelect } from "../../components/admin/admin-common";
import {
  AdminSheet, ChoiceChips, ConfirmAction, FormError, FormInput, IconAction, SheetFooter, SwitchRow, useAdminFeedback, useDirtyState,
} from "../../components/admin/admin-ui";
import { Badge, Button, Card, EmptyState, ErrorState, Icon, LoadingState } from "../../components/ui";
import { trpc } from "../../lib/trpc";
import { useTheme } from "../../lib/theme";
import { userFacingErrorMessage } from "../../lib/user-facing-error";

type AdminOut = inferRouterOutputs<AppRouter>["admin"];
type SeriesRow = AdminOut["contentSeriesList"][number];
type SeriesItem = AdminOut["contentSeriesItems"][number];
type Occasion = AdminOut["contentOccasionsList"]["occasions"][number];

type Tab = "series" | "occasions" | "adhkar";
type SeriesType = "hadith_day" | "ayah_day" | "benefit";
type Frequency = "daily" | "every_2_days" | "weekly";
type Audience = "all_users" | "all_students" | "all_teachers";
type OnFinish = "repeat" | "stop";
type SeriesForm = {
  id: string | null; title: string; notificationType: SeriesType; frequency: Frequency; sendHour: string;
  weekday: string; audienceType: Audience; onFinish: OnFinish; paste: string;
};
type OccasionForm = { key: string; label: string; title: string; body: string; sendHour: string; overrideDate: string; defaultTitle: string; defaultBody: string };

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: kuwaitHourLabel(hour) }));
const WEEKDAY_OPTIONS = WEEKDAY_LABEL.map((label, index) => ({ value: String(index), label }));
const ON_FINISH_OPTIONS = [{ value: "repeat", label: "تعيد من الأول" }, { value: "stop", label: "تتوقف" }];
const PASTE_LABEL = "الصق المحتوى — كل سطر رسالة، والمصدر بعد Tab أو |";
const MAX_ITEMS = 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** «الجمعة 2026-12-11 · 8 صباحاً» in Kuwait time (UTC+3, no daylight saving). */
function kuwaitDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(new Date(value).getTime() + 3 * 60 * 60 * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  return `${WEEKDAY_LABEL[date.getUTCDay()]} ${date.toISOString().slice(0, 10)} · ${kuwaitHourLabel(date.getUTCHours())}`;
}

/** Problems in pasted lines, checked before the server's limits reject them. */
function pasteProblem(count: number, lines: Array<{ text: string; source: string | null }>): string | null {
  if (count > MAX_ITEMS) return `الحد الأقصى ${MAX_ITEMS} رسالة في المرة الواحدة`;
  const long = lines.filter((line) => line.text.length > 800 || (line.source?.length ?? 0) > 200).length;
  return long ? `${long} سطر أطول من المسموح (800 حرف للنص و200 للمصدر)` : null;
}

function validOverride(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export default function AutoNotifications() {
  const { colors } = useTheme();
  const utils = trpc.useUtils();
  const notify = useAdminFeedback();
  const [tab, setTab] = useState<Tab>("series");
  const [seriesForm, setSeriesForm] = useState<SeriesForm | null>(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [itemsFor, setItemsFor] = useState<SeriesRow | null>(null);
  const [itemsPaste, setItemsPaste] = useState("");
  const [editingItem, setEditingItem] = useState<{ id: string; number: number; text: string; source: string; originalText: string; originalSource: string } | null>(null);
  const [deletingItem, setDeletingItem] = useState<{ id: string; number: number } | null>(null);
  const [deletingSeries, setDeletingSeries] = useState<SeriesRow | null>(null);
  const [sendingSeries, setSendingSeries] = useState<SeriesRow | null>(null);
  const [occasionForm, setOccasionForm] = useState<OccasionForm | null>(null);
  const seriesDirty = useDirtyState(seriesForm);
  const itemsDirty = useDirtyState(itemsFor ? itemsPaste : null)
    || (!!editingItem && (editingItem.text !== editingItem.originalText || editingItem.source !== editingItem.originalSource));
  const occasionDirty = useDirtyState(occasionForm);

  const seriesList = trpc.admin.contentSeriesList.useQuery();
  const presets = trpc.admin.contentSeriesPresets.useQuery(undefined, { enabled: presetsOpen });
  const items = trpc.admin.contentSeriesItems.useQuery({ seriesId: itemsFor?.id ?? "" }, { enabled: !!itemsFor });
  const occasions = trpc.admin.contentOccasionsList.useQuery(undefined, { enabled: tab === "occasions" });

  const refreshSeries = () => { void utils.admin.contentSeriesList.invalidate(); void utils.admin.contentSeriesItems.invalidate(); };
  const refreshOccasions = () => { void utils.admin.contentOccasionsList.invalidate(); };
  const fail = (fallback: string) => (error: unknown) => notify(userFacingErrorMessage(error, fallback), "error");

  const createFromPreset = trpc.admin.contentSeriesCreateFromPreset.useMutation({
    onSuccess: () => { setPresetsOpen(false); notify("أُنشئت السلسلة متوقفة — راجع نصوصها قبل التفعيل"); refreshSeries(); },
    onError: fail("تعذر إنشاء السلسلة من القالب. حاول مرة أخرى."),
  });
  const createSeries = trpc.admin.contentSeriesCreate.useMutation({
    onSuccess: () => { setSeriesForm(null); notify("أُنشئت السلسلة متوقفة — فعّلها بعد المراجعة"); refreshSeries(); },
  });
  const saveSeries = trpc.admin.contentSeriesUpdate.useMutation({
    onSuccess: () => { setSeriesForm(null); notify("حُفظت إعدادات السلسلة"); refreshSeries(); },
  });
  const toggleSeries = trpc.admin.contentSeriesUpdate.useMutation({
    onSuccess: (_data, input) => { notify(input.isActive ? "فُعّلت السلسلة" : "أُوقفت السلسلة"); refreshSeries(); },
    onError: fail("تعذر تحديث حالة السلسلة. حاول مرة أخرى."),
  });
  const deleteSeries = trpc.admin.contentSeriesDelete.useMutation({
    onSuccess: () => { setDeletingSeries(null); notify("حُذفت السلسلة"); refreshSeries(); },
    onError: fail("تعذر حذف السلسلة. حاول مرة أخرى."),
  });
  const sendNext = trpc.admin.contentSeriesSendNext.useMutation({
    onSuccess: (result) => { setSendingSeries(null); notify(`أُرسلت الرسالة إلى ${result.sentCount} مستخدم`); refreshSeries(); },
    onError: (error) => { setSendingSeries(null); fail("تعذر إرسال الرسالة. حاول مرة أخرى.")(error); },
  });
  const addItems = trpc.admin.contentSeriesAddItems.useMutation({
    onSuccess: (result) => { setItemsPaste(""); notify(`أُضيفت ${result.added} رسالة`); refreshSeries(); },
  });
  const updateItem = trpc.admin.contentSeriesUpdateItem.useMutation({
    onSuccess: () => { setEditingItem(null); notify("حُفظت الرسالة"); refreshSeries(); },
  });
  const deleteItem = trpc.admin.contentSeriesDeleteItem.useMutation({
    onSuccess: () => { setDeletingItem(null); setEditingItem(null); notify("حُذفت الرسالة"); refreshSeries(); },
    onError: fail("تعذر حذف الرسالة. حاول مرة أخرى."),
  });
  const saveOccasion = trpc.admin.contentOccasionUpdate.useMutation({
    onSuccess: () => { setOccasionForm(null); notify("حُفظت المناسبة"); refreshOccasions(); },
  });
  const toggleOccasion = trpc.admin.contentOccasionUpdate.useMutation({
    onSuccess: (_data, input) => { notify(input.isActive ? "فُعّل إشعار المناسبة" : "أُوقف إشعار المناسبة"); refreshOccasions(); },
    onError: fail("تعذر تحديث المناسبة. حاول مرة أخرى."),
  });

  const seriesData = seriesList.data ?? [];
  const itemsData: SeriesItem[] = items.data ?? [];
  const currentSeries = itemsFor ? seriesData.find((row) => row.id === itemsFor.id) ?? itemsFor : null;
  const newLines = seriesForm && !seriesForm.id ? parseSeriesLines(seriesForm.paste) : [];
  const newLinesProblem = pasteProblem(newLines.length, newLines);
  const addLines = parseSeriesLines(itemsPaste);
  const addLinesProblem = pasteProblem(addLines.length, addLines);
  const overrideValue = occasionForm?.overrideDate.trim() ?? "";
  const overrideError = overrideValue && !validOverride(overrideValue) ? "اكتب التاريخ بالشكل YYYY-MM-DD، مثل 2027-02-08" : null;

  const openCreate = () => {
    createSeries.reset();
    setSeriesForm({ id: null, title: "", notificationType: "hadith_day", frequency: "daily", sendHour: "8", weekday: "5", audienceType: "all_users", onFinish: "repeat", paste: "" });
  };
  const openEdit = (row: SeriesRow) => {
    saveSeries.reset();
    setSeriesForm({
      id: row.id, title: row.title, notificationType: row.notificationType, frequency: row.frequency, sendHour: String(row.sendHour),
      weekday: String(row.weekday ?? 5), audienceType: row.audienceType, onFinish: row.onFinish, paste: "",
    });
  };
  const submitSeries = () => {
    if (!seriesForm || seriesForm.title.trim().length < 2) return;
    const fields = {
      title: seriesForm.title.trim(), notificationType: seriesForm.notificationType, frequency: seriesForm.frequency,
      sendHour: Number(seriesForm.sendHour), weekday: seriesForm.frequency === "weekly" ? Number(seriesForm.weekday) : null,
      audienceType: seriesForm.audienceType, onFinish: seriesForm.onFinish,
    };
    if (seriesForm.id) { if (!saveSeries.isPending) saveSeries.mutate({ id: seriesForm.id, ...fields }); return; }
    if (createSeries.isPending || newLinesProblem) return;
    createSeries.mutate({ ...fields, items: newLines });
  };
  const openItems = (row: SeriesRow) => { addItems.reset(); updateItem.reset(); setItemsPaste(""); setEditingItem(null); setItemsFor(row); };
  const submitItems = () => {
    if (!itemsFor) return;
    if (editingItem) {
      if (updateItem.isPending || editingItem.text.trim().length < 3) return;
      updateItem.mutate({ id: editingItem.id, text: editingItem.text.trim(), source: editingItem.source.trim() || null });
      return;
    }
    if (addItems.isPending || !addLines.length || addLinesProblem) return;
    addItems.mutate({ seriesId: itemsFor.id, items: addLines });
  };
  const openOccasion = (occasion: Occasion) => {
    saveOccasion.reset();
    setOccasionForm({
      key: occasion.key, label: occasion.label, title: occasion.title, body: occasion.body, sendHour: String(occasion.sendHour),
      overrideDate: occasion.overrideDate ?? "", defaultTitle: occasion.defaultTitle, defaultBody: occasion.defaultBody,
    });
  };
  const submitOccasion = () => {
    if (!occasionForm || saveOccasion.isPending || overrideError) return;
    saveOccasion.mutate({
      key: occasionForm.key, title: occasionForm.title.trim(), body: occasionForm.body.trim(), sendHour: Number(occasionForm.sendHour),
      overrideDate: overrideValue || null,
    });
  };
  const patchSeries = (change: Partial<SeriesForm>) => setSeriesForm((current) => current ? { ...current, ...change } : current);
  const patchOccasion = (change: Partial<OccasionForm>) => setOccasionForm((current) => current ? { ...current, ...change } : current);

  const seriesTab = (
    <View>
      <Text style={[styles.note, { color: colors.muted, backgroundColor: colors.input }]}>
        تُرسل كل سلسلة رسالة واحدة في موعدها بتوقيت الكويت، بالترتيب. لا يصل المستخدمَ أكثر من 3 إشعارات محتوى في اليوم.
      </Text>
      <View style={styles.actionsRow}>
        <Button label="سلسلة جديدة" icon="plus" style={styles.flex} onPress={openCreate} />
        <Button label="إنشاء من قالب جاهز" icon="file-text" variant="secondary" style={styles.flex} onPress={() => { createFromPreset.reset(); setPresetsOpen(true); }} />
      </View>
      {seriesList.isLoading ? <LoadingState /> : seriesList.error ? <ErrorState onRetry={() => void seriesList.refetch()} /> : seriesData.length ? seriesData.map((row) => (
        <Card key={row.id}>
          <View style={styles.cardHead}>
            <Text style={[styles.title, { color: colors.text, flex: 1 }]}>{row.title}</Text>
            <Badge label={row.isActive ? "مفعّلة" : "متوقفة"} tone={row.isActive ? "success" : "muted"} />
          </View>
          <View style={styles.badges}>
            <Badge label={SERIES_TYPE_LABEL[row.notificationType] ?? row.notificationType} />
            <Badge label={SERIES_AUDIENCE_LABEL[row.audienceType] ?? row.audienceType} tone="muted" />
            {row.onFinish === "stop" ? <Badge label="تتوقف عند النهاية" tone="muted" /> : null}
          </View>
          <Text style={[styles.body, { color: colors.muted }]}>
            {SERIES_FREQUENCY_LABEL[row.frequency] ?? row.frequency}
            {row.frequency === "weekly" && row.weekday != null ? ` · يوم ${WEEKDAY_LABEL[row.weekday]}` : ""}
            {` · ${kuwaitHourLabel(row.sendHour)} بتوقيت الكويت`}
          </Text>
          <Text style={[styles.body, { color: colors.muted }]}>
            {row.itemsCount ? `${row.itemsCount} رسالة · الرسالة القادمة رقم ${row.nextItemNumber}` : "لا رسائل بعد — أضف المحتوى قبل التفعيل"}
          </Text>
          <Text style={[styles.body, { color: colors.muted }]}>
            {row.nextSendAt ? `الإرسال القادم: ${kuwaitDateTime(row.nextSendAt)}` : "لا إرسال مجدول"} · أُرسلت {row.sentCount} مرة
          </Text>
          <View style={styles.actionsRow}>
            <Button label={row.isActive ? "إيقاف" : "تفعيل"} icon={row.isActive ? "pause" : "play"} variant={row.isActive ? "secondary" : "primary"} style={styles.flex}
              loading={toggleSeries.isPending && toggleSeries.variables?.id === row.id} disabled={toggleSeries.isPending}
              onPress={() => toggleSeries.mutate({ id: row.id, isActive: !row.isActive })} />
            <Button label="الرسائل" icon="file-text" variant="secondary" style={styles.flex} onPress={() => openItems(row)} />
          </View>
          <View style={styles.actionsRow}>
            <Button label="أرسل التالية الآن" icon="send" variant="quiet" style={styles.flex} disabled={!row.itemsCount || sendNext.isPending} onPress={() => setSendingSeries(row)} />
            <IconAction icon="edit" label="تعديل الإعدادات" onPress={() => openEdit(row)} />
            <IconAction icon="trash" label="حذف السلسلة" tone="danger" onPress={() => setDeletingSeries(row)} />
          </View>
        </Card>
      )) : <EmptyState title="لا سلاسل محتوى بعد" description="أنشئ سلسلة جديدة أو ابدأ من قالب جاهز." />}
    </View>
  );

  const occasionsData = occasions.data;
  const occasionsTab = occasions.isLoading ? <LoadingState /> : occasions.error || !occasionsData ? <ErrorState onRetry={() => void occasions.refetch()} /> : (
    <View>
      <Text style={[styles.note, { color: colors.muted, backgroundColor: colors.input }]}>
        اليوم {occasionsData.today.date} · {occasionsData.today.hijri}. تُحسب التواريخ الهجرية تلقائياً، ويمكن تعديل الموعد عند ثبوت رؤية الهلال.
      </Text>
      {occasionsData.occasions.map((occasion) => (
        <Card key={occasion.key}>
          <View style={styles.cardHead}>
            <Text style={[styles.title, { color: colors.text, flex: 1 }]}>{occasion.label}</Text>
            <Badge label={occasion.when} tone="muted" />
          </View>
          <Text style={[styles.subtitle, { color: colors.text }]}>{occasion.title}</Text>
          <Text style={[styles.body, { color: colors.muted }]} numberOfLines={3}>{occasion.body}</Text>
          <Text style={[styles.body, { color: colors.muted }]}>
            {occasion.nextDate ? `الموعد القادم: ${occasion.nextDate}${occasion.nextHijri ? ` (${occasion.nextHijri})` : ""}` : "لا موعد قادم"} · {kuwaitHourLabel(occasion.sendHour)}
          </Text>
          {occasion.overrideDate ? <Badge label={`موعد معدّل للرؤية: ${occasion.overrideDate}`} tone="gold" style={styles.badgeInline} /> : null}
          <Text style={[styles.body, { color: colors.muted }]}>آخر إرسال: {occasion.lastSentOn ?? "لم يُرسل بعد"}</Text>
          <SwitchRow label="مفعّل" value={occasion.isActive} disabled={toggleOccasion.isPending}
            onChange={(value) => toggleOccasion.mutate({ key: occasion.key, isActive: value })} />
          <View style={styles.actionsRow}>
            <Button label="تعديل" icon="edit" variant="secondary" style={styles.flex} onPress={() => openOccasion(occasion)} />
          </View>
        </Card>
      ))}
    </View>
  );

  const adhkarTab = (
    <View>
      <Card>
        <View style={styles.cardHead}>
          <Icon name="info" size={20} color={colors.primary} />
          <Text style={[styles.title, { color: colors.text, flex: 1 }]}>تذكير أذكار الصباح والمساء</Text>
        </View>
        <Text style={[styles.body, { color: colors.muted }]}>
          يُجدول التذكير محلياً على هاتف كل طالب: بعد الفجر لأذكار الصباح وبعد العصر لأذكار المساء، حسب مواقيت الصلاة في مدينته. لا يُرسل من الخادم ولا يُحسب ضمن حد الإشعارات اليومي.
        </Text>
        <Text style={[styles.body, { color: colors.muted }]}>يستطيع الطالب إيقافه من إعدادات الإشعارات في التطبيق.</Text>
      </Card>
      <Card>
        <Text style={[styles.heading, { color: colors.text }]}>الأذكار المعروضة ({ADHKAR.length})</Text>
        {ADHKAR.map((dhikr) => (
          <View key={dhikr.id} style={[styles.row, { borderBottomColor: colors.border }]}>
            <Text style={[styles.dhikr, { color: colors.text }]}>{dhikr.text}</Text>
            <View style={styles.badges}>
              <Badge label={dhikrCountLabel(dhikr.count)} />
              {dhikr.only ? <Badge label={dhikr.only === "morning" ? "الصباح فقط" : "المساء فقط"} tone="muted" /> : null}
              <Text style={[styles.body, { color: colors.muted }]}>{dhikr.source}</Text>
            </View>
          </View>
        ))}
      </Card>
    </View>
  );

  return (
    <AdminFrame title="الإشعارات التلقائية">
      <View style={styles.tabs}>
        {([["series", "سلاسل المحتوى"], ["occasions", "المناسبات الإسلامية"], ["adhkar", "أذكار الصباح والمساء"]] as const).map(([key, label]) => (
          <Pressable key={key} onPress={() => setTab(key)} style={[styles.tab, { backgroundColor: tab === key ? colors.primary : colors.input }]}>
            <Text style={[styles.tabText, { color: tab === key ? colors.primaryText : colors.text }]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {tab === "series" ? seriesTab : tab === "occasions" ? occasionsTab : adhkarTab}

      <AdminSheet visible={!!seriesForm} title={seriesForm?.id ? "إعدادات السلسلة" : "سلسلة جديدة"} onClose={() => setSeriesForm(null)} dirty={seriesDirty}
        busy={createSeries.isPending || saveSeries.isPending}
        footer={(requestClose) => <SheetFooter primaryLabel={seriesForm?.id ? "حفظ" : "إنشاء السلسلة"} onSecondary={requestClose} onPrimary={submitSeries}
          loading={createSeries.isPending || saveSeries.isPending} disabled={!seriesForm || seriesForm.title.trim().length < 2 || (!seriesForm.id && !!newLinesProblem)} />}>
        {seriesForm ? (
          <View>
            <FormError message={(seriesForm.id ? saveSeries.error : createSeries.error) ? userFacingErrorMessage(seriesForm.id ? saveSeries.error : createSeries.error, "تعذر حفظ السلسلة. تحقق من البيانات وحاول مرة أخرى.") : null} />
            <FormInput label="عنوان السلسلة" required value={seriesForm.title} onChangeText={(title) => patchSeries({ title })} placeholder="مثل: حديث اليوم" maxLength={120} />
            <ChoiceChips label="النوع" value={seriesForm.notificationType} options={options(SERIES_TYPE_LABEL)} onChange={(value) => patchSeries({ notificationType: value as SeriesType })} />
            <ChoiceChips label="التكرار" value={seriesForm.frequency} options={options(SERIES_FREQUENCY_LABEL)} onChange={(value) => patchSeries({ frequency: value as Frequency })} />
            {seriesForm.frequency === "weekly" ? <ChoiceChips label="يوم الإرسال" value={seriesForm.weekday} options={WEEKDAY_OPTIONS} onChange={(weekday) => patchSeries({ weekday })} /> : null}
            <AdminSelect label="ساعة الإرسال (بتوقيت الكويت)" value={seriesForm.sendHour} options={HOUR_OPTIONS} onChange={(sendHour) => patchSeries({ sendHour })} />
            <ChoiceChips label="الجمهور" value={seriesForm.audienceType} options={options(SERIES_AUDIENCE_LABEL)} onChange={(value) => patchSeries({ audienceType: value as Audience })} />
            <ChoiceChips label="عند انتهاء الرسائل" value={seriesForm.onFinish} options={ON_FINISH_OPTIONS} onChange={(value) => patchSeries({ onFinish: value as OnFinish })} />
            {!seriesForm.id ? (
              <View>
                <FormInput label={PASTE_LABEL} value={seriesForm.paste} onChangeText={(paste) => patchSeries({ paste })} multiline
                  placeholder={"إنما الأعمال بالنيات | رواه البخاري\n…"} error={newLinesProblem}
                  helper={newLines.length ? `سيُضاف ${newLines.length} رسالة` : "يمكنك إضافة الرسائل لاحقاً أيضاً"} />
                <Text style={[styles.body, { color: colors.muted }]}>تُنشأ السلسلة متوقفة؛ فعّلها بعد مراجعة نصوصها.</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </AdminSheet>

      <AdminSheet visible={presetsOpen} title="إنشاء من قالب جاهز" onClose={() => setPresetsOpen(false)} busy={createFromPreset.isPending}>
        <Text style={[styles.note, { color: colors.danger, backgroundColor: colors.input }]}>
          تُنشأ السلسلة من القالب متوقفة. يجب أن يراجع شيخٌ النصوص ومصادرها قبل تفعيلها.
        </Text>
        {presets.isLoading ? <LoadingState /> : presets.error ? <ErrorState onRetry={() => void presets.refetch()} /> : (presets.data ?? []).length ? (presets.data ?? []).map((preset) => (
          <View key={preset.key} style={[styles.row, { borderBottomColor: colors.border }]}>
            <Text style={[styles.subtitle, { color: colors.text }]}>{preset.title}</Text>
            <Text style={[styles.body, { color: colors.muted }]}>{preset.description}</Text>
            <View style={styles.actionsRow}>
              <Badge label={`${preset.itemsCount} رسالة`} tone="muted" />
              <Button label="إنشاء" icon="plus" variant="secondary" style={styles.flex}
                loading={createFromPreset.isPending && createFromPreset.variables?.key === preset.key} disabled={createFromPreset.isPending}
                onPress={() => createFromPreset.mutate({ key: preset.key })} />
            </View>
          </View>
        )) : <EmptyState title="لا قوالب متاحة" />}
      </AdminSheet>

      <AdminSheet visible={!!itemsFor} title={currentSeries ? `رسائل «${currentSeries.title}»` : "الرسائل"} subtitle={currentSeries?.nextItemNumber ? `الرسالة القادمة رقم ${currentSeries.nextItemNumber}` : undefined}
        onClose={() => { setItemsFor(null); setEditingItem(null); }} dirty={itemsDirty} busy={addItems.isPending || updateItem.isPending}
        footer={(requestClose) => editingItem
          ? <SheetFooter primaryLabel="حفظ الرسالة" secondaryLabel="رجوع" onSecondary={() => setEditingItem(null)} onPrimary={submitItems} loading={updateItem.isPending} disabled={editingItem.text.trim().length < 3} />
          : <SheetFooter primaryLabel={addLines.length ? `إضافة ${addLines.length} رسالة` : "إضافة"} secondaryLabel="إغلاق" onSecondary={requestClose} onPrimary={submitItems}
            loading={addItems.isPending} disabled={!addLines.length || !!addLinesProblem} />}>
        {editingItem ? (
          <View>
            <FormError message={updateItem.error ? userFacingErrorMessage(updateItem.error, "تعذر حفظ الرسالة. حاول مرة أخرى.") : null} />
            <Text style={[styles.subtitle, { color: colors.text }]}>تعديل الرسالة رقم {editingItem.number}</Text>
            <FormInput label="النص" required multiline value={editingItem.text} maxLength={800} onChangeText={(text) => setEditingItem((current) => current ? { ...current, text } : current)} />
            <FormInput label="المصدر" value={editingItem.source} maxLength={200} placeholder="مثل: رواه البخاري" onChangeText={(source) => setEditingItem((current) => current ? { ...current, source } : current)} />
            <Button label="حذف الرسالة" icon="trash" variant="danger" onPress={() => setDeletingItem({ id: editingItem.id, number: editingItem.number })} />
          </View>
        ) : (
          <View>
            <FormError message={addItems.error ? userFacingErrorMessage(addItems.error, "تعذر إضافة الرسائل. تحقق من النصوص وحاول مرة أخرى.") : null} />
            <FormInput label={PASTE_LABEL} value={itemsPaste} onChangeText={setItemsPaste} multiline error={addLinesProblem}
              helper={addLines.length ? `سيُضاف ${addLines.length} رسالة في آخر السلسلة` : "تُضاف الرسائل في آخر السلسلة"} />
            {items.isLoading ? <LoadingState /> : items.error ? <ErrorState onRetry={() => void items.refetch()} /> : itemsData.length ? itemsData.map((item, index) => {
              const number = index + 1;
              const next = currentSeries?.nextItemNumber === number;
              return (
                <View key={item.id} style={[styles.itemRow, { borderBottomColor: colors.border, backgroundColor: next ? colors.input : "transparent" }]}>
                  <View style={styles.flex}>
                    <View style={styles.badges}>
                      <Text style={[styles.subtitle, { color: colors.primary }]}>{number}</Text>
                      {next ? <Badge label="القادمة" tone="gold" /> : null}
                    </View>
                    <Text style={[styles.body, { color: colors.text }]}>{item.text}</Text>
                    {item.source ? <Text style={[styles.body, { color: colors.muted }]}>{item.source}</Text> : null}
                  </View>
                  <IconAction icon="edit" label={`تعديل الرسالة ${number}`} onPress={() => { updateItem.reset(); setEditingItem({ id: item.id, number, text: item.text, source: item.source ?? "", originalText: item.text, originalSource: item.source ?? "" }); }} />
                  <IconAction icon="trash" label={`حذف الرسالة ${number}`} tone="danger" onPress={() => setDeletingItem({ id: item.id, number })} />
                </View>
              );
            }) : <EmptyState title="لا رسائل في هذه السلسلة" description="الصق المحتوى أعلاه لإضافته." />}
          </View>
        )}
      </AdminSheet>

      <AdminSheet visible={!!occasionForm} title={occasionForm ? `مناسبة: ${occasionForm.label}` : "مناسبة"} onClose={() => setOccasionForm(null)} dirty={occasionDirty} busy={saveOccasion.isPending}
        footer={(requestClose) => <SheetFooter primaryLabel="حفظ" onSecondary={requestClose} onPrimary={submitOccasion} loading={saveOccasion.isPending}
          disabled={!occasionForm || occasionForm.title.trim().length < 2 || occasionForm.body.trim().length < 3 || !!overrideError} />}>
        {occasionForm ? (
          <View>
            <FormError message={saveOccasion.error ? userFacingErrorMessage(saveOccasion.error, "تعذر حفظ المناسبة. تحقق من البيانات وحاول مرة أخرى.") : null} />
            <FormInput label="العنوان" required value={occasionForm.title} maxLength={200} onChangeText={(title) => patchOccasion({ title })} />
            <FormInput label="النص" required multiline value={occasionForm.body} maxLength={1000} onChangeText={(body) => patchOccasion({ body })} />
            <Button label="استرجاع النص الافتراضي" icon="refresh" variant="quiet" onPress={() => patchOccasion({ title: occasionForm.defaultTitle, body: occasionForm.defaultBody })} />
            <AdminSelect label="ساعة الإرسال (بتوقيت الكويت)" value={occasionForm.sendHour} options={HOUR_OPTIONS} onChange={(sendHour) => patchOccasion({ sendHour })} />
            <FormInput label="تعديل الموعد لرؤية الهلال (اختياري)" value={occasionForm.overrideDate} ltr keyboardType="numbers-and-punctuation" maxLength={10}
              placeholder="YYYY-MM-DD" error={overrideError} onChangeText={(overrideDate) => patchOccasion({ overrideDate })}
              helper="تاريخ بتوقيت الكويت يحل محل الموعد المحسوب للمرة القادمة فقط. اتركه فارغاً لاتباع التقويم." />
            {occasionForm.overrideDate ? <Button label="مسح الموعد المعدّل" icon="x" variant="secondary" onPress={() => patchOccasion({ overrideDate: "" })} /> : null}
          </View>
        ) : null}
      </AdminSheet>

      <ConfirmAction visible={!!sendingSeries} tone="primary" title="إرسال الرسالة التالية الآن؟" itemName={sendingSeries?.title}
        impact={sendingSeries ? `تُرسل الرسالة رقم ${sendingSeries.nextItemNumber ?? 1} إلى ${SERIES_AUDIENCE_LABEL[sendingSeries.audienceType] ?? "الجمهور"} الآن، ثم تكمل السلسلة من الرسالة التي بعدها.` : undefined}
        confirmLabel="إرسال الآن" loading={sendNext.isPending} onCancel={() => setSendingSeries(null)} onConfirm={() => sendingSeries && sendNext.mutate({ id: sendingSeries.id })} />
      <ConfirmAction visible={!!deletingSeries} title="حذف هذه السلسلة نهائياً؟" itemName={deletingSeries?.title}
        impact="تُحذف السلسلة وكل رسائلها، ويتوقف إرسالها. لا يمكن التراجع." confirmLabel="حذف نهائي"
        loading={deleteSeries.isPending} onCancel={() => setDeletingSeries(null)} onConfirm={() => deletingSeries && deleteSeries.mutate({ id: deletingSeries.id })} />
      <ConfirmAction visible={!!deletingItem} title="حذف هذه الرسالة؟" itemName={deletingItem ? `الرسالة رقم ${deletingItem.number}` : undefined}
        impact="تُحذف الرسالة من السلسلة، وتبقى الرسالة القادمة كما هي." confirmLabel="حذف"
        loading={deleteItem.isPending} onCancel={() => setDeletingItem(null)} onConfirm={() => deletingItem && deleteItem.mutate({ id: deletingItem.id })} />
    </AdminFrame>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabs: { flexDirection: "row-reverse", gap: 8, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 11, paddingHorizontal: 4, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  tabText: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 12, textAlign: "center" },
  heading: { fontFamily: "Amiri_700Bold", fontSize: 19, textAlign: "right", marginBottom: 11 },
  note: { fontFamily: "IBMPlexSansArabic_500Medium", fontSize: 12, lineHeight: 20, textAlign: "right", borderRadius: 12, padding: 10, marginBottom: 10 },
  actionsRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginTop: 10 },
  cardHead: { flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  badges: { flexDirection: "row-reverse", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 6 },
  badgeInline: { alignSelf: "flex-end", marginTop: 6 },
  title: { fontFamily: "IBMPlexSansArabic_700Bold", fontSize: 14, textAlign: "right" },
  subtitle: { fontFamily: "IBMPlexSansArabic_600SemiBold", fontSize: 13, textAlign: "right", marginTop: 6 },
  body: { fontFamily: "IBMPlexSansArabic_400Regular", fontSize: 11, lineHeight: 18, textAlign: "right", marginTop: 3 },
  dhikr: { fontFamily: "Amiri_400Regular", fontSize: 16, lineHeight: 28, textAlign: "right" },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  itemRow: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 6, paddingVertical: 10, paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderRadius: 10 },
});
