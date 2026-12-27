import { describe, expect, it } from "vitest";
import { MicrophoneHealth, type MicrophoneState } from "./microphoneHealth";

const good: MicrophoneState = { now: 10_000, lastFrameAt: 9_960, context: "running", trackEnded: false, trackMuted: false };

describe("MicrophoneHealth", () => {
  it("leaves a working microphone alone", () => {
    const health = new MicrophoneHealth();
    for (let i = 0; i < 5; i += 1) expect(health.look(good)).toBe("ok");
  });

  it("does not act on one late look, as when a page comes back from the background", () => {
    const health = new MicrophoneHealth();
    expect(health.look({ ...good, now: 60_000 })).toBe("wait");
    expect(health.look(good)).toBe("ok");
    expect(health.look({ ...good, now: 60_000 })).toBe("wait");
  });

  it("wakes the audio after the screen was locked, then opens the microphone again if that fails", () => {
    const health = new MicrophoneHealth();
    const locked = { ...good, now: 60_000, context: "interrupted" };
    expect([1, 2, 3].map(() => health.look(locked))).toEqual(["wait", "resume", "reopen"]);
  });

  it("opens the microphone again when the phone ended it, or when no sound comes", () => {
    const ended = new MicrophoneHealth();
    expect([1, 2].map(() => ended.look({ ...good, trackEnded: true }))).toEqual(["wait", "reopen"]);
    const silent = new MicrophoneHealth();
    expect([1, 2].map(() => silent.look({ ...good, now: 13_000 }))).toEqual(["wait", "reopen"]);
  });

  it("waits for a call to give the microphone back before opening it again", () => {
    const health = new MicrophoneHealth();
    const muted = (now: number) => health.look({ ...good, now, lastFrameAt: now, trackMuted: true });
    expect([0, 1_000, 4_000, 5_000, 6_000].map(muted)).toEqual(["wait", "wait", "wait", "reopen", "wait"]);
    expect(health.look(good)).toBe("ok");
  });
});
