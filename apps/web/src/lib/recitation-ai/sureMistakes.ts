import { nearlySame, spellingSkeleton } from "@workspace/tabyan-domain/native-recitation-matcher";
import { follows } from "@/lib/mushaf/mistake-shake";
import type { RecitationStateEngine } from "./recitationStateEngine";

type Engine = Pick<RecitationStateEngine, "mistakeRecords" | "mistakeAt" | "stateAt">;
interface Words {
  wordAt(index: number): { verseKey: string; position: number; normalizedText: string; displayText?: string } | null | undefined;
}

export interface SureMistake {
  verseKey: string;
  position: number;
  /** The word as printed. */
  text: string;
  /** Not heard in its place, or another was heard there. What he said instead is often misheard, so it is not kept. */
  kind: "missing" | "different";
  corrected: boolean;
}

/** What the reader sees at the end, and what is kept in his history. */
export interface SessionReport {
  words: number;
  ayahs: number;
  mistakes: SureMistake[];
  /** Places doubted and not written: neither mistakes nor right. */
  unsure: number;
  peeks: number;
  /** The surahs read, in order; the session itself only knows where it started. */
  surahs?: number[];
}

/** Each ayah's mistakes as the report has them, so that the history never says more. */
export function onlySure<A extends { verseKey: string; confirmed: number; corrected: number }>(ayahs: readonly A[], sure: readonly SureMistake[]): A[] {
  return ayahs.map((ayah) => {
    const own = sure.filter((mistake) => mistake.verseKey === ayah.verseKey);
    const corrected = own.filter((mistake) => mistake.corrected).length;
    return { ...ayah, confirmed: own.length - corrected, corrected };
  });
}

/** Words after a mistake in which he is heard to read on. */
const GOES_ON = 4;

/**
 * The mistakes sure enough to be written down. The reader is stopped on a little less than that, for
 * then he can go on at once; a report stays. Left out, and only counted:
 * - a word of which only the beginning was heard: its end may have been lost on the way;
 * - one heard a letter off: the hearing errs by a letter more often than the reader does;
 * - what was missed right after another mistake, which is the same mistake;
 * - the last stop, when nothing was read after it: it may be anything he said at the end.
 * `found` are the words the judge called mistakes while he read, by `verseKey:position`.
 */
export function sureMistakes(engine: Engine, words: Words, found: ReadonlySet<string>): { sure: SureMistake[]; unsure: number } {
  const keys = new Set(engine.mistakeRecords()
    .filter((record) => record.status !== "dismissed")
    .map((record) => `${record.verseKey}:${record.position}`));
  const sure: SureMistake[] = [];
  let before = "";
  for (let index = 0; keys.size; index += 1) {
    const word = words.wordAt(index);
    if (!word) break;
    const key = `${word.verseKey}:${word.position}`;
    if (!keys.delete(key)) continue;
    const mistake = engine.mistakeAt(index);
    const sameMistake = before !== "" && follows(before, key);
    before = key;
    if (!mistake || !found.has(key) || sameMistake) continue;
    const corrected = mistake.status === "corrected";
    const wentOn = Array.from({ length: GOES_ON }, (_, i) => engine.stateAt(index + 1 + i))
      .some((state) => state === "CORRECT" || state === "CORRECTED");
    if (!corrected && !wentOn) continue;
    if (mistake.kind === "WRONG_WORD") {
      const heard = spellingSkeleton(mistake.heard ?? "");
      const due = spellingSkeleton(word.normalizedText);
      if (!heard || due.startsWith(heard) || nearlySame(heard, due)) continue;
    } else if (mistake.kind !== "OMISSION") continue;
    sure.push({
      verseKey: word.verseKey,
      position: word.position,
      text: word.displayText ?? word.normalizedText,
      kind: mistake.kind === "OMISSION" ? "missing" : "different",
      corrected,
    });
  }
  const all = engine.mistakeRecords().filter((record) => record.status !== "dismissed").length;
  return { sure, unsure: all - sure.length };
}
