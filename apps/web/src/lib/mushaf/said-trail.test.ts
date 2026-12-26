import { describe, expect, it } from "vitest";
import { justSaid } from "./said-trail";
import type { WordFeedbackState } from "./word-presentation";

const states = (...entries: [string, WordFeedbackState][]) => new Map(entries);

describe("words just said", () => {
  it("is the word that was being said, once the reader is past it", () => {
    expect(justSaid({ saying: "1:2:1", states: states(["1:2:1", "HEARD_PENDING"]) }, { saying: "1:2:2", states: states(["1:2:1", "CORRECT"]) })).toEqual(["1:2:1"]);
  });
  it("is a word taken whole, which was never shown letter by letter", () => {
    expect(justSaid({ saying: null, states: states(["1:2:1", "CORRECT"]) }, { saying: null, states: states(["1:2:1", "CORRECT"], ["1:2:2", "CORRECT"]) })).toEqual(["1:2:2"]);
  });
  it("is not a mistake, the word still being said, or a page restored", () => {
    expect(justSaid({ saying: "1:2:1" }, { saying: null, states: states(["1:2:1", "CONFIRMED_ERROR"]) })).toEqual([]);
    expect(justSaid({ saying: "1:2:1" }, { saying: "1:2:1", states: states(["1:2:1", "HEARD_PENDING"]) })).toEqual([]);
    expect(justSaid({ saying: null }, { saying: null, states: new Map(Array.from({ length: 9 }, (_, i) => [`1:2:${i}`, "CORRECT" as const])) })).toEqual([]);
  });
});
