import { describe, expect, it } from "vitest";
import { getGeneralRecitationFollowTarget, pageAfterWord } from "./recitationPageFollow";

describe("GENERAL recitation page following", () => {
  it("follows a stable next-page match without requiring the visible page to be nearly complete", () => {
    expect(getGeneralRecitationFollowTarget(42, 43)).toBe(43);
  });

  it("does not navigate when the stable match is on the current page", () => {
    expect(getGeneralRecitationFollowTarget(42, 42)).toBeNull();
  });

  it("does not skip beyond the next page already appended to the matcher", () => {
    expect(getGeneralRecitationFollowTarget(42, 44)).toBeNull();
  });
});

describe("the page turns with its last word", () => {
  // Words 0-4 on page 10, 5-9 on page 11 of the same surah, 10-14 on page 12 in the next one.
  const wordAt = (index: number) => (index >= 0 && index < 15 ? { page: 10 + Math.floor(index / 5), surah: index < 10 ? 2 : 3 } : null);
  const at = (visiblePage: number, read: number | null, more: Partial<Parameters<typeof pageAfterWord>[0]> = {}) => (
    pageAfterWord({ visiblePage, turned: null, read, again: false, hold: null, wordAt, ...more })
  );

  it("as the last word is said, not before", () => {
    expect([at(10, 3), at(10, 4), at(10, null)]).toEqual([null, 11, null]);
  });

  it("waits for the first word where another surah begins overleaf", () => {
    expect([at(11, 9), at(11, 10)]).toEqual([null, 12]);
  });

  it("does not turn for a reader stopped on a mistake, and comes back to it", () => {
    const turned = { from: 10, to: 11 };
    expect(at(10, 4, { hold: 4 })).toBeNull();
    expect(at(11, null, { hold: 4, turned })).toBe(10);
    // Gone there by hand: the page is his.
    expect(at(11, null, { hold: 4 })).toBeNull();
  });

  it("comes back for one who goes over the page again, and turns once he ends it", () => {
    const turned = { from: 10, to: 11 };
    expect(at(11, 2, { again: true, turned })).toBe(10);
    expect(at(11, 4, { again: true, turned })).toBeNull();
    expect(at(10, 4, { again: true })).toBe(11);
  });
});
