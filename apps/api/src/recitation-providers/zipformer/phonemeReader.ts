import type { QuranPhonemes } from "./quranPhonemes";
import type { HeardUnit } from "./zipformerModel";

export interface ReadWord {
  text: string;
  startSeconds: number;
  endSeconds: number;
  /** How sure it is that this word, and not another, was said (0..1). */
  confidence: number;
  /**
   * Set when the reader was saying this word and went wrong inside it («الحم» for «الحمد»):
   * the share of its letters said right before that.
   */
  part?: number;
  /** Number in the mushaf of the word it was said for. */
  place?: number;
}

/** Readings this much costlier than the best are dropped. */
const BEAM = 6;
/** With more readings than this open (lost, or sounds that fit nowhere), only the nearest stay. */
const MAX_READINGS = 5_000;
/** Moving to another place: where the reader is known to be, nearby, anywhere. */
const JUMP_EXPECTED = 1.6;
const JUMP_NEAR = 2;
const JUMP_FAR = 3;
const NEAR_WORDS = 40;
/** Leaving a word before its end, per unit left. */
const UNFINISHED = 0.3;
/** A word is settled once every reading this close to the best has it. */
const AGREEMENT = 1;
const MAX_AGREEING = 300;
/** A word this many units back is settled on the best reading, agreed or not. */
const FORCE_UNITS = 14;
/** A word other than the expected one waits for this many units after it. */
const OTHER_WORD_UNITS = 3;
/** With nothing heard for this long, a finished word is settled without the next one. */
const PAUSE_SECONDS = 0.45;
/** The model may miss the first sounds after a pause this long; that is no mistake. */
const ONSET_SECONDS = 0.6;
/** Another word is taken only when it fits the sounds this much better than the mushaf's. */
const OTHER_WORD_MARGIN = 0.75;
/** The first word after a silence starts blurred, so it takes more to call it another word. */
const ONSET_MARGIN = 1.5;
/** The clients' bar for a mistake, given to a word that fits clearly better than the expected one. */
const SURE_CONFIDENCE = 0.88;
/** Log-probability gap at which a unit is surely not the other one. */
const SURE_GAP = 4;
const HISTORY_UNITS = 256;
/**
 * Sounds per second: a measured recitation stays under 5.6; past FAST the model starts to drop
 * and blur sounds, and at FASTEST it does so all the time. Between them the evidence asked for
 * a mistake grows, up to these.
 */
const FAST = 6;
const FASTEST = 9.5;
const PACE_UNITS = 16;
const FAST_MARGIN = 1.5;
const FAST_MISFIT = 0.25;
/** A word this short may be swallowed whole in a fast recitation. */
const SWALLOWED_UNITS = 4;
const SWALLOWED_CONFIDENCE = 0.7;
/**
 * A consonant missing from a word, or plainly another one in its place. At a measured pace the
 * model itself loses about one in a thousand words' consonants; past FAST it loses more, and
 * a word gone wrong inside is not judged.
 */
const MISSING = 0.7;
const OTHER_CONSONANT = 0.9;
/** Between sounds heard less surely than this, a consonant may have gone unheard. */
const CLEAR = 0.7;
/** Heard as surely as this, a near consonant was said, not misheard. */
const SURE = 0.95;
/** From the last sound of a word to the next one, when the reader stopped between them. */
const STOP_SECONDS = 0.9;
/** Silence after which a word left in its middle is not taken up again. */
const CUT_SECONDS = 1;
/** Of a pronunciation the word has elsewhere (before a stop, before another letter). */
const SAME_WORD = 0.35;

/** A word already left behind on some reading; `end === start` when none of it was heard. */
interface Read { word: number; start: number; end: number; before: Read | null }
interface Reading { cost: number; before: Read | null; start: number }

/** Working space of one step, over the whole mushaf; steps never overlap, so all readers share it. */
interface Scratch { cost: Float32Array; before: (Read | null)[]; start: Int32Array; touched: Int32Array }
const scratches = new WeakMap<QuranPhonemes, Scratch>();
function scratchOf(quran: QuranPhonemes): Scratch {
  let scratch = scratches.get(quran);
  if (!scratch) {
    const size = quran.units.length;
    scratch = { cost: new Float32Array(size).fill(Infinity), before: new Array<Read | null>(size).fill(null), start: new Int32Array(size), touched: new Int32Array(size) };
    scratches.set(quran, scratch);
  }
  return scratch;
}

/**
 * Follows a recitation through the mushaf from the phonemes heard.
 *
 * Every unit moves a set of readings, each "the reader is at this unit of the mushaf",
 * along the Quran's whole text: on to the next unit, past one that was missed, over one that
 * does not belong, or, dearly, to the start of any other word. The cheapest reading says
 * where the reader is and which sounds belong to which word. It does not decide that the word
 * was said right: each word is then held against its own sounds, and when another Quran word
 * fits them clearly better, that one is reported. A mistake is therefore never read over.
 */
export class PhonemeReader {
  private positions = new Int32Array(0);
  private readings: Reading[] = [];
  private readonly heard: HeardUnit[] = [];
  /** Units heard so far; `heard` keeps the last of them. */
  private count = 0;
  private dropped = 0;
  private expected = new Set<number>();
  private expectedKey = "";
  /** Units before this one belong to words already settled. */
  private settledUntil = 0;
  private settledWord = -1;

  constructor(private readonly quran: QuranPhonemes) {}

  /** The words ahead of the reader, where the client follows them. Empty: anywhere. */
  expect(words: readonly string[]) {
    const key = words.join(" ");
    if (key === this.expectedKey) return;
    this.expectedKey = key;
    this.expected = new Set(this.quran.find(words));
  }

  /** `heardSeconds`: how much audio the units heard so far cover. */
  read(units: readonly HeardUnit[], heardSeconds: number, settle: "agreed" | "all"): { settled: ReadWord[]; pending: ReadWord[] } {
    const settled: ReadWord[] = [];
    for (const unit of units) {
      this.step(unit);
      this.settleAgreed(settled);
    }
    const quiet = this.heard.length > 0 && heardSeconds - this.heard[this.heard.length - 1].at >= PAUSE_SECONDS;
    if (quiet || settle === "all") this.settleHeard(settled, settle === "all", heardSeconds);
    return { settled, pending: this.pending() };
  }

  /** The words not settled yet, were `units` heard next; nothing of it is kept. */
  peek(units: readonly HeardUnit[]): ReadWord[] {
    const { positions, readings, count, dropped } = this;
    const heard = [...this.heard];
    for (const unit of units) this.step(unit);
    const pending = this.pending();
    this.positions = positions;
    this.readings = readings;
    this.heard.splice(0, this.heard.length, ...heard);
    this.count = count;
    this.dropped = dropped;
    return pending;
  }

  private unit(at: number) {
    return this.heard[at - this.dropped];
  }

  /** The cost of `unit` standing where the mushaf has `id`; small when the model itself wavered. */
  private mismatch(unit: HeardUnit, id: number) {
    const cost = this.quran.substitution[id * this.quran.size + unit.id];
    if (cost <= 0.15) return cost;
    return cost * Math.min(1, Math.max(0, (unit.scores[unit.id] - unit.scores[id]) / SURE_GAP));
  }

  private step(unit: HeardUnit) {
    const { quran } = this;
    const at = this.count;
    this.heard.push(unit);
    this.count += 1;
    if (this.heard.length > HISTORY_UNITS) { this.heard.shift(); this.dropped += 1; }
    const onset = at === 0 || unit.at - this.unit(at - 1).at >= ONSET_SECONDS;
    const scratch = scratchOf(quran);
    let touched = 0;
    let best = Infinity;
    const offer = (position: number, cost: number, before: Read | null, start: number) => {
      if (cost > best + BEAM || cost >= scratch.cost[position]) return;
      if (scratch.cost[position] === Infinity) scratch.touched[touched++] = position;
      scratch.cost[position] = cost;
      scratch.before[position] = before;
      scratch.start[position] = start;
      if (cost < best) best = cost;
    };
    const matches = new Float32Array(quran.size);
    for (let id = 0; id < quran.size; id++) matches[id] = this.mismatch(unit, id);
    const match = (position: number) => matches[quran.units[position]];

    let bestLeave = Infinity;
    let leave: Read | null = null;
    let here = -1;
    const insertion = quran.insertion[unit.id] * Math.min(1, 0.3 + unit.probability);
    // The best reading first: what it costs bounds the rest.
    const first = this.readings.length ? this.bestIndex() : 0;
    for (let n = 0; n < this.positions.length; n++) {
      const i = n === 0 ? first : n <= first ? n - 1 : n;
      let position = this.positions[i];
      let { cost, before, start } = this.readings[i];
      offer(position, cost + insertion, before, start);
      const word = quran.wordOf[position];
      const left = cost + UNFINISHED * Math.min(3, quran.starts[word + 1] - 1 - position);
      if (left < bestLeave) {
        bestLeave = left;
        leave = { word, start, end: at, before };
        here = word;
      }
      // On to the next unit, over any number of missed ones.
      while (cost <= best + BEAM && position + 1 < quran.units.length) {
        const from = quran.wordOf[position];
        position += 1;
        if (quran.wordOf[position] !== from) {
          before = { word: from, start, end: at, before };
          start = at;
        }
        offer(position, cost + match(position), before, start);
        // Sounds the model missed right after a silence are not the reader's omission.
        cost += quran.omission[quran.units[position]] * (onset ? 0.5 : 1);
      }
    }

    const enter = (word: number, cost: number) => {
      const first = quran.starts[word];
      const end = quran.starts[word + 1];
      for (let position = first, missed = 0; position < end && position < first + 3 && cost + missed <= best + BEAM; position++) {
        offer(position, cost + missed + match(position), leave, at);
        missed += quran.omission[quran.units[position]] * (onset ? 0.5 : 1);
      }
    };
    const base = leave ? bestLeave : 0;
    if (here >= 0) {
      for (let word = Math.max(0, here - NEAR_WORDS); word < Math.min(quran.texts.length, here + NEAR_WORDS); word++) enter(word, base + JUMP_NEAR);
    }
    for (const place of this.expected) for (let word = place; word < Math.min(quran.texts.length, place + 3); word++) enter(word, base + (leave ? JUMP_EXPECTED : 0));
    const far = base + (leave ? JUMP_FAR : this.expected.size ? 2 : 0);
    if (far <= best + BEAM) for (const word of quran.startingWith[unit.id]) offer(quran.starts[word], far + match(quran.starts[word]), leave, at);

    let kept: number[] = [];
    for (let i = 0; i < touched; i++) if (scratch.cost[scratch.touched[i]] <= best + BEAM) kept.push(scratch.touched[i]);
    for (let beam = BEAM - 0.5; kept.length > MAX_READINGS && beam > 0; beam -= 0.5) {
      kept = kept.filter((position) => scratch.cost[position] <= best + beam);
    }
    this.positions = Int32Array.from(kept).sort();
    this.readings = Array.from(this.positions, (position) => ({ cost: scratch.cost[position] - best, before: scratch.before[position], start: scratch.start[position] }));
    for (let i = 0; i < touched; i++) {
      scratch.cost[scratch.touched[i]] = Infinity;
      scratch.before[scratch.touched[i]] = null;
    }
  }

  /** Words of a reading not settled yet: those left behind, oldest first, and the one being said. */
  private path(index: number): { done: Read[]; current: Read | null } {
    const { before, start } = this.readings[index];
    const from = this.settledUntil;
    const done: Read[] = [];
    for (let read = before; read; read = read.before) {
      // A word swallowed right after the last settled one has no sounds of its own.
      const swallowed = read.end === from && read.start === from && read.word === this.settledWord + 1;
      if (read.end <= from && !swallowed) break;
      if (read.start >= from) done.push(read);
    }
    // A word settled at a pause may still get a trailing sound; it is not said again.
    const current = start >= from && this.count > from ? { word: this.quran.wordOf[this.positions[index]], start, end: this.count, before } : null;
    return { done: done.reverse(), current };
  }

  private bestIndex() {
    let best = 0;
    for (let i = 1; i < this.readings.length; i++) if (this.readings[i].cost < this.readings[best].cost) best = i;
    return best;
  }

  private settleAgreed(out: ReadWord[]) {
    if (!this.readings.length) return;
    const best = this.path(this.bestIndex()).done;
    if (!best.length) return;
    let agreed = best.length;
    const rivals = this.readings.flatMap((reading, index) => (reading.cost <= AGREEMENT ? [index] : []));
    if (rivals.length > MAX_AGREEING) agreed = 0;
    else for (const index of rivals) {
      const other = this.path(index).done;
      let same = 0;
      while (same < agreed && same < other.length && this.sameWord(best[same], other[same])) same += 1;
      agreed = same;
      if (!agreed) break;
    }
    for (let i = 0; i < best.length; i++) {
      const read = best[i];
      const passed = this.count - read.end;
      const words = this.judge(read);
      if (i >= agreed && passed < FORCE_UNITS) break;
      if (words.some((word) => word.other || word.part !== undefined) && passed < OTHER_WORD_UNITS) break;
      this.settle(read, words, out);
    }
  }

  private sameWord(a: Read, b: Read) {
    return this.quran.texts[a.word] === this.quran.texts[b.word] && Math.abs(a.end - b.end) <= 1;
  }

  /** After a pause the word being said is over, if it was said to its end. */
  private settleHeard(out: ReadWord[], everything: boolean, heardSeconds: number) {
    if (!this.readings.length) return;
    const index = this.bestIndex();
    const { done, current } = this.path(index);
    const position = this.positions[index];
    const finished = position === this.quran.starts[this.quran.wordOf[position] + 1] - 1;
    if (current && finished) done.push(current);
    for (const read of done) this.settle(read, this.judge(read), out);
    if (!current || finished) return;
    // The session may end in the middle of a word; that is no mistake.
    if (everything) this.settle(current, this.judge(current).map(({ part: _part, ...word }) => word), out);
    else if (heardSeconds - this.unit(this.count - 1).at >= CUT_SECONDS) {
      const cut = this.brokenOff(current, position);
      if (cut) this.settle(current, [cut], out);
    }
  }

  /**
   * The word being said, when the reader fell silent inside it. A long vowel or a held nasal is
   * heard only when it ends, so while one is due, or just began, silence proves nothing.
   */
  private brokenOff(read: Read, position: number): ReadWord | null {
    const { quran } = this;
    const last = this.unit(this.count - 1).id;
    if (read.end - read.start < 2 || quran.held(last) || quran.drawn(quran.units[position + 1])) return null;
    if (position + 2 === quran.starts[read.word + 1] && (quran.endsInTanween(read.word) || quran.endsInTaMarbuta(read.word))) return null;
    const said = position - quran.starts[read.word] + 1;
    if (this.fit(read, quran.unitsOf(read.word).subarray(0, said)) >= SAME_WORD) return null;
    return this.cutAt(read, said);
  }

  /** The word as said right up to its unit `at`; null when that is not even its first letter. */
  private cutAt(read: Read, at: number): ReadWord | null {
    const text = this.quran.texts[read.word];
    const letters = Math.floor((text.length * at) / this.quran.unitsOf(read.word).length);
    if (letters < 1 || text.includes(" ")) return null;
    return { ...this.word(text, read.start, read.end, SURE_CONFIDENCE), part: letters / text.length };
  }

  /** The first unit of the word that was left out or said as another consonant; -1 when none was. */
  private wrongAt(read: Read, units: Uint8Array, onset: boolean): number {
    const { quran } = this;
    const heard = Array.from({ length: read.end - read.start }, (_, i) => this.unit(read.start + i)).filter(Boolean);
    const width = units.length + 1;
    const cost = new Float64Array((heard.length + 1) * width);
    const step = (i: number, j: number) => {
      const extra = i ? cost[(i - 1) * width + j] + quran.insertion[heard[i - 1].id] * Math.min(1, 0.3 + heard[i - 1].probability) : Infinity;
      const missed = j ? cost[i * width + j - 1] + quran.omission[units[j - 1]] : Infinity;
      const said = i && j ? cost[(i - 1) * width + j - 1] + this.mismatch(heard[i - 1], units[j - 1]) : Infinity;
      return { extra, missed, said, least: Math.min(extra, missed, said) };
    };
    for (let i = 0; i <= heard.length; i++) for (let j = 0; j < width; j++) if (i || j) cost[i * width + j] = step(i, j).least;
    const clear = (i: number) => (heard[i]?.probability ?? 1) >= CLEAR;
    // Said one way at a stop and another before the next word.
    const after = this.unit(read.end);
    const stops = !!after && heard.length > 0 && after.at - heard[heard.length - 1].at >= STOP_SECONDS;
    const last = units.length - 1;
    const tanween = quran.endsInTanween(read.word);
    const marbuta = quran.endsInTaMarbuta(read.word);
    let wrong = -1;
    for (let i = heard.length, j = units.length; i || j;) {
      const { missed, said, least } = step(i, j);
      if (said === least) {
        const { id, probability } = heard[i - 1];
        const same = j - 1 === last && (tanween || (marbuta && quran.taMarbuta(id)))
          || (probability < SURE && quran.misheard(id, units[j - 1]));
        if (!same && this.mismatch(heard[i - 1], units[j - 1]) >= OTHER_CONSONANT) wrong = j - 1;
        i -= 1;
        j -= 1;
      } else if (missed === least) {
        j -= 1;
        // A closing noon or meem fades after a long vowel («النعيم»), more so before a silence, where
        // a doubled one («بعولتهن») does too: unheard, not left out.
        const faded = j === last && (tanween || (marbuta && stops) || (quran.nasal(units[j]) && (stops
          ? quran.held(units[j]) || quran.held(units[j - 1])
          : quran.held(units[j - 1]) && i > 0 && quran.held(heard[i - 1].id))));
        if (quran.omission[units[j]] >= MISSING - 0.01 && !faded && clear(i - 1) && clear(i)) wrong = j;
      } else i -= 1;
    }
    // The first sound is often lost to the word before, or to the silence before it.
    return wrong > (onset ? 1 : 0) ? wrong : -1;
  }

  private settle(read: Read, words: ReadWord[], out: ReadWord[]) {
    for (const { text, startSeconds, endSeconds, confidence, part } of words) {
      // One mushaf word may be written with a space; every client counts words by spaces.
      for (const piece of text.split(" ")) out.push({ text: piece, startSeconds, endSeconds, confidence, place: read.word, ...(part === undefined ? {} : { part }) });
    }
    this.settledUntil = read.end;
    this.settledWord = read.word;
    // Readings that split the sounds elsewhere would say settled sounds twice.
    const keep = this.readings.map((reading, i) => ({ reading, position: this.positions[i] })).filter(({ reading, position }) => {
      if (reading.start >= read.end) return true;
      return this.quran.wordOf[position] === read.word && reading.start === read.start;
    });
    if (keep.length && keep.length < this.readings.length) {
      this.positions = Int32Array.from(keep, ({ position }) => position);
      this.readings = keep.map(({ reading }) => reading);
      const best = this.readings[this.bestIndex()].cost;
      for (const reading of this.readings) reading.cost -= best;
    }
  }

  private pending(): ReadWord[] {
    if (!this.readings.length) return [];
    const index = this.bestIndex();
    const { done, current } = this.path(index);
    // A word gone wrong is shown as far as it was said.
    const words: ReadWord[] = done.flatMap((read) => this.judge(read)).map((word) => (
      word.part === undefined ? word : { ...word, text: word.text.slice(0, Math.round(word.part * word.text.length)) }
    ));
    if (!current) return words;
    const first = this.quran.starts[current.word];
    const length = this.quran.starts[current.word + 1] - first;
    const said = this.positions[index] - first + 1;
    if (said >= length) return [...words, ...this.judge(current)];
    // Only the part already said is shown, so a hidden word is not given away early.
    const text = this.quran.texts[current.word];
    const letters = Math.floor((text.length * said) / length);
    if (letters >= 1 && this.fit(current, this.quran.unitsOf(current.word).subarray(0, said)) < OTHER_WORD_MARGIN) {
      words.push(this.word(text.slice(0, letters), current.start, current.end, 0.5));
    }
    return words;
  }

  private word(text: string, start: number, end: number, confidence: number): ReadWord {
    return { text, startSeconds: this.unit(start)?.at ?? 0, endSeconds: (this.unit(end - 1)?.at ?? 0) + 0.08, confidence };
  }

  /** Cost of the units heard in `read` against a pronunciation; gives up beyond `limit`. */
  private fit(read: { start: number; end: number }, units: ArrayLike<number>, limit = Infinity, freeStart = false): number {
    const { quran } = this;
    const m = units.length;
    let row = new Float32Array(m + 1);
    for (let j = 1; j <= m; j++) row[j] = freeStart && j <= 2 && m > 2 ? 0 : row[j - 1] + quran.omission[units[j - 1]];
    for (let at = Math.max(read.start, this.dropped); at < read.end; at++) {
      const unit = this.unit(at);
      const next = new Float32Array(m + 1);
      const extra = quran.insertion[unit.id] * Math.min(1, 0.3 + unit.probability);
      next[0] = row[0] + extra;
      let least = next[0];
      for (let j = 1; j <= m; j++) {
        next[j] = Math.min(row[j - 1] + this.mismatch(unit, units[j - 1]), row[j] + extra, next[j - 1] + quran.omission[units[j - 1]]);
        if (next[j] < least) least = next[j];
      }
      if (least >= limit) return least;
      row = next;
    }
    return row[m];
  }

  /** 0 for a measured recitation, up to 1 for the fastest, around the units ending at `end`. */
  private haste(end: number) {
    const last = Math.min(this.count, end + PACE_UNITS / 2) - 1;
    const first = Math.max(this.dropped, last - PACE_UNITS);
    if (last - first < PACE_UNITS / 2) return 0;
    let seconds = 0;
    // A pause is not slowness.
    for (let at = first + 1; at <= last; at++) seconds += Math.min(0.3, this.unit(at).at - this.unit(at - 1).at);
    return Math.min(1, Math.max(0, ((last - first) / seconds - FAST) / (FASTEST - FAST)));
  }

  /** What was really said where the mushaf has this word. */
  private judge(read: Read): (ReadWord & { other: boolean })[] {
    const { quran } = this;
    const text = quran.texts[read.word];
    const length = read.end - read.start;
    const units = quran.unitsOf(read.word);
    const haste = this.haste(read.end);
    if (length <= 0) {
      if (!haste || units.length > SWALLOWED_UNITS) return [];
      return [{ ...this.word(text, read.start, read.end + 1, SWALLOWED_CONFIDENCE), other: false }];
    }
    const onset = read.start === 0 || (this.unit(read.start - 1) && this.unit(read.start).at - this.unit(read.start - 1).at >= ONSET_SECONDS);
    const own = this.fit(read, units, Infinity, !!onset);
    let sum = 0;
    for (let at = read.start; at < read.end; at++) sum += this.unit(at)?.probability ?? 1;
    const mean = sum / length;
    const right = () => [{ ...this.word(text, read.start, read.end, Math.max(mean, 0.95 - own * 0.1)), other: false }];
    const margin = (onset ? ONSET_MARGIN : OTHER_WORD_MARGIN) + FAST_MARGIN * haste;
    const wrong = own >= MISSING - 0.01 && !haste ? this.wrongAt(read, units, !!onset) : -1;
    const cut = () => {
      const word = wrong > 0 ? this.cutAt(read, wrong) : null;
      if (!word) return null;
      const same = quran.closest((candidate, limit) => this.fit(read, candidate, limit), length, SAME_WORD);
      return same?.text === text ? null : [{ ...word, other: false }];
    };
    if (own < margin) return (length * 2 >= units.length && cut()) || right();
    // Barely begun, then left: the start of a word said again, not a word.
    if (length * 2 < units.length && length <= 2) return [];

    const closest = quran.closest((candidate, limit) => this.fit(read, candidate, limit), length, own - margin + 0.001);
    if (closest && closest.cost <= 0.3 * length) {
      if (closest.text === text) return right();
      // Half the word said right: it was this word, gone wrong, not another.
      return (wrong * 2 >= units.length && cut()) || [{ ...this.word(closest.text, read.start, read.end, Math.max(mean, SURE_CONFIDENCE)), other: true }];
    }
    // The word with others around it: "قال ... الله".
    const split = this.splitExtra(read, units, own);
    if (split) return split;
    if (own <= (0.35 + FAST_MISFIT * haste) * units.length) return cut() ?? right();
    const heard = Array.from({ length }, (_, i) => this.unit(read.start + i)?.id ?? quran.blank);
    const spelled = quran.spell(heard);
    return spelled.length >= 2 ? [{ ...this.word(spelled, read.start, read.end, mean * 0.8), other: true }] : [];
  }

  private splitExtra(read: Read, units: Uint8Array, own: number) {
    if (read.end - read.start < 5) return null;
    let best: { cut: number; before: boolean; cost: number } | null = null;
    for (let cut = read.start + 2; cut <= read.end - 2; cut++) {
      for (const before of [true, false]) {
        const cost = this.fit(before ? { start: cut, end: read.end } : { start: read.start, end: cut }, units);
        if (cost < OTHER_WORD_MARGIN && cost < own - 1.5 && (!best || cost < best.cost)) best = { cut, before, cost };
      }
    }
    if (!best) return null;
    const { cut, before } = best;
    const extra = before ? { start: read.start, end: cut } : { start: cut, end: read.end };
    const size = extra.end - extra.start;
    const other = this.quran.closest((candidate, limit) => this.fit(extra, candidate, limit), size, 0.3 * size);
    const own_ = { ...this.word(this.quran.texts[read.word], before ? cut : read.start, before ? read.end : cut, 0.95), other: false };
    const words = other ? [{ ...this.word(other.text, extra.start, extra.end, SURE_CONFIDENCE), other: true }] : [];
    return before ? [...words, own_] : [own_, ...words];
  }
}
