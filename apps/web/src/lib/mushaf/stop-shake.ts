import type { RecitationWordState } from "@workspace/tabyan-domain/recitation-state-engine";

interface Word { verseKey: string; position: number; page: number }

/**
 * The word that shakes when the reader is stopped: the last one he read right, so that he sees
 * from where to go on. With none on that page, the word he is stopped on.
 */
export function shakingWord<W extends Word>(
  stop: number | null | undefined,
  wordAt: (index: number) => W | null | undefined,
  stateAt: (index: number) => RecitationWordState,
): { verseKey: string; position: number } | null {
  const wrong = stop == null ? null : wordAt(stop);
  if (stop == null || !wrong) return null;
  for (let index = stop - 1; index >= 0; index -= 1) {
    const word = wordAt(index);
    if (!word || word.page !== wrong.page) break;
    const state = stateAt(index);
    if (state === "CORRECT" || state === "CORRECTED") return { verseKey: word.verseKey, position: word.position };
    // Words before the session's start were never read.
    if (state === "UNREAD") break;
  }
  return { verseKey: wrong.verseKey, position: wrong.position };
}
