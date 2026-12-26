import {
  ADPCM_HEADER_BYTES,
  decodeAdpcm,
  decodeMulaw,
  type RecitationAudioCodec,
} from "@workspace/tabyan-domain/recitation-audio-codec";

/** Longest base64 audio chunk taken in a JSON message. */
export const MAX_BASE64_AUDIO_CHARS = 32 * 1024;
/** The same limit in PCM16 bytes, so a compact frame cannot expand past what base64 PCM may carry. */
export const MAX_DECODED_PCM_BYTES = (MAX_BASE64_AUDIO_CHARS * 3) / 4;

const MAX_FRAME_BYTES: Record<RecitationAudioCodec, number> = {
  // One byte a sample, against two of PCM16.
  mulaw: MAX_DECODED_PCM_BYTES / 2,
  // Two samples a byte, after the header.
  adpcm: ADPCM_HEADER_BYTES + MAX_DECODED_PCM_BYTES / 4,
};

/** One binary frame as mono PCM16LE, or null when it is empty or too long. Checked before decoding. */
export function decodeAudioFrame(codec: RecitationAudioCodec, frame: Buffer): Buffer | null {
  if (frame.length > MAX_FRAME_BYTES[codec]) return null;
  const samples = codec === "adpcm" ? decodeAdpcm(frame) : decodeMulaw(frame);
  return samples.length ? Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength) : null;
}
