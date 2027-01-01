/**
 * Where in the Quran a reader is, from the words heard, when it is not the place being
 * followed: the open page starts with the end of another surah, or he reads another surah.
 *
 * It only says where to go on following; it never judges a word. A place counts once
 * MIN_RUN words in a row are written there and nowhere else, so shared phrases wait for
 * the words that tell them apart.
 */
import { spellingSkeleton } from "./native-recitation-matcher";
import { queryTokens, type QuranSearchIndex } from "./quran-search";

const MIN_RUN = 5;
/** Another place with nearly as long a run may be the right one, misheard by a word. */
const RUN_MARGIN = 2;
/** Said before every surah, the basmala alone does not make it al-Fatiha. */
const BASMALA_WORDS = 4;
const MAX_HEARD = 24;
/** Once a reader is followed, only the first words of another surah move him. */
const SURAH_OPENING = 12;
/** A reader followed at least this many words who is just ahead has skipped, not moved. */
const PLACED_WORDS = 3;
const NEAR_WORDS = 40;
/** A surah is over, or a basmala was said: this many words that open one surah only are enough. */
const OPENING_RUN = 2;
/** One word is, when no other surah opens with it or with one like it, and it is this long («كهيعص», «والعصر»). */
const ONE_WORD_LETTERS = 4;
/** And this many words are waited for before they are judged as the surah printed next. */
const MAX_OPENING = 8;
/** Or this many, while they are still words that open a surah. */
const MAX_ALIKE = 14;
const OPENING_SHARE = 0.5;
/** Said between two surahs, before the words that tell which one comes. */
const BETWEEN = new Set("امين صدق العظيم اعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم".split(" ").map(spellingSkeleton));

/**
 * A surah is also told by the letters of its opening, whatever words they were heard as: a letter
 * heard right counts one, a letter wrong, missing or added takes this much away.
 */
const LETTER_ERROR = 1.5;
/** Letters of each opening that are compared. */
const OPENING_LETTERS = 70;
/** Enough of one opening once a surah is over or a basmala was said, and how far ahead of any other. */
const SURE_OPENING = 8;
const SURE_LEAD = 3;
/** In the middle of a surah it takes more, and the words must not fit what is read there. */
const SURE_INSIDE = 10;
const SURE_LEAD_INSIDE = 4;
const WORDS_INSIDE = 3;
/** Enough to fetch a surah's page early; wrong now and then, it only costs a small download. */
const LIKELY_OPENING = 5;
const LIKELY_INSIDE = 7;
/** Words around the reader that his own reading is looked for in. */
const READ_BEHIND = 30;
const READ_AHEAD = 60;

/**
 * How well the end of what is heard fits a text, from the text's first letter on, or from any with
 * `anywhere`. What was said before the fit costs nothing. Letters are taken as they come, so each
 * word costs only its own letters: an old phone has 114 openings to compare.
 */
class LetterFit {
  score = 0;
  /** Letters heard before the best fit begins, and letters of the text it reaches. */
  from = 0;
  end = 0;
  private heard = 0;
  private readonly row: Float32Array;
  private readonly begun: Int32Array;

  constructor(private readonly text: string, private readonly anywhere = false) {
    this.row = new Float32Array(text.length + 1);
    this.begun = new Int32Array(text.length + 1);
    this.restart();
  }

  restart() {
    this.score = 0;
    this.from = 0;
    this.end = 0;
    this.heard = 0;
    this.begun.fill(0);
    for (let j = 0; j < this.row.length; j += 1) this.row[j] = this.anywhere ? 0 : -j * LETTER_ERROR;
  }

  copy() {
    const { score, from, end, heard } = this;
    return { score, from, end, heard, row: this.row.slice(), begun: this.begun.slice() };
  }

  put({ row, begun, ...rest }: ReturnType<LetterFit["copy"]>) {
    Object.assign(this, rest);
    this.row.set(row);
    this.begun.set(begun);
  }

  hear(letters: string) {
    const { row, begun, text } = this;
    for (let i = 0; i < letters.length; i += 1) {
      const letter = letters.charCodeAt(i);
      this.heard += 1;
      let diagonal = row[0];
      let diagonalBegun = begun[0];
      begun[0] = this.heard;
      for (let j = 1; j <= text.length; j += 1) {
        let score = diagonal + (letter === text.charCodeAt(j - 1) ? 1 : -LETTER_ERROR);
        let start = diagonalBegun;
        diagonal = row[j];
        diagonalBegun = begun[j];
        if (row[j] - LETTER_ERROR > score) { score = row[j] - LETTER_ERROR; start = begun[j]; }
        if (row[j - 1] - LETTER_ERROR > score) { score = row[j - 1] - LETTER_ERROR; start = begun[j - 1]; }
        if (this.anywhere && score < 0) { score = 0; start = this.heard; }
        row[j] = score;
        begun[j] = start;
      }
    }
    let best = 0;
    for (let j = 1; j < row.length; j += 1) if (row[j] > row[best]) best = j;
    this.score = row[best];
    this.from = begun[best];
    this.end = best;
  }
}

export interface FollowedPlace {
  /** The next word expected; null when there is none. */
  next: { verseKey: string; position: number } | null;
  /** The surah before it ended there, with no more words loaded. */
  atEnd?: boolean;
  /** Words taken as read since following began. */
  placed: number;
  visiblePage: number;
}

export interface RecitationPlace {
  verseKey: string;
  position: number;
  page: number;
  /** What was heard from that word on, to be judged there. */
  heard: string[];
}

interface FlatWord { verseKey: string; surah: number; position: number; page: number; text: string }

export class RecitationPlaceFinder {
  private readonly words: FlatWord[] = [];
  private readonly places = new Map<string, number[]>();
  private readonly indexByKey = new Map<string, number>();
  private readonly surahStart = new Map<number, number>();
  private heard: string[] = [];
  private followed = false;
  /** Words heard since a surah ended or a basmala was said; null while one is being read. */
  private opening: string[] | null = null;
  /** The surah being read or printed next, which needs no move. */
  private expected: number | null = null;
  /** The surah before was read here, so words that do not open the next one may open another. */
  private afterSurah = false;
  /** A surah was read to its end, or the basmala said: what opens now is a surah. */
  private opens = false;
  private waiting = false;
  /** Moved once this session: he no longer begins. */
  private moved = false;
  private readonly openings: { surah: number; letters: string; fit: LetterFit }[] = [];
  /** Letters heard since following began. */
  private lettersHeard = 0;
  /** A surah ended or a basmala was said, and the words since then. */
  private boundary = false;
  private wordsSince = 0;

  constructor(index: QuranSearchIndex) {
    index.rows.forEach(([verseKey, page], row) => {
      const surah = Number(verseKey.split(":")[0]);
      index.tokens[row].forEach((token, i) => {
        const at = this.words.length;
        const text = spellingSkeleton(token);
        if (!/[ء-ي]/.test(text)) return; // The number of 2:181, and a mark in 27:26.
        this.words.push({ verseKey, surah, position: i + 1, page, text });
        this.indexByKey.set(`${verseKey}:${i + 1}`, at);
        if (!this.surahStart.has(surah)) this.surahStart.set(surah, at);
        const list = this.places.get(text);
        if (list) list.push(at);
        else this.places.set(text, [at]);
      });
    });
    for (const surah of this.surahStart.keys()) {
      const letters = this.lettersFrom(this.openingAt(surah), OPENING_LETTERS);
      this.openings.push({ surah, letters, fit: new LetterFit(letters) });
    }
  }

  private get basmalaInside() {
    return this.indexByKey.get("27:30:5");
  }

  private restartLetters() {
    this.wordsSince = 0;
    this.lettersHeard = 0;
    for (const { fit } of this.openings) fit.restart();
  }

  /** Following starts again at another place (or a new session). */
  reset() {
    this.heard = [];
    this.restartLetters();
    this.boundary = false;
    this.followed = false;
    this.opening = null;
    this.waiting = false;
  }

  /** The words since the last surah are not of the one printed next: which surah they open is not sure yet, so they are not judged. */
  get undecided() {
    return this.waiting;
  }

  /** The page of a surah that is probably being begun, to have it ready before that is sure; null when none is. */
  get likelyPage(): number | null {
    if (!this.lettersHeard) return null;
    const best = this.openings.reduce((a, b) => (b.fit.score > a.fit.score ? b : a));
    const enough = this.boundary && this.wordsSince <= MAX_ALIKE ? LIKELY_OPENING : LIKELY_INSIDE;
    return best.fit.score >= enough ? this.words[this.openingAt(best.surah)].page : null;
  }

  /**
   * The page of the surah a partial transcript is already in, to be opened while its words are still
   * being settled. A short last word may be the start of another, so it does not count. Nothing is
   * remembered: only final transcripts move the following.
   */
  foresee(text: string, place: FollowedPlace): number | null {
    const tokens = queryTokens(text);
    if (spellingSkeleton(tokens[tokens.length - 1] ?? "").length < ONE_WORD_LETTERS) tokens.pop();
    if (!tokens.length || !(this.boundary || this.endsWithin(place, tokens.length))) return null;
    const { heard, opening, followed, expected, afterSurah, opens, waiting, moved, lettersHeard, boundary, wordsSince } = this;
    const fits = this.openings.map(({ fit }) => fit.copy());
    this.heard = [...heard];
    this.opening = opening && [...opening];
    const found = this.hear(tokens.join(" "), place);
    Object.assign(this, { heard, opening, followed, expected, afterSurah, opens, waiting, moved, lettersHeard, boundary, wordsSince });
    this.openings.forEach(({ fit }, i) => fit.put(fits[i]));
    return found && found.position === 1 && found.verseKey.endsWith(":1") ? found.page : null;
  }

  /** The surah being read is over within this many words. */
  private endsWithin({ next, atEnd }: FollowedPlace, words: number) {
    const at = next ? this.indexByKey.get(`${next.verseKey}:${next.position}`) : undefined;
    return !!atEnd || (at !== undefined && this.words[Math.min(this.words.length - 1, at + words)].surah !== this.words[at].surah);
  }

  /** Takes a final transcript; returns a place only when following has to move there. */
  hear(text: string, place: FollowedPlace): RecitationPlace | null {
    // One word at a time: a place may be sure in the middle of a long transcript.
    let found: RecitationPlace | null = null;
    // The next word as these words are said, to see a surah end in the middle of them.
    let next = place.next ? this.indexByKey.get(`${place.next.verseKey}:${place.next.position}`) : undefined;
    let atEnd = place.atEnd ?? false;
    let placed = place.placed;
    for (const token of queryTokens(text)) {
      this.heard.push(token);
      if (this.heard.length > MAX_HEARD) this.heard.shift();
      if (found) found.heard.push(token);
      else {
        const inside = this.opening === null;
        this.noteOpening(token, next, atEnd, placed);
        // The surah just finished may be nothing but its opening: only what follows it counts.
        if (inside && this.opening) {
          this.restartLetters();
          this.boundary = true;
        }
        this.wordsSince += 1;
        const letters = spellingSkeleton(token);
        this.lettersHeard += letters.length;
        for (const { fit } of this.openings) fit.hear(letters);
        found = this.beginning(place, placed) ?? this.openingByLetters(next, atEnd, placed) ?? this.openingPlace() ?? this.locate(place);
        if (next !== undefined && !atEnd && spellingSkeleton(token) === this.words[next].text) {
          placed += 1;
          if (next + 1 < this.words.length) next += 1;
          else atEnd = true;
        }
      }
    }
    if (found) {
      this.waiting = false;
      this.moved = true;
    }
    return found;
  }

  /**
   * A reader may begin at any ayah of the open page («الحمد لله» without the basmala, or the middle
   * of the page): the first words he says tell which. Only what he begins with, all of it heard right,
   * and only from an ayah's first word: a word wrong or left out is still a mistake.
   */
  private beginning(place: FollowedPlace, placed: number): RecitationPlace | null {
    if (placed > 0 || this.moved || this.followed || this.heard.length >= MAX_HEARD) return null;
    const said = this.heard.map(spellingSkeleton);
    const next = place.next ? this.indexByKey.get(`${place.next.verseKey}:${place.next.position}`) : undefined;
    for (let from = 0; said.length - from >= OPENING_RUN; from += 1) {
      const begun = said.slice(from);
      if (begun.every((word) => BETWEEN.has(word))) return null;
      const starts = (this.places.get(begun[0]) ?? []).filter((at) => this.words[at].page === place.visiblePage
        && (this.words[at].position === 1 || at === next)
        && begun.every((word, i) => this.words[at + i]?.text === word));
      if (starts.length) {
        if (starts.length > 1 || starts[0] === next) return null;
        const first = this.words[starts[0]];
        return { verseKey: first.verseKey, position: first.position, page: first.page, heard: this.heard.slice(from) };
      }
      if (!BETWEEN.has(said[from])) return null;
    }
    return null;
  }

  private noteOpening(token: string, next: number | undefined, atEnd: boolean, placed: number) {
    const surah = next === undefined ? null : this.words[next].surah;
    const into = next === undefined ? 0 : next - this.surahStart.get(surah!)!;
    if (this.opening === null) {
      const ended = atEnd || (next !== undefined && into === 0);
      const basmala = this.heard.length >= BASMALA_WORDS
        && this.heard.slice(-BASMALA_WORDS).every((word, i) => spellingSkeleton(word) === this.words[i].text)
        && !(next !== undefined && this.words[next].verseKey === "27:30");
      if (!ended && !basmala) return;
      // The surah being begun is the expected one; in the middle of a surah, or past its end, none is.
      this.expected = !atEnd && into <= BASMALA_WORDS ? surah : null;
      this.afterSurah = atEnd || (ended && placed >= PLACED_WORDS);
      this.opening = ended ? [spellingSkeleton(token)] : [];
      this.opens = this.afterSurah || basmala;
      return;
    }
    if (spellingSkeleton(token) === this.words[BASMALA_WORDS - 1].text) this.opens = true;
    this.opening.push(spellingSkeleton(token));
  }

  /** Al-Fatiha opens with the basmala, which opens every surah: it is told by what follows. */
  private openingAt(surah: number) {
    return this.surahStart.get(surah)! + (surah === 1 ? BASMALA_WORDS : 0);
  }

  private lettersFrom(at: number, most: number) {
    let letters = "";
    for (let i = at; i < this.words.length && letters.length < most; i += 1) letters += this.words[i].text;
    return letters.slice(0, most);
  }

  /** The surah whose opening letters were just said, however the words were heard, when it is not the one being read. */
  private openingByLetters(next: number | undefined, atEnd: boolean, placed: number): RecitationPlace | null {
    const inside = !this.boundary || this.wordsSince > MAX_ALIKE;
    // Before the reader is placed anywhere, the general search looks at the whole Quran.
    if (inside && placed < PLACED_WORDS && !this.followed) return null;
    const heard = this.heard.map(spellingSkeleton);
    let best: { surah: number; score: number; from: number; end: number } | null = null;
    let second = 0;
    // The surah being read, or printed next, is compared below, by the same letters.
    const reading = next !== undefined && !atEnd ? this.words[next].surah : null;
    for (const { surah, fit } of this.openings) {
      if (surah === reading) continue;
      const { score, from, end } = fit;
      if (!best || score > best.score) { second = Math.max(second, best?.score ?? 0); best = { surah, score, from, end }; }
      else second = Math.max(second, score);
    }
    if (!best || best.score < (inside ? SURE_INSIDE : SURE_OPENING)) return null;
    if (best.score - second < (inside ? SURE_LEAD_INSIDE : SURE_LEAD)) return null;
    if (next !== undefined) {
      if (inside && this.words[next].surah === best.surah) return null;
      const around = this.words.slice(Math.max(0, next - READ_BEHIND), next + READ_AHEAD).map((word) => word.text).join("");
      const read = new LetterFit(around, true);
      // The same letters only: what he read before them fits his place, and says nothing here.
      const letters = heard.join("");
      read.hear(letters.slice(Math.max(0, letters.length - (this.lettersHeard - best.from))));
      if (best.score - read.score < (inside ? SURE_LEAD_INSIDE : SURE_LEAD)) return null;
    }
    let word = heard.length;
    let letters = this.lettersHeard;
    while (word > 0 && letters > best.from) { word -= 1; letters -= heard[word].length; }
    if (inside && heard.length - word < WORDS_INSIDE) return null;
    // He is told by words heard badly too. Those are not held against him: he is judged from the
    // words heard as they are written, or from the next one, and what came before stays unmarked.
    const first = this.openingAt(best.surah);
    let at = first;
    for (let reached = 0; reached + this.words[at].text.length / 2 <= best.end; at += 1) reached += this.words[at].text.length;
    let kept = 0;
    while (at - kept > first && word + kept < heard.length && heard[heard.length - 1 - kept] === this.words[at - 1 - kept].text) kept += 1;
    const start = this.words[at - kept];
    return { verseKey: start.verseKey, position: start.position, page: start.page, heard: kept ? this.heard.slice(-kept) : [] };
  }

  /** One letter tells «الر تلك» from «الم تلك», and one letter is easily misheard: the words after them decide. */
  private nearlyAnother(surah: number) {
    const own = this.openings.find((opening) => opening.surah === surah)!.fit.score;
    return this.openings.some((opening) => opening.surah !== surah && opening.fit.score > own - SURE_LEAD);
  }

  /** Most of what was said since the last surah is the opening of some surah, not known yet which. */
  private get opensSomeSurah() {
    return Math.max(...this.openings.map(({ fit }) => fit.score)) >= this.lettersHeard * OPENING_SHARE;
  }

  /** The surah whose first words were just said, when it is not the one expected. */
  private openingPlace(): RecitationPlace | null {
    const said = this.opening;
    this.waiting = false;
    if (!said) return null;
    let from = 0;
    let longest = 0;
    let fits: number[] = [];
    // «الرحمن» may still be of the basmala, or open its surah: every start after only such words is tried.
    for (; from < said.length; from += 1) {
      const surahs = [...this.surahStart.keys()].filter((surah) => said.slice(from).every((word, i) => this.words[this.openingAt(surah) + i]?.text === word));
      if (surahs.length) { fits = surahs; longest = said.length - from; break; }
      if (!BETWEEN.has(said[from])) break;
    }
    if (from === said.length) return null; // Only what is said between surahs, so far.
    if (!fits.length) {
      const first = said.findIndex((word) => !BETWEEN.has(word));
      const begun = this.expected !== null && first >= 0 && said[first] === this.words[this.openingAt(this.expected)].text;
      // An ayah from inside another surah needs more words; the general search finds it.
      if (this.afterSurah && !begun && said.length - Math.max(0, first) < (this.opensSomeSurah ? MAX_ALIKE : MAX_OPENING)) {
        this.followed = false;
        this.waiting = true;
      } else this.opening = null;
      return null;
    }
    if (this.expected !== null && fits.includes(this.expected)) {
      if (fits.length === 1 && longest >= OPENING_RUN) this.opening = null;
      return null;
    }
    const enough = longest >= OPENING_RUN || (this.opens && said[from].length >= ONE_WORD_LETTERS && !BETWEEN.has(said[from]));
    if (fits.length === 1 && enough && !this.nearlyAnother(fits[0])) {
      const first = this.words[this.openingAt(fits[0])];
      return { verseKey: first.verseKey, position: first.position, page: first.page, heard: this.heard.slice(-longest) };
    }
    this.waiting = longest < MAX_ALIKE;
    if (!this.waiting) this.opening = null;
    return null;
  }

  private locate(place: FollowedPlace): RecitationPlace | null {
    const said = this.heard.map(spellingSkeleton);
    const last = said.length - 1;
    if (last < MIN_RUN - 1) return null;
    let best = 0;
    let second = 0;
    let end = -1;
    const next = place.next ? this.indexByKey.get(`${place.next.verseKey}:${place.next.position}`) : undefined;
    for (const at of this.places.get(said[last]) ?? []) {
      let run = 1;
      while (run <= last && at - run >= 0 && this.words[at - run].text === said[last - run]) run += 1;
      // Being read where it is followed: nothing to move, and he is settled there.
      if (run >= MIN_RUN && next !== undefined && next > at - run && next <= at + 2) {
        this.followed = true;
        return null;
      }
      if (at - run + 1 < BASMALA_WORDS) run -= BASMALA_WORDS - (at - run + 1);
      // The basmala inside an-Naml, said before another surah («لا اقسم» sounds on like «الا تعلوا»).
      if (at - run + 1 === this.basmalaInside) run -= BASMALA_WORDS;
      if (run > best) { second = best; best = run; end = at; }
      else if (run > second) second = run;
    }
    if (best < MIN_RUN) return null;
    const start = end - best + 1;
    const first = this.words[start];
    // A surah heard from its very first word needs no wider margin: «الر» and «طسم» tell apart
    // surahs whose first ayah goes on alike.
    const margin = start === this.surahStart.get(first.surah) ? 1 : RUN_MARGIN;
    if (best - second < margin) return null;
    if (margin === 1 && this.nearlyAnother(first.surah)) return null;
    if (next !== undefined) {
      const current = this.words[next];
      const sameSurah = first.surah === current.surah;
      if (sameSurah && place.placed >= PLACED_WORDS && Math.abs(start - next) <= NEAR_WORDS) return null;
      if (this.followed) {
        const opening = !sameSurah && start - this.surahStart.get(first.surah)! < SURAH_OPENING;
        const turnedTo = first.page === place.visiblePage && current.page !== place.visiblePage;
        if (!opening && !turnedTo) return null;
      }
    }
    return { verseKey: first.verseKey, position: first.position, page: first.page, heard: this.heard.slice(-best) };
  }
}
