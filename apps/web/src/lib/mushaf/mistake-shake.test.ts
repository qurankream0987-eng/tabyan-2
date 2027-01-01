import { describe, expect, it } from "vitest";
import { MistakeShaker } from "./mistake-shake";

const FATIHA = "بسم الله الرحمان الرحيم الحمد لله رب العالمين الرحمان الرحيم مالك يوم الدين اياك نعبد واياك نستعين اهدنا الصراط المستقيم صراط الذين انعمت".split(" ");
const matcher = (committed: number) => ({
  committedIndex: () => committed,
  wordAt: (index: number) => FATIHA[index] ? { verseKey: "1:1", position: index + 1, normalizedText: FATIHA[index] } : null,
});
function session() {
  const shaker = new MistakeShaker((word) => word !== "قطار");
  let at = 0;
  /** `hold`: where the judge stops him; `found`: the positions it calls mistakes at this transcript. */
  const say = (text: string, hold: number | null = null, found: number[] = [], more = {}) => {
    at += 2000;
    const mistakes = found.map((position) => `1:1:${position}`);
    return shaker.hear({ text, at, mistakes, ...more }, { engine: { strictHoldAt: hold }, matcher: matcher(hold ?? 8) })?.position ?? null;
  };
  return { say, wait: (ms: number) => { at += ms; } };
}

describe("the place that shakes at a mistake", () => {
  it("is the one the judge calls a mistake, when it does", () => {
    const { say } = session();
    expect(say("الفيل", 7, [8])).toBe(8);
  });

  it("shakes though he read on past it in the same breath", () => {
    const { say } = session();
    expect(say("الفيل الرحمان الرحيم", null, [8])).toBe(8);
  });

  it("is never a place the judge has not called a mistake", () => {
    const { say } = session();
    expect(say("الفيل")).toBeNull();
    expect(say("العالمين الرحمان")).toBeNull();
  });

  it("shakes once for a mistake and for what is missed right after it", () => {
    const { say } = session();
    expect(say("الفيل", null, [8])).toBe(8);
    expect(say("الرحيم", null, [9])).toBeNull();
    expect(say("يوم", null, [12])).toBe(12);
  });

  it("shakes again at each wrong try, but not without rest", () => {
    const { say, wait } = session();
    say("الفيل", 7, [8]);
    expect(say("الكوثر", 7)).toBe(8);
    wait(-1500);
    expect(say("القارعة", 7)).toBeNull();
  });

  it("does not shake while he goes back, reads on, or is misheard", () => {
    const { say } = session();
    say("الفيل", 7, [8]);
    for (const text of ["الحمد", "مالك", "العالمون", "قطار", "ا", "العالمين"]) expect([text, say(text, 7)]).toEqual([text, null]);
    expect(say("الكوثر", 7, [], { repeated: true })).toBeNull();
    expect(say("الكوثر", 7, [], { wordConfidences: [0.6] })).toBeNull();
  });
});
