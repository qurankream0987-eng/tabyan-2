import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSearchIndex, searchQuran } from "./quranSearch";
import { surahsRead } from "./sessionResults";

const mushaf = resolve(import.meta.dirname, "../../../public/mushaf");
const index = buildSearchIndex(JSON.parse(readFileSync(resolve(mushaf, "quran-words/search-index.json"), "utf8")).rows);
const first = (query: string) => searchQuran(index, query, { limit: 10, openLast: true, typed: true })[0];

describe("searching in ordinary spelling", () => {
  it.each([
    ["القرآن", "2:185"], ["آدم", "2:31"], ["آمنوا", "2:9"], ["يا أيها الذين آمنوا", "2:104"], ["يا أيها الناس", "2:21"],
    ["يا آدم اسكن", "2:35"], ["ها أنتم هؤلاء", "3:66"], ["يا أيتها النفس المطمئنة", "89:27"], ["ذلك الكتاب لا ريب فيه", "2:2"],
    ["الرحمن", "1:1"], ["الصلاة", "2:3"], ["هذا", "2:25"],
  ])("finds «%s»", (query, verseKey) => {
    expect(first(query)).toMatchObject({ verseKey, score: 1 });
  });

  it("leaves heard words as they are", () => {
    expect(searchQuran(index, "يا أيها الناس", { limit: 1 })[0]?.score ?? 0).toBeLessThan(1);
  });
});

describe("the surahs of a session", () => {
  it("are those with a word read right, in order", () => {
    expect(surahsRead([{ verseKey: "1:1", correctWords: 0 }, { verseKey: "67:1", correctWords: 4 }, { verseKey: "67:2", correctWords: 3 }, { verseKey: "36:1", correctWords: 1 }])).toEqual([67, 36]);
  });
});

describe("the sign of an ayah", () => {
  it("is a sign, on the line of the ayah's last word or after it, on every page", () => {
    const wrong: string[] = [];
    for (let page = 1; page <= 604; page += 1) {
      for (const verse of JSON.parse(readFileSync(resolve(mushaf, `pages/${page}.json`), "utf8")).v) {
        const sign = verse.w.at(-1);
        if (sign[2] !== 1 || verse.w.some((word: number[]) => word[1] > sign[1])) wrong.push(verse.k);
      }
    }
    expect(wrong).toEqual([]);
  });
});
