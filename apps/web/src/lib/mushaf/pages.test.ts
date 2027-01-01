import { describe, it, expect } from "vitest";
import {
  computeMushafPageFit,
  DESKTOP_MAX_PAGE_W,
  FRAME_EDGE,
  FRAME_GAP,
  PAGE_ASPECT,
  PAGE_FRAME_INSET,
  PAGE_SIDE_MARGIN,
  PAGE_VERTICAL_MARGIN,
  SHORT_LANDSCAPE_MAX_H,
  SHORT_LANDSCAPE_MAX_W,
  pageTextWidth,
} from "./pages";

/** Height of the QCF line block inside a paper of the given height. */
const linesH = (h: number) => h - PAGE_FRAME_INSET * 2;
/** Line density inside the frame on a phone: printed = the full line is 94% of the page's width. */
const density = (fit: { w: number; h: number; numberBelow: boolean }) =>
  pageTextWidth(fit.w) / 0.94
  / (fit.h - PAGE_FRAME_INSET - FRAME_GAP * 2 - (fit.numberBelow ? FRAME_EDGE : PAGE_FRAME_INSET));

describe("Mushaf default page fitting", () => {
  it.each([320, 360, 375, 390, 393, 414, 430])("fills the whole portrait phone viewport at %ipx", (width) => {
    const fit = computeMushafPageFit(width, 900);
    expect(fit.mode).toBe("fill");
    expect(fit.w).toBe(width);
    expect(fit.h).toBe(900);
    // The stretched line block is never denser than the printed page.
    expect(density(fit)).toBeLessThanOrEqual(PAGE_ASPECT);
    expect(fit.numberBelow).toBe(false);
  });
  it("keeps the printed line density when a short viewport needs vertical scrolling", () => {
    const width = 390;
    const height = 550;
    const fit = computeMushafPageFit(width, height);
    expect(fit.mode).toBe("fill");
    expect(fit.w).toBe(width);
    expect(fit.h).toBeGreaterThan(height);
    expect(density(fit)).toBeCloseTo(PAGE_ASPECT);
  });
  it.each([[375, 587], [390, 584], [440, 680]])("shows the whole frame without scrolling at %i×%i", (width, height) => {
    const fit = computeMushafPageFit(width, height);
    expect(fit.h).toBe(height);
    expect(fit.numberBelow).toBe(true);
    // Barely closer than print: never more than 4%.
    expect(density(fit)).toBeLessThanOrEqual(PAGE_ASPECT / 0.96);
  });
  it.each([
    [524, 450],
    [651, 311],
    [SHORT_LANDSCAPE_MAX_W - 172, SHORT_LANDSCAPE_MAX_H - 100],
  ])("keeps phone width at %i×%ipx and allows vertical scrolling", (width, height) => {
    const fit = computeMushafPageFit(width, height);
    expect(fit.mode).toBe("fill");
    expect(fit.w).toBe(width);
    expect(fit.h).toBeGreaterThan(height);
    expect(density(fit)).toBeCloseTo(PAGE_ASPECT);
  });
  it("fits the full page between desktop controls at 1440×900", () => {
    const viewportHeight = 900 - 68 - 104;
    const fit = computeMushafPageFit(1440, viewportHeight);
    expect(fit.mode).toBe("aspect");
    expect(fit.h + PAGE_VERTICAL_MARGIN * 2).toBeLessThanOrEqual(viewportHeight + 0.001);
    expect(fit.h).toBeGreaterThanOrEqual(700);
    expect(fit.w).toBeLessThan(600);
    expect(fit.w / linesH(fit.h)).toBeCloseTo(PAGE_ASPECT);
  });
  it.each([[768, 852], [1024, 500], [1440, 728], [2560, 1200]])("fits both dimensions of %i×%i", (width, height) => {
    const fit = computeMushafPageFit(width, height);
    expect(fit.w).toBeLessThanOrEqual(width - PAGE_SIDE_MARGIN * 2);
    expect(fit.w).toBeLessThanOrEqual(DESKTOP_MAX_PAGE_W);
    expect(fit.h).toBeLessThanOrEqual(height - PAGE_VERTICAL_MARGIN * 2 + 0.001);
    expect(fit.w / linesH(fit.h)).toBeCloseTo(PAGE_ASPECT);
  });
  it("shrinks when controls reduce the reading viewport", () => {
    expect(computeMushafPageFit(1440, 624).w).toBeLessThan(computeMushafPageFit(1440, 728).w);
  });
  it("handles unmeasured containers safely", () => {
    for (const [w, h] of [[0, 800], [390, 0], [-10, -10], [12, 800], [1440, 8]]) {
      expect(computeMushafPageFit(w, h).w).toBe(0);
    }
  });
});
