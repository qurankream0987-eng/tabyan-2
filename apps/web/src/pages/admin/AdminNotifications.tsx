import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import GlassCard from "@/components/GlassCard";
import { AdminErrorState, StickyFormFooter } from "@/components/admin/AdminUi";
import PrimaryButton from "@/components/PrimaryButton";
import EmptyState from "@/components/EmptyState";
import Icon from "@/components/Icon";
import { useToast } from "@/hooks/useToast";
import { userFacingErrorMessage } from "@/lib/user-facing-error";
import { fmtDateTime } from "@/lib/format";
import { authStore } from "@/lib/auth";
import { DEMO_LEVELS, DEMO_NOTIFICATIONS_LOG, DEMO_NOTIFICATIONS_RECURRING, DEMO_NOTIFICATION_TEMPLATES } from "@/lib/demo/admin-ops";

const AUDIENCES = [
  ["all_users", "كل المستخدمين"], ["all_students", "كل الطلاب"], ["all_teachers", "كل المعلمين"],
  ["specific_level", "مستوى محدد"], ["specific_users", "مستخدمون محددون"],
] as const;
const AUDIENCE_LABEL: Record<string, string> = { ...Object.fromEntries(AUDIENCES), specific_user: "مستخدم محدد" };
const TYPE_LABEL: Record<string, string> = {
  general: "عام", reminder: "تذكير", result: "نتيجة", activity: "نشاط", ayah_day: "آية اليوم",
  hadith_day: "حديث اليوم", ibn_qayyim: "درر ابن القيم", session: "حصة", fatwa: "فتوى", recording: "تسجيل",
};
const PATTERN_LABEL: Record<string, string> = {
  daily_morning: "يومياً 6 صباحاً", daily_noon: "يومياً 12 ظهراً", daily_evening: "يومياً 9 مساءً", weekly: "أسبوعياً 6 صباحاً",
};
type Picked = { id: string; fullName: string; role: string };

/** The local "YYYY-MM-DDTHH:mm" a datetime input expects, a few minutes from now. */
function inputNow(offsetMinutes = 10) {
  const date = new Date(Date.now() + offsetMinutes * 60_000 - new Date().getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

export default function AdminNotifications() {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const DEMO = authStore.isDemo;
  const blocked = () => toast("وضع العرض التجريبي — هذا الإجراء يتطلب تشغيل الخادم", "info");
  const [tab, setTab] = useState<"create" | "log" | "recurring">("create");
  const templates = trpc.admin.notificationsTemplates.useQuery(undefined, { enabled: !DEMO });
  const log = trpc.admin.notificationsLog.useQuery(undefined, { enabled: !DEMO });
  const recurring = trpc.admin.notificationsRecurring.useQuery(undefined, { enabled: !DEMO });
  const levels = trpc.admin.levelThresholds.useQuery(undefined, { enabled: !DEMO });
  const reach = trpc.admin.notificationPushReach.useQuery(undefined, { enabled: !DEMO });
  const templatesData = DEMO ? DEMO_NOTIFICATION_TEMPLATES : (templates.data ?? []);
  const logData = DEMO ? DEMO_NOTIFICATIONS_LOG : (log.data ?? []);
  const logLoading = !DEMO && log.isLoading;
  const recurringData = DEMO ? DEMO_NOTIFICATIONS_RECURRING : (recurring.data ?? []);
  const levelsData = DEMO ? DEMO_LEVELS : (levels.data ?? []);

  const [audience, setAudience] = useState<(typeof AUDIENCES)[number][0]>("all_users");
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [type, setType] = useState("general");
  const [isRecurring, setIsRecurring] = useState(false);
  const [pattern, setPattern] = useState<"daily_morning" | "daily_noon" | "daily_evening" | "weekly">("daily_morning");
  const [scheduled, setScheduled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(inputNow());

  const userSearch = trpc.admin.usersList.useQuery({ query: search.trim() }, { enabled: !DEMO && audience === "specific_users" && search.trim().length >= 2 });
  const togglePick = (user: Picked) => setPicked((current) => current.some((item) => item.id === user.id)
    ? current.filter((item) => item.id !== user.id)
    : [...current, user]);

  const refresh = () => { utils.admin.notificationsLog.invalidate(); utils.admin.notificationsRecurring.invalidate(); };
  const create = trpc.admin.notificationCreate.useMutation({
    onSuccess: (r) => {
      toast(r.scheduled ? `سيُرسل الإشعار في ${fmtDateTime(r.scheduledAt!)}` : `أُرسل الإشعار إلى ${r.sentCount} مستخدم`, "success");
      setTitle(""); setBody(""); setTarget(""); setPicked([]); setSearch(""); setScheduled(false);
      refresh();
    },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر تنفيذ الإشعار، حاول مرة أخرى."), "error"),
  });
  const toggleRecurring = trpc.admin.notificationToggleRecurring.useMutation({
    onSuccess: () => { toast("أُوقف الإشعار المتكرر", "success"); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر تحديث الإشعار المتكرر، حاول مرة أخرى."), "error"),
  });
  const cancelScheduled = trpc.admin.notificationCancelScheduled.useMutation({
    onSuccess: () => { toast("أُلغي الإشعار المجدول", "success"); refresh(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر إلغاء الإشعار، حاول مرة أخرى."), "error"),
  });

  const missingTarget = (audience === "specific_level" && !target) || (audience === "specific_users" && !picked.length);
  const send = () => {
    if (DEMO) return blocked();
    create.mutate({
      audienceType: audience,
      audienceTarget: audience === "specific_level" ? target : undefined,
      audienceUserIds: audience === "specific_users" ? picked.map((user) => user.id) : undefined,
      title: title.trim(), body: body.trim() || undefined, type: type as never,
      isRecurring, recurrencePattern: isRecurring ? pattern : undefined,
      scheduledAt: scheduled ? new Date(scheduledAt).toISOString() : undefined,
    });
  };

  return (
    <div className="space-y-4 page-enter">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="font-amiri text-2xl text-burgundy flex items-center gap-2"><Icon name="bell" size={24} />مركز الإشعارات</h1>
        <Link to="/admin/auto-notifications" className="inline-flex items-center gap-1.5 rounded-xl bg-burgundy/10 text-burgundy px-3 py-2 font-readex text-xs hover:bg-burgundy/15 transition">
          <Icon name="refresh" size={14} />الإشعارات التلقائية
        </Link>
      </div>
      <div className="flex gap-2">
        {([["create", "إنشاء"], ["log", "السجل"], ["recurring", "المتكررة"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 py-2 rounded-xl font-readex text-sm transition ${tab === k ? "bg-burgundy text-white" : "bg-burgundy/10 text-burgundy"}`}>{l}</button>
        ))}
      </div>

      {tab === "create" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <GlassCard className="p-5 space-y-3">
            <h2 className="font-amiri text-lg text-burgundy">إشعار جديد</h2>
            {!DEMO && reach.data && (
              <p className={`rounded-xl px-3 py-2 font-readex text-xs ${reach.data.pushConfigured ? "bg-burgundy/5 text-muted-foreground" : "bg-destructive/10 text-destructive font-bold"}`}>
                {reach.data.pushConfigured
                  ? `يصل الإشعار داخل التطبيق لكل المستهدفين، وكإشعار على الموبايل لمن فعّل الإشعارات (${reach.data.users} مستخدم حالياً).`
                  : "إشعارات الموبايل غير مفعّلة على الخادم بعد — يصل الإشعار داخل التطبيق فقط."}
              </p>
            )}
            <div>
              <label className="font-readex text-xs font-bold block mb-1">الجمهور</label>
              <div className="grid grid-cols-2 gap-2">
                {AUDIENCES.map(([k, l]) => (
                  <button key={k} onClick={() => { setAudience(k); setTarget(""); }} className={`py-2 rounded-xl text-xs font-readex transition ${audience === k ? "bg-burgundy text-white" : "bg-burgundy/10 text-burgundy"}`}>{l}</button>
                ))}
              </div>
            </div>
            {audience === "specific_level" && (
              <select value={target} onChange={(e) => setTarget(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3 py-2.5 font-readex text-sm">
                <option value="">اختر المستوى…</option>
                {levelsData.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            )}
            {audience === "specific_users" && (
              <div className="space-y-2">
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث بالاسم أو رقم الهاتف…"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2.5 font-readex text-sm" />
                {picked.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {picked.map((user) => (
                      <button key={user.id} type="button" onClick={() => togglePick(user)}
                        className="inline-flex items-center gap-1 rounded-full bg-burgundy text-white px-2.5 py-1 font-readex text-xs">
                        {user.fullName}<Icon name="x" size={11} />
                      </button>
                    ))}
                  </div>
                )}
                {search.trim().length >= 2 && (
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-border divide-y divide-border">
                    {userSearch.isLoading ? <div className="p-3 font-readex text-xs text-muted-foreground">جارٍ البحث…</div>
                      : !(userSearch.data ?? []).length ? <div className="p-3 font-readex text-xs text-muted-foreground">لا نتائج</div>
                      : (userSearch.data ?? []).filter((user) => user.role !== "admin").map((user) => {
                        const on = picked.some((item) => item.id === user.id);
                        return (
                          <button key={user.id} type="button" onClick={() => togglePick({ id: user.id, fullName: user.fullName, role: user.role })}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-right font-readex text-sm ${on ? "bg-burgundy/10" : "hover:bg-muted"}`}>
                            <span>{user.fullName} <span className="text-[11px] text-muted-foreground">· {user.role === "teacher" ? "معلم" : "طالب"}{user.phone ? ` · ${user.phone}` : ""}</span></span>
                            {on && <Icon name="check" size={14} />}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            )}
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="العنوان *" maxLength={200}
              className="w-full rounded-xl border border-input bg-background px-4 py-2.5 font-readex text-sm" />
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="النص…" maxLength={1000}
              className="w-full rounded-xl border border-input bg-background px-4 py-2.5 font-readex text-sm resize-none" />
            <select value={type} onChange={(e) => setType(e.target.value)}
              className="w-full rounded-xl border border-input bg-background px-3 py-2.5 font-readex text-sm">
              {Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <label className="flex items-center gap-2 font-readex text-sm">
              <input type="checkbox" checked={scheduled} onChange={(e) => { setScheduled(e.target.checked); if (e.target.checked) setScheduledAt(inputNow()); }} className="w-4 h-4 accent-burgundy" />
              جدولة الإرسال لوقت لاحق
            </label>
            {scheduled && (
              <input type="datetime-local" value={scheduledAt} min={inputNow(1)} onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full rounded-xl border border-input bg-background px-3 py-2.5 font-readex text-sm" />
            )}
            <label className="flex items-center gap-2 font-readex text-sm">
              <input type="checkbox" checked={isRecurring} onChange={(e) => setIsRecurring(e.target.checked)} className="w-4 h-4 accent-burgundy" />
              إشعار متكرر
            </label>
            {isRecurring && (
              <select value={pattern} onChange={(e) => setPattern(e.target.value as typeof pattern)}
                className="w-full rounded-xl border border-input bg-background px-3 py-2.5 font-readex text-sm">
                {Object.entries(PATTERN_LABEL).map(([k, l]) => <option key={k} value={k}>{l} (بتوقيت الكويت)</option>)}
              </select>
            )}
            <StickyFormFooter><PrimaryButton className="w-full" loading={create.isPending} disabled={title.trim().length < 3 || missingTarget}
              onClick={send}>
              {create.isPending ? "جارٍ الإرسال…" : scheduled ? "جدولة الإرسال" : "إرسال الآن"}
            </PrimaryButton></StickyFormFooter>
          </GlassCard>

          <GlassCard className="p-5">
            <h2 className="font-amiri text-lg text-burgundy mb-2">قوالب جاهزة</h2>
            <div className="space-y-2">
              {!DEMO && templates.isError ? <AdminErrorState onRetry={() => void templates.refetch()} /> : (templatesData).map((t) => (
                <button key={t.key} onClick={() => { setTitle(t.title); setBody(t.body); setType(t.type); }}
                  className="w-full text-right rounded-xl bg-burgundy/5 dark:bg-white/5 p-3 hover:bg-burgundy/10 transition">
                  <div className="font-readex text-sm font-bold">{t.title}</div>
                  <div className="font-readex text-xs text-muted-foreground line-clamp-1">{t.body}</div>
                </button>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {tab === "log" && (
        !DEMO && log.isError ? <AdminErrorState onRetry={() => void log.refetch()} /> : logLoading ? <div className="h-40 skeleton rounded-[1.5rem]" /> :
        !logData.length ? <EmptyState title="لا إشعارات مرسلة" /> : (
          <div className="space-y-2">
            {logData.map((n) => {
              const waiting = "dispatchedAt" in n && !n.dispatchedAt;
              return (
                <GlassCard key={n.id} className="p-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-readex text-sm font-bold">{n.title}</span>
                    <span className="text-[10px] font-readex bg-burgundy/10 text-burgundy px-2 py-0.5 rounded-full">{TYPE_LABEL[n.notificationType] ?? n.notificationType}</span>
                    <span className="text-[10px] font-readex bg-gold/15 text-gold-dark dark:text-gold px-2 py-0.5 rounded-full">{AUDIENCE_LABEL[n.audienceType] ?? n.audienceType}</span>
                    {waiting && <span className="text-[10px] font-readex bg-amber-500/15 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full">مجدول</span>}
                    {n.isRecurring && <span className="text-muted-foreground inline-flex"><Icon name="refresh" size={12} /></span>}
                  </div>
                  {n.body && <p className="font-readex text-xs text-muted-foreground mt-1 line-clamp-2">{n.body}</p>}
                  <div className="text-[11px] text-muted-foreground font-readex mt-1 flex flex-wrap items-center gap-x-2">
                    <span>
                      {waiting && "scheduledAt" in n && n.scheduledAt ? `يُرسل في ${fmtDateTime(n.scheduledAt)}` : fmtDateTime(n.sentAt)}
                      {" · "}بواسطة {n.adminName ?? "—"}
                      {"recipientsCount" in n && n.recipientsCount != null ? ` · وصل إلى ${n.recipientsCount} مستخدم` : ""}
                    </span>
                    {waiting && (
                      <button disabled={cancelScheduled.isPending} onClick={() => DEMO ? blocked() : cancelScheduled.mutate({ id: n.id })}
                        className="text-destructive hover:underline disabled:opacity-50">إلغاء الإرسال</button>
                    )}
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )
      )}

      {tab === "recurring" && (
        !DEMO && recurring.isError ? <AdminErrorState onRetry={() => void recurring.refetch()} /> : !DEMO && recurring.isLoading ? <div className="h-40 skeleton rounded-[1.5rem]" /> : !recurringData.length ? <EmptyState title="لا إشعارات متكررة" hint="أنشئ إشعاراً متكرراً من تبويب «إنشاء»" /> : (
          <div className="space-y-2">
            {recurringData.map((n) => (
              <GlassCard key={n.id} className="p-4 flex items-center gap-3">
                <div className="flex-1">
                  <div className="font-readex text-sm font-bold flex items-center gap-1.5">{n.title} <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1"><Icon name="refresh" size={11} />{PATTERN_LABEL[n.recurrencePattern ?? ""] ?? n.recurrencePattern}</span></div>
                  {n.body && <p className="font-readex text-xs text-muted-foreground line-clamp-1">{n.body}</p>}
                </div>
                <button disabled={toggleRecurring.isPending} aria-busy={toggleRecurring.isPending || undefined}
                  onClick={() => DEMO ? blocked() : toggleRecurring.mutate({ id: n.id, isRecurring: false })}
                  className="text-xs font-readex text-destructive hover:underline shrink-0 disabled:opacity-50 disabled:pointer-events-none">
                  {toggleRecurring.isPending ? "جارٍ الإيقاف…" : "إيقاف التكرار"}
                </button>
              </GlassCard>
            ))}
          </div>
        )
      )}
    </div>
  );
}
