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

export interface FollowedPlace {
  /** The next word expected; null when there is none. */
  next: { verseKey: string; position: number } | null;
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

  constructor(index: QuranSearchIndex) {
    index.rows.forEach(([verseKey, page], row) => {
      const surah = Number(verseKey.split(":")[0]);
      index.tokens[row].forEach((token, i) => {
        const at = this.words.length;
        const text = spellingSkeleton(token);
        this.words.push({ verseKey, surah, position: i + 1, page, text });
        this.indexByKey.set(`${verseKey}:${i + 1}`, at);
        if (!this.surahStart.has(surah)) this.surahStart.set(surah, at);
        const list = this.places.get(text);
        if (list) list.push(at);
        else this.places.set(text, [at]);
      });
    });
  }

  /** Following starts again at another place (or a new session). */
  reset() {
    this.heard = [];
    this.followed = false;
  }

  /** Takes a final transcript; returns a place only when following has to move there. */
  hear(text: string, place: FollowedPlace): RecitationPlace | null {
    // One word at a time: a place may be sure in the middle of a long transcript.
    let found: RecitationPlace | null = null;
    for (const token of queryTokens(text)) {
      this.heard.push(token);
      if (this.heard.length > MAX_HEARD) this.heard.shift();
      if (found) found.heard.push(token);
      else found = this.locate(place);
    }
    return found;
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
