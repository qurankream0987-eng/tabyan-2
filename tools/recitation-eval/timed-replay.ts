// Replays a prodcheck log (partials and finals with their arrival times) through the mobile
// matcher and prints, per word, when the screen first showed it (pointer reached it) and when it
// was confirmed. usage: npx tsx tools/recitation-eval/timed-replay.ts <surah:ayah> <prodcheck log> [earlyReveal]
import { readFileSync } from "node:fs";
import path from "node:path";
import { NativeQuranLiveMatcher, type CanonicalQuranWord } from "../../apps/mobile/lib/recitation/native-recitation-matcher";
import { normalizeQuranText } from "../../apps/mobile/lib/recitation/quran-normalizer";
import { setQuranVocabulary } from "../../apps/mobile/lib/recitation/quran-vocabulary";

const WORDS = path.join(process.cwd(), "apps/web/public/mushaf/v1/quran-words");
const [place, file, mode] = process.argv.slice(2);
const [surah, ayah] = place.split(":").map(Number);
const words: CanonicalQuranWord[] = [];
for (let page = 1; page <= 604; page += 1) {
  for (const word of JSON.parse(readFileSync(path.join(WORDS, "pages", `${page}.json`), "utf8")).words) {
    if (word.surah === surah && word.ayah === ayah) words.push({ ...word, normalizedText: normalizeQuranText(word.displayText) });
  }
}
setQuranVocabulary(JSON.parse(readFileSync(path.join(WORDS, "search-index.json"), "utf8")).rows);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const matcher = new (NativeQuranLiveMatcher as any)(words, mode ? { earlyReveal: mode } : {}) as NativeQuranLiveMatcher;
matcher.setStartPosition({ verseKey: place });
const shownAt: (number | null)[] = words.map(() => null);
const confirmedAt: (number | null)[] = words.map(() => null);
let item = 0;
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  const found = /^\s*(\d+) ms (final|partial)\s+(.*?)(?:\s+\[([\d.,]*)\])?\s*$/.exec(line);
  if (!found) continue;
  const at = Number(found[1]);
  const isFinal = found[2] === "final";
  const text = found[3].trim();
  const confidences = found[4] ? found[4].split(",").filter(Boolean).map(Number) : undefined;
  const result = matcher.feed(text, `item-${item}`, isFinal, confidences);
  if (isFinal) item += 1;
  if (process.env.TRACE && isFinal) console.error(`${at} ${text} -> read ${result.readingWords} confirmed ${result.progressionWords} mistakes ${[...result.wordFeedback.values()].filter((v) => v === "mistake").length}`);
  words.forEach((word, index) => {
    const key = `${word.verseKey}:${word.position}`;
    const feedback = result.wordFeedback.get(key);
    if (shownAt[index] === null && (index < result.readingWords || feedback)) shownAt[index] = at;
    if (confirmedAt[index] === null && feedback === "correct") confirmedAt[index] = at;
  });
}
matcher.finish();
const rows = words.map((word, index) => ({ word: word.displayText, shown: shownAt[index], confirmed: confirmedAt[index] }));
console.log(JSON.stringify({ rows, stops: matcher.mistakes().map((m) => ({ text: m.text, heard: m.heard })) }));
