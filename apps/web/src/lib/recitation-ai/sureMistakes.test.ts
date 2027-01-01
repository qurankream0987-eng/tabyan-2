import { describe, expect, it } from "vitest";
import { onlySure, sureMistakes } from "./sureMistakes";

const WORDS = "قل اعوذ برب الفلق من شر ما خلق ومن شر غاسق اذا وقب".split(" ");
const words = { wordAt: (index: number) => WORDS[index] ? { verseKey: "113:1", position: index + 1, normalizedText: WORDS[index] } : null };
type Made = { kind: string; heard?: string; status?: string };
/** `made`: mistakes by word index; the words up to `read` were read right. */
function report(made: Record<number, Made>, read = WORDS.length, found = Object.keys(made).map(Number)) {
  const engine = {
    mistakeRecords: () => Object.entries(made).map(([i, m]) => ({ verseKey: "113:1", position: Number(i) + 1, kind: m.kind, status: m.status ?? "confirmed" })),
    mistakeAt: (i: number) => made[i] ? { status: "confirmed", ...made[i] } : null,
    stateAt: (i: number) => made[i] ? "CONFIRMED_ERROR" : i < read ? "CORRECT" : "PENDING",
  };
  const { sure, unsure } = sureMistakes(engine as never, words, new Set(found.map((i) => `113:1:${i + 1}`)));
  return { sure: sure.map((m) => `${m.position} ${m.kind}${m.corrected ? " corrected" : ""}`), unsure };
}

describe("the mistakes written in the report", () => {
  it("has a word left out, and another word said", () => {
    expect(report({ 3: { kind: "OMISSION" }, 7: { kind: "WRONG_WORD", heard: "الناس" } })).toEqual({ sure: ["4 missing", "8 different"], unsure: 0 });
  });
  it("says when he corrected it", () => {
    expect(report({ 3: { kind: "WRONG_WORD", heard: "الناس", status: "corrected" } }).sure).toEqual(["4 different corrected"]);
  });
  it("only counts a word cut short, or heard a letter off", () => {
    expect(report({ 3: { kind: "WRONG_WORD", heard: "الف" }, 10: { kind: "WRONG_WORD", heard: "غاسف" } })).toEqual({ sure: [], unsure: 2 });
  });
  it("only counts what was missed right after a mistake", () => {
    expect(report({ 3: { kind: "WRONG_WORD", heard: "الناس" }, 4: { kind: "OMISSION" } })).toEqual({ sure: ["4 different"], unsure: 1 });
  });
  it("only counts the last stop, and what the judge never called a mistake", () => {
    expect(report({ 7: { kind: "WRONG_WORD", heard: "الناس" } }, 7)).toEqual({ sure: [], unsure: 1 });
    expect(report({ 7: { kind: "OMISSION" } }, 13, [])).toEqual({ sure: [], unsure: 1 });
  });
  it("leaves out what he said was no mistake", () => {
    expect(report({ 7: { kind: "OMISSION", status: "dismissed" } })).toEqual({ sure: [], unsure: 0 });
  });
  it("gives the history no more than itself", () => {
    const sure = [{ verseKey: "113:1", position: 4, text: "", kind: "missing" as const, corrected: true }];
    expect(onlySure([{ verseKey: "113:1", confirmed: 3, corrected: 0 }, { verseKey: "113:2", confirmed: 1, corrected: 1 }], sure))
      .toEqual([{ verseKey: "113:1", confirmed: 0, corrected: 1 }, { verseKey: "113:2", confirmed: 0, corrected: 0 }]);
  });
});
