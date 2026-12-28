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
  /** Nothing was read yet: he may be beginning elsewhere on the page. */
  beginning?: boolean;
  at: number;
}

export interface MistakeShake {
  verseKey: string;
  position: number;
  /** Counts up, so that the same place shakes again. */
  times: number;
}

/** Words before the place that a reader goes back to, and after it that he may be heard ahead with. */
const BEHIND = 40;
/** Said wrong again and again, the place does not tremble without rest. */
const REST_MS = 1200;
/** The judge often stops the reader some words after the wrong one, whose place has shaken by then. */
const SAME_MISTAKE_MS = 6000;
const SURE = 0.86;
/** Said before a surah, or after the one before it, and no mistake on its first word. */
const BETWEEN = new Set("امين صدق الله العظيم اعوذ بالله من الشيطان الرجيم بسم الرحمن الرحيم".split(" ").map(spellingSkeleton));

/**
 * Which place shakes, and when: the place of the word due, as soon as another word is heard there.
 * Only a cue. The judge, which waits for more words before it counts a mistake, is not touched.
 */
export class MistakeShaker {
  private hold: number | null = null;
  private committed = -1;
  private last: { index: number; at: number } | null = null;
  private times = 0;

  constructor(private readonly isQuranWord: (word: string) => boolean) {}

  /** Another place, or a new session. */
  reset() {
    this.hold = null;
    this.committed = -1;
    this.last = null;
  }

  /** Takes a final transcript once the judge has; returns the place that shakes now, if any. */
  hear(final: Final, judge: Judge): MistakeShake | null {
    const hold = judge.engine.strictHoldAt;
    const committed = judge.matcher.committedIndex();
    const stopped = hold !== null && hold !== this.hold;
    const moved = committed !== this.committed;
    this.hold = hold;
    this.committed = committed;
    const index = hold ?? committed;
    const word = judge.matcher.wordAt(index);
    if (!word) return null;
    const since = this.last?.index === index ? final.at - this.last.at : Infinity;
    if (stopped ? since < SAME_MISTAKE_MS : since < REST_MS || (hold === null && (moved || final.beginning)) || !this.wrong(final, index, judge)) return null;
    this.last = { index, at: final.at };
    this.times += 1;
    return { verseKey: word.verseKey, position: word.position, times: this.times };
  }

  /** The last word heard is surely another one: not the word due misheard, nor one read before. */
  private wrong(final: Final, index: number, { matcher }: Judge) {
    if (final.repeated) return false;
    const heard = final.text.split(" ").filter(Boolean);
    const last = normalizeQuranText(heard[heard.length - 1] ?? "");
    if (!last || !this.isQuranWord(last) || (final.wordConfidences?.[heard.length - 1] ?? 1) < SURE) return false;
    const said = spellingSkeleton(last);
    if (said.length < 2) return false;
    const place = matcher.wordAt(index)!;
    if (place.position === 1 && place.verseKey.endsWith(":1") && BETWEEN.has(said)) return false;
    const due = spellingSkeleton(place.normalizedText);
    if (said === due) return (final.wordParts?.[heard.length - 1] ?? 1) < 1;
    if (heard.some((other) => spellingSkeleton(normalizeQuranText(other)) === due)) return false;
    if (nearlySame(said, due) || due.includes(said) || said.includes(due)) return false;
    for (let i = index - 1; i >= 0 && i >= index - BEHIND; i -= 1) {
      const word = matcher.wordAt(i);
      if (word && spellingSkeleton(word.normalizedText) === said) return false;
    }
    return true;
  }
}
