// Replays the final items a prodcheck run printed (with their word confidences) through the
// matcher, as the app gets them, and prints where it stopped the reader.
// usage: npx tsx tools/recitation-eval/replay.ts <surah:ayah> <finals file>
// The finals file holds prodcheck lines: "  1263 ms final   تجد [0.975]".
import { readFileSync } from "node:fs";
import path from "node:path";
import { NativeQuranLiveMatcher, type CanonicalQuranWord } from "../../apps/mobile/lib/recitation/native-recitation-matcher";
import { normalizeQuranText } from "../../apps/mobile/lib/recitation/quran-normalizer";
import { setQuranVocabulary } from "../../apps/mobile/lib/recitation/quran-vocabulary";

const WORDS = path.join(process.cwd(), "apps/web/public/mushaf/v1/quran-words");
const [place, file] = process.argv.slice(2);
const [surah, ayah] = place.split(":").map(Number);
const words: CanonicalQuranWord[] = [];
for (let page = 1; page <= 604; page += 1) {
  for (const word of JSON.parse(readFileSync(path.join(WORDS, "pages", `${page}.json`), "utf8")).words) {
    if (word.surah === surah && word.ayah >= ayah) words.push({ ...word, normalizedText: normalizeQuranText(word.displayText) });
  }
}
setQuranVocabulary(JSON.parse(readFileSync(path.join(WORDS, "search-index.json"), "utf8")).rows);
const matcher = new NativeQuranLiveMatcher(words);
matcher.setStartPosition({ verseKey: place });
let stops = 0;
for (const [item, line] of readFileSync(file, "utf8").split(/\r?\n/).entries()) {
  const found = /final\s+(.+?)(?:\s+\[([\d.,]+)\])?\s*$/.exec(line);
  if (!found) continue;
  const text = found[1].trim();
  const confidences = found[2]?.split(",").map(Number);
  const tokens = text.split(" ");
  for (let k = 1; k < tokens.length; k += 1) matcher.feed(tokens.slice(0, k).join(" "), `item-${item}`, false);
  const result = matcher.feed(text, `item-${item}`, true, confidences);
  const held = matcher.mistakes().length;
  const note = held > stops ? `  <-- stop: ${JSON.stringify(matcher.mistakes().slice(stops).map((m) => `${m.text} / heard ${m.heard}`))}` : "";
  stops = held;
  console.log(`${text.padEnd(14)} ${(found[2] ?? "").padEnd(14)} read ${result.readingWords}${note}`);
}
matcher.finish();
console.log("stops:", JSON.stringify(matcher.mistakes().map((m) => ({ at: m.verseKey, text: m.text, heard: m.heard }))));
