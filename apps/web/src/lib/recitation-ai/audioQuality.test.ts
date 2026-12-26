import { describe, expect, it } from "vitest";
import { AudioQualityMonitor } from "./audioQuality";

describe("microphone quality", () => {
  it("judges two half frames as the one frame they make", () => {
    const whole = new AudioQualityMonitor();
    const halves = new AudioQualityMonitor();
    const seen: string[][] = [[], []];
    for (let i = 0; i < 60; i += 1) {
      const frame = { rms: i % 2 ? 0.009 : 0.007, clippedRatio: 0 };
      seen[0].push(String(whole.observe(frame).issue));
      halves.observeHalf(frame);
      seen[1].push(String(halves.observeHalf(frame).issue));
    }
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[0]).toContain("low_volume");
  });
});
