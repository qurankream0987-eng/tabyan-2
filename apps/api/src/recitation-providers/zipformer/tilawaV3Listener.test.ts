import assert from "node:assert/strict";
import test from "node:test";
import { secondListenerEnabled, secondListenerMode } from "./tilawaListener";
import { arabicConsonantSkeleton, decodeV3Chunk, TilawaV3Listener, type V3Model, type V3Step } from "./tilawaV3Listener";

test("secondListenerMode defaults to null and selects v6 or v3 explicitly", () => {
  const prev = process.env.TABYAN_AI_SECOND_LISTENER;
  try {
    delete process.env.TABYAN_AI_SECOND_LISTENER;
    assert.equal(secondListenerMode(), null);
    assert.equal(secondListenerEnabled(), false);

    process.env.TABYAN_AI_SECOND_LISTENER = "tilawa";
    assert.equal(secondListenerMode(), "tilawa");
    assert.equal(secondListenerEnabled(), true);

    process.env.TABYAN_AI_SECOND_LISTENER = "tilawa-v3";
    assert.equal(secondListenerMode(), "tilawa-v3");
    assert.equal(secondListenerEnabled(), true);

    process.env.TABYAN_AI_SECOND_LISTENER = "other";
    assert.equal(secondListenerMode(), null);
    assert.equal(secondListenerEnabled(), false);
  } finally {
    if (prev === undefined) delete process.env.TABYAN_AI_SECOND_LISTENER;
    else process.env.TABYAN_AI_SECOND_LISTENER = prev;
  }
});

test("decodeV3Chunk collapses repeats and skips blanks", () => {
  const vocabSize = 4;
  const steps = 4;
  const logProbs = new Float32Array(steps * vocabSize).fill(-10);
  // t=0: blank (0), t=1: token 2, t=2: token 2 (repeat), t=3: token 3
  logProbs[0 * vocabSize + 0] = -0.1;
  logProbs[1 * vocabSize + 2] = -0.1;
  logProbs[2 * vocabSize + 2] = -0.1;
  logProbs[3 * vocabSize + 3] = -0.1;
  const { emitted, lastTokenId } = decodeV3Chunk(logProbs, steps, vocabSize, null, 1.0, 0);
  assert.deepEqual(emitted.map((s) => s.tokenId), [2, 3]);
  assert.equal(lastTokenId, 3);
});

test("TilawaV3Listener follows position and doubts mismatched words only", async () => {
  const symbols = ["blank", "|", "ب", "س", "م", "ا", "ل", "ه", "ك", "ت"];
  let nextSteps: V3Step[] = [];
  const mockModel: V3Model = {
    manifest: {
      id: "mock-v3",
      vocabSize: symbols.length,
      blank: 0,
      wordBoundary: 1,
      symbols,
      window: 45,
      shift: 32,
      states: [],
    },
    createStream: () => ({
      reset: () => {},
      push: async () => nextSteps,
    }),
  };

  const listener = new TilawaV3Listener(mockModel, ["بِسْمِ", "اللَّهِ"]);
  assert.equal(listener.follows(0), false);
  listener.follow(0, 0);
  assert.equal(listener.follows(0), true);

  // Matching consonants: «بسم»
  nextSteps = [
    { atSeconds: 0.2, tokenId: 2, conf: 0.95 },
    { atSeconds: 0.3, tokenId: 3, conf: 0.95 },
    { atSeconds: 0.4, tokenId: 4, conf: 0.95 },
  ];
  listener.push(new Float32Array(1600));
  await listener.caughtUp();
  assert.equal(arabicConsonantSkeleton("بِسْمِ"), "بسم");
  assert.equal(listener.suspects(0, 0, 0), false);

  // Mismatched consonants: «كتت» instead of «بسم»
  nextSteps = [
    { atSeconds: 1.2, tokenId: 8, conf: 0.9 },
    { atSeconds: 1.3, tokenId: 9, conf: 0.9 },
    { atSeconds: 1.4, tokenId: 9, conf: 0.9 },
  ];
  listener.push(new Float32Array(1600));
  await listener.caughtUp();
  assert.equal(listener.suspects(0, 0, 1.0), true);
});
