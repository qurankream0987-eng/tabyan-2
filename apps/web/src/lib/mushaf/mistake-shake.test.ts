import { describe, expect, it } from "vitest";
import { MistakeShaker } from "./mistake-shake";

const FATIHA = "بسم الله الرحمان الرحيم الحمد لله رب العالمين الرحمان الرحيم مالك يوم الدين اياك نعبد".split(" ");
const matcher = (committed: number) => ({
  committedIndex: () => committed,
  wordAt: (index: number) => FATIHA[index] ? { verseKey: "1:1", position: index + 1, normalizedText: FATIHA[index] } : null,
});
function session() {
  const shaker = new MistakeShaker((word) => word !== "قطار");
  let at = 0;
  const say = (text: string, committed: number, hold: number | null = null, more = {}) => {
    at += 2000;
    return shaker.hear({ text, at, ...more }, { engine: { strictHoldAt: hold }, matcher: matcher(committed) })?.position ?? null;
  };
  return { say, wait: (ms: number) => { at += ms; } };
}

describe("the place that shakes at a mistake", () => {
  it("is the place of the word due, at the wrong word itself, before the judge stops him", () => {
    const { say } = session();
    expect(say("العالمين", 8)).toBeNull();
    expect(say("مالك", 8)).toBe(9); // «الرحمن الرحيم» left out.
  });

  it("does not shake again when the judge stops him there for the same mistake", () => {
    const { say } = session();
    say("العالمين", 8);
    say("مالك", 8);
    expect(say("العالمين", 8, 8)).toBeNull();
  });

  it("shakes when the judge stops him, and at each wrong try after it", () => {
    const { say } = session();
    say("رب", 7);
    expect(say("نعبد", 7, 7)).toBe(8);
    expect(say("الدين", 7, 7)).toBe(8);
    expect(say("العالمين", 8)).toBeNull(); // Read right at last.
  });

  it("shakes at a word gone wrong inside", () => {
    const { say } = session();
    say("رب", 7);
    expect(say("العالمين", 7, null, { wordParts: [0.5] })).toBe(8);
  });

  it("does not shake at earlier words said again, a mishearing, or a word that is none of the Quran's", () => {
    const { say } = session();
    say("رب", 7);
    for (const text of ["الحمد", "العالمون", "قطار", "ا"]) expect([text, say(text, 7)]).toEqual([text, null]);
    expect(say("نعبد", 7, null, { repeated: true })).toBeNull();
    expect(say("نعبد", 7, null, { wordConfidences: [0.6] })).toBeNull();
  });

  it("waits while the reader may be beginning elsewhere, and at the basmala before a surah", () => {
    const { say } = session();
    say("", 0);
    expect(say("نعبد", 0, null, { beginning: true })).toBeNull();
    expect(say("الرجيم", 0)).toBeNull();
  });
});
