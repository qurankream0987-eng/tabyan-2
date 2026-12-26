import { expect, test } from "vitest";
import { SpeechActivity } from "../lib/recitation/speech-activity";

/** `seconds` of 100 ms chunks at an RMS level. */
function hear(activity: SpeechActivity, level: number, seconds: number) {
  const chunk = new Float32Array(1_600).fill(level);
  for (let i = 0; i < Math.round(seconds * 10); i += 1) activity.observe(chunk, 16_000);
}

test("a pause is reported once, after enough quiet, and only after speech", () => {
  const activity = new SpeechActivity();
  hear(activity, 0.0003, 5);
  expect(activity.takePause(0.8)).toBe(false);
  hear(activity, 0.05, 2);
  expect(activity.takePause(0.8)).toBe(false);
  hear(activity, 0.0003, 0.7);
  expect(activity.takePause(0.8)).toBe(false);
  hear(activity, 0.0003, 0.1);
  expect(activity.takePause(0.8)).toBe(true);
  hear(activity, 0.0003, 10);
  expect(activity.takePause(0.8)).toBe(false);
});

test("pauses are found again in a room that is noisy from the start", () => {
  const activity = new SpeechActivity();
  hear(activity, 0.006, 120);
  hear(activity, 0.08, 2);
  hear(activity, 0.006, 1);
  expect(activity.takePause(0.8)).toBe(true);
});

test("pauses are found the same way in 50 ms chunks", () => {
  const activity = new SpeechActivity();
  const halves = (level: number, seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 20); i += 1) activity.observe(new Float32Array(800).fill(level), 16_000);
  };
  halves(0.05, 2);
  halves(0.0003, 0.7);
  expect(activity.takePause(0.8)).toBe(false);
  halves(0.0003, 0.1);
  expect(activity.takePause(0.8)).toBe(true);
});
