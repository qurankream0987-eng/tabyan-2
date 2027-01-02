/**
 * RecitationResultSheet — نهاية الجلسة فوق المصحف دون مغادرة القارئ.
 *
 * يكتب الأخطاء المؤكدة وحدها، ومواضعها من نص المصحف. ما شكّ فيه المتعرّف يُذكر عدده فقط،
 * ولا نسبة دقة ولا ثناء: أخطاء الحرف والحركة قد تفوته، والورقة تقول ذلك.
 */
import type { ReactNode } from "react";
import Icon from "@/components/app/Icon";
import { toArabicNum, type SessionMode } from "@/lib/recitation-types";
import { SURAHS } from "@/lib/quran-data";
import type { SessionResult } from "@/lib/mushaf/useRecitationSession";
import type { SessionReport } from "@/lib/recitation-ai/sureMistakes";
import ReaderSheet from "./ReaderSheet";

interface Props {
  result: SessionResult;
  /** ما ثبت في الجلسة، إن كان تتبع تبيان AI فعّالاً. */
  report?: SessionReport | null;
  /** فتح صفحة الآية */
  onOpenAyah?: (verseKey: string) => void;
  /** عنوان وضع الجلسة الفعلي (تلاوة/حفظ/اختبار/متابعة) إن اختلف عن نوع الخادم */
  kindLabel?: string;
  /** رسالة أعلى الملخص (مثل حالة تسليم واجب التسميع للمعلم). */
  notice?: ReactNode;
  /** فتح سجل الجلسات والأخطاء */
  onOpenHistory?: () => void;
  onClose: () => void;
  onRepeat: () => void;
}

const MODE_LABEL: Record<SessionMode, string> = {
  general: "تلاوة",
  educational: "تسميع تعليمي",
};

function ayahLabel(verseKey: string) {
  const [surah, ayah] = verseKey.split(":").map(Number);
  return `${SURAHS[surah - 1]?.name ?? ""} ${toArabicNum(ayah)}`;
}

/** «كلمة واحدة»، «كلمتان»، «٥ كلمات»، «١٢ كلمة». */
function counted(n: number, one: string, two: string, few: string, many: string) {
  if (n === 1) return one;
  if (n === 2) return two;
  const tail = n % 100;
  return `${toArabicNum(n)} ${tail >= 3 && tail <= 10 ? few : many}`;
}

function surahsLabel(surahs: number[]) {
  const names = surahs.map((surah) => SURAHS[surah - 1]?.name ?? "");
  if (names.length > 3) return `${names[0]} و${counted(names.length - 1, "", "", "سور أخرى", "سورة أخرى")}`;
  return names.join(" و");
}

function Report({ report, onOpenAyah }: { report: SessionReport; onOpenAyah?: (verseKey: string) => void }) {
  const { words, ayahs, mistakes, unsure, peeks } = report;
  return (
    <section className="space-y-3" aria-label="تقرير الجلسة">
      <p className="font-readex text-sm text-center">
        {`سمعنا ${counted(words, "كلمة واحدة", "كلمتين", "كلمات", "كلمة")} من ${counted(ayahs, "آية واحدة", "آيتين", "آيات", "آية")}`}
        {peeks > 0 && `، مع ${counted(peeks, "تلميح واحد", "تلميحين", "تلميحات", "تلميحًا")}`}
      </p>
      {mistakes.length === 0 ? (
        <p className="tby-sheet-card px-4 py-4 font-readex text-sm font-bold text-center">لم نسجّل خطأ مؤكدًا</p>
      ) : (
        <div>
          <h3 className="font-readex text-sm font-bold mb-2" style={{ color: "var(--mushaf-primary)" }}>
            {counted(mistakes.length, "خطأ واحد مؤكد", "خطآن مؤكدان", "أخطاء مؤكدة", "خطأ مؤكدًا")}
          </h3>
          <ul className="space-y-2">
            {mistakes.map((mistake, i) => (
              <li key={`${mistake.verseKey}:${mistake.position}:${i}`}>
                <button
                  type="button"
                  onClick={() => onOpenAyah?.(mistake.verseKey)}
                  className="tby-sheet-card w-full min-h-14 px-4 py-2.5 flex items-center gap-3 text-right"
                >
                  <span className="font-amiri text-2xl font-bold shrink-0" dir="rtl">{mistake.text.replace(/[\u06D6-\u06DB]/g, "").trim()}</span>
                  <span className="flex-1 min-w-0 font-readex text-[13px] leading-relaxed">
                    {mistake.kind === "missing" ? "لم تُقرأ في موضعها" : "قُرئت مكانها كلمة أخرى"}
                    {mistake.corrected && "، ثم صحّحتها"}
                    <span className="tby-sheet-muted block text-[12px]">{ayahLabel(mistake.verseKey)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {unsure > 0 && (
        <p className="font-readex text-[13px] leading-relaxed text-center">
          {counted(unsure, "وموضع واحد لم نتأكد منه", "وموضعان لم نتأكد منهما", "مواضع لم نتأكد منها", "موضعًا لم نتأكد منه")}، فلم نكتبه خطأ.
        </p>
      )}
      <p className="tby-sheet-muted font-readex text-[12px] leading-relaxed text-center">
        قد يفوتنا خطأ في حرف أو حركة، فلا يغني هذا عن العرض على معلّم.
      </p>
    </section>
  );
}

export default function RecitationResultSheet({
  result, report, onOpenAyah, kindLabel, notice, onOpenHistory, onClose, onRepeat,
}: Props) {
  const { mode } = result;
  const surahName = mode === "general" && report?.surahs?.length ? surahsLabel(report.surahs) : result.surahName;

  return (
    <ReaderSheet
      title="انتهت الجلسة"
      subtitle={`${kindLabel ?? MODE_LABEL[mode]} · ${surahName}`}
      onClose={onClose}
      footer={(
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="tby-chip flex-1 h-12 rounded-2xl font-readex text-sm font-bold"
          >
            العودة للمصحف
          </button>
          <button
            type="button"
            onClick={onRepeat}
            className="tby-primary-action flex-1 h-12 rounded-2xl font-readex text-sm font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Icon name="refresh" size={14} />
            جلسة جديدة
          </button>
        </div>
      )}
    >
      {notice}
      {report && report.words > 0 && <Report report={report} onOpenAyah={onOpenAyah} />}

      {onOpenHistory && (
        <button
          type="button"
          onClick={onOpenHistory}
          className="mt-4 w-full h-11 rounded-xl font-readex text-sm font-bold inline-flex items-center justify-center gap-2"
          style={{ color: "var(--mushaf-primary)" }}
        >
          <Icon name="clock" size={15} />
          سجل الجلسات والأخطاء
        </button>
      )}
    </ReaderSheet>
  );
}
