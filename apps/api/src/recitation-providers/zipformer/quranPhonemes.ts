import { normalizeQuranText } from "@workspace/tabyan-domain/quran-normalizer";
import { recitedText } from "@workspace/tabyan-domain/recited-words";
import { AyahStarts } from "./ayahStarts";

/** One ayah: its key, its words as the clients compare them, and the units heard in each. */
export type PhonemeRow = [key: string, words: string[], units: number[][]];

/** Said around a recitation and not part of the mushaf's words. */
const AROUND: [string, string][] = [
  ["اعوذ بالله من الشيطان الرجيم", "ءَعُۥۥذُ بِللَااهِ مِنَ ششَيطَاانِ ررَجِۦۦۦۦم"],
  ["صدق الله العظيم", "صَدَقَ للَااهُ لعَظِۦۦۦۦم"],
  ["امين", "ءَاامِۦۦۦۦن"],
];

const VOWELS = "َُِ";
const LONG = "اۥۦ";
/** Sounds reciters, and the model, tell apart least surely. */
const CLOSE = ["سص", "زس", "تط", "دط", "ذز", "ذظ", "ثس", "ضظ", "ضد", "هح", "ءع", "قك", "غخ", "ءه", "نم", "ظز", "ثذ", "ءا"];
const MISHEARD = ["لن", "رغ", "ثت", "ثف", "قط", "دذ"];

interface Sound { letter: string; vowel: string }

/** What it costs to hear one unit where another belongs; 1 is a plainly different consonant. */
function difference(a: Sound, b: Sound): number {
  if (a.letter === b.letter) return a.vowel === b.vowel ? 0 : a.vowel && b.vowel ? 0.35 : 0.15;
  // Hidden or changed noon ("ں", "۾") against the noon and meem it stands for.
  const nasal = /[نمں۾]/;
  if (nasal.test(a.letter) && nasal.test(b.letter) && (/[ں۾]/.test(a.letter) || /[ں۾]/.test(b.letter))) return 0.2;
  if (LONG.includes(a.letter) && LONG.includes(b.letter)) return 0.7;
  if (CLOSE.some((pair) => pair.includes(a.letter) && pair.includes(b.letter))) return 0.7;
  return 1;
}

/** The mushaf as one sequence of phoneme units, and every word's known pronunciations. */
export class QuranPhonemes {
  readonly blank: number;
  readonly names: string[] = [];
  /** Unit ids of the whole sequence, and the word each belongs to. */
  readonly units: Uint8Array;
  readonly wordOf: Int32Array;
  /** First unit of each word; one more entry closes the last. */
  readonly starts: Int32Array;
  readonly texts: string[];
  /** How many of them are the mushaf's; the formulas said around a recitation follow. */
  readonly mushafWords: number;
  /** First words of the ayahs. */
  readonly ayahs: AyahStarts;
  /** Cost of hearing unit `b` where `a` belongs, at `a * size + b`. */
  readonly substitution: Float32Array;
  /** Cost of a unit of the mushaf going unheard, and of an extra one being heard. */
  readonly omission: Float32Array;
  readonly insertion: Float32Array;
  readonly size: number;
  /** Units one word may start with -> its words, for jumping to a new place. */
  readonly startingWith: Int32Array[];
  private readonly places = new Map<string, number[]>();
  private readonly pronunciations: { text: string; units: number[] }[];

  constructor(tokens: string, rows: readonly PhonemeRow[]) {
    for (const line of tokens.split("\n")) {
      const cut = line.lastIndexOf(" ");
      if (cut > 0) this.names[Number(line.slice(cut + 1))] = line.slice(0, cut);
    }
    this.size = this.names.length;
    this.blank = this.names.indexOf("<blank>");
    const all: PhonemeRow[] = [...rows, ...AROUND.map(([text, sounds]): PhonemeRow => ["", text.split(" "), sounds.split(" ").map((word) => this.tokenize(word))])];

    this.ayahs = new AyahStarts(rows);
    this.mushafWords = this.ayahs.words;
    this.texts = [];
    const units: number[] = [];
    const wordOf: number[] = [];
    const starts: number[] = [];
    const seen = new Map<string, { text: string; units: number[] }>();
    for (const [ayah, words, sounds] of all) {
      words.forEach((written, at) => {
        // «ال ياسين» and «العظيم ۩» are one word said, as the clients wait for it.
        const text = ayah ? recitedText(written) : written;
        const word = this.texts.push(text) - 1;
        starts.push(units.length);
        for (const id of sounds[at]) { units.push(id); wordOf.push(word); }
        const key = `${text}:${sounds[at].join()}`;
        if (!seen.has(key)) seen.set(key, { text, units: sounds[at] });
        const list = this.places.get(text);
        if (list) list.push(word);
        else this.places.set(text, [word]);
      });
    }
    starts.push(units.length);
    this.units = Uint8Array.from(units);
    this.wordOf = Int32Array.from(wordOf);
    this.starts = Int32Array.from(starts);
    this.pronunciations = [...seen.values()];

    const sounds = this.names.map((name): Sound => ({ letter: name[0], vowel: [...name].find((ch) => VOWELS.includes(ch)) ?? "" }));
    this.substitution = new Float32Array(this.size * this.size);
    for (let a = 0; a < this.size; a++) for (let b = 0; b < this.size; b++) this.substitution[a * this.size + b] = difference(sounds[a], sounds[b]);
    const light = (sound: Sound, long: number, other: number) => (LONG.includes(sound.letter) || /[ں۾]/.test(sound.letter) ? long : sound.letter === "ء" ? 0.45 : other);
    this.omission = Float32Array.from(sounds, (sound) => light(sound, 0.35, 0.7));
    this.insertion = Float32Array.from(sounds, (sound) => light(sound, 0.35, 0.8));

    const starting = this.names.map((): number[] => []);
    for (let word = 0; word < this.texts.length; word++) {
      const first = this.units[this.starts[word]];
      for (let id = 0; id < this.size; id++) if (this.substitution[first * this.size + id] <= 0.35) starting[id].push(word);
    }
    this.startingWith = starting.map((list) => Int32Array.from(list));
  }

  tokenize(text: string): number[] {
    const ids: number[] = [];
    for (let at = 0; at < text.length;) {
      let length = Math.min(8, text.length - at);
      while (length > 1 && this.names.indexOf(text.slice(at, at + length)) < 0) length -= 1;
      ids.push(this.names.indexOf(text.slice(at, at + length)));
      at += length;
    }
    return ids;
  }

  /** A sound the reader may hold: a long vowel, or a noon or meem drawn out. */
  held(id: number) {
    return /^([اۥۦں۾]|نن|مم)/.test(this.names[id]);
  }

  /** Whether the last unit is the noon of a tanween: not said at a stop, and melted into the next word otherwise. */
  endsInTanween(word: number) {
    const last = this.names[this.units[this.starts[word + 1] - 1]];
    return !/[نم]$/.test(this.texts[word]) && /^([نںم۾]|(.)\2\2)/.test(last);
  }

  /** A ta marbuta is a faint ha at a stop, and a ta before a word. */
  endsInTaMarbuta(word: number) {
    return this.texts[word].endsWith("ة");
  }

  taMarbuta(id: number) {
    return /^[هت]/.test(this.names[id]);
  }

  /** Consonants the model took one for the other in a correct recitation of the whole mushaf. */
  misheard(a: number, b: number) {
    return MISHEARD.some((pair) => pair.includes(this.names[a][0]) && pair.includes(this.names[b][0]));
  }

  nasal(id: number) {
    return /^[نم]/.test(this.names[id]);
  }

  /** A sound told only when it ends: a held or merged one, or a noon, meem, waw or ya without a vowel («البيت»). */
  drawn(id: number) {
    return this.held(id) || /^(?:[نم]|و+|ي+)$|^(.)\1\1/.test(this.names[id]);
  }

  /** Every place these words are read in this order: the index of the first. */
  find(expected: readonly string[]): number[] {
    const words = expected.map(normalizeQuranText).filter(Boolean);
    if (!words.length) return [];
    return (this.places.get(words[0]) ?? []).filter((place) => words.every((word, at) => this.texts[place + at] === word));
  }

  unitsOf(word: number): Uint8Array {
    return this.units.subarray(this.starts[word], this.starts[word + 1]);
  }

  /** The Quran word that sounds closest to what was heard, when one is within `limit`. */
  closest(costOf: (units: ArrayLike<number>, limit: number) => number, length: number, limit: number) {
    let best: { text: string; cost: number } | null = null;
    for (const entry of this.pronunciations) {
      if (Math.abs(entry.units.length - length) > 3) continue;
      const cost = costOf(entry.units, best?.cost ?? limit);
      if (cost < (best?.cost ?? limit)) best = { text: entry.text, cost };
    }
    return best;
  }

  /** Letters for sounds that are no Quran word. */
  spell(ids: readonly number[]): string {
    return normalizeQuranText(ids.map((id) => {
      const letter = this.names[id][0];
      return letter === "ۥ" ? "و" : letter === "ۦ" ? "ي" : /[ں۾]/.test(letter) ? "ن" : /[ء-ي]/.test(letter) ? letter : "";
    }).join(""));
  }
}
