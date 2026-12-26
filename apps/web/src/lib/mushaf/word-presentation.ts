/**
 * أسلوب كلمة QCF أثناء الإخفاء/التتبع.
 *
 * يقتصر تتبع AI على اللون داخل inline flow ولا يضيف أي خاصية هندسية:
 * لا padding ولا margin ولا transform ولا inline-block.
 */
export interface WordPresentationStyle {
  opacity: number;
  transition: string;
  color?: string;
  background?: string;
  borderRadius?: string;
  textDecorationLine?: string;
  textDecorationStyle?: "solid" | "dotted" | "dashed" | "wavy" | "double";
  textDecorationColor?: string;
  textDecorationThickness?: string;
  textUnderlineOffset?: string;
  backgroundImage?: string;
  backgroundClip?: string;
  WebkitBackgroundClip?: string;
  WebkitTextFillColor?: string;
  WebkitTextStrokeColor?: string;
  padding?: string;
  margin?: string;
  "--tby-said"?: string;
}

/**
 * حالات AI المرئية. UNREAD/EXPECTED تعود لمظهر QCF الأصلي؛ CORRECT صبغة
 * خضراء خافتة جداً للحبر فقط (ما تُلي) حتى لا يبدو المصحف كمحرر شيفرة.
 */
export type WordFeedbackState = "HEARD_PENDING" | "CORRECT" | "POSSIBLE_ERROR" | "CONFIRMED_ERROR" | "CORRECTED" | "PEEKED" | "SKIPPED";

const CURRENT = "var(--mushaf-current, var(--maroon))";
const ERROR = "var(--mushaf-error, var(--tby-feedback-error, #9f1d2b))";

/**
 * كل حالة خطأ/تلميح لها نمط خط مختلف (لا اللون وحده): مؤكد = متصل سميك،
 * محتمل = منقط كهرماني، مصحَّح = مزدوج رفيع (أثر تاريخي)، تلميح = متقطع
 * ذهبي، تخطٍّ = متموج خافت. text-decoration رسم فقط، لا هندسة.
 */
const FEEDBACK: Record<WordFeedbackState, Partial<WordPresentationStyle>> = {
  HEARD_PENDING: {
    textDecorationLine: "underline",
    textDecorationStyle: "dotted",
    textDecorationColor: "color-mix(in srgb, var(--mushaf-current, var(--maroon)) 55%, transparent)",
    textDecorationThickness: "1px",
  },
  CORRECT: {
    color: "color-mix(in srgb, var(--mushaf-ink, #231710) 78%, var(--mushaf-correct, #2f6b4a))",
  },
  CONFIRMED_ERROR: {
    color: ERROR,
    textDecorationLine: "underline",
    textDecorationStyle: "solid",
    textDecorationColor: ERROR,
    textDecorationThickness: "2px",
  },
  POSSIBLE_ERROR: {
    textDecorationLine: "underline",
    textDecorationStyle: "dotted",
    textDecorationColor: "color-mix(in srgb, var(--mushaf-possible, #b7791f) 80%, transparent)",
    textDecorationThickness: "2px",
  },
  CORRECTED: {
    color: "var(--mushaf-correct, #2f6b4a)",
    textDecorationLine: "underline",
    textDecorationStyle: "double",
    textDecorationColor: "var(--mushaf-corrected, color-mix(in srgb, var(--maroon) 35%, transparent))",
    textDecorationThickness: "1px",
  },
  PEEKED: {
    color: "var(--mushaf-peek, var(--gold))",
    textDecorationLine: "underline",
    textDecorationStyle: "dashed",
    textDecorationColor: "color-mix(in srgb, var(--mushaf-peek, #8a6a1c) 60%, transparent)",
    textDecorationThickness: "1px",
  },
  SKIPPED: {
    textDecorationLine: "underline",
    textDecorationStyle: "wavy",
    textDecorationColor: "color-mix(in srgb, var(--mushaf-error, #9f1d2b) 40%, transparent)",
    textDecorationThickness: "1px",
  },
};

function prefersReducedMotion() {
  try {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

/** أبعد ما يمتد إليه رسم كلمة خارج عرضها. */
const OVERHANG = "0.5em";

/**
 * الكلمة أثناء نطقها: يمتلئ رسمها من اليمين بقدر ما قيل منها، والباقي بلون الصفحة أو مخفي.
 * رسم الكلمة في خط المصحف قطعة واحدة، فالحدّ تقريبي بنسبة الحروف.
 * الحشو يوسّع مساحة الطلاء فقط كي لا يُقصّ ما يمتد خارج عرض الكلمة (ذيل الواو)، والهامش
 * السالب المساوي له يلغيه، فلا يتحرك شيء في السطر.
 * wrong: توقف القارئ أو أخطأ عند هذا الحرف؛ الأحمر على ما قاله، والخط تحت الكلمة كلها.
 */
export function getSayingStyle(part: number, hidden: boolean, wrong = false): WordPresentationStyle {
  const rest = hidden ? "transparent" : "currentColor";
  const edge = `${OVERHANG} + (100% - 2 * ${OVERHANG}) * var(--tby-said)`;
  const paint = `linear-gradient(to left, ${wrong ? ERROR : CURRENT} calc(${edge} - 0.08em), ${rest} calc(${edge} + 0.08em))`;
  return {
    ...(wrong ? { ...FEEDBACK.CONFIRMED_ERROR, color: undefined, textUnderlineOffset: "0.35em" } : {}),
    opacity: 1,
    transition: prefersReducedMotion() ? "none" : "--tby-said 120ms linear",
    backgroundImage: paint,
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
    WebkitTextStrokeColor: "transparent",
    padding: OVERHANG,
    margin: `-${OVERHANG}`,
    "--tby-said": String(Math.round(part * 100) / 100),
  };
}

export function getWordPresentationStyle(
  opacity: number,
  isCurrentWord: boolean,
  isAudioAyah: boolean,
  feedback?: WordFeedbackState,
): WordPresentationStyle | undefined {
  if (opacity === 1 && !isCurrentWord && !isAudioAyah && !feedback) return undefined;
  const reduced = prefersReducedMotion();
  return {
    opacity,
    transition: reduced ? "none" : feedback
      ? "opacity 220ms ease, color 160ms ease, text-decoration-color 160ms ease"
      : "opacity 220ms ease",
    ...(isAudioAyah && !isCurrentWord ? {
      background: "var(--mushaf-audio-ayah, rgba(180,150,50,0.1))",
      borderRadius: "2px",
    } : {}),
    ...(feedback ? { ...FEEDBACK[feedback], ...(feedback === "CORRECT" ? {} : { textUnderlineOffset: "0.35em" }) } : {}),
    // الكلمة الجارية تتقدّم على صبغة CORRECT؛ أخطاء الكلمة تبقى ظاهرة بخطها السفلي.
    ...(isCurrentWord && (!feedback || feedback === "CORRECT") ? { color: CURRENT } : {}),
  };
}
