import { nearlySame, spellingSkeleton } from "@workspace/tabyan-domain/native-recitation-matcher";
import { normalizeQuranText } from "@workspace/tabyan-domain/quran-normalizer";

interface Judge {
  engine: { strictHoldAt: number | null };
  matcher: { committedIndex(): number; wordAt(index: number): { verseKey: string; position: number; normalizedText: string } | null };
}

interface Final {
  text: string;
  wordConfidences?: number[];
  /** How much of each word was said before going wrong inside it; 1 for a whole word. */
  wordParts?: readonly number[];
  /** The words are taken, or wait to be, as a return to earlier ones. */
  repeated?: boolean;
  /** `verseKey:position` of the words the judge found to be mistakes at this transcript. */
  mistakes: readonly string[];
  at: number;
}

export interface MistakeShake {
  verseKey: string;
  position: number;
  /** Counts up, so that the same place shakes again. */
  times: number;
}

/** Words before the place that a reader goes back to. */
const BEHIND = 40;
/** And after it, that he goes on with. */
const AHEAD = 12;
/** Said wrong again and again, the place does not tremble without rest. */
const REST_MS = 1200;
const SURE = 0.86;

/** The word right after another, in the same ayah. */
export function follows(key: string, next: string) {
  const at = key.lastIndexOf(":") + 1;
  return next.startsWith(key.slice(0, at)) && Number(next.slice(at)) === Number(key.slice(at)) + 1;
}

/**
 * Which place shakes, and when. Only the judge says what is a mistake: its place shakes as soon as
 * it does, the same word that turns red and is written in the report. Stopped there, the reader who
 * says yet another word shakes it again; one who reads on, or goes back, does not.
 */
export class MistakeShaker {
  private last: { key: string; at: number } | null = null;
  private times = 0;

  constructor(private readonly isQuranWord: (word: string) => boolean) {}

  /** Another place, or a new session. */
  reset() {
    this.last = null;
  }

  /** Takes a final transcript once the judge has; returns the place that shakes now, if any. */
  hear(final: Final, judge: Judge): MistakeShake | null {
    const hold = judge.engine.strictHoldAt;
    const word = hold === null ? null : judge.matcher.wordAt(hold);
    const held = word ? `${word.verseKey}:${word.position}` : null;
    // He may already have read on past it, all in one breath: it is a mistake all the same.
    const made = held && final.mistakes.includes(held) ? held : final.mistakes[0];
    const key = made ?? held;
    // What the judge missed right after a wrong word is that same mistake, whose place has shaken.
    if (!key || (key !== held && this.last && follows(this.last.key, key))) return null;
    if (!made && (final.at - (this.last?.key === key ? this.last.at : -Infinity) < REST_MS || !this.wrong(final, hold!, judge))) return null;
    this.last = { key, at: final.at };
    this.times += 1;
    const split = key.lastIndexOf(":");
    return { verseKey: key.slice(0, split), position: Number(key.slice(split + 1)), times: this.times };
  }

  /** The last word heard is surely another one: not the word due misheard, one read before, or one that follows. */
  private wrong(final: Final, index: number, { matcher }: Judge) {
    if (final.repeated) return false;
    const heard = final.text.split(" ").filter(Boolean);
    const last = normalizeQuranText(heard[heard.length - 1] ?? "");
    if (!last || !this.isQuranWord(last) || (final.wordConfidences?.[heard.length - 1] ?? 1) < SURE) return false;
    const said = spellingSkeleton(last);
    if (said.length < 2) return false;
    const place = matcher.wordAt(index)!;
    const due = spellingSkeleton(place.normalizedText);
    if (said === due) return (final.wordParts?.[heard.length - 1] ?? 1) < 1;
    if (heard.some((other) => spellingSkeleton(normalizeQuranText(other)) === due)) return false;
    if (nearlySame(said, due) || due.includes(said) || said.includes(due)) return false;
    for (let i = Math.max(0, index - BEHIND); i <= index + AHEAD; i += 1) {
      const word = matcher.wordAt(i);
      if (word && nearlySame(spellingSkeleton(word.normalizedText), said)) return false;
    }
    return true;
  }
}
