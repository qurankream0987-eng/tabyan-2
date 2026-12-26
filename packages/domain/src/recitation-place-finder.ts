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
/** And this many words are waited for before they are judged as the surah printed next. */
const MAX_OPENING = 8;
/** Said between two surahs, before the words that tell which one comes. */
const BETWEEN = new Set("امين صدق العظيم اعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم".split(" ").map(spellingSkeleton));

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
  private waiting = false;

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
  }

  private get basmalaInside() {
    return this.indexByKey.get("27:30:5");
  }

  /** Following starts again at another place (or a new session). */
  reset() {
    this.heard = [];
    this.followed = false;
    this.opening = null;
    this.waiting = false;
  }

  /** The words since the last surah are not of the one printed next: which surah they open is not sure yet, so they are not judged. */
  get undecided() {
    return this.waiting;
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
        this.noteOpening(token, next, atEnd, placed);
        found = this.openingPlace() ?? this.locate(place);
        if (next !== undefined && !atEnd && spellingSkeleton(token) === this.words[next].text) {
          placed += 1;
          if (next + 1 < this.words.length) next += 1;
          else atEnd = true;
        }
      }
    }
    if (found) this.waiting = false;
    return found;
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
      return;
    }
    this.opening.push(spellingSkeleton(token));
  }

  /** Al-Fatiha opens with the basmala, which opens every surah: it is told by what follows. */
  private openingAt(surah: number) {
    return this.surahStart.get(surah)! + (surah === 1 ? BASMALA_WORDS : 0);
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
      if (this.afterSurah && !begun && said.length - Math.max(0, first) < MAX_OPENING) {
        this.followed = false;
        this.waiting = true;
      } else this.opening = null;
      return null;
    }
    if (this.expected !== null && fits.includes(this.expected)) {
      if (fits.length === 1 && longest >= OPENING_RUN) this.opening = null;
      return null;
    }
    if (fits.length === 1 && longest >= OPENING_RUN) {
      const first = this.words[this.openingAt(fits[0])];
      return { verseKey: first.verseKey, position: first.position, page: first.page, heard: this.heard.slice(-longest) };
    }
    this.waiting = longest < MAX_OPENING;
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
