import assert from "node:assert/strict";
import test from "node:test";
import { readClientCapture } from "./recitationClientCapture";

const capture = {
  contextHz: 48_000, trackHz: 48_000, heardPercent: 100, idleBlocks: 0, longestGapMs: 61.4, quietDb: 60, middleDb: 34,
  loudDb: 20, clippedPercent: 0, lowPercent: 5, noisyPercent: 0, interruptions: 0, reopened: 0, maxUnsentBytes: 0,
  autoGain: 1, noiseSuppression: -1, echoCancellation: 0, headset: 0,
};

test("keeps the known numbers and drops anything else", () => {
  assert.deepEqual(readClientCapture({ ...capture, label: "a person's headset" }), { ...capture, longestGapMs: 61 });
});

test("refuses missing, non-numeric and absurd values", () => {
  for (const bad of [null, "x", {}, { ...capture, quietDb: "60" }, { ...capture, contextHz: NaN }, { ...capture, headset: 5 }]) {
    assert.equal(readClientCapture(bad), null);
  }
});

test("tells how the sound was taken, when the page says so", () => {
  assert.equal(readClientCapture({ ...capture, scriptCapture: 1 })?.scriptCapture, 1);
  assert.equal("scriptCapture" in readClientCapture({ ...capture, scriptCapture: "1" })!, false);
});

test("tells how long the reader waited, when the page says so", () => {
  const read = readClientCapture({ ...capture, waitMs: 900.4, delayMs: 300, delayMaxMs: -1 })!;
  assert.deepEqual([read.waitMs, read.delayMs, "delayMaxMs" in read], [900, 300, false]);
});
