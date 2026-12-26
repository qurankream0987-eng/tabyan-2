import assert from "node:assert/strict";
import test from "node:test";
import { readClientLatency } from "./recitationClientLatency";

const stats = { samples: 40, wordP50Ms: 310.4, wordP90Ms: 520, drawSamples: 60, drawP50Ms: 9, drawP90Ms: 22 };

test("keeps the known numbers and drops anything else", () => {
  assert.deepEqual(readClientLatency({ ...stats, note: "text" }), { ...stats, wordP50Ms: 310 });
});

test("refuses missing, non-numeric and absurd values", () => {
  for (const bad of [null, "x", {}, { ...stats, samples: "40" }, { ...stats, wordP90Ms: Infinity }, { ...stats, drawP50Ms: -1 }, { ...stats, wordP50Ms: 1e9 }]) {
    assert.equal(readClientLatency(bad), null);
  }
});
