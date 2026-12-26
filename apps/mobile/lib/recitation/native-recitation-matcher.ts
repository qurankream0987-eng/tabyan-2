import {
  NativeQuranLiveMatcher as SharedLiveMatcher,
  type CanonicalQuranWord,
  type NativeMatcherOptions,
} from "@workspace/tabyan-domain/native-recitation-matcher";
import { isQuranVocabularyWord } from "./quran-vocabulary";

export * from "@workspace/tabyan-domain/native-recitation-matcher";

/** The judge shared with the web reader, knowing the Quran's words once the search index is loaded. */
export class NativeQuranLiveMatcher extends SharedLiveMatcher {
  constructor(words: CanonicalQuranWord[], options: Omit<NativeMatcherOptions, "isQuranWord"> = {}) {
    super(words, { ...options, isQuranWord: isQuranVocabularyWord });
  }
}
