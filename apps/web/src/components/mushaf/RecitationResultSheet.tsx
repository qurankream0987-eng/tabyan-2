/**
 * RecitationResultSheet — ملخص الجلسة (Part 46) فوق المصحف دون مغادرة القارئ.
 *
 * يعرض: المدة · الآيات · الكلمات · الأخطاء · المصحَّحة · التلميحات · الدقة ·
 * أضعف المواضع · اقتراح المراجعة. التقييم شفاف: طريقة حساب الدقة مكتوبة،
 * والانحرافات غير المؤكدة لا تُحتسب أخطاء. بلا مؤثرات احتفالية.
 */
import type { ReactNode } from "react";
import Icon from "@/components/app/Icon";
import { toArabicNum, type SessionMode } from "@/lib/recitation-types";
import { SURAHS } from "@/lib/quran-data";
import type { SessionResult } from "@/lib/mushaf/useRecitationSession";
import type { RecitationSummary } from "@/lib/recitation-ai/recitationStateEngine";
import ReaderSheet from "./ReaderSheet";

export interface WeakAyah {
  verseKey: string;
  confirmed: number;
  corrected: number;
  peeks: number;
}

interface Props {
  result: SessionResult;
  /** ملخص Tabyan AI المحلي للجلسة، إن كان التتبع الحي فعّالاً. */
  aiSummary?: RecitationSummary | null;
  weakest?: WeakAyah[];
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

/** اقتراح مراجعة حتمي من نتيجة الجلسة نفسها — لا تقدير ولا نموذج. */
export function reviewSuggestion(summary: RecitationSummary | null | undefined, weakest: WeakAyah[]): string | null {
  if (!summary || summary.wordsHeard === 0) return null;
  if (weakest.length) {
    const names = weakest.slice(0, 2).map((entry) => ayahLabel(entry.verseKey)).join(" و");
    return `أعد تلاوة ${names} ثلاث مرات مع النظر، ثم سمّعها غيباً.`;
  }
  if (summary.accuracyPercent !== null && summary.accuracyPercent >= 95) {
    return "تلاوة متقنة لهذا المقطع — راجعه غيباً بعد يوم لتثبيته.";
  }
  return "تابع التلاوة من الموضع نفسه في جلستك القادمة.";
}

export default function RecitationResultSheet({
  result, aiSummary, weakest = [], kindLabel, notice, onOpenHistory, onClose, onRepeat,
}: Props) {
  // The session summary (counts, accuracy, weakest places) is switched off: the automatic
  // counts were not reliable enough to show the reader. Only the end of the session and the
  // assignment hand-in state remain.
  void aiSummary; void weakest;
  const { surahName, mode } = result;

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
