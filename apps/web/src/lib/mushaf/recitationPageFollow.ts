/**
 * GENERAL follows the next page as soon as a stable canonical match lands
 * there. Requiring the previous visible word to be near page-end blocks
 * legitimate continuation after a pause or skipped tail words.
 */
export function getGeneralRecitationFollowTarget(
  visiblePage: number,
  matchedPage: number,
): number | null {
  return matchedPage === visiblePage + 1 ? matchedPage : null;
}

interface PagedWord { page: number; surah: number }

export interface PageTurned { from: number; to: number }

/**
 * Where the page goes when a word is read. A page whose surah goes on overleaf turns as its last
 * word is said, so what comes next is in sight before it is due. Turned that way, it comes back
 * when the reader is stopped on a word of it or goes over it again. Null: it stays.
 */
export function pageAfterWord({ visiblePage, turned, read, again, hold, wordAt }: {
  visiblePage: number;
  turned: PageTurned | null;
  /** The last word read whole just now, partials included. */
  read: number | null;
  /** It was read before, and is read once more. */
  again: boolean;
  /** The word the reader is stopped on. */
  hold: number | null;
  wordAt: (index: number) => PagedWord | null;
}): number | null {
  const back = turned?.to === visiblePage ? turned.from : null;
  if (hold !== null) return back !== null && wordAt(hold)?.page === back ? back : null;
  const word = read === null ? null : wordAt(read);
  if (!word) return null;
  if (word.page === visiblePage + 1) return word.page;
  const next = wordAt(read! + 1);
  if (word.page === back && again && next?.page === back) return back;
  return word.page === visiblePage && next?.page === visiblePage + 1 && next.surah === word.surah ? next.page : null;
}
