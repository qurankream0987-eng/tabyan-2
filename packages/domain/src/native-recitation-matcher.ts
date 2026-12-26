import {
  heardTokens,
  QuranLiveMatcher,
  type CanonicalQuranWord,
  type LiveMatch,
} from "./quran-live-matcher";
import {
  RecitationStateEngine,
  type RecitationWordState,
} from "./recitation-state-engine";
import { normalizeQuranText } from "./quran-normalizer";

export type { CanonicalQuranWord };

export interface NativeMatcherDiagnostics {
  mode: "tracking" | "recovery";
  repeatedPosition: boolean;
  skippedRegionWords: number;
  unmatchedTokenCount: number;
  unmatched: boolean;
}

/**
 * What the screen may show for a recited word, from the shared state engine; never raw ASR
 * text. "skipped" is no longer produced (a word left out is a mistake) but stays for results
 * submitted before.
 */
export type NativeWordFeedback = "correct" | "pending" | "mistake" | "skipped" | "corrected" | "peeked";

export interface NativeWordStateChange {
  key: string;
  state: RecitationWordState;
}

export interface NativeRecitationMatch<W extends CanonicalQuranWord = CanonicalQuranWord> {
  current: W | null;
  /**
   * The word being recited now, for the on-screen pointer: it follows partial
   * transcripts forward and never falls back to the last final while the
   * reciter keeps going; a final transcript sets it to what was committed.
   */
  reading: W | null;
  /** Words of the range up to and including `reading` (position, not accuracy). */
  readingWords: number;
  revealedWords: Map<string, number>;
  /** `verseKey:position` of every word a final alignment confirmed; never raw ASR text. */
  confirmedWordKeys: ReadonlySet<string>;
  /**
   * The next word while it is still being said, and how much of it was said (0..1), from a
   * partial that ends in its first letters. Display only. `wrong`: the reader is stopped on
   * this word, having gone wrong inside it after that much.
   */
  saying: { word: W; part: number; wrong?: boolean } | null;
  /** Display state per `verseKey:position`, from the shared recitation state engine. */
  wordFeedback: ReadonlyMap<string, NativeWordFeedback>;
  /** Engine states that changed in this event (for mistake/correction cues). */
  changedWordStates: readonly NativeWordStateChange[];
  /** The reader is stopped on a mistake now; one he went on past stays marked without stopping him. */
  stopped: boolean;
  confidence: number;
  stable: boolean;
  progressionWords: number;
  totalWords: number;
  diagnostics: NativeMatcherDiagnostics;
  /** The shared matcher's own result for this event, before a stop moved the position back. */
  live?: LiveMatch<W>;
  /** Indices behind `changedWordStates`. */
  changedIndices?: readonly number[];
}

/** Local, on-device summary of a general session; not an evaluation. */
export interface NativeRecitationSummary {
  wordsRecited: number;
  totalWords: number;
  /** Every word the reader stopped on, wrong or left out, corrected afterwards or not. */
  confirmedMistakes: number;
  /** Always 0: nothing is skipped; kept for the submitted result's shape. */
  skippedWords: number;
  /** Mistakes the reader corrected by reading the word right. */
  correctedWords: number;
  /** Words revealed by a hint; neither correct nor a mistake. */
  peekedWords: number;
}

/** One word the reader was stopped on, for the session summary. */
export interface NativeRecitationMistake {
  key: string;
  verseKey: string;
  position: number;
  /** The word as printed in the Mushaf. */
  text: string;
  /** What the recognizer heard instead (normalized), or null when the word was left out. */
  heard: string | null;
  /** Read right afterwards, shown by a hint and then read, or never corrected. */
  outcome: "corrected" | "hinted" | "uncorrected";
}

export type NativeRecitationState =
  | "idle"
  | "connecting"
  | "recording"
  | "reconnecting"
  | "paused"
  | "stopped"
  | "error";

export interface NativeRecitationCallbacks {
  onState?: (state: NativeRecitationState, message?: string) => void;
  onMatch?: (match: NativeRecitationMatch) => void;
}

/**
 * How soon a word shows as read:
 * - "whole": as soon as a partial transcript has it whole, exactly as written (never from its first
 *   letters, never a word cut short), and the pointer does not follow partials. For hidden modes:
 *   a word shows only once it has been said in full, without waiting for the final;
 * - "final": only once a final transcript confirms it, and the pointer stays on the last confirmed
 *   word instead of following partials, so a hidden word never shows before it is said in full.
 *   For hidden modes, where showing a word early gives the answer away;
 * - "off": only from the final transcript, after the word is finished; the pointer still
 *   follows partials;
 * - "exact": also from a partial transcript that has it exactly as written, while it is still
 *   said. That is display only: the final transcript alone judges (a word shown early that the
 *   final finds wrong turns into a mistake), and a final that cuts the next word short («كان»
 *   for «كانوا») reads it at once;
 * - "prefix": as "exact", and the pointer also moves to the next word from its first letters
 *   («يوا» for «يوادون»), which shows a hidden word before it is said in full.
 */
export type EarlyReveal = "whole" | "final" | "off" | "exact" | "prefix";

const CONFIDENCE_THRESHOLD = 0.68;
/** Letters a word may begin with before its stem: و ف ب ل and the article. */
const LEADING_PARTICLES = /^(?:[وف]?(?:[بل]?ال|لل)|[وفبل])/;

/** Whether `heard` is the start of `word`, long enough to tell it from other words. */
function startsWord(heard: string, word: string) {
  const squeeze = (text: string) => text.replace(/ا+/g, "ا");
  const whole = squeeze(word);
  const part = squeeze(heard);
  if (part.length >= whole.length || !whole.startsWith(part)) return false;
  return part.replace(LEADING_PARTICLES, "").length >= 2;
}
/** How much of `word` was said when `heard` is its first letters; 0 when it is not. */
function partSaid(heard: string, word: string) {
  return heard && heard.length < word.length && word.startsWith(heard) ? heard.length / word.length : 0;
}

/** Words kept from what was said since the last word taken. */
const MAX_SINCE_PROGRESS = 80;
/** See RecitationEngineOptions.substitutionConfidence. */
const SUBSTITUTION_CONFIDENCE = 0.86;

export interface NativeMatcherOptions {
  substitutionConfidence?: number;
  earlyReveal?: EarlyReveal;
  /** Whether a heard word is a word of the Quran: then it is a wrong word, not a mishearing. */
  isQuranWord?: (token: string) => boolean;
}

/** What the caller knows about the audio a transcript came from; see RecitationStateEngine.apply. */
export interface TranscriptContext {
  audioReliable?: boolean;
  confirmationEligible?: boolean;
  /** For each word, the share of it said right before the reader went wrong inside it; 1 for a whole word. */
  wordParts?: readonly number[];
}

export function confirmedWordKey(word: Pick<CanonicalQuranWord, "verseKey" | "position">) {
  return `${word.verseKey}:${word.position}`;
}

function tokenCount(text: string) {
  return normalizeQuranText(text).split(" ").filter(Boolean).length;
}

/**
 * Native live matcher: the shared web matcher and mistake engine behind the
 * controller's `feed(text, itemId, isFinal)` contract. Partials move the pointer and, with
 * earlyReveal, show the next words heard exactly as read; words are committed and judged from
 * final transcripts only.
 * Strict: a wrong or missing word stops the reader on it until it is read right, shown by a
 * hint, or he goes on with the next four words right (it stays a mistake). A reader who jumps
 * to another ayah stays stopped.
 */
/**
 * A word with the letters a recognizer spells either way taken out: the hamza and its seat,
 * alif, ta marbuta as ha, alif maqsura as ya. Two words with one skeleton are one word read.
 */
export function spellingSkeleton(word: string) {
  return word.replace(/[ؤ]/g, "و").replace(/[ئى]/g, "ي").replace(/ة/g, "ه").replace(/[اأإآٱءٰ]/g, "");
}

export class NativeQuranLiveMatcher<W extends CanonicalQuranWord = CanonicalQuranWord> {
  /** Shared with the web reader, which shows its own sheets from them. */
  readonly matcher: QuranLiveMatcher<W>;
  readonly engine: RecitationStateEngine;
  private readonly indexByKey = new Map<string, number>();
  private readonly confirmedIndices = new Set<number>();
  private readingIndex = -1;
  private lastEvent = "";
  private lastResult: NativeRecitationMatch<W> | null = null;
  /** Words a partial heard exactly as written, shown as read until the final judges them. */
  private readonly early = new Set<number>();
  private saying: { index: number; part: number; wrong?: boolean } | null = null;
  /** The last word the reader went wrong inside of, and how much of it he said right. */
  private cut: { index: number; part: number } | null = null;

  /**
   * What was heard since the last word taken: once the reader is stopped, whether he went on past
   * the stop. Words wait here before the stop too, since it may only be known some finals later.
   */
  private sinceProgress: string[] = [];
  /** How many of them, at the start, are words taken (said in the same breath as what followed). */
  private taken = 0;

  private readonly earlyReveal: EarlyReveal;

  constructor(private readonly words: W[], options: NativeMatcherOptions = {}) {
    this.earlyReveal = options.earlyReveal ?? "exact";
    this.matcher = new QuranLiveMatcher(words, {
      generalPositionFollowing: true,
      ignoreOptionalBasmala: true,
      confidenceThreshold: CONFIDENCE_THRESHOLD,
      commitPartials: false,
      commitCutHeads: this.earlyReveal === "exact" || this.earlyReveal === "prefix",
      isQuranWord: options.isQuranWord,
    });
    this.engine = new RecitationStateEngine({
      strict: true,
      wordAt: (index) => this.matcher.wordAt(index),
      substitutionConfidence: options.substitutionConfidence ?? SUBSTITUTION_CONFIDENCE,
    });
    this.indexWords();
  }

  appendWords(nextWords: W[]) {
    this.matcher.appendWords(nextWords);
    this.indexWords();
  }

  setStartPosition(position: { verseKey: string; wordPosition?: number }) {
    if (!this.matcher.setStartPosition(position)) return false;
    this.engine.setStart(this.matcher.committedIndex());
    this.confirmedIndices.clear();
    this.early.clear();
    this.saying = null;
    this.cut = null;
    this.sinceProgress = [];
    this.taken = 0;
    this.readingIndex = this.matcher.committedIndex() - 1;
    this.lastEvent = "";
    this.lastResult = null;
    return true;
  }

  /**
   * The next words at the place being followed, for the recognizer to prefer.
   * Starts at a word the reader was stopped on, otherwise at the next word.
   */
  expectedWords(count = 12): string[] {
    const start = this.engine.strictHoldAt ?? this.matcher.committedIndex();
    const words: string[] = [];
    for (let index = start; words.length < count; index += 1) {
      const text = this.matcher.wordAt(index)?.normalizedText;
      if (!text) break;
      words.push(text);
    }
    return words;
  }

  feed(text: string, itemId: string, isFinal: boolean, wordConfidences?: number[], context?: TranscriptContext): NativeRecitationMatch<W> {
    const eventKey = `${itemId}:${isFinal}:${text}`;
    if (eventKey === this.lastEvent && this.lastResult) {
      return { ...this.lastResult, stable: false, changedWordStates: [], changedIndices: [] };
    }
    this.lastEvent = eventKey;
    const committedBefore = this.matcher.committedIndex();
    const tokens = text.split(" ");
    const parts = isFinal && context?.wordParts?.length === tokens.length ? context.wordParts : null;
    // Heard through poor audio, a letter missing from a word says nothing about the reader.
    const judged = parts?.some((part) => part < 1) && context?.audioReliable !== false && context?.confirmationEligible !== false;
    const steps = parts && judged
      ? this.stepParts(tokens, parts, itemId, wordConfidences, context)
      : [this.step(text, itemId, isFinal, wordConfidences, context)];
    const whole = parts && judged ? tokens.filter((_, at) => parts[at] >= 1).join(" ") : text;
    if (isFinal) this.goOn(whole, itemId, committedBefore, steps, context);
    const live = steps[steps.length - 1].live;
    const changed = new Set(steps.flatMap((step) => step.changed));
    const committed = this.matcher.committedIndex();
    const hold = this.engine.strictHoldAt;
    if (hold !== null) this.readingIndex = hold - 1;
    else if (this.earlyReveal === "final") this.readingIndex = committed - 1;
    // A word a partial had whole stays shown while the recognizer revises its guess or the
    // final has not taken it yet: only a stop on a mistake (the hold above) takes it back.
    // Snapping back to the last final made words, and at a page end the page, blink.
    else if (this.earlyReveal === "whole") this.readingIndex = Math.max(this.readingIndex, committed - 1);
    // A partial that does not align (a half-heard word, noise) keeps the
    // pointer where it is instead of snapping back to the last final.
    else if (isFinal && live.stable) this.readingIndex = committed - 1;
    else this.readingIndex = Math.max(this.readingIndex, live.provisionalIndex, committed - 1);
    this.updateEarly(text, isFinal, committed, hold);
    if (!isFinal && hold === null && this.earlyReveal === "prefix") this.followWordStart(text, committed);
    for (const op of steps.flatMap((step) => [...step.live.committedOps, ...step.live.revisitOps])) {
      if (op.kind === "extra" || op.index >= committed || op.index === hold) continue;
      // A short word the recognizer dropped, taken as heard, was recited too.
      if (op.kind !== "skip" || this.engine.stateAt(op.index) === "CORRECT") this.confirmedIndices.add(op.index);
    }
    const changedWordStates: NativeWordStateChange[] = [];
    for (const index of changed) {
      const word = this.matcher.wordAt(index);
      if (word) changedWordStates.push({ key: confirmedWordKey(word), state: this.engine.stateAt(index) });
    }
    this.lastResult = {
      current: live.current,
      reading: this.matcher.wordAt(this.readingIndex) ?? null,
      readingWords: this.readingIndex + 1,
      revealedWords: this.matcher.revealedSnapshot(),
      confirmedWordKeys: this.confirmedKeys(),
      saying: this.sayingWord(),
      wordFeedback: this.wordFeedback(),
      changedWordStates,
      stopped: hold !== null,
      confidence: live.confidence,
      stable: live.stable,
      progressionWords: this.confirmedIndices.size,
      totalWords: this.words.length,
      diagnostics: this.diagnostics(live, text, committedBefore),
      live,
      changedIndices: [...changed],
    };
    return this.lastResult;
  }

  /** One transcript through the matcher and the engine. */
  private step(text: string, itemId: string, isFinal: boolean, wordConfidences?: number[], context?: TranscriptContext): { live: LiveMatch<W>; changed: number[] } {
    const live = this.matcher.feed({ text, itemId, isFinal, wordConfidences });
    const update = this.engine.apply(live, context);
    // Stopped on a mistake: the matcher goes back to it, and words said past it are not taken.
    if (update.rewindTo !== null) this.matcher.rewindTo(update.rewindTo);
    return { live, changed: update.changed };
  }

  /** A final some of whose words went wrong inside: each is judged in its place between the others. */
  private stepParts(tokens: string[], parts: readonly number[], itemId: string, wordConfidences?: number[], context?: TranscriptContext) {
    const steps: { live: LiveMatch<W>; changed: number[] }[] = [];
    let from = 0;
    const whole = (to: number) => {
      if (to > from || !steps.length) steps.push(this.step(tokens.slice(from, to).join(" "), `${itemId}~${from}`, true, wordConfidences?.slice(from, to), context));
    };
    parts.forEach((part, at) => {
      if (part >= 1) return;
      whole(at);
      const cut = this.stepCut(normalizeQuranText(tokens[at]), part, steps[steps.length - 1].live, context);
      if (cut) steps.push(cut);
      from = at + 1;
    });
    if (from < tokens.length) whole(tokens.length);
    return steps;
  }

  /**
   * The word due was begun and not said to its end, or gone wrong inside: a wrong word. One that
   * is not due (an earlier word said again) is no word read and no mistake.
   */
  private stepCut(text: string, part: number, last: LiveMatch<W>, context?: TranscriptContext): { live: LiveMatch<W>; changed: number[] } | null {
    const index = this.engine.strictHoldAt ?? this.matcher.committedIndex();
    if (this.matcher.wordAt(index)?.normalizedText !== text) return null;
    this.cut = { index, part };
    if (this.engine.strictHoldAt !== null) return null;
    const live: LiveMatch<W> = {
      ...last,
      committedIndex: index + 1,
      provisionalIndex: -1,
      committedOps: [{ kind: "substitution", index, heard: text.slice(0, Math.round(part * text.length)), cost: 1, confidence: 1 }],
      revisitOps: [],
      confidence: 1,
      stable: true,
      mode: "tracking",
    };
    const update = this.engine.apply(live, context);
    if (update.rewindTo === null) this.matcher.advanceTo(index + 1);
    return { live, changed: update.changed };
  }

  /**
   * A reader stopped on a word who goes on reading right after it is followed again, the word
   * left a mistake. What he said after those words is then judged as usual, so it may stop him again.
   */
  private goOn(text: string, itemId: string, committedBefore: number, steps: { live: LiveMatch<W>; changed: number[] }[], context?: TranscriptContext) {
    let from = committedBefore;
    let said = heardTokens(text);
    for (let round = 1; ; round += 1) {
      const progress = this.matcher.committedIndex() - from;
      let heard = [...this.sinceProgress, ...said];
      // Words taken are the first of those waiting: a final may place the ones before it as well.
      if (progress !== 0) {
        heard = heard.slice(this.taken);
        this.taken = Math.min(heard.length, Math.max(0, progress));
      }
      if (heard.length > MAX_SINCE_PROGRESS) {
        this.taken = Math.max(0, this.taken - (heard.length - MAX_SINCE_PROGRESS));
        heard = heard.slice(-MAX_SINCE_PROGRESS);
      }
      this.sinceProgress = heard;
      const stop = this.engine.strictHoldAt;
      if (stop === null) return;
      const mistake = this.engine.mistakeAt(stop);
      const continuation = this.matcher.continuationAfter(stop, heard, mistake?.kind === "WRONG_WORD", this.taken);
      if (!continuation) return;
      this.sinceProgress = [];
      this.taken = 0;
      const changed = this.engine.continuePast(continuation);
      this.matcher.advanceTo(continuation.next);
      for (const index of continuation.read) this.confirmedIndices.add(index);
      const last = steps[steps.length - 1];
      steps.push({
        changed,
        live: {
          ...last.live,
          current: this.matcher.wordAt(continuation.next - 1),
          committedIndex: continuation.next,
          provisionalIndex: -1,
          committedOps: [],
          revisitOps: [],
          confidence: 1,
          stable: true,
          mode: "tracking",
        },
      });
      said = heard.slice(continuation.consumed);
      if (!said.length) return;
      from = continuation.next;
      steps.push(this.step(said.join(" "), `${itemId}+${round}`, true, undefined, context));
    }
  }

  /**
   * Hint for a reciter who is stuck: reveals the word after the reading pointer
   * (level 1), the next three words (2) or the rest of that ayah (3). Hinted
   * words are recorded as peeks, never as correct words or mistakes; a hint on the
   * word the reader is stopped on ends the stop, and the rest of an ayah moves him
   * on to the next one.
   */
  peek(level: 1 | 2 | 3): NativeRecitationMatch<W> | null {
    const start = this.engine.strictHoldAt ?? Math.max(this.readingIndex + 1, this.matcher.committedIndex());
    const first = this.matcher.wordAt(start);
    if (!first) return null;
    const indices: number[] = [];
    const limit = level === 1 ? 1 : level === 2 ? 3 : Number.POSITIVE_INFINITY;
    for (let index = start; indices.length < limit; index += 1) {
      const word = this.matcher.wordAt(index);
      if (!word || (level === 3 && word.verseKey !== first.verseKey)) break;
      indices.push(index);
    }
    this.early.clear();
    this.saying = null;
    this.engine.peekIndices(indices);
    // The rest of the ayah shown: the reader goes on from the next ayah. Saying the shown
    // words anyway still works (they are a repeat behind the pointer).
    if (level === 3 && indices.length) {
      const next = indices[indices.length - 1] + 1;
      if (this.matcher.advanceTo(next)) {
        this.engine.setStart(next);
        this.readingIndex = next - 1;
      }
    }
    const base = this.lastResult ?? this.emptyResult();
    this.lastResult = {
      ...base,
      reading: this.matcher.wordAt(this.readingIndex) ?? null,
      readingWords: this.readingIndex + 1,
      revealedWords: this.matcher.revealedSnapshot(),
      saying: null,
      wordFeedback: this.wordFeedback(),
      changedWordStates: [],
      changedIndices: [],
      stopped: this.engine.strictHoldAt !== null,
      stable: false,
    };
    return this.lastResult;
  }

  /**
   * Ends the local session: unconfirmed deviations are dropped (never counted as
   * mistakes) and the summary reflects exactly what the screen showed.
   */
  finish(): NativeRecitationSummary {
    this.engine.finalize();
    const summary: NativeRecitationSummary = {
      wordsRecited: this.confirmedIndices.size,
      totalWords: this.words.length,
      confirmedMistakes: 0,
      skippedWords: 0,
      correctedWords: 0,
      peekedWords: 0,
    };
    for (const feedback of this.wordFeedback().values()) {
      if (feedback === "corrected") summary.correctedWords += 1;
      else if (feedback === "peeked") summary.peekedWords += 1;
    }
    // Every stop counts as a mistake, the ones corrected after it too.
    summary.confirmedMistakes = this.engine.mistakeRecords().filter((record) => record.status !== "dismissed").length;
    return summary;
  }

  /** Every word the reader was stopped on, in reading order; call after finish(). */
  mistakes(): NativeRecitationMistake[] {
    const list: (NativeRecitationMistake & { index: number })[] = [];
    for (const record of this.engine.mistakeRecords()) {
      if (record.status === "dismissed") continue;
      const key = `${record.verseKey}:${record.position}`;
      const index = this.indexByKey.get(key);
      if (index === undefined) continue;
      const event = this.engine.mistakeAt(index);
      list.push({
        index,
        key,
        verseKey: record.verseKey,
        position: record.position,
        text: this.matcher.wordAt(index)?.displayText ?? "",
        heard: record.kind === "WRONG_WORD" ? event?.heard ?? null : null,
        outcome: this.engine.stateAt(index) === "PEEKED" ? "hinted" : record.status === "corrected" ? "corrected" : "uncorrected",
      });
    }
    return list.sort((a, b) => a.index - b.index).map(({ index: _index, ...mistake }) => mistake);
  }

  /** Words the engine flagged, for a submitted assignment; call after finish(). */
  flaggedWords(): { key: string; kind: Exclude<NativeWordFeedback, "correct" | "pending"> }[] {
    const flagged: { key: string; kind: Exclude<NativeWordFeedback, "correct" | "pending"> }[] = [];
    for (const [key, feedback] of this.wordFeedback()) {
      if (feedback !== "correct" && feedback !== "pending") flagged.push({ key, kind: feedback });
    }
    return flagged;
  }

  /**
   * The next words a partial has exactly as written, from the committed position. The last
   * token counts only when it is long enough not to be the start of a longer word still being
   * said («او» may become «اولئك»). Cleared by every final, which judges those words itself.
   */
  private updateEarly(text: string, isFinal: boolean, committed: number, hold: number | null) {
    this.early.clear();
    if (hold !== null) {
      // Stopped: his next try at the word shows as he says it, until then how far he got.
      const word = this.matcher.wordAt(hold);
      const last = normalizeQuranText(text).split(" ").pop() ?? "";
      const part = word && !isFinal ? partSaid(last, word.normalizedText) : 0;
      this.saying = part ? { index: hold, part } : this.cut?.index === hold ? { ...this.cut, wrong: true } : null;
      return;
    }
    // A final takes the words before the one being said, which goes on.
    if (isFinal && this.saying && this.saying.index >= committed) return;
    const before = this.saying;
    this.saying = null;
    if (isFinal || this.earlyReveal === "off" || this.earlyReveal === "final") return;
    // "whole" takes a word the recognizer spells another way; the others need its letters as written.
    const squeeze = this.earlyReveal === "whole" ? spellingSkeleton : (word: string) => word.replace(/ا+/g, "ا");
    const heard = normalizeQuranText(text).split(" ").filter(Boolean);
    for (let k = 0; k < heard.length; k += 1) {
      const word = this.matcher.wordAt(committed + k);
      if (!word) break;
      const full = squeeze(word.normalizedText);
      const said = squeeze(heard[k]);
      if (!said || (k < heard.length - 1 ? said !== full : !this.lastWordHeard(said, full))) {
        const part = partSaid(heard[k], word.normalizedText);
        // The recognizer revises its guess; the word on screen does not run backwards.
        if (part) this.saying = { index: committed + k, part: before?.index === committed + k ? Math.max(before.part, part) : part };
        break;
      }
      this.early.add(committed + k);
    }
    if (this.early.size) this.readingIndex = Math.max(this.readingIndex, committed + this.early.size - 1);
  }

  private sayingWord() {
    const word = this.saying && this.matcher.wordAt(this.saying.index);
    return this.saying && word ? { word, part: this.saying.part, ...(this.saying.wrong ? { wrong: true } : {}) } : null;
  }

  /** The last token of a partial is its whole word, and not one that may still be growing. */
  private lastWordHeard(said: string, full: string) {
    if (!said || said !== full) return false;
    // «او» may still become «اولئك»; "whole" shows a short word once heard (its final judges it).
    return said.length >= 3 || this.earlyReveal === "whole";
  }

  /**
   * The reader has begun the next word: a partial ending in its first letters moves the pointer
   * onto it. Not when those letters also begin the word the pointer is on (it may still be forming).
   */
  private followWordStart(text: string, committed: number) {
    const heard = normalizeQuranText(text).split(" ").filter(Boolean);
    const last = heard[heard.length - 1];
    if (!last) return;
    const next = Math.max(this.readingIndex + 1, committed);
    const word = this.matcher.wordAt(next);
    const current = this.matcher.wordAt(next - 1);
    if (!word || !startsWord(last, word.normalizedText)) return;
    if (current && next - 1 >= committed && (current.normalizedText === last || startsWord(last, current.normalizedText))) return;
    this.readingIndex = next;
  }

  private indexWords() {
    this.words.forEach((word, index) => this.indexByKey.set(confirmedWordKey(word), index));
  }

  private confirmedKeys() {
    const keys = new Set<string>();
    for (const index of this.confirmedIndices) {
      const word = this.matcher.wordAt(index);
      if (word) keys.add(confirmedWordKey(word));
    }
    return keys;
  }

  private wordFeedback() {
    const feedback = new Map<string, NativeWordFeedback>();
    for (const [key, state] of this.engine.visibleStates(true)) {
      const index = this.indexByKey.get(key);
      if (index === undefined) continue;
      const value = this.feedbackFor(state);
      if (value) feedback.set(key, value);
    }
    for (const index of this.early) {
      const word = this.matcher.wordAt(index);
      if (word && !feedback.has(confirmedWordKey(word))) feedback.set(confirmedWordKey(word), "correct");
    }
    return feedback;
  }

  private feedbackFor(state: RecitationWordState): NativeWordFeedback | null {
    switch (state) {
      case "CORRECT":
        return "correct";
      case "CORRECTED":
        return "corrected";
      case "PEEKED":
        return "peeked";
      case "POSSIBLE_ERROR":
        return "pending";
      case "CONFIRMED_ERROR":
        return "mistake";
      default:
        return null;
    }
  }

  private emptyResult(): NativeRecitationMatch<W> {
    return {
      current: null,
      reading: this.matcher.wordAt(this.readingIndex) ?? null,
      readingWords: this.readingIndex + 1,
      revealedWords: new Map(),
      confirmedWordKeys: this.confirmedKeys(),
      saying: null,
      wordFeedback: this.wordFeedback(),
      changedWordStates: [],
      stopped: this.engine.strictHoldAt !== null,
      confidence: 0,
      stable: false,
      progressionWords: this.confirmedIndices.size,
      totalWords: this.words.length,
      diagnostics: { mode: "tracking", repeatedPosition: false, skippedRegionWords: 0, unmatchedTokenCount: 0, unmatched: false },
    };
  }

  private diagnostics(live: LiveMatch, text: string, committedBefore: number): NativeMatcherDiagnostics {
    const unmatched = live.confidence < CONFIDENCE_THRESHOLD;
    return {
      mode: live.mode,
      repeatedPosition: live.stable && live.committedIndex <= committedBefore && live.revisitOps.length > 0,
      skippedRegionWords: live.committedOps.filter((op) => op.kind === "skip").length,
      unmatchedTokenCount: unmatched
        ? tokenCount(text)
        : live.committedOps.filter((op) => op.kind === "extra").length,
      unmatched,
    };
  }
}
