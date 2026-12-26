import {
  NativeQuranLiveMatcher,
  type NativeRecitationMatch,
} from "@workspace/tabyan-domain/native-recitation-matcher";
import type { CanonicalQuranWord } from "./canonicalWords";
import { isQuranVocabularyWord } from "./quranSearch";

/** The app's own judge on the web's words: a mistake here is a mistake there. */
export type LiveJudge = NativeQuranLiveMatcher<CanonicalQuranWord>;
export type LiveJudgeResult = NativeRecitationMatch<CanonicalQuranWord>;

export function createLiveJudge(words: CanonicalQuranWord[], options: { strict: boolean; hidden: boolean }): LiveJudge {
  // The judge appends the next pages to its list; the page cache must not grow with it.
  const judge = new NativeQuranLiveMatcher<CanonicalQuranWord>(words.slice(), {
    earlyReveal: options.hidden ? "whole" : "prefix",
    isQuranWord: isQuranVocabularyWord,
  });
  judge.engine.setStrict(options.strict);
  return judge;
}
