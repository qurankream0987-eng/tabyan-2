import { expect, test } from "vitest";
import { inkOver, nextReveals, sameInks } from "../components/mushaf/word-reveal";

const HIDDEN = { color: "#F5EFE0" };
const BLOCK = { color: "#E2A39C" };
const RIGHT = { color: "#2F4A3A" };

test("only a word that was hidden and now shows fades in", () => {
  expect([...nextReveals(new Map(), [HIDDEN, HIDDEN, RIGHT, null], [RIGHT, HIDDEN, RIGHT, null], HIDDEN, BLOCK)]).toEqual([[0, 0]]);
});

test("a fade goes on while its word stays shown and ends when it is hidden or marked", () => {
  const running = new Map([[0, 1], [1, 2], [2, 1]]);
  const next = nextReveals(running, [RIGHT, RIGHT, RIGHT], [null, HIDDEN, BLOCK], HIDDEN, BLOCK);
  expect([...next]).toEqual([[0, 1]]);
});

test("a hidden word stopped on shows its red block at once", () => {
  expect(nextReveals(new Map(), [HIDDEN], [BLOCK], HIDDEN, BLOCK).size).toBe(0);
});

test("ink is mixed with the paper to a solid colour", () => {
  expect(inkOver("#000000", "#ffffff", 0.5)).toBe("#808080");
  expect(inkOver("#800020", "#F5EFE0", 1)).toBe("#800020");
  expect(inkOver("rgba(0, 0, 0, 0.5)", "#ffffff", 1)).toBe("#808080");
  expect(inkOver("not a colour", "#ffffff", 0.5)).toBe("not a colour");
});

test("a line is the same while every word keeps its ink", () => {
  expect(sameInks([HIDDEN, null], [HIDDEN, null])).toBe(true);
  expect(sameInks([HIDDEN, null], [RIGHT, null])).toBe(false);
});
