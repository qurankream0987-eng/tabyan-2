import { describe, expect, it } from "vitest";
import { keptAudioNote } from "./recitation-training-consent";

describe("keptAudioNote", () => {
  it("says that nothing is kept only when nothing is", () => {
    expect(keptAudioNote({ assignment: false, consented: false })).toMatch(/^لا يُحفظ صوت تسميعك\.$/);
    for (const assignment of [true, false]) {
      expect(keptAudioNote({ assignment, consented: true })).toMatch(/^يُحفظ/);
      expect(keptAudioNote({ assignment: true, consented: assignment })).toMatch(/^يُحفظ.*معلمك/);
    }
  });

  it("promises nothing while the choice is not known", () => {
    expect(keptAudioNote({ assignment: false, consented: null })).toContain("إلا إن وافقت");
  });
});
