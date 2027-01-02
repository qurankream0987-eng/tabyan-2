import type { ReadWord } from "./phonemeReader";

/** Audio a doubted word waits for the second listener. */
export const AGREEMENT_SECONDS = 1.2;
/** More words than this passed over is the reader moving elsewhere, not leaving words out. */
const MAX_LEFT_OUT = 3;

/** Another recognizer on the same audio, asked only whether it too doubts a word. */
export interface SecondListener {
  push(samples: Float32Array): void;
  /** Resolves once the audio pushed so far was heard. */
  caughtUp(): Promise<void>;
  /** A word read right, by its number in the mushaf, and where it began: keeps the listener at the reader's place. */
  follow(place: number, startSeconds: number): void;
  /** Whether it is with the reader around this word, so that its silence means something. */
  follows(place: number): boolean;
  /** Whether it doubted any of these words since then. */
  suspects(from: number, to: number, sinceSeconds: number): boolean;
  close(): void;
}

export interface AgreedWord extends ReadWord {
  /** The first recognizer alone thought it wrong: read on over it, with a light mark. */
  doubt?: true;
  /** Both recognizers missed the words before it: they were left out. */
  leap?: true;
}

interface Waiting {
  /** As the first recognizer heard it; empty for words left out. */
  heard: ReadWord[];
  /** As it goes on when the second listener does not agree; null when there is nothing to agree on. */
  instead: AgreedWord[] | null;
  from: number;
  to: number;
  since: number;
  due: number;
}

/**
 * A mistake stops the reader only when two recognizers doubt the same word. Words read right pass
 * at once; one heard wrong, cut or left out waits up to AGREEMENT_SECONDS, and what follows
 * it waits with it, so the order never changes. Not agreed on, it passes as the mushaf's word,
 * marked as a doubt. Where the second listener is not with the reader, the first one decides.
 */
export class Agreement {
  private readonly waiting: Waiting[] = [];
  private last: number | null = null;
  /** Words left out were agreed on, and the word after them has not gone out yet. */
  private leap = false;

  constructor(
    private readonly texts: readonly string[],
    /** Words of the mushaf; those after them (the opening formulas) have no place in it. */
    private readonly mushafWords: number,
    private readonly second: SecondListener,
  ) {}

  add(words: readonly ReadWord[], nowSeconds: number) {
    for (let at = 0; at < words.length;) {
      const { place } = words[at];
      let end = at + 1;
      while (place !== undefined && end < words.length && words[end].place === place) end += 1;
      this.addWord(words.slice(at, end), place, nowSeconds + AGREEMENT_SECONDS);
      at = end;
    }
  }

  private addWord(heard: ReadWord[], place: number | undefined, due: number) {
    if (place === undefined || place >= this.mushafWords) {
      this.waiting.push({ heard, instead: null, from: 0, to: 0, since: 0, due });
      return;
    }
    const { startSeconds, endSeconds } = heard[0];
    const asWritten = (word: number): AgreedWord[] => this.texts[word].split(" ").map((text) => ({ text, startSeconds, endSeconds, confidence: 0.95, place: word, doubt: true }));
    const leftOut = this.last === null ? 0 : place - this.last - 1;
    if (leftOut > 0 && leftOut <= MAX_LEFT_OUT) {
      const from = this.last! + 1;
      this.waiting.push({ heard: [], instead: Array.from({ length: leftOut }, (_, i) => asWritten(from + i)).flat(), from, to: place - 1, since: startSeconds, due });
    }
    this.last = place;
    const right = heard.every((word) => word.part === undefined) && heard.map((word) => word.text).join(" ") === this.texts[place];
    if (right) this.second.follow(place, startSeconds);
    this.waiting.push({ heard, instead: right ? null : asWritten(place), from: place, to: place, since: startSeconds, due });
  }

  /** Whether the next word out waits for the second listener. */
  get undecided() {
    return this.waiting.some((word) => word.instead !== null);
  }

  /** The words decided by now, in order. */
  take(nowSeconds: number, ending: boolean): AgreedWord[] {
    const out: AgreedWord[] = [];
    while (this.waiting.length) {
      const { heard, instead, from, to, since, due } = this.waiting[0];
      if (!instead || !this.second.follows(from)) out.push(...this.marked(heard));
      else if (this.second.suspects(from, to, since)) {
        if (heard.length) out.push(...this.marked(heard));
        else this.leap = true;
      } else if (ending || nowSeconds >= due) {
        out.push(...instead);
        this.leap = false;
      } else break;
      this.waiting.shift();
    }
    return out;
  }

  /** The first word after some that both recognizers missed. */
  private marked(heard: ReadWord[]): AgreedWord[] {
    if (!this.leap || !heard.length) return heard;
    this.leap = false;
    return [{ ...heard[0], leap: true }, ...heard.slice(1)];
  }

  /** What to show of the word that waits: it, as heard, and nothing after it. Null when none waits. */
  get shown(): ReadWord[] | null {
    if (!this.waiting.length) return null;
    return this.waiting[0].heard.map((word) => (
      word.part === undefined ? word : { ...word, text: word.text.slice(0, Math.round(word.part * word.text.length)) }
    ));
  }
}
