import { describe, expect, it } from "vitest";
import type { RecitationWordState } from "@workspace/tabyan-domain/recitation-state-engine";
import { shakingWord } from "./stop-shake";

const words = [1, 2, 3, 4, 5, 6].map((position) => ({ verseKey: "2:5", position, page: position < 4 ? 2 : 3 }));
const at = (states: Record<number, RecitationWordState>) => (index: number) => states[index] ?? "UNREAD";
const shaking = (stop: number | null, states: Record<number, RecitationWordState>) =>
  shakingWord(stop, (index) => words[index], at(states))?.position ?? null;

describe("the word that shakes at a stop", () => {
  it("is the last word read right", () => {
    expect(shaking(2, { 0: "CORRECT", 1: "CORRECT", 2: "CONFIRMED_ERROR" })).toBe(2);
    expect(shaking(2, { 0: "CORRECT", 1: "CORRECTED", 2: "CONFIRMED_ERROR" })).toBe(2);
  });
  it("passes over an earlier mistake left behind", () => {
    expect(shaking(2, { 0: "CORRECT", 1: "CONFIRMED_ERROR", 2: "CONFIRMED_ERROR" })).toBe(1);
  });
  it("is the wrong word itself when nothing before it was read right on its page", () => {
    expect(shaking(0, { 0: "CONFIRMED_ERROR" })).toBe(1);
    expect(shaking(2, { 2: "CONFIRMED_ERROR" })).toBe(3);
    expect(shaking(3, { 2: "CORRECT", 3: "CONFIRMED_ERROR" })).toBe(4);
  });
  it("is none while he is not stopped", () => {
    expect(shaking(null, { 0: "CORRECT" })).toBeNull();
  });
});
