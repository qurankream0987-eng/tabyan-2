// Builds the phoneme reference the zipformer recognizer's words are read against:
// for every word of the mushaf, the phoneme units heard when it is recited, plus the
// word as the clients compare it (normalizeQuranText).
//
// The phonemes come per ayah (`ordered_quran_phonemes.json`, Quran-Lab, NPL-1.2),
// split into *spoken* words: idgham joins two written words in two thirds of the
// ayahs. Each unit is therefore aligned to the letters of the mushaf's own words.
//
// usage: node --import tsx tools/scripts/build-quran-phonemes.ts <ordered_quran_phonemes.json[.gz]> <tokens.txt>
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { normalizeQuranText } from "../../packages/domain/src/quran-normalizer";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const pages = path.join(root, "apps/web/public/mushaf/quran-words/pages");
const out = path.join(root, "apps/api/src/recitation-providers/zipformer/quran-phonemes.json.gz");

const [phonemesFile, tokensFile] = process.argv.slice(2);
if (!phonemesFile || !tokensFile) throw new Error("usage: build-quran-phonemes.ts <phonemes.json[.gz]> <tokens.txt>");
const raw = readFileSync(phonemesFile);
const phonemes = JSON.parse((phonemesFile.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8")) as Record<string, { aya_phoneme: string }>;
const tokens = new Map<string, number>();
for (const line of readFileSync(tokensFile, "utf8").split("\n")) {
  const cut = line.lastIndexOf(" ");
  if (cut > 0) tokens.set(line.slice(0, cut), Number(line.slice(cut + 1)));
}
const nameOf = new Map([...tokens].map(([name, id]) => [id, name]));

function units(text: string): number[] {
  const ids: number[] = [];
  for (let at = 0; at < text.length;) {
    let length = Math.min(8, text.length - at);
    while (length && !tokens.has(text.slice(at, at + length))) length -= 1;
    if (!length) throw new Error(`no token for ${text.slice(at, at + 3)}`);
    ids.push(tokens.get(text.slice(at, at + length))!);
    at += length;
  }
  return ids;
}

interface Letter { sound: string; word: number; skip: number }
/** The opening letters are recited by name. */
const OPENINGS = new Set(["الم", "المص", "الر", "المر", "كهيعص", "طه", "طسم", "طس", "يس", "ص", "حم", "عسق", "ق", "ن"]);
const OPENING_AYAHS = new Set(["2:1", "3:1", "7:1", "10:1", "11:1", "12:1", "13:1", "14:1", "15:1", "19:1", "20:1", "26:1", "27:1", "28:1", "29:1", "30:1", "31:1", "32:1", "36:1", "38:1", "40:1", "41:1", "42:1", "42:2", "43:1", "44:1", "45:1", "46:1", "50:1", "68:1"]);
const NAMES: Record<string, string> = { "ا": "ءلف", "ل": "لام", "م": "ميم", "ص": "صاد", "ر": "را", "ك": "كاف", "ه": "ها", "ي": "يا", "ع": "عين", "ط": "طا", "س": "سين", "ح": "حا", "ق": "قاف", "ن": "نون" };

/** What a written word may sound: every letter, and how cheaply it may go unheard. */
function letters(text: string, word: number, opening: boolean): Letter[] {
  if (opening) {
    return [...normalizeQuranText(text)].flatMap((ch) => [...(NAMES[ch] ?? ch)].map((sound) => ({ sound, word, skip: 1 })));
  }
  const list: Letter[] = [];
  const last = () => list[list.length - 1];
  for (const ch of text.normalize("NFD")) {
    if (ch === "\u0651") { if (last()) last().skip = Math.max(last().skip, 1); }
    else if (/[\u064B-\u064D\u08F0-\u08F2]/.test(ch)) list.push({ sound: "ن", word, skip: 0.1 });
    else if (ch === "\u0670") list.push({ sound: "ا", word, skip: 0.2 });
    else if (ch === "\u06E5") list.push({ sound: "و", word, skip: 0.2 });
    else if (ch === "\u06E6") list.push({ sound: "ي", word, skip: 0.2 });
    else if (/[\u0654\u0655]/.test(ch)) {
      // A hamza over a carrier letter: the carrier is not sounded.
      if (last() && /[اوي]/.test(last().sound)) last().sound = "ء", last().skip = 1;
      else list.push({ sound: "ء", word, skip: 1 });
    }
    else if (ch === "ٱ") list.push({ sound: "ء", word, skip: 0.1 });
    else if (ch === "ة") list.push({ sound: "ت", word, skip: 1 });
    else if (ch === "ى") list.push({ sound: "ا", word, skip: 0.2 });
    else if (/[اوي]/.test(ch)) list.push({ sound: ch, word, skip: 0.3 });
    else if (/[ء-ي]/.test(ch)) list.push({ sound: ch, word, skip: ch === "ل" || ch === "ن" ? 0.6 : 1 });
  }
  // The article's lam is silent before a doubled letter ("الشمس").
  if (/^ٱل[ء-ي][\u064B-\u0650]*\u0651/u.test(text.normalize("NFD"))) list[1].skip = 0.05;
  return list;
}

function sound(id: number): string {
  const name = nameOf.get(id)!;
  const ch = name[0];
  if (ch === "ۥ") return "و";
  if (ch === "ۦ") return "ي";
  if (ch === "ں" || ch === "۾") return "ن";
  if (ch === "ٲ" || ch === "ـ") return "ا";
  return ch;
}
function mismatch(unit: string, letter: string) {
  if (unit === letter) return 0;
  const pair = unit + letter;
  if (/^(ها|اي|يا|او|وا|ءا|اء|هت|ته|صس|سص)$/.test(pair)) return 0.4;
  // Idgham: the noon is heard as the letter after it.
  if (letter === "ن" && /[يومنلر]/.test(unit)) return 0.5;
  return 3;
}

/** The word each unit belongs to; both sequences only move forward. */
function align(ids: number[], list: Letter[]): number[] {
  const n = ids.length;
  const m = list.length;
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  cost[0][0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      const here = cost[i][j];
      if (here === Infinity) continue;
      if (j < m && here + list[j].skip < cost[i][j + 1]) { cost[i][j + 1] = here + list[j].skip; from[i][j + 1] = 1; }
      if (i < n) {
        const extra = here + (/[اوي]/.test(sound(ids[i])) ? 0.5 : 1);
        if (extra < cost[i + 1][j]) { cost[i + 1][j] = extra; from[i + 1][j] = 2; }
        if (j < m) {
          const both = here + mismatch(sound(ids[i]), list[j].sound);
          if (both < cost[i + 1][j + 1]) { cost[i + 1][j + 1] = both; from[i + 1][j + 1] = 3; }
        }
      }
    }
  }
  const words = new Array<number>(n).fill(-1);
  for (let i = n, j = m; i > 0 || j > 0;) {
    const step = from[i][j];
    if (step === 1) j -= 1;
    else if (step === 2) { words[i - 1] = j > 0 ? list[j - 1].word : 0; i -= 1; }
    else { words[i - 1] = list[j - 1].word; i -= 1; j -= 1; }
  }
  return words;
}

const ayahs = new Map<string, string[]>();
for (let page = 1; page <= 604; page += 1) {
  const { words } = JSON.parse(readFileSync(path.join(pages, `${page}.json`), "utf8")) as { words: { verseKey: string; displayText: string }[] };
  for (const word of words) {
    const text = normalizeQuranText(word.displayText);
    // One word of the data is only an ayah number.
    if (!/[ء-ي]/.test(text)) continue;
    const list = ayahs.get(word.verseKey) ?? [];
    list.push(word.displayText);
    ayahs.set(word.verseKey, list);
  }
}
const rows: [string, string[], number[][]][] = [];
let empty = 0;
for (const [key, words] of ayahs) {
  if (!phonemes[key]) throw new Error(`no phonemes for ${key}`);
  const ids = units(phonemes[key].aya_phoneme.replace(/ /g, ""));
  const opening = (text: string, at: number) => at === 0 && OPENING_AYAHS.has(key) && OPENINGS.has(normalizeQuranText(text));
  const owner = align(ids, words.flatMap((text, at) => letters(text, at, opening(text, at))));
  const split: number[][] = words.map(() => []);
  ids.forEach((id, at) => split[owner[at]].push(id));
  empty += split.filter((list) => !list.length).length;
  rows.push([key, words.map(normalizeQuranText), split]);
}
writeFileSync(out, gzipSync(JSON.stringify(rows), { level: 9 }));
console.log(`${rows.length} ayahs, ${rows.reduce((sum, row) => sum + row[1].length, 0)} words, ${empty} without units -> ${path.relative(root, out)}`);
