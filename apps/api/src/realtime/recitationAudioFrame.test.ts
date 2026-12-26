import assert from "node:assert/strict";
import { test } from "node:test";
import { AdpcmEncoder, encodeMulaw } from "@workspace/tabyan-domain/recitation-audio-codec";
import { decodeAudioFrame, MAX_DECODED_PCM_BYTES } from "./recitationAudioFrame";

const samples = MAX_DECODED_PCM_BYTES / 2;

test("the longest frame of either codec decodes to exactly the base64 PCM limit", () => {
  assert.equal(decodeAudioFrame("mulaw", Buffer.from(encodeMulaw(new Float32Array(samples))))?.length, MAX_DECODED_PCM_BYTES);
  assert.equal(decodeAudioFrame("adpcm", Buffer.from(new AdpcmEncoder().encode(new Float32Array(samples))))?.length, MAX_DECODED_PCM_BYTES);
});

test("a longer, empty or header-only frame is refused", () => {
  assert.equal(decodeAudioFrame("mulaw", Buffer.alloc(samples + 1)), null);
  assert.equal(decodeAudioFrame("adpcm", Buffer.alloc(3 + samples / 2 + 1)), null);
  assert.equal(decodeAudioFrame("mulaw", Buffer.alloc(0)), null);
  assert.equal(decodeAudioFrame("adpcm", Buffer.alloc(3)), null);
});
