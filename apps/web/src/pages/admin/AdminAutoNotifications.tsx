import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import GlassCard from "@/components/GlassCard";
import { AdminErrorState, AdminModal, ConfirmDialog, StickyFormFooter } from "@/components/admin/AdminUi";
import PrimaryButton from "@/components/PrimaryButton";
import EmptyState from "@/components/EmptyState";
import Icon from "@/components/Icon";
import { useToast } from "@/hooks/useToast";
import { userFacingErrorMessage } from "@/lib/user-facing-error";
import { fmtDateTime } from "@/lib/format";
import { authStore } from "@/lib/auth";
import {
  ADHKAR, SERIES_AUDIENCE_LABEL, SERIES_FREQUENCY_LABEL, SERIES_TYPE_LABEL, WEEKDAY_LABEL, dhikrCountLabel, kuwaitHourLabel, parseSeriesLines,
} from "@workspace/tabyan-domain/islamic-content";

type AdminUtils = ReturnType<typeof trpc.useUtils>["admin"];
type Fetched<K extends keyof AdminUtils> = AdminUtils[K] extends { fetch: (...args: never[]) => Promise<infer R> } ? R : never;
type SeriesRow = Fetched<"contentSeriesList">[number];
type OccasionRow = Fetched<"contentOccasionsList">["occasions"][number];
type ItemRow = Fetched<"contentSeriesItems">[number];

type SeriesSettings = {
  title: string;
  notificationType: "hadith_day" | "ayah_day" | "benefit";
  frequency: "daily" | "every_2_days" | "weekly";
  sendHour: number;
  weekday: number | null;
  audienceType: "all_users" | "all_students" | "all_teachers";
  onFinish: "repeat" | "stop";
};

const EMPTY_SETTINGS: SeriesSettings = {
  title: "", notificationType: "hadith_day", frequency: "daily", sendHour: 8, weekday: null, audienceType: "all_users", onFinish: "repeat",
};
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const DAILY_CONTENT_CAP = 3;
const PASTE_HINT = "الصق المحتوى — كل سطر رسالة، والمصدر بعد Tab أو |";
const inputClass = "w-full rounded-xl border border-input bg-background px-3 py-2.5 font-readex text-sm";

/** "الخميس 10 ديسمبر" for a Kuwait calendar day "YYYY-MM-DD". */
function fmtDay(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("ar-SA-u-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function seriesSchedule(series: Pick<SeriesRow, "frequency" | "weekday" | "sendHour">) {
  const weekday = series.frequency === "weekly" && series.weekday != null ? ` (${WEEKDAY_LABEL[series.weekday]})` : "";
  return `${SERIES_FREQUENCY_LABEL[series.frequency] ?? series.frequency}${weekday} · ${kuwaitHourLabel(series.sendHour)}`;
}

function Badge({ children, tone = "burgundy" }: { children: ReactNode; tone?: "burgundy" | "gold" | "green" | "muted" | "amber" }) {
  const cls = {
    burgundy: "bg-burgundy/10 text-burgundy",
    gold: "bg-gold/15 text-gold-dark dark:text-gold",
    green: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    muted: "bg-muted text-muted-foreground",
  }[tone];
  return <span className={`text-[10px] font-readex px-2 py-0.5 rounded-full ${cls}`}>{children}</span>;
}

function SeriesSettingsFields({ value, onChange }: { value: SeriesSettings; onChange: (next: SeriesSettings) => void }) {
  const set = <K extends keyof SeriesSettings>(key: K, v: SeriesSettings[K]) => onChange({ ...value, [key]: v });
  return (
    <div className="space-y-3">
      <div>
        <label className="font-readex text-xs font-bold block mb-1">العنوان *</label>
        <input value={value.title} onChange={(e) => set("title", e.target.value)} maxLength={120} placeholder="مثال: حديث اليوم" className={inputClass} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="font-readex text-xs font-bold block mb-1">النوع</label>
          <select value={value.notificationType} onChange={(e) => set("notificationType", e.target.value as SeriesSettings["notificationType"])} className={inputClass}>
            {Object.entries(SERIES_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="font-readex text-xs font-bold block mb-1">الجمهور</label>
          <select value={value.audienceType} onChange={(e) => set("audienceType", e.target.value as SeriesSettings["audienceType"])} className={inputClass}>
            {Object.entries(SERIES_AUDIENCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="font-readex text-xs font-bold block mb-1">التكرار</label>
          <select value={value.frequency}
            onChange={(e) => {
              const frequency = e.target.value as SeriesSettings["frequency"];
              onChange({ ...value, frequency, weekday: frequency === "weekly" ? (value.weekday ?? 5) : null });
            }}
            className={inputClass}>
            {Object.entries(SERIES_FREQUENCY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="font-readex text-xs font-bold block mb-1">الساعة (بتوقيت الكويت)</label>
          <select value={value.sendHour} onChange={(e) => set("sendHour", Number(e.target.value))} className={inputClass}>
            {HOURS.map((hour) => <option key={hour} value={hour}>{kuwaitHourLabel(hour)}</option>)}
          </select>
        </div>
        {value.frequency === "weekly" && (
          <div>
            <label className="font-readex text-xs font-bold block mb-1">يوم الإرسال</label>
            <select value={value.weekday ?? 5} onChange={(e) => set("weekday", Number(e.target.value))} className={inputClass}>
              {WEEKDAY_LABEL.map((label, index) => <option key={index} value={index}>{label}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="font-readex text-xs font-bold block mb-1">عند انتهاء الرسائل</label>
          <select value={value.onFinish} onChange={(e) => set("onFinish", e.target.value as SeriesSettings["onFinish"])} className={inputClass}>
            <option value="repeat">تبدأ من الأول</option>
            <option value="stop">تتوقف السلسلة</option>
          </select>
        </div>
      </div>
    </div>
  );
}

function PastePreview({ text }: { text: string }) {
  const lines = useMemo(() => parseSeriesLines(text), [text]);
  if (!text.trim()) return null;
  return (
    <div className="rounded-xl bg-burgundy/5 dark:bg-white/5 p-3 space-y-1.5">
      <div className="font-readex text-xs font-bold text-burgundy">{lines.length ? `${lines.length} رسالة جاهزة` : "لا توجد رسائل صالحة (3 أحرف على الأقل لكل سطر)"}</div>
      {lines.slice(0, 5).map((line, index) => (
        <div key={index} className="font-readex text-xs">
          <span className="text-muted-foreground">{index + 1}. </span>{line.text}
          {line.source && <span className="text-muted-foreground"> — {line.source}</span>}
        </div>
      ))}
      {lines.length > 5 && <div className="font-readex text-[11px] text-muted-foreground">و{lines.length - 5} رسالة أخرى…</div>}
    </div>
  );
}

export default function AdminAutoNotifications() {
  const [tab, setTab] = useState<"series" | "occasions" | "adhkar">("series");
  return (
    <div className="space-y-4 page-enter">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="font-amiri text-2xl text-burgundy flex items-center gap-2"><Icon name="refresh" size={24} />الإشعارات التلقائية</h1>
        <Link to="/admin/notifications" className="inline-flex items-center gap-1.5 rounded-xl bg-burgundy/10 text-burgundy px-3 py-2 font-readex text-xs hover:bg-burgundy/15 transition">
          <Icon name="bell" size={14} />مركز الإشعارات
        </Link>
      </div>
      <p className="rounded-xl px-3 py-2 font-readex text-xs bg-burgundy/5 text-muted-foreground">
        كل المواعيد بتوقيت الكويت. لا يصل للمستخدم أكثر من {DAILY_CONTENT_CAP} إشعارات محتوى في اليوم الواحد.
      </p>
      <div className="flex gap-2">
        {([["series", "سلاسل المحتوى"], ["occasions", "المناسبات الإسلامية"], ["adhkar", "أذكار الصباح والمساء"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 py-2 rounded-xl font-readex text-sm transition ${tab === k ? "bg-burgundy text-white" : "bg-burgundy/10 text-burgundy"}`}>{l}</button>
        ))}
      </div>
      {tab === "series" && <SeriesTab />}
      {tab === "occasions" && <OccasionsTab />}
      {tab === "adhkar" && <AdhkarTab />}
    </div>
  );
}

/* ───────────────────────── series ───────────────────────── */

function SeriesTab() {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const DEMO = authStore.isDemo;
  const blocked = () => toast("وضع العرض التجريبي — هذا الإجراء يتطلب تشغيل الخادم", "info");
  const list = trpc.admin.contentSeriesList.useQuery(undefined, { enabled: !DEMO });
  const presets = trpc.admin.contentSeriesPresets.useQuery(undefined, { enabled: !DEMO });
  const listData: SeriesRow[] = DEMO ? [] : (list.data ?? []);
  const refresh = () => utils.admin.contentSeriesList.invalidate();

  const [creating, setCreating] = useState(false);
  const [newSettings, setNewSettings] = useState<SeriesSettings>(EMPTY_SETTINGS);
  const [newText, setNewText] = useState("");
  const [editing, setEditing] = useState<{ id: string; settings: SeriesSettings } | null>(null);
  const [deleting, setDeleting] = useState<SeriesRow | null>(null);
  const [sending, setSending] = useState<SeriesRow | null>(null);
  const [itemsOf, setItemsOf] = useState<SeriesRow | null>(null);

  const fromPreset = trpc.admin.contentSeriesCreateFromPreset.useMutation({
    onSuccess: () => { toast("أُنشئت السلسلة موقوفة — راجع نصوصها قبل التفعيل", "success"); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر إنشاء السلسلة، حاول مرة أخرى."), "error"),
  });
  const create = trpc.admin.contentSeriesCreate.useMutation({
    onSuccess: () => {
      toast("أُنشئت السلسلة موقوفة — فعّلها بعد المراجعة", "success");
      setCreating(false); setNewSettings(EMPTY_SETTINGS); setNewText("");
      refresh();
    },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر إنشاء السلسلة، حاول مرة أخرى."), "error"),
  });
  const update = trpc.admin.contentSeriesUpdate.useMutation({
    onSuccess: () => { toast("حُفظت السلسلة", "success"); setEditing(null); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر تحديث السلسلة، حاول مرة أخرى."), "error"),
  });
  const remove = trpc.admin.contentSeriesDelete.useMutation({
    onSuccess: () => { toast("حُذفت السلسلة", "success"); setDeleting(null); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر حذف السلسلة، حاول مرة أخرى."), "error"),
  });
  const sendNext = trpc.admin.contentSeriesSendNext.useMutation({
    onSuccess: (r) => { toast(`أُرسلت الرسالة إلى ${r.sentCount} مستخدم`, "success"); setSending(null); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر إرسال الرسالة، حاول مرة أخرى."), "error"),
  });

  const newLines = useMemo(() => parseSeriesLines(newText), [newText]);
  const submitCreate = () => {
    if (DEMO) return blocked();
    create.mutate({
      ...newSettings, title: newSettings.title.trim(),
      weekday: newSettings.frequency === "weekly" ? (newSettings.weekday ?? 5) : null,
      items: newLines,
    });
  };
  const toEdit = (s: SeriesRow) => setEditing({
    id: s.id,
    settings: { title: s.title, notificationType: s.notificationType, frequency: s.frequency, sendHour: s.sendHour, weekday: s.weekday, audienceType: s.audienceType, onFinish: s.onFinish },
  });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-amiri text-lg text-burgundy">سلسلة جديدة</h2>
            {!creating && <button onClick={() => setCreating(true)} className="inline-flex items-center gap-1 text-xs font-readex text-burgundy hover:underline"><Icon name="plus" size={14} />سلسلة جديدة</button>}
          </div>
          {!creating ? (
            <p className="font-readex text-xs text-muted-foreground">سلسلة رسائل تُرسل بالترتيب على موعد ثابت (مثل «حديث اليوم»). الصق المحتوى من ملف أو جدول — كل سطر رسالة.</p>
          ) : (
            <>
              <SeriesSettingsFields value={newSettings} onChange={setNewSettings} />
              <div>
                <label className="font-readex text-xs font-bold block mb-1">{PASTE_HINT}</label>
                <textarea value={newText} onChange={(e) => setNewText(e.target.value)} rows={10} placeholder={"إنما الأعمال بالنيات | متفق عليه\nالدين النصيحة | رواه مسلم"}
                  className="w-full rounded-xl border border-input bg-background px-4 py-2.5 font-readex text-sm resize-y" />
              </div>
              <PastePreview text={newText} />
              <p className="font-readex text-[11px] text-muted-foreground">تُنشأ السلسلة موقوفة؛ فعّلها بعد مراجعة الرسائل.</p>
              <StickyFormFooter>
                <button onClick={() => { setCreating(false); setNewSettings(EMPTY_SETTINGS); setNewText(""); }} className="text-xs font-readex text-muted-foreground hover:underline px-2">إلغاء</button>
                <PrimaryButton loading={create.isPending} disabled={newSettings.title.trim().length < 2 || newLines.length > 1000} onClick={submitCreate}>
                  {create.isPending ? "جارٍ الإنشاء…" : `إنشاء السلسلة${newLines.length ? ` (${newLines.length} رسالة)` : ""}`}
                </PrimaryButton>
              </StickyFormFooter>
            </>
          )}
        </GlassCard>

        <GlassCard className="p-5">
          <h2 className="font-amiri text-lg text-burgundy mb-1">إنشاء من قالب جاهز</h2>
          <p className="font-readex text-[11px] text-muted-foreground mb-2">
            تُنشأ سلاسل القوالب موقوفة، ويجب أن يراجع شيخ نصوصها قبل التفعيل.
          </p>
          <div className="space-y-2">
            {!DEMO && presets.isError ? <AdminErrorState onRetry={() => void presets.refetch()} />
              : !DEMO && presets.isLoading ? <div className="h-24 skeleton rounded-xl" />
              : !(presets.data ?? []).length ? <p className="font-readex text-xs text-muted-foreground">لا توجد قوالب</p>
              : (presets.data ?? []).map((p) => (
                <button key={p.key} disabled={fromPreset.isPending} onClick={() => DEMO ? blocked() : fromPreset.mutate({ key: p.key })}
                  className="w-full text-right rounded-xl bg-burgundy/5 dark:bg-white/5 p-3 hover:bg-burgundy/10 transition disabled:opacity-50">
                  <div className="font-readex text-sm font-bold flex items-center gap-2">{p.title}<Badge tone="muted">{p.itemsCount} رسالة</Badge></div>
                  <div className="font-readex text-xs text-muted-foreground line-clamp-2">{p.description}</div>
                </button>
              ))}
          </div>
        </GlassCard>
      </div>

      {!DEMO && list.isError ? <AdminErrorState onRetry={() => void list.refetch()} /> : !DEMO && list.isLoading ? <div className="h-40 skeleton rounded-[1.5rem]" /> :
        !listData.length ? <EmptyState title="لا توجد سلاسل محتوى" hint="أنشئ سلسلة جديدة أو ابدأ من قالب جاهز" /> : (
          <div className="space-y-2">
            {listData.map((s) => (
              <GlassCard key={s.id} className="p-4 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-readex text-sm font-bold">{s.title}</span>
                  <Badge>{SERIES_TYPE_LABEL[s.notificationType] ?? s.notificationType}</Badge>
                  <Badge tone="gold">{SERIES_AUDIENCE_LABEL[s.audienceType] ?? s.audienceType}</Badge>
                  {s.isActive ? <Badge tone="green">مفعّلة</Badge> : <Badge tone="amber">موقوفة</Badge>}
                </div>
                <div className="text-[11px] text-muted-foreground font-readex flex flex-wrap gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1"><Icon name="clock" size={12} />{seriesSchedule(s)}</span>
                  <span>{s.itemsCount} رسالة</span>
                  {s.nextItemNumber != null && <span>الرسالة القادمة رقم {s.nextItemNumber}</span>}
                  <span>{s.nextSendAt ? `الإرسال القادم ${fmtDateTime(s.nextSendAt)}` : "لا إرسال قادم"}</span>
                  <span>أُرسلت {s.sentCount} مرة</span>
                  <span>{s.onFinish === "repeat" ? "تعيد من الأول عند الانتهاء" : "تتوقف عند الانتهاء"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-readex">
                  <button disabled={update.isPending} onClick={() => DEMO ? blocked() : update.mutate({ id: s.id, isActive: !s.isActive })}
                    className={`hover:underline disabled:opacity-50 ${s.isActive ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                    {s.isActive ? "إيقاف" : "تفعيل"}
                  </button>
                  <button onClick={() => setItemsOf(s)} className="text-burgundy hover:underline">الرسائل ({s.itemsCount})</button>
                  <button disabled={!s.itemsCount} onClick={() => DEMO ? blocked() : setSending(s)} className="text-burgundy hover:underline disabled:opacity-50">أرسل التالية الآن</button>
                  <button onClick={() => toEdit(s)} className="text-burgundy hover:underline">تعديل الإعدادات</button>
                  <button onClick={() => DEMO ? blocked() : setDeleting(s)} className="text-destructive hover:underline">حذف</button>
                </div>
              </GlassCard>
            ))}
          </div>
        )}

      <AdminModal open={!!editing} onClose={() => setEditing(null)} busy={update.isPending} title="إعدادات السلسلة"
        footer={(close) => <>
          <button onClick={close} className="text-xs font-readex text-muted-foreground hover:underline px-2">إلغاء</button>
          <PrimaryButton loading={update.isPending} disabled={!editing || editing.settings.title.trim().length < 2}
            onClick={() => {
              if (!editing) return;
              if (DEMO) return blocked();
              update.mutate({ id: editing.id, ...editing.settings, title: editing.settings.title.trim() });
            }}>
            {update.isPending ? "جارٍ الحفظ…" : "حفظ"}
          </PrimaryButton>
        </>}>
        {editing && <SeriesSettingsFields value={editing.settings} onChange={(settings) => setEditing({ ...editing, settings })} />}
      </AdminModal>

      <ConfirmDialog open={!!deleting} title="حذف السلسلة" itemName={deleting?.title} confirmLabel="حذف"
        impact={`ستُحذف السلسلة وكل رسائلها (${deleting?.itemsCount ?? 0} رسالة) نهائياً.`}
        loading={remove.isPending} onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate({ id: deleting.id })} />

      <ConfirmDialog open={!!sending} tone="primary" title="إرسال الرسالة التالية الآن" itemName={sending?.title} confirmLabel="أرسل الآن"
        impact={sending ? `ستُرسل الرسالة رقم ${sending.nextItemNumber ?? 1} الآن إلى ${SERIES_AUDIENCE_LABEL[sending.audienceType] ?? sending.audienceType}، ثم تكمل السلسلة من الرسالة التي بعدها.` : null}
        loading={sendNext.isPending} onCancel={() => setSending(null)}
        onConfirm={() => sending && sendNext.mutate({ id: sending.id })} />

      {itemsOf && <SeriesItemsModal series={listData.find((s) => s.id === itemsOf.id) ?? itemsOf} onClose={() => setItemsOf(null)} />}
    </div>
  );
}

function SeriesItemsModal({ series, onClose }: { series: SeriesRow; onClose: () => void }) {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const DEMO = authStore.isDemo;
  const blocked = () => toast("وضع العرض التجريبي — هذا الإجراء يتطلب تشغيل الخادم", "info");
  const items = trpc.admin.contentSeriesItems.useQuery({ seriesId: series.id }, { enabled: !DEMO });
  const itemsData: ItemRow[] = DEMO ? [] : (items.data ?? []);
  const refresh = () => { utils.admin.contentSeriesItems.invalidate({ seriesId: series.id }); utils.admin.contentSeriesList.invalidate(); };

  const [editing, setEditing] = useState<{ id: string; text: string; source: string } | null>(null);
  const [deleting, setDeleting] = useState<ItemRow | null>(null);
  const [pasted, setPasted] = useState("");
  const pastedLines = useMemo(() => parseSeriesLines(pasted), [pasted]);

  const add = trpc.admin.contentSeriesAddItems.useMutation({
    onSuccess: (r) => { toast(`أُضيفت ${r.added} رسالة`, "success"); setPasted(""); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر إضافة الرسائل، حاول مرة أخرى."), "error"),
  });
  const updateItem = trpc.admin.contentSeriesUpdateItem.useMutation({
    onSuccess: () => { toast("حُفظت الرسالة", "success"); setEditing(null); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر حفظ الرسالة، حاول مرة أخرى."), "error"),
  });
  const deleteItem = trpc.admin.contentSeriesDeleteItem.useMutation({
    onSuccess: () => { toast("حُذفت الرسالة", "success"); setDeleting(null); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر حذف الرسالة، حاول مرة أخرى."), "error"),
  });

  return (
    <>
      <AdminModal open onClose={onClose} size="lg" title={`رسائل «${series.title}»`}
        subtitle={`${itemsData.length} رسالة${series.nextItemNumber != null ? ` · القادمة رقم ${series.nextItemNumber}` : ""}`}>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="font-readex text-xs font-bold block">إضافة رسائل — {PASTE_HINT}</label>
            <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={4}
              className="w-full rounded-xl border border-input bg-background px-4 py-2.5 font-readex text-sm resize-y" />
            <PastePreview text={pasted} />
            {pastedLines.length > 0 && (
              <div className="flex justify-end">
                <PrimaryButton loading={add.isPending} disabled={pastedLines.length > 1000}
                  onClick={() => DEMO ? blocked() : add.mutate({ seriesId: series.id, items: pastedLines })}>
                  {add.isPending ? "جارٍ الإضافة…" : `إضافة ${pastedLines.length} رسالة إلى آخر السلسلة`}
                </PrimaryButton>
              </div>
            )}
          </div>

          {!DEMO && items.isError ? <AdminErrorState onRetry={() => void items.refetch()} /> : !DEMO && items.isLoading ? <div className="h-40 skeleton rounded-[1.5rem]" /> :
            !itemsData.length ? <EmptyState title="لا رسائل في هذه السلسلة" hint="الصق الرسائل في الخانة أعلاه" /> : (
              <ol className="space-y-2">
                {itemsData.map((item, index) => {
                  const isNext = series.nextItemNumber === index + 1;
                  const edit = editing?.id === item.id ? editing : null;
                  return (
                    <li key={item.id} className={`rounded-xl p-3 ${isNext ? "bg-gold/15 ring-1 ring-gold/50" : "bg-burgundy/5 dark:bg-white/5"}`}>
                      <div className="flex items-start gap-2">
                        <span className="font-readex text-xs font-bold text-burgundy shrink-0 w-7">{index + 1}.</span>
                        <div className="flex-1 min-w-0 space-y-1">
                          {edit ? (
                            <>
                              <textarea value={edit.text} onChange={(e) => setEditing({ ...edit, text: e.target.value })} rows={3} maxLength={800}
                                className="w-full rounded-xl border border-input bg-background px-3 py-2 font-readex text-sm resize-y" />
                              <input value={edit.source} onChange={(e) => setEditing({ ...edit, source: e.target.value })} maxLength={200} placeholder="المصدر (اختياري)"
                                className={inputClass} />
                              <div className="flex items-center gap-3 text-xs font-readex">
                                <button disabled={updateItem.isPending || edit.text.trim().length < 3}
                                  onClick={() => DEMO ? blocked() : updateItem.mutate({ id: edit.id, text: edit.text.trim(), source: edit.source.trim() || null })}
                                  className="text-burgundy font-bold hover:underline disabled:opacity-50">{updateItem.isPending ? "جارٍ الحفظ…" : "حفظ"}</button>
                                <button onClick={() => setEditing(null)} className="text-muted-foreground hover:underline">إلغاء</button>
                              </div>
                            </>
                          ) : (
                            <>
                              <p className="font-readex text-sm whitespace-pre-line">{item.text}</p>
                              {item.source && <p className="font-readex text-[11px] text-muted-foreground">{item.source}</p>}
                              <div className="flex items-center gap-3 text-xs font-readex">
                                {isNext && <Badge tone="gold">الرسالة القادمة</Badge>}
                                <button onClick={() => setEditing({ id: item.id, text: item.text, source: item.source ?? "" })} className="text-burgundy hover:underline">تعديل</button>
                                <button onClick={() => DEMO ? blocked() : setDeleting(item)} className="text-destructive hover:underline">حذف</button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
        </div>
      </AdminModal>
      <ConfirmDialog open={!!deleting} title="حذف الرسالة" itemName={deleting ? deleting.text.slice(0, 60) + (deleting.text.length > 60 ? "…" : "") : undefined}
        confirmLabel="حذف" impact="ستُحذف هذه الرسالة من السلسلة نهائياً." loading={deleteItem.isPending}
        onCancel={() => setDeleting(null)} onConfirm={() => deleting && deleteItem.mutate({ id: deleting.id })} />
    </>
  );
}

/* ───────────────────────── occasions ───────────────────────── */

type OccasionDraft = { key: string; label: string; title: string; body: string; sendHour: number; overrideDate: string; defaultTitle: string; defaultBody: string };

function OccasionsTab() {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const DEMO = authStore.isDemo;
  const blocked = () => toast("وضع العرض التجريبي — هذا الإجراء يتطلب تشغيل الخادم", "info");
  const list = trpc.admin.contentOccasionsList.useQuery(undefined, { enabled: !DEMO });
  const occasions: OccasionRow[] = DEMO ? [] : (list.data?.occasions ?? []);
  const [draft, setDraft] = useState<OccasionDraft | null>(null);

  const update = trpc.admin.contentOccasionUpdate.useMutation({
    onSuccess: () => { toast("حُفظت المناسبة", "success"); setDraft(null); utils.admin.contentOccasionsList.invalidate(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر حفظ المناسبة، حاول مرة أخرى."), "error"),
  });

  const openEdit = (o: OccasionRow) => setDraft({
    key: o.key, label: o.label, title: o.title, body: o.body, sendHour: o.sendHour, overrideDate: o.overrideDate ?? "",
    defaultTitle: o.defaultTitle, defaultBody: o.defaultBody,
  });
  const save = () => {
    if (!draft) return;
    if (DEMO) return blocked();
    update.mutate({ key: draft.key, title: draft.title.trim(), body: draft.body.trim(), sendHour: draft.sendHour, overrideDate: draft.overrideDate || null });
  };

  if (!DEMO && list.isError) return <AdminErrorState onRetry={() => void list.refetch()} />;
  if (!DEMO && list.isLoading) return <div className="h-40 skeleton rounded-[1.5rem]" />;

  return (
    <div className="space-y-3">
      {list.data && (
        <GlassCard className="p-4 flex items-center gap-3">
          <Icon name="calendar" size={20} className="text-burgundy" />
          <div className="font-readex text-sm">
            <span className="font-bold">اليوم: </span>{fmtDay(list.data.today.date)}
            <span className="text-muted-foreground"> · {list.data.today.hijri}</span>
          </div>
        </GlassCard>
      )}
      <p className="font-readex text-[11px] text-muted-foreground">تُحسب مواعيد المناسبات بالتقويم الهجري. إذا تغيّر الموعد برؤية الهلال، عدّل تاريخ هذه السنة من «تعديل».</p>
      {!occasions.length ? <EmptyState title="لا توجد مناسبات" /> : (
        <div className="space-y-2">
          {occasions.map((o) => (
            <GlassCard key={o.key} className="p-4 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-readex text-sm font-bold">{o.label}</span>
                <Badge tone="muted">{o.when}</Badge>
                {o.isActive ? <Badge tone="green">مفعّلة</Badge> : <Badge tone="amber">موقوفة</Badge>}
                {o.overrideDate && <Badge tone="gold">موعد معدّل لهذه السنة</Badge>}
              </div>
              <div className="font-readex text-sm">{o.title}</div>
              <p className="font-readex text-xs text-muted-foreground line-clamp-2">{o.body}</p>
              <div className="text-[11px] text-muted-foreground font-readex flex flex-wrap gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1"><Icon name="clock" size={12} />{kuwaitHourLabel(o.sendHour)}</span>
                <span>القادمة: {o.nextDate ? `${fmtDay(o.nextDate)}${o.nextHijri ? ` (${o.nextHijri})` : ""}` : "—"}</span>
                <span>آخر إرسال: {o.lastSentOn ? fmtDay(o.lastSentOn) : "لم تُرسل بعد"}</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-readex">
                <button disabled={update.isPending} onClick={() => DEMO ? blocked() : update.mutate({ key: o.key, isActive: !o.isActive })}
                  className={`hover:underline disabled:opacity-50 ${o.isActive ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                  {o.isActive ? "إيقاف" : "تفعيل"}
                </button>
                <button onClick={() => openEdit(o)} className="text-burgundy hover:underline">تعديل</button>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      <AdminModal open={!!draft} onClose={() => setDraft(null)} busy={update.isPending} title={draft ? `تعديل «${draft.label}»` : ""}
        footer={(close) => <>
          <button onClick={close} className="text-xs font-readex text-muted-foreground hover:underline px-2">إلغاء</button>
          <PrimaryButton loading={update.isPending} disabled={!draft || draft.title.trim().length < 2 || draft.body.trim().length < 3} onClick={save}>
            {update.isPending ? "جارٍ الحفظ…" : "حفظ"}
          </PrimaryButton>
        </>}>
        {draft && (
          <div className="space-y-3">
            <div>
              <label className="font-readex text-xs font-bold block mb-1">العنوان *</label>
              <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={200} className={inputClass} />
            </div>
            <div>
              <label className="font-readex text-xs font-bold block mb-1">النص *</label>
              <textarea value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={4} maxLength={1000}
                className="w-full rounded-xl border border-input bg-background px-4 py-2.5 font-readex text-sm resize-y" />
            </div>
            {(draft.title !== draft.defaultTitle || draft.body !== draft.defaultBody) && (
              <button onClick={() => setDraft({ ...draft, title: draft.defaultTitle, body: draft.defaultBody })}
                className="inline-flex items-center gap-1 text-xs font-readex text-burgundy hover:underline">
                <Icon name="refresh" size={12} />استرجاع النص الافتراضي
              </button>
            )}
            <div>
              <label className="font-readex text-xs font-bold block mb-1">ساعة الإرسال (بتوقيت الكويت)</label>
              <select value={draft.sendHour} onChange={(e) => setDraft({ ...draft, sendHour: Number(e.target.value) })} className={inputClass}>
                {HOURS.map((hour) => <option key={hour} value={hour}>{kuwaitHourLabel(hour)}</option>)}
              </select>
            </div>
            <div>
              <label className="font-readex text-xs font-bold block mb-1">تقديم/تأخير الموعد لهذه السنة (رؤية الهلال)</label>
              <div className="flex items-center gap-2">
                <input type="date" value={draft.overrideDate} min={list.data?.today.date} onChange={(e) => setDraft({ ...draft, overrideDate: e.target.value })}
                  className={inputClass} />
                {draft.overrideDate && (
                  <button onClick={() => setDraft({ ...draft, overrideDate: "" })} className="text-xs font-readex text-destructive hover:underline shrink-0">مسح</button>
                )}
              </div>
              <p className="font-readex text-[11px] text-muted-foreground mt-1">اتركه فارغاً ليتبع الموعد التقويم الهجري.</p>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  );
}

/* ───────────────────────── adhkar ───────────────────────── */

function AdhkarTab() {
  return (
    <div className="space-y-3">
      <GlassCard className="p-5 space-y-2">
        <h2 className="font-amiri text-lg text-burgundy flex items-center gap-2"><Icon name="info" size={18} />كيف تعمل تذكيرات الأذكار؟</h2>
        <p className="font-readex text-sm leading-relaxed">
          تُجدول تذكيرات أذكار الصباح والمساء على هاتف كل طالب مباشرةً — بعد صلاة الفجر وبعد صلاة العصر حسب مواقيت الصلاة في مدينته — ولا تُرسل من الخادم.
        </p>
        <p className="font-readex text-xs text-muted-foreground">يستطيع الطالب إيقافها من إعدادات الإشعارات في التطبيق. لا يلزم أي إعداد من لوحة الإشراف.</p>
      </GlassCard>
      <GlassCard className="p-5">
        <h2 className="font-amiri text-lg text-burgundy mb-2">الأذكار المعروضة في التطبيق ({ADHKAR.length})</h2>
        <ol className="space-y-2">
          {ADHKAR.map((dhikr, index) => (
            <li key={dhikr.id} className="rounded-xl bg-burgundy/5 dark:bg-white/5 p-3">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span className="font-readex text-xs font-bold text-burgundy">{index + 1}.</span>
                <Badge tone="gold">{dhikrCountLabel(dhikr.count)}</Badge>
                {dhikr.only === "morning" && <Badge tone="muted">الصباح فقط</Badge>}
                {dhikr.only === "evening" && <Badge tone="muted">المساء فقط</Badge>}
              </div>
              <p className="font-readex text-sm leading-relaxed">{dhikr.text}</p>
              <p className="font-readex text-[11px] text-muted-foreground mt-0.5">{dhikr.source}</p>
            </li>
          ))}
        </ol>
      </GlassCard>
    </div>
  );
}
