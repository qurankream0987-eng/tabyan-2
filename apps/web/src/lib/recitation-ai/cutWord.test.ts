import { describe, expect, it } from "vitest";
import { createLiveJudge } from "./liveJudge";

const WORDS = "الحمد لله رب العالمين الرحمان الرحيم مالك يوم الدين".split(" ").map((text, i) => ({
  verseKey: "1:2", surah: 1, ayah: 2, position: i + 1, page: 1, normalizedText: text, displayText: text,
}));

function session(strict = true) {
  const live = createLiveJudge(WORDS as never, { strict, hidden: false });
  live.setStartPosition({ verseKey: "1:2" });
  let id = 0;
  const said = (text: string, wordParts?: number[], context = {}) => {
    const result = live.feed(text, `i${id++}`, true, undefined, { ...context, wordParts });
    const { saying } = result;
    return { stopped: result.stopped, at: live.matcher.committedIndex(), saying: saying && [saying.word.position, saying.part, !!saying.wrong] };
  };
  return { live, said, partial: (text: string) => live.feed(text, `i${id}`, false).saying };
}

describe("a word gone wrong inside («الحم» for «الحمد»)", () => {
  it("stops the reader on it, at the letter", () => {
    expect(session().said("الحمد", [0.8])).toEqual({ stopped: true, at: 0, saying: [1, 0.8, true] });
  });

  it("stops there too when he went on, with the words before it taken", () => {
    const { said, live } = session();
    expect(said("الحمد لله رب العالمين", [1, 1, 0.5, 1])).toEqual({ stopped: true, at: 2, saying: [3, 0.5, true] });
    expect(live.engine.mistakeAt(2)?.heard).toBe("ر");
    // Two words read right straight after it: he is followed again, the word stays marked.
    expect(said("الرحمان")).toMatchObject({ stopped: false, at: 5 });
    expect(live.engine.stateAt(2)).toBe("CONFIRMED_ERROR");
  });

  it("shows the next try as it is said, and goes on once the word is right", () => {
    const { said, partial } = session();
    said("الحمد", [0.8]);
    expect(partial("الح")).toMatchObject({ part: 0.6 });
    expect(partial("الح")?.wrong).toBeUndefined();
    expect(said("الحمد", [0.8]).stopped).toBe(true);
    expect(said("الحمد")).toMatchObject({ stopped: false, at: 1, saying: null });
    expect(said("لله رب")).toMatchObject({ stopped: false, at: 3 });
  });

  it("does not judge letters through poor audio", () => {
    expect(session().said("الحمد", [0.8], { audioReliable: false })).toMatchObject({ stopped: false, at: 1 });
  });

  it("marks the word and goes on when the reader does not want to be stopped", () => {
    const { said, live } = session(false);
    expect(said("الحمد لله رب العالمين", [0.8, 1, 1, 1])).toMatchObject({ stopped: false, at: 4 });
    expect(live.engine.stateAt(0)).toBe("CONFIRMED_ERROR");
  });
});
