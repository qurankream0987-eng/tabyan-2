import { useCallback, useState } from "react";
import { trpc } from "@/providers/trpc";
import GlassCard from "@/components/GlassCard";
import { AdminButton, AdminDrawer, ConfirmDialog } from "@/components/admin/AdminUi";
import PrimaryButton from "@/components/PrimaryButton";
import EmptyState from "@/components/EmptyState";
import Icon from "@/components/Icon";
import { useToast } from "@/hooks/useToast";
import { fmtDate } from "@/lib/format";
import { userFacingErrorMessage } from "@/lib/user-facing-error";
import { authStore } from "@/lib/auth";
import ReviewVideoPlayer from "@/components/admin/ReviewVideoPlayer";
import { DEMO_LEVELS, DEMO_PLACEMENT } from "@/lib/demo/admin-core";

const STAGE_AR: Record<string, string> = { primary: "ابتدائي", middle: "متوسط", high: "ثانوي" };

type PlacementLevel = { id: number; name: string; path: string; subjectKey?: string | null; subjectName?: string | null; subjectOrder?: number };
type LevelGroup = { key: string; title: string; levels: PlacementLevel[]; children?: LevelGroup[] };
type Requested = { levelId: number; path: string; pathName: string; levelName: string } | null | undefined;

const PLACEMENT_PATHS = [
  { path: "quran", title: "حفظ ومراجعة القرآن الكريم" },
  { path: "tajweed_correction", title: "تصحيح التلاوة" },
  { path: "tajweed", title: "دروس التجويد" },
  { path: "sharia", title: "الدروس الشرعية" },
] as const;

/** Each path is a main box; the Sharia lessons hold a box per subject (العقيدة، الفقه، السيرة…). */
function placementLevelGroups(levels: PlacementLevel[]): LevelGroup[] {
  return PLACEMENT_PATHS.map((group): LevelGroup => {
    const groupLevels = levels.filter((level) => level.path === group.path);
    if (group.path !== "sharia") return { key: group.path, title: group.title, levels: groupLevels };
    const subjects = new Map<string, LevelGroup & { order: number }>();
    for (const level of groupLevels) {
      const key = `sharia:${level.subjectKey ?? ""}`;
      const subject = subjects.get(key) ?? { key, title: level.subjectName ?? "مادة شرعية", levels: [], order: level.subjectOrder ?? 0 };
      subject.levels.push(level);
      subjects.set(key, subject);
    }
    return { key: group.path, title: group.title, levels: [], children: [...subjects.values()].sort((a, b) => a.order - b.order) };
  }).filter((group) => group.levels.length || group.children?.length);
}

/**
 * The placement levels of every path: a main box per path and, under the Sharia lessons, a box
 * per subject. The student's own choice opens by default and is tagged. A Quran or correction
 * level becomes the current level on approval; a tajweed or Sharia level is added to the courses.
 */
function PlacementLevelPicker({ levels, studentPath, requestedLevelId, value, onChange }: {
  levels: PlacementLevel[]; studentPath: string; requestedLevelId?: number | null; value: number | undefined; onChange: (id: number) => void;
}) {
  const groups = placementLevelGroups(levels);
  const requested = levels.find((level) => level.id === requestedLevelId);
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = { [requested?.path ?? studentPath]: true };
    if (requested?.path === "sharia") initial[`sharia:${requested.subjectKey ?? ""}`] = true;
    return initial;
  });
  const chosen = levels.find((level) => level.id === value);
  const contains = (group: LevelGroup, id: number | undefined | null): boolean =>
    id != null && (group.levels.some((level) => level.id === id) || !!group.children?.some((child) => contains(child, id)));
  const count = (group: LevelGroup): number => group.levels.length + (group.children ?? []).reduce((sum, child) => sum + count(child), 0);

  const renderGroup = (group: LevelGroup, nested: boolean) => {
    const expanded = !!open[group.key];
    const total = count(group);
    const meta = [
      !nested && group.key === studentPath ? "مسار الطالب" : null,
      contains(group, requestedLevelId) ? "فيه اختيار الطالب" : null,
      group.children ? `${group.children.length} مواد` : `${total} ${total === 1 ? "مستوى" : "مستويات"}`,
    ].filter(Boolean).join(" · ");
    return (
      <div key={group.key} className={`rounded-xl border ${contains(group, value) ? "border-burgundy dark:border-gold" : "border-border"} ${nested ? "bg-muted/30" : "bg-card"}`}>
        <button type="button" aria-expanded={expanded} onClick={() => setOpen((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-right">
          <span className="min-w-0">
            <span className={`block font-readex font-bold text-foreground ${nested ? "text-xs" : "text-sm"}`}>{group.title}</span>
            <span className="block font-readex text-[11px] text-muted-foreground">{meta}</span>
          </span>
          <Icon name="chevron-left" size={16} className={`shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-90" : "-rotate-90"}`} />
        </button>
        {expanded && (group.children ? (
          <div className="space-y-2 px-3 pb-3">{group.children.map((child) => renderGroup(child, true))}</div>
        ) : (
          <div className="grid gap-2 px-3 pb-3 sm:grid-cols-2" role="radiogroup">
            {group.levels.map((level) => {
              const active = value === level.id;
              return (
                <button key={level.id} type="button" role="radio" aria-checked={active} onClick={() => onChange(level.id)}
                  className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-right font-readex text-sm ${active ? "border-burgundy bg-burgundy text-white dark:border-gold dark:bg-gold dark:text-night" : "border-input bg-background text-foreground hover:bg-muted"}`}>
                  <span>{level.name}</span>
                  {level.id === requestedLevelId && (
                    <span className="shrink-0 rounded-full bg-gold/20 px-2 py-0.5 text-[10px] font-bold text-burgundy dark:text-gold">اختيار الطالب</span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-2">
      {groups.map((group) => renderGroup(group, false))}
      {chosen && !["quran", "tajweed_correction"].includes(chosen.path) ? (
        <p className="font-readex text-xs text-foreground">عند الاعتماد يُضاف هذا المستوى إلى مقررات الطالب، ويبقى مستواه في القرآن كما هو.</p>
      ) : chosen && chosen.path !== studentPath ? (
        <p className="font-readex text-xs font-bold text-destructive">عند الاعتماد يُنقل الطالب إلى مسار «{PLACEMENT_PATHS.find((group) => group.path === chosen.path)?.title}».</p>
      ) : null}
    </div>
  );
}

export default function AdminStudentsReview() {
  const { toast } = useToast();
  const utils = trpc.useUtils();
  const DEMO = authStore.isDemo;
  const placementList = trpc.admin.placementList.useQuery(undefined, { enabled: !DEMO });
  const [sel, setSel] = useState<{ id: string; name: string; videoUrl: string | null; pathType: "quran" | "tajweed_correction"; requested: Requested } | null>(null);
  const [notes, setNotes] = useState("");
  const [resultLevelId, setResultLevelId] = useState<number | undefined>();
  const [confirming, setConfirming] = useState<"approve" | "reject" | null>(null);
  const placementPath = sel?.pathType ?? "quran";
  const handleVideoError = useCallback(() => {
    toast("هذا الفيديو غير قابل للتشغيل — الملف غير مكتمل. اطلب من الطالب إعادة التسجيل.", "error");
  }, [toast]);
  // Every reviewable path's levels, so the admin can place the student in any of them.
  const levels = trpc.admin.placementLevelThresholds.useQuery({}, { enabled: !DEMO && !!sel });

  const placementRows: { userId: string; name: string; videoUrl: string | null; hoursAgo: number; pathType?: string | null; schoolStage?: string | null; schoolGrade?: string | null; wantsTuhfa?: boolean | null; createdAt?: string | Date | null; requested?: Requested }[] =
    DEMO ? DEMO_PLACEMENT : (placementList.data ?? []);
  const levelRows: PlacementLevel[] = DEMO
    ? DEMO_LEVELS.filter((level) => level.path !== "qiraat")
    : (levels.data ?? []);
  const loading = !DEMO && placementList.isLoading;
  const hasError = !DEMO && placementList.isError;

  const reviewPlacement = (approve: boolean) => {
    if (!sel) return;
    if (DEMO) {
      toast("وضع العرض التجريبي — هذا الإجراء يتطلب تشغيل الخادم", "info");
      setSel(null); setNotes(""); setResultLevelId(undefined);
      return;
    }
    placementReview.mutate({ studentId: sel.id, approve, resultLevelId, notes: approve ? notes || undefined : undefined });
  };

  const placementReview = trpc.admin.placementReview.useMutation({
    onSuccess: () => { toast("تمت المراجعة", "success"); setSel(null); setNotes(""); setResultLevelId(undefined); utils.admin.placementList.invalidate(); utils.admin.kpis.invalidate(); },
    onError: (e) => toast(userFacingErrorMessage(e, "تعذر تنفيذ المراجعة، حاول مرة أخرى."), "error"),
  });

  return (
    <div className="space-y-5 page-enter">
      {/* العنوان */}
      <h1 className="hero-greeting font-amiri text-2xl font-bold flex items-center gap-2">
        <Icon name="video" size={22} className="shrink-0" />
        مراجعة الطلاب
      </h1>

      {/* حالة الخطأ */}
      {hasError && (
        <div className="flex items-center gap-3 rounded-2xl bg-destructive/10 border border-destructive/20 px-5 py-4 font-readex text-sm text-destructive">
          <Icon name="alert-triangle" size={18} className="shrink-0" />
          <span>تعذّر تحميل البيانات. تحقق من الاتصال وأعد المحاولة.</span>
        </div>
      )}

      {/* المحتوى */}
      {!hasError && (
        loading ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton rounded-2xl h-28" />
            ))}
          </div>
        ) : !placementRows.length ? (
          <EmptyState title="لا طلبات معلقة" hint="كل اختبارات التلاوة مُراجعة" />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {placementRows.map((it) => (
              <GlassCard key={it.userId} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="font-readex font-bold text-foreground">{it.name}</p>
                    <p className="text-[11px] font-readex text-burgundy dark:text-gold font-bold">
                      {it.pathType === "tajweed_correction" ? "تصحيح التلاوة" : "القرآن الكريم"}
                      {it.schoolStage ? ` · ${STAGE_AR[it.schoolStage] ?? it.schoolStage}` : ""}
                      {it.schoolGrade ? ` — ${it.schoolGrade}` : ""}
                    </p>
                    {it.requested && (
                      <p className="text-[11px] font-readex font-bold text-foreground">
                        اختيار الطالب: {it.requested.pathName} — {it.requested.levelName}
                      </p>
                    )}
                    {typeof it.wantsTuhfa === "boolean" && (
                      <p className="text-[11px] font-readex font-bold text-foreground">
                        منظومة تحفة الأطفال: {it.wantsTuhfa ? "يريد حفظها" : "لا يريد حفظها"}
                      </p>
                    )}
                    <div className={`text-[11px] font-readex inline-flex items-center gap-1 ${it.hoursAgo >= 20 ? "text-destructive font-bold" : "text-muted-foreground"}`}>
                      <Icon name="timer" size={12} />
                      منذ {it.hoursAgo} ساعة
                      {it.hoursAgo >= 20 && <span className="font-bold"> — اقتربت مهلة 24س!</span>}
                    </div>
                    {it.createdAt && (
                      <p className="text-[11px] font-readex text-muted-foreground">تاريخ الإرسال: {fmtDate(it.createdAt)}</p>
                    )}
                  </div>
                  <PrimaryButton
                    className="text-xs px-3 py-2 shrink-0 inline-flex items-center gap-1.5"
                    onClick={() => {
                      setSel({
                        id: it.userId,
                        name: it.name,
                        videoUrl: it.videoUrl,
                        pathType: it.pathType === "tajweed_correction" ? "tajweed_correction" : "quran",
                        requested: it.requested,
                      });
                      setNotes("");
                      setResultLevelId(undefined);
                    }}
                  >
                    <Icon name="video" size={13} />
                    تشغيل ومراجعة
                  </PrimaryButton>
                </div>
              </GlassCard>
            ))}
          </div>
        )
      )}

      {/* نافذة المراجعة */}
      <AdminDrawer open={!!sel} onClose={() => { setSel(null); setNotes(""); setResultLevelId(undefined); }} size="lg" busy={placementReview.isPending}
        title={sel?.name ?? ""} subtitle="مراجعة اختبار تحديد المستوى"
        footer={<>
          <AdminButton variant="danger" icon="x" loading={placementReview.isPending && placementReview.variables?.approve === false} onClick={() => setConfirming("reject")}>رفض</AdminButton>
          <AdminButton icon="check" disabled={!resultLevelId} loading={placementReview.isPending && placementReview.variables?.approve === true} onClick={() => setConfirming("approve")}>قبول</AdminButton>
        </>}>
        {sel && (
          <div className="space-y-4">
            {sel.videoUrl ? (
              <ReviewVideoPlayer videoUrl={sel.videoUrl} title={`فيديو اختبار ${sel.name}`} playbackMode="placement" onError={handleVideoError} />
            ) : (
              <div className="flex items-center justify-center h-24 rounded-xl bg-muted/40 border border-border">
                <p className="font-readex text-sm text-muted-foreground">لا فيديو مرفق</p>
              </div>
            )}
            {sel.requested && (
              <p className="rounded-xl border border-gold/40 bg-gold/10 px-4 py-2.5 font-readex text-xs font-bold text-foreground">
                اختيار الطالب: {sel.requested.pathName} — {sel.requested.levelName}
              </p>
            )}
            <div className="space-y-1.5">
              <p className="font-readex text-xs font-bold">المستوى المُحدد (عند القبول) <span className="text-destructive">*</span></p>
              {!DEMO && levels.isLoading ? (
                <div className="skeleton rounded-xl h-24" />
              ) : (
                <PlacementLevelPicker key={sel.id} levels={levelRows} studentPath={placementPath}
                  requestedLevelId={sel.requested?.levelId} value={resultLevelId} onChange={setResultLevelId} />
              )}
            </div>
            <label className="block font-readex text-xs font-bold">ملاحظات للطالب
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={500}
                className="mt-1.5 w-full rounded-xl border border-input bg-background px-4 py-3 font-readex text-sm font-normal focus:outline-none focus:ring-2 focus:ring-gold resize-none" />
              <span className="mt-1 block text-[11px] font-normal text-muted-foreground">اختيارية — تظهر للطالب في إشعار النتيجة</span>
            </label>
          </div>
        )}
      </AdminDrawer>
      <ConfirmDialog open={confirming === "approve"} tone="primary" title="قبول الطالب؟" itemName={sel?.name} confirmLabel="قبول" loading={placementReview.isPending}
        impact={`سيُعتمد الطالب في مستوى «${levelRows.find((l) => l.id === resultLevelId)?.name ?? "—"}» ويصله إشعار بالنتيجة.`}
        onCancel={() => setConfirming(null)} onConfirm={() => { setConfirming(null); reviewPlacement(true); }} />
      <ConfirmDialog open={confirming === "reject"} title="رفض اختبار الطالب؟" itemName={sel?.name} confirmLabel="رفض" loading={placementReview.isPending}
        impact="سيُبلَّغ الطالب برفض الاختبار ويمكنه إعادة المحاولة وفق إعدادات المنصة."
        onCancel={() => setConfirming(null)} onConfirm={() => { setConfirming(null); reviewPlacement(false); }} />
    </div>
  );
}
