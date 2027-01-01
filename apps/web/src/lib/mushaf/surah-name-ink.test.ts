import { describe, expect, it } from "vitest";
import { surahNameInk } from "./surah-name-ink";
import { fitMeasuredTitle } from "./title-fit";

describe("the size of a surah's name in its frame", () => {
  it("keeps every name inside the frame without the browser measuring it", () => {
    for (let surah = 1; surah <= 114; surah += 1) {
      const fit = fitMeasuredTitle((size) => surahNameInk(surah, size), 200, 26, 84)!;
      const ink = surahNameInk(surah, fit.fontSize)!;
      expect(ink.ascent + ink.descent).toBeLessThanOrEqual(26.01);
      expect(ink.left + ink.right).toBeLessThanOrEqual(200.01);
      expect(fit.fontSize).toBeGreaterThan(20);
      expect(fit.fontSize).toBeLessThan(40);
    }
  });
  it("knows no other names", () => {
    expect(surahNameInk(0, 30)).toBeNull();
    expect(surahNameInk(115, 30)).toBeNull();
  });
});
