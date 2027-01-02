import { glidesByItself, mixed } from "./older-browsers";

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
  backgroundSize?: string;
  backgroundPosition?: string;
  backgroundRepeat?: string;
  animation?: string;
  "--tby-said"?: string;
  "--tby-wash"?: string;
}

/**
 * حالات AI المرئية. UNREAD/EXPECTED تعود لمظهر QCF الأصلي؛ CORRECT صبغة
 * خضراء خافتة جداً للحبر فقط (ما تُلي) حتى لا يبدو المصحف كمحرر شيفرة.
 */
export type WordFeedbackState = "HEARD_PENDING" | "CORRECT" | "POSSIBLE_ERROR" | "CONFIRMED_ERROR" | "CORRECTED" | "PEEKED" | "SKIPPED";

const CURRENT = "var(--mushaf-current, #0a66c2)";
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
    textDecorationColor: mixed("color-mix(in srgb, var(--mushaf-current, #0a66c2) 55%, transparent)", "var(--mushaf-solid-heard, rgba(10, 102, 194, 0.55))"),
    textDecorationThickness: "1px",
  },
  CORRECT: {
    color: mixed("color-mix(in srgb, var(--mushaf-ink, #231710) 78%, var(--mushaf-correct, #2f6b4a))", "var(--mushaf-solid-correct, rgb(10, 24, 16))"),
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
    textDecorationColor: mixed("color-mix(in srgb, var(--mushaf-possible, #b7791f) 80%, transparent)", "var(--mushaf-solid-possible, rgba(183, 121, 31, 0.8))"),
    textDecorationThickness: "2px",
  },
  CORRECTED: {
    color: "var(--mushaf-correct, #2f6b4a)",
    textDecorationLine: "underline",
    textDecorationStyle: "double",
    textDecorationColor: mixed("var(--mushaf-corrected, color-mix(in srgb, var(--maroon) 35%, transparent))", "var(--mushaf-solid-corrected, rgba(128, 0, 32, 0.38))"),
    textDecorationThickness: "1px",
  },
  PEEKED: {
    color: "var(--mushaf-peek, var(--gold))",
    textDecorationLine: "underline",
    textDecorationStyle: "dashed",
    textDecorationColor: mixed("color-mix(in srgb, var(--mushaf-peek, #8a6a1c) 60%, transparent)", "var(--mushaf-solid-peek, rgba(138, 106, 28, 0.6))"),
    textDecorationThickness: "1px",
  },
  SKIPPED: {
    textDecorationLine: "underline",
    textDecorationStyle: "wavy",
    textDecorationColor: mixed("color-mix(in srgb, var(--mushaf-error, #9f1d2b) 40%, transparent)", "var(--mushaf-solid-skipped, rgba(159, 29, 43, 0.4))"),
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

/** ما يزيده التظليل عن عرض الكلمة من كل جانب. */
const WASH = "0.12em";
/** مدة انزلاق اللون إلى آخر حرف سُمع: تصل التحديثات كل 100–200ms، فتتصل الحركة ولا تتقطع. */
const GLIDE_MS = 180;
/** حيث لا يحرّك المتصفح اللون بنفسه (آيفون قبل 16.4) يحرّكه glideWord عبر المتغيرين المنتهيين بـ now. */
export const GLIDES_BY_ITSELF = glidesByItself();
/** تبقى الكلمة المكتملة بلون المتابعة هذه المدة حتى يبلغ اللون آخرها ثم يهدأ. */
export const SAID_TRAIL_MS = 320;

/**
 * الكلمة أثناء نطقها: يمتلئ رسمها من اليمين بقدر ما قيل منها، والباقي بلون الصفحة أو مخفي.
 * رسم الكلمة في خط المصحف قطعة واحدة، فالحدّ تقريبي بنسبة الحروف.
 * الحشو يوسّع مساحة الطلاء فقط كي لا يُقصّ ما يمتد خارج عرض الكلمة (ذيل الواو)، والهامش
 * السالب المساوي له يلغيه، فلا يتحرك شيء في السطر. وخلف ما قيل تظليل خفيف يتحرك معه.
 * wrong: توقف القارئ أو أخطأ عند هذا الحرف؛ الأحمر على ما قاله، والخط تحت الكلمة كلها.
 * leaving: اكتملت الكلمة ومضى القارئ؛ يتم اللون إلى آخرها ويخفت التظليل.
 */
export function getSayingStyle(part: number, hidden: boolean, wrong = false, leaving = false, byItself = GLIDES_BY_ITSELF): WordPresentationStyle {
  const reduced = prefersReducedMotion();
  const stepped = !byItself && !reduced && !wrong;
  const said = stepped ? "var(--tby-said-now, 0)" : "var(--tby-said)";
  const wash = stepped ? "var(--tby-wash-now, 1)" : "var(--tby-wash)";
  const color = wrong ? ERROR : CURRENT;
  const rest = hidden ? "transparent" : "var(--mushaf-ink, #000)";
  const edge = `${OVERHANG} + (100% - 2 * ${OVERHANG}) * ${said}`;
  const paint = `linear-gradient(to left, ${color} calc(${edge} - 0.04em), ${rest} calc(${edge} + 0.04em))`;
  const tint = `rgb(${wrong ? "159 29 43" : "10 102 194"} / calc(${wash} * 0.11))`;
  const washEdge = `(2 * ${WASH} + (100% - 2 * ${WASH}) * ${said})`;
  return {
    ...(wrong ? { ...FEEDBACK.CONFIRMED_ERROR, textUnderlineOffset: "0.35em" } : {}),
    // يظهر لون الكلمة نفسه متى زال الطلاء، فيهدأ منه إلى لون ما تُلي بلا قفزة.
    color,
    opacity: 1,
    transition: reduced || !byItself ? "none" : `--tby-said ${GLIDE_MS}ms ease-out, --tby-wash ${SAID_TRAIL_MS}ms ease-in`,
    // عند الخطأ تُترك الحركة لهزة التوقف (tby-mistake-shake).
    animation: wrong ? undefined : reduced || !byItself ? "none" : `tby-say ${GLIDE_MS}ms ease-out`,
    backgroundImage: `${paint}, linear-gradient(to left, transparent, ${tint} 0.2em, ${tint} calc(${washEdge} - 0.3em), transparent calc(${washEdge}))`,
    backgroundSize: `100% 100%, calc(100% - 2 * ${OVERHANG} + 2 * ${WASH}) 1.35em`,
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
    backgroundClip: "text, border-box",
    WebkitBackgroundClip: "text, border-box",
    WebkitTextFillColor: "transparent",
    WebkitTextStrokeColor: "transparent",
    padding: OVERHANG,
    margin: `-${OVERHANG}`,
    "--tby-said": String(Math.round(part * 100) / 100),
    "--tby-wash": leaving ? "0" : "1",
  };
}

/** مكان كلمة مخفية أخطأ القارئ فيها: يظهر فارغاً بلا حروفها، ليُرى اهتزازه. */
export function getMistakePlaceStyle(): WordPresentationStyle {
  return {
    opacity: 1,
    transition: "none",
    color: "transparent",
    background: "var(--mushaf-error-wash, rgba(159, 29, 43, 0.13))",
    borderRadius: "0.18em",
    textDecorationLine: "underline",
    textDecorationStyle: "solid",
    textDecorationColor: ERROR,
    textDecorationThickness: "2px",
    textUnderlineOffset: "0.35em",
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
