import { describe, expect, it } from "vitest";
import { doubtedWordKeys, withDoubts } from "./doubtedWords";

const words = "الحمد لله رب العالمين الرحمان الرحيم".split(" ").map((normalizedText, i) => ({
  normalizedText, verseKey: i < 4 ? "1:2" : "1:3", position: i < 4 ? i + 1 : i - 3,
}));
const wordAt = (index: number) => words[index] as never;

describe("doubtedWordKeys", () => {
  it("marks only the doubted word, where it was read", () => {
    expect(doubtedWordKeys("لله رب العالمين", [0, 1, 0], 4, wordAt)).toEqual(["1:2:3"]);
    expect(doubtedWordKeys("العالمين الرحمان", [1, 1], 5, wordAt)).toEqual(["1:2:4", "1:3:1"]);
  });
  it("marks nothing without doubts, or for a word not read here", () => {
    expect(doubtedWordKeys("لله رب", undefined, 3, wordAt)).toEqual([]);
    expect(doubtedWordKeys("لله رب", [0, 0], 3, wordAt)).toEqual([]);
    expect(doubtedWordKeys("قال رب", [1, 0], 3, wordAt)).toEqual([]);
  });
});

describe("withDoubts", () => {
  it("marks words read on over, and never hides a mistake or a hint", () => {
    const states = withDoubts(new Map([["1:2:1", "CORRECT"], ["1:2:2", "CONFIRMED_ERROR"], ["1:2:3", "PEEKED"]] as const), new Set(["1:2:1", "1:2:2", "1:2:3", "1:2:4"]));
    expect([...states]).toEqual([["1:2:1", "POSSIBLE_ERROR"], ["1:2:2", "CONFIRMED_ERROR"], ["1:2:3", "PEEKED"]]);
  });
});
