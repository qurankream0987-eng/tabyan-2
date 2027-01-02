import { describe, expect, it } from "vitest";
import { CaptureStats, microphoneKind } from "./captureStats";

const speech = { rms: 0.1, clippedRatio: 0 };

describe("CaptureStats", () => {
  it("shows a phone that delivers only three quarters of the recitation", () => {
    const stats = new CaptureStats();
    stats.opened(24_000, { sampleRate: 48_000, autoGainControl: true }, "");
    for (let i = 0; i <= 300; i += 1) stats.frame(1_200, speech, null, i * (50 / 0.75));
    expect(stats.summary()).toMatchObject({ heardPercent: 75, contextHz: 24_000, trackHz: 48_000, middleDb: 20, autoGain: 1, noiseSuppression: -1 });
  });

  it("does not count the time between two openings of the microphone as lost sound", () => {
    const stats = new CaptureStats();
    stats.opened(48_000, {}, "");
    for (let i = 0; i <= 40; i += 1) stats.frame(2_400, speech, null, i * 50);
    stats.opened(48_000, {}, "");
    for (let i = 0; i <= 40; i += 1) stats.frame(2_400, speech, null, 60_000 + i * 50);
    expect(stats.summary()).toMatchObject({ heardPercent: 100, longestGapMs: 50 });
  });

  it("tells quiet moments from loud ones, and silence does not break it", () => {
    const stats = new CaptureStats();
    stats.opened(48_000, {}, "");
    for (let i = 0; i < 100; i += 1) {
      stats.frame(2_400, { rms: i < 20 ? 0 : i < 80 ? 0.01 : 0.5, clippedRatio: 0 }, i < 50 ? "low_volume" : null, i * 50);
    }
    expect(stats.summary()).toMatchObject({ quietDb: 100, middleDb: 40, loudDb: 6, lowPercent: 50 });
  });

  it("keeps the kind of microphone and never its name", () => {
    expect(microphoneKind("AirPods Pro of someone")).toBe("headset");
    expect(microphoneKind("iPhone Microphone")).toBe("other");
    const stats = new CaptureStats();
    stats.opened(48_000, {}, "AirPods of Someone", "script");
    stats.frame(2_400, speech, null, 0);
    expect(stats.summary()!.scriptCapture).toBe(1);
    expect(Object.values(stats.summary()!).every((value) => typeof value === "number")).toBe(true);
  });

  it("measures from the last sound of a word to its text, on each connection", () => {
    const stats = new CaptureStats();
    stats.frame(2_400, speech, null, 0);
    for (let i = 1; i <= 40; i += 1) stats.audioSent(50, i * 50);
    stats.textArrived(980, 1_310); // its sound was sent in the frame heard at 1000
    stats.textArrived(1_500, 1_810);
    stats.textArrived(5_000, 9_000); // no such sound was sent
    expect(stats.summary()).toMatchObject({ delayMs: 300, delayHighMs: 300, delayMaxMs: 310 });
    stats.connected();
    stats.audioSent(50, 10_000);
    stats.textArrived(40, 12_020);
    expect(stats.summary()!.delayMaxMs).toBe(2_020);
  });

  it("has nothing to say before any sound", () => {
    expect(new CaptureStats().summary()).toBeNull();
  });
});
