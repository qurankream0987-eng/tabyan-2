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

test("accepts bounded device, OS and browser codes and omits invalid ones", () => {
  const env = { deviceKind: 2, osKind: 1, osMajor: 15, browserKind: 1, browserMajor: 15 };
  assert.deepEqual(readClientCapture({ ...capture, ...env, longestGapMs: 61 }), { ...capture, ...env, longestGapMs: 61 });
  assert.deepEqual(readClientCapture({ ...capture, longestGapMs: 61, osMajor: 999, browserKind: "safari" }), { ...capture, longestGapMs: 61 });
});
