import { describe, expect, it } from "vitest";
import { PcmRateConverter } from "./pcmRateConverter";

const tone = (hz: number, rate: number, seconds: number, level = 12_000) =>
  Int16Array.from({ length: Math.round(rate * seconds) }, (_, i) => Math.round(level * Math.sin((2 * Math.PI * hz * i) / rate)));

function stream(samples: Int16Array, frame: number, from = 24_000, to = 16_000) {
  const converter = new PcmRateConverter(from, to);
  const out: number[] = [];
  for (let i = 0; i < samples.length; i += frame) out.push(...converter.convert(samples.slice(i, i + frame)));
  return Int16Array.from(out);
}

describe("PcmRateConverter", () => {
  it("keeps the length of the recitation: a second stays a second at the server's rate", () => {
    const out = stream(tone(440, 24_000, 1), 2_400);
    expect(Math.abs(out.length - 16_000)).toBeLessThanOrEqual(24);
  });

  it("keeps the pitch, with no click where frames meet", () => {
    const out = stream(tone(1_000, 24_000, 0.5), 2_400);
    const expected = tone(1_000, 16_000, 0.5);
    let worst = 0;
    for (let i = 40; i < out.length; i += 1) worst = Math.max(worst, Math.abs(out[i] - expected[i]));
    expect(worst).toBeLessThan(150);
  });

  it("gives the same audio whatever the frame size", () => {
    const input = tone(700, 24_000, 0.4);
    const whole = stream(input, input.length);
    expect(stream(input, 777)).toEqual(whole);
  });

  it("removes what the lower rate cannot carry instead of folding it into the speech", () => {
    const out = stream(tone(10_500, 24_000, 0.5), 2_400).slice(50);
    expect(Math.max(...out.map(Math.abs))).toBeLessThan(300);
  });

  it("passes audio through when the server takes the captured rate", () => {
    const input = tone(440, 24_000, 0.1);
    expect(new PcmRateConverter(24_000, 24_000).convert(input)).toBe(input);
  });

  // What phones really record at.
  it.each([48_000, 44_100])("takes a phone's own %i Hz: length and pitch kept, nothing folded in", (rate) => {
    const frame = Math.round(rate / 20);
    const speech = stream(tone(1_000, rate, 1), frame, rate);
    expect(Math.abs(speech.length - 16_000)).toBeLessThanOrEqual(24);
    const expected = tone(1_000, 16_000, 1);
    let worst = 0;
    for (let i = 60; i < speech.length; i += 1) worst = Math.max(worst, Math.abs(speech[i] - expected[i]));
    expect(worst).toBeLessThan(150);
    const above = stream(tone(10_500, rate, 0.5), frame, rate).slice(60);
    expect(Math.max(...above.map(Math.abs))).toBeLessThan(300);
  });

  it("neither gains nor loses time over ten minutes at 44.1 kHz", () => {
    const converter = new PcmRateConverter(44_100, 16_000);
    const frame = new Int16Array(2_205);
    let samples = 0;
    for (let i = 0; i < 12_000; i += 1) samples += converter.convert(frame).length;
    expect(Math.abs(samples - 9_600_000)).toBeLessThanOrEqual(24);
  }, 30_000);
});
