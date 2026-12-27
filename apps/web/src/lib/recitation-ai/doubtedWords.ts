import type { CanonicalQuranWord } from "@workspace/tabyan-domain/quran-live-matcher";
import type { WordFeedbackState } from "@/lib/mushaf/word-presentation";

/** أقصى ما يُنظر خلف الموضع للعثور على كلمات الحدث. */
const LOOK_BACK = 40;

/**
 * كلمات شكّ فيها متعرّف واحد دون الآخر: لا توقف القارئ ولا تُعدّ خطأ، وإنما تُعلَّم علامة خفيفة.
 * تُطابَق كلمات الحدث من آخرها مع ما قُرئ حتى الموضع الحالي.
 */
export function doubtedWordKeys(
  text: string,
  doubts: readonly number[] | undefined,
  committedIndex: number,
  wordAt: (index: number) => CanonicalQuranWord | undefined | null,
): string[] {
  const tokens = text.split(" ");
  if (!doubts?.some(Boolean) || doubts.length !== tokens.length) return [];
  const keys: string[] = [];
  let index = committedIndex - 1;
  const first = Math.max(0, committedIndex - LOOK_BACK);
  for (let at = tokens.length - 1; at >= 0; at -= 1) {
    let found = index;
    while (found >= first && wordAt(found)?.normalizedText !== tokens[at]) found -= 1;
    if (found < first) continue;
    const word = wordAt(found);
    if (doubts[at] && word) keys.push(`${word.verseKey}:${word.position}`);
    index = found - 1;
  }
  return keys.reverse();
}

/** حالات العرض مع علامة الشك على ما لم يحكم عليه المحرك بخطأ أو تلميح. */
export function withDoubts(states: Map<string, WordFeedbackState>, doubted: ReadonlySet<string>): ReadonlyMap<string, WordFeedbackState> {
  for (const key of doubted) {
    const state = states.get(key);
    if (state === "CORRECT" || state === "HEARD_PENDING") states.set(key, "POSSIBLE_ERROR");
  }
  return states;
}
