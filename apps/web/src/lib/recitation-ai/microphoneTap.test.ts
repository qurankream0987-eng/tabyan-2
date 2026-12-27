import { describe, expect, it, vi } from "vitest";
import { SCRIPT_BUFFER, scriptTap, workletLosesSound } from "./microphoneTap";

const iphone = (os: string, version: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;

describe("workletLosesSound", () => {
  it("is every browser on iOS before 16.4, and nothing else", () => {
    expect(workletLosesSound(iphone("15_8_8", "15.6.8"), 5)).toBe(true);
    expect(workletLosesSound(iphone("16_3_1", "16.3"), 5)).toBe(true);
    expect(workletLosesSound("Mozilla/5.0 (iPhone; CPU iPhone OS 15_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1", 5)).toBe(true);
    expect(workletLosesSound(iphone("16_4", "16.4"), 5)).toBe(false);
    expect(workletLosesSound(iphone("18_6", "26.0"), 5)).toBe(false);
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Safari/605.1.15";
    expect(workletLosesSound(mac, 5)).toBe(true);
    expect(workletLosesSound(mac, 0)).toBe(false);
    expect(workletLosesSound("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0", 10)).toBe(false);
    expect(workletLosesSound("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", 5)).toBe(false);
  });
});

describe("scriptTap", () => {
  function open() {
    const node = { onaudioprocess: null as null | ((event: unknown) => void), disconnect: vi.fn() };
    const context = { sampleRate: 48_000, currentTime: 0, createScriptProcessor: vi.fn(() => node) };
    const tap = scriptTap(context as unknown as AudioContext);
    const heard: number[] = [];
    const sizes: number[] = [];
    const idle = vi.fn();
    tap.onIdle = idle;
    tap.onFrame = (pcm) => { sizes.push(pcm.byteLength / 2); heard.push(...new Int16Array(pcm)); };
    let sent = 0;
    const play = (at: number) => {
      context.currentTime = at;
      const input = Float32Array.from({ length: SCRIPT_BUFFER }, () => ((sent++ % 1000) + 0.5) / 0x7fff);
      node.onaudioprocess?.({ inputBuffer: { getChannelData: () => input } });
    };
    return { tap, node, heard, sizes, idle, play, sent: () => sent };
  }
  const second = SCRIPT_BUFFER / 48_000;

  it("hands over every sample in order, in frames of 50 ms, the rest at the end", async () => {
    const { tap, heard, sizes, idle, play, sent } = open();
    for (let i = 1; i <= 20; i += 1) play(i * second);
    const flushed = tap.flush();
    play(21 * second);
    await flushed;
    play(22 * second);
    expect(heard).toHaveLength(21 * SCRIPT_BUFFER);
    expect(sent()).toBeGreaterThan(heard.length);
    expect(heard.every((sample, i) => sample === i % 1000)).toBe(true);
    expect(sizes.slice(0, -1).every((size) => size === 2_400)).toBe(true);
    expect(idle).not.toHaveBeenCalled();
  });

  it("reports sound written over while the page was busy, and not a small delay", () => {
    const { idle, play } = open();
    for (let i = 1; i <= 5; i += 1) play(i * second);
    play(6.8 * second);
    expect(idle).not.toHaveBeenCalled();
    play(8.5 * second);
    expect(idle).toHaveBeenCalledTimes(1);
  });

  it("ends when the audio has stopped and no buffer comes", async () => {
    const { tap } = open();
    await tap.flush();
  });

  it("is quiet once closed", () => {
    const { tap, node, play, heard } = open();
    tap.close();
    play(second);
    expect(heard).toHaveLength(0);
    expect(node.disconnect).toHaveBeenCalled();
  });
});
