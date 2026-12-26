import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { SAID_TRAIL_MS, type WordFeedbackState } from "./word-presentation";

interface SayingWord { verseKey: string; position: number; wrong?: boolean }

/** More words than this at once is a page restored, not a word said. */
const MAX_AT_ONCE = 6;
const SAID: ReadonlySet<WordFeedbackState | undefined> = new Set<WordFeedbackState | undefined>(["CORRECT", "HEARD_PENDING"]);

/** Words that were finished between two states of the page: the one being said, and any taken whole. */
export function justSaid(
  before: { saying: string | null; states?: ReadonlyMap<string, WordFeedbackState> },
  now: { saying: string | null; states?: ReadonlyMap<string, WordFeedbackState> },
): string[] {
  const fresh = [...now.states ?? []].filter(([key, state]) => SAID.has(state) && key !== now.saying
    && (key === before.saying || !SAID.has(before.states?.get(key)))).map(([key]) => key);
  return fresh.length > MAX_AT_ONCE ? [] : fresh;
}

/** The words the reader has just left, for as long as their colour takes to run out and settle. */
export function useSaidTrail(saying: SayingWord | null | undefined, states?: ReadonlyMap<string, WordFeedbackState>): ReadonlyMap<string, number> {
  const trail = useRef(new Map<string, number>());
  const last = useRef<Parameters<typeof justSaid>[0]>({ saying: null, states });
  const [, repaint] = useReducer((n: number) => n + 1, 0);
  const key = saying && !saying.wrong ? `${saying.verseKey}:${saying.position}` : null;
  // Before the browser paints, so that a word never shows whole and then fills.
  useLayoutEffect(() => {
    const now = { saying: key, states };
    const words = justSaid(last.current, now);
    last.current = now;
    if (!words.length) return;
    for (const word of words) trail.current.set(word, performance.now() + SAID_TRAIL_MS);
    repaint();
  }, [key, states]);
  useEffect(() => {
    if (!trail.current.size) return;
    const wait = Math.max(0, Math.min(...trail.current.values()) - performance.now());
    const timer = setTimeout(() => {
      const time = performance.now();
      for (const [word, until] of trail.current) if (until <= time + 1) trail.current.delete(word);
      repaint();
    }, wait);
    return () => clearTimeout(timer);
  });
  return trail.current;
}
