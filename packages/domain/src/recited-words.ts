import { normalizeQuranText } from "./quran-normalizer";

/**
 * The words of a page as they are recited, from the words as printed. The page data keeps a few
 * that no voice says as one word: the number of ayah 2:181 stands among its words, «العظيم» of
 * 27:26 carries the sign of prostration, and «إل ياسين» is written with a space. Waiting for any
 * of them to be said as written would stop the reader there. The printed text is not changed.
 */
export function recitedWords<W extends { displayText: string }>(words: readonly W[]): (W & { normalizedText: string })[] {
  return words.flatMap((word) => {
    const normalizedText = recitedText(normalizeQuranText(word.displayText));
    return normalizedText ? [{ ...word, normalizedText }] : [];
  });
}

/** One word of normalized text with its letters alone. */
export function recitedText(normalized: string) {
  return normalized.replace(/[^ء-ي]/g, "");
}
