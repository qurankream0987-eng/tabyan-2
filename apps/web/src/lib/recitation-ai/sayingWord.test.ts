import { describe, expect, it } from "vitest";
import { createLiveJudge } from "./liveJudge";

const WORDS = ["تبارك", "الذي", "بيده", "الملك"].map((text, i) => ({
  verseKey: "67:1", surah: 67, ayah: 1, position: i + 1, page: 562, normalizedText: text, displayText: text,
}));
const judge = () => {
  const live = createLiveJudge(WORDS as never, { strict: true, hidden: true });
  live.setStartPosition({ verseKey: "67:1" });
  const said = (text: string, id: string, final = false) => {
    const { saying } = live.feed(text, id, final);
    return saying ? [saying.word.position, Math.round(saying.part * 100)] : null;
  };
  return said;
};

describe("the word being said, letter by letter", () => {
  it("grows with its letters, does not run back, and ends when the word is whole", () => {
    const said = judge();
    expect(said("ت", "a")).toEqual([1, 20]);
    expect(said("تبا", "a")).toEqual([1, 60]);
    expect(said("تب", "a")).toEqual([1, 60]);
    expect(said("تبارك", "a")).toBeNull();
    expect(said("تبارك ال", "a")).toEqual([2, 50]);
  });

  it("goes on through the final of the words before it", () => {
    const said = judge();
    said("تبارك ال", "a");
    expect(said("تبارك", "a", true)).toEqual([2, 50]);
  });

  it("shows nothing of a hidden word when other letters are said", () => {
    const said = judge();
    expect(said("قل", "a")).toBeNull();
    expect(said("تبارك وه", "a")).toBeNull();
  });
});
