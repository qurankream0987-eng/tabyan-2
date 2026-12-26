import { describe, expect, it } from "vitest";
import { normalizeQuranText } from "@workspace/tabyan-domain/quran-normalizer";
import type { CanonicalQuranWord } from "./canonicalWords";
import { createLiveJudge } from "./liveJudge";

/**
 * What the server really sent the web reader for a professional reciter's al-Fatiha 1-4:
 * [text, isFinal, wordConfidences, itemId]. Judged from partials, the reader was stopped
 * on words that were read right.
 */
const HEARD: [string, boolean, number[], string][] = [
  ["أص", false, [0.277], "0"],
  ["", false, [], "0"],
  ["بم الله", false, [0.584, 0.798], "0"],
  ["باسم الله", false, [0.677, 0.925], "0"],
  ["باسم الله", false, [0.887, 0.987], "0"],
  ["", false, [], "0"],
  ["باسم", true, [0.86], "0"],
  ["ال", false, [0.369], "1"],
  ["الله الرح", false, [0.999, 0.622], "1"],
  ["", false, [], "1"],
  ["ي", false, [0.38], "1"],
  ["الله الرحيم", false, [0.921, 0.481], "1"],
  ["الله الرحمة", false, [1, 0.874], "1"],
  ["الله", true, [0.504], "1"],
  ["الرحمن", false, [0.979], "2"],
  ["الرحمن", false, [0.972], "2"],
  ["الرحمن", false, [0.978], "2"],
  ["الرحمن لل", false, [0.973, 0.022], "2"],
  ["الرحمن", true, [0.747], "2"],
  ["الرحيم", false, [0.443], "3"],
  ["الرحيم", false, [0.999], "3"],
  ["الرحيم", false, [0.991], "3"],
  ["الرحيم", false, [0.993], "3"],
  ["الرحيم", false, [0.998], "3"],
  ["الرحيم", false, [0.999], "3"],
  ["الرحيم", false, [0.999], "3"],
  ["الرحيم", false, [0.999], "3"],
  ["الرحيم", true, [0.998], "3"],
  ["الدىن", false, [0.082], "4"],
  ["", false, [], "4"],
  ["الح", false, [0.494], "4"],
  ["ال", false, [0.421], "4"],
  ["الحمد", false, [0.946], "4"],
  ["الحمد", true, [0.965], "4"],
  ["لله", false, [0.998], "5"],
  ["لله", false, [0.999], "5"],
  ["لله", true, [0.998], "5"],
  ["رب", false, [0.98], "6"],
  ["رب", false, [0.999], "6"],
  ["", false, [], "6"],
  ["رب", false, [0.999], "6"],
  ["ربي", false, [0.995], "6"],
  ["ربي", false, [0.86], "6"],
  ["رب العالمين", false, [0.998, 0.933], "6"],
  ["رب العالمين", false, [0.998, 0.977], "6"],
  ["رب العالمين", false, [0.998, 0.98], "6"],
  ["رب", true, [0.999], "6"],
  ["العالمين", false, [0.994], "7"],
  ["العالمين", false, [0.987], "7"],
  ["العالمين", false, [1], "7"],
  ["العالمين", false, [0.878], "7"],
  ["العالمين", true, [0.994], "7"],
  ["ال", false, [0.016], "8"],
  ["", false, [], "8"],
  ["ال", false, [0.025], "8"],
  ["", false, [], "8"],
  ["العين", false, [0.504], "8"],
  ["", false, [], "8"],
  ["درس", false, [0.497], "8"],
  ["ال", false, [0.014], "8"],
  ["", false, [], "8"],
  ["ال", false, [0.001], "8"],
  ["الرحيم", false, [0.356], "8"],
  ["الرحمن", false, [0.891], "8"],
  ["الرحمن", false, [0.961], "8"],
  ["الرحمن", true, [0.959], "8"],
  ["ال", false, [0.026], "9"],
  ["الرحيم", false, [0.955], "9"],
  ["الرحيم", false, [0.989], "9"],
  ["الرحيم", false, [0.732], "9"],
  ["الرحيم", false, [0.995], "9"],
  ["الرحيم", false, [0.994], "9"],
  ["الرحيم", false, [0.995], "9"],
  ["الرحيم", false, [0.992], "9"],
  ["الرحيم", false, [0.989], "9"],
  ["الرحيم", true, [0.991], "9"],
  ["موسي", false, [0.369], "10"],
  ["", false, [], "10"],
  ["الرحمن", false, [0.587], "10"],
  ["آ", false, [0.04], "10"],
  ["الم", false, [0.148], "10"],
  ["الر", false, [0.13], "10"],
  ["", false, [], "10"],
  ["الر", false, [0.396], "10"],
  ["ما يوم", false, [0.388, 0.91], "10"],
  ["الرحمن من يوم", false, [0.431, 0.507, 0.871], "10"],
  ["مالك يوم الدين", false, [0.997, 1, 0.499], "10"],
  ["مالك يوم", true, [0.991, 0.999], "10"],
  ["الدين", false, [0.747], "11"],
  ["الدين", true, [0.271], "11"],
];

const AYAHS = ["بسم الله الرحمن الرحيم", "الحمد لله رب العالمين", "الرحمن الرحيم", "مالك يوم الدين", "إياك نعبد وإياك نستعين"];

function fatiha() {
  return AYAHS.flatMap((ayah, line) => ayah.split(" ").map((text, index) => ({
    verseKey: `1:${line + 1}`,
    position: index + 1,
    displayText: text,
    normalizedText: normalizeQuranText(text),
    page: 1,
    line: line + 1,
  }) as CanonicalQuranWord));
}

describe("the web's live judge", () => {
  it.each([true, false])("marks no mistake in a correct recitation (hidden: %s)", (hidden) => {
    const judge = createLiveJudge(fatiha(), { strict: true, hidden });
    for (const [text, isFinal, confidences, itemId] of HEARD) {
      const result = judge.feed(text, itemId, isFinal, confidences);
      expect(result.stopped, `stopped by ${isFinal ? "final" : "partial"} «${text}»`).toBe(false);
    }
    expect(judge.finish().confirmedMistakes).toBe(0);
    expect(judge.matcher.committedIndex()).toBe(13);
  });

  it("stops on a wrong word, and goes on once it is read right", () => {
    const judge = createLiveJudge(fatiha(), { strict: true, hidden: false });
    judge.feed("بسم الله الرحمن الرحيم", "a", true, [0.99, 0.99, 0.99, 0.99]);
    expect(judge.feed("الحمد لله ملك العالمين", "b", true, [0.99, 0.99, 0.99, 0.99]).stopped).toBe(true);
    expect(judge.feed("رب العالمين", "c", true, [0.99, 0.99]).stopped).toBe(false);
    expect(judge.finish().confirmedMistakes).toBe(1);
  });

  it("does not grow the caller's word list when the next page is appended", () => {
    const words = fatiha();
    const judge = createLiveJudge(words, { strict: true, hidden: false });
    judge.appendWords([{ ...words[0], verseKey: "2:1", page: 2 }]);
    expect(words).toHaveLength(17);
    expect(judge.matcher.wordAt(17)?.verseKey).toBe("2:1");
  });
});
