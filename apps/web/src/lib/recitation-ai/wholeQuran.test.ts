import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { recitedWords } from "@workspace/tabyan-domain/recited-words";
import { createLiveJudge } from "./liveJudge";

const BASMALA = ["بسم", "الله", "الرحمان", "الرحيم"];
const page = (number: number) => recitedWords((JSON.parse(readFileSync(resolve(__dirname, `../../../public/mushaf/v1/quran-words/pages/${number}.json`), "utf8")) as { words: { displayText: string }[] }).words)
  .map((word) => ({ ...word, page: number })) as unknown as Parameters<typeof createLiveJudge>[0];

function reader(words: ReturnType<typeof page>) {
  const judge = createLiveJudge(words, { strict: true, hidden: false });
  let item = 0;
  return { judge, say: (text: string) => judge.feed(text, `i${item++}`, true, text.split(" ").map(() => 0.95)) };
}
const at = (judge: ReturnType<typeof createLiveJudge>) => {
  const word = judge.matcher.wordAt(judge.matcher.committedIndex() - 1);
  return word && `${word.verseKey}:${word.position}`;
};
const verses = (words: ReturnType<typeof page>, from: string, to: string) => words.slice(words.findIndex((w) => w.verseKey === from), words.findLastIndex((w) => w.verseKey === to) + 1);

describe("a recitation of the whole Quran", () => {
  it("is followed from al-Fatiha to an-Nas in one session, never stopped, still quick at its end", () => {
    const { judge, say } = reader(page(1));
    const stops: string[] = [];
    let last = 0;
    let heard = 0;
    for (let number = 1; number <= 604; number += 1) {
      const words = page(number);
      if (number > 1) judge.appendWords(words);
      const started = performance.now();
      for (const word of words) {
        if (word.ayah === 1 && word.position === 1 && ![1, 9].includes(word.surah)) for (const text of BASMALA) say(text);
        const result = say(word.normalizedText);
        if (result.stopped || at(judge) !== `${word.verseKey}:${word.position}`) stops.push(`${word.verseKey}:${word.position}`);
      }
      const spent = performance.now() - started;
      if (number > 450 && number <= 550) { last += spent; heard += words.length; }
    }
    expect(stops).toEqual([]);
    expect(judge.flaggedWords()).toEqual([]);
    // Milliseconds a word; 7.6 by page 126, and growing, before.
    expect(last / heard).toBeLessThan(8);
  }, 180_000);

  it("a reader who pauses and goes back some words is not stopped", () => {
    // Al-Qasas 83, back to its first word from the sixteenth; al-Baqarah 228, back four.
    for (const [number, key, upTo, back] of [[395, "28:83", 12, 0], [36, "2:228", 15, 4]] as const) {
      const words = verses(page(number), key, key);
      const { judge, say } = reader(page(number));
      judge.setStartPosition({ verseKey: key });
      for (const word of [...words.slice(0, upTo), ...words.slice(back, words.length)]) expect(say(word.normalizedText).stopped).toBe(false);
      expect(at(judge)).toBe(`${key}:${words.at(-1)!.position}`);
      expect(judge.flaggedWords()).toEqual([]);
    }
  });

  it("still stops a reader who says another word, or leaves some out", () => {
    const words = verses(page(395), "28:83", "28:83").map((word) => word.normalizedText);
    const stopped = (said: string[]) => {
      const { judge, say } = reader(page(395));
      judge.setStartPosition({ verseKey: "28:83" });
      return said.map((text) => say(text).stopped).includes(true);
    };
    expect(stopped(words)).toBe(false);
    expect(stopped([...words.slice(0, 3), "كتاب", ...words.slice(4)])).toBe(true);
    expect(stopped([...words.slice(0, 3), ...words.slice(6)])).toBe(true);
  });
});
