import { describe, expect, it } from "vitest";
import { BROWSER_KIND, CaptureStats, clientEnvironment, DEVICE_KIND, microphoneKind, OS_KIND } from "./captureStats";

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
    stats.opened(48_000, {}, "AirPods of Someone");
    stats.frame(2_400, speech, null, 0);
    expect(Object.values(stats.summary()!).every((value) => typeof value === "number")).toBe(true);
  });

  it("classifies device, OS and browser as coarse numbers without storing user agent strings", () => {
    expect(clientEnvironment("Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 Version/15.6 Mobile/15E148 Safari/604.1")).toEqual({
      deviceKind: DEVICE_KIND.phone, osKind: OS_KIND.ios, osMajor: 15, browserKind: BROWSER_KIND.safari, browserMajor: 15,
    });
    expect(clientEnvironment("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36")).toEqual({
      deviceKind: DEVICE_KIND.phone, osKind: OS_KIND.android, osMajor: 14, browserKind: BROWSER_KIND.chrome, browserMajor: 131,
    });
    expect(clientEnvironment("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).toEqual({
      deviceKind: DEVICE_KIND.desktop, osKind: OS_KIND.windows, osMajor: 10, browserKind: BROWSER_KIND.edge, browserMajor: 131,
    });
  });

  it("has nothing to say before any sound", () => {
    expect(new CaptureStats().summary()).toBeNull();
  });
});
