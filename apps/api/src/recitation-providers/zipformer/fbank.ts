/**
 * Streaming log-mel features as Kaldi computes them, which is what the zipformer was
 * trained on: 25 ms Povey windows every 10 ms, 80 mel bins from 20 to 7600 Hz, no dither,
 * `snip_edges=false` (frames are centred, the first ones mirrored over the start).
 */
export const SAMPLE_RATE_HZ = 16_000;
export const MEL_BINS = 80;
export const FRAME_SHIFT = 160;
const WINDOW = 400;
const FFT = 512;
const PREEMPHASIS = 0.97;
const LOG_FLOOR = Math.log(1.1920928955078125e-7);

const WINDOW_SHAPE = Float64Array.from({ length: WINDOW }, (_, n) => (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (WINDOW - 1))) ** 0.85);
const COS = Float64Array.from({ length: FFT / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / FFT));
const SIN = Float64Array.from({ length: FFT / 2 }, (_, k) => -Math.sin((2 * Math.PI * k) / FFT));
const REVERSED = Uint16Array.from({ length: FFT }, (_, n) => {
  let out = 0;
  for (let bit = 0; bit < 9; bit++) if (n & (1 << bit)) out |= 1 << (8 - bit);
  return out;
});

const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);
const FILTERS = (() => {
  const low = mel(20);
  const step = (mel(SAMPLE_RATE_HZ / 2 - 400) - low) / (MEL_BINS + 1);
  return Array.from({ length: MEL_BINS }, (_, bin) => {
    const left = low + bin * step;
    const centre = left + step;
    const right = centre + step;
    const weights: number[] = [];
    let first = -1;
    for (let k = 0; k < FFT / 2; k++) {
      const at = mel((k * SAMPLE_RATE_HZ) / FFT);
      if (at <= left || at >= right) continue;
      if (first < 0) first = k;
      weights.push(at <= centre ? (at - left) / step : (right - at) / step);
    }
    return { first, weights: Float64Array.from(weights) };
  });
})();

export class StreamingFbank {
  /** Samples not yet behind every future frame; `start` is the absolute index of the first. */
  private samples = new Float32Array(0);
  private start = 0;
  private frame = 0;
  private readonly re = new Float64Array(FFT);
  private readonly im = new Float64Array(FFT);

  /** Adds audio and returns the frames it completes, `MEL_BINS` values each. */
  push(audio: Float32Array): Float32Array {
    const joined = new Float32Array(this.samples.length + audio.length);
    joined.set(this.samples);
    joined.set(audio, this.samples.length);
    this.samples = joined;
    const end = this.start + joined.length;
    const count = Math.max(0, Math.floor((end - WINDOW - this.offset(0)) / FRAME_SHIFT) + 1 - this.frame);
    const out = new Float32Array(count * MEL_BINS);
    for (let i = 0; i < count; i++, this.frame++) this.compute(this.offset(this.frame), out, i * MEL_BINS);
    const keep = Math.max(this.start, Math.min(end, this.offset(this.frame)));
    this.samples = joined.slice(keep - this.start);
    this.start = keep;
    return out;
  }

  private offset(frame: number) {
    return FRAME_SHIFT * frame + FRAME_SHIFT / 2 - WINDOW / 2;
  }

  private compute(from: number, out: Float32Array, at: number) {
    const { re, im } = this;
    re.fill(0);
    im.fill(0);
    let mean = 0;
    const frame = new Float64Array(WINDOW);
    for (let n = 0; n < WINDOW; n++) {
      const index = from + n;
      frame[n] = this.samples[(index < 0 ? -index - 1 : index) - this.start];
      mean += frame[n];
    }
    mean /= WINDOW;
    for (let n = 0; n < WINDOW; n++) {
      const previous = frame[Math.max(0, n - 1)] - mean;
      re[REVERSED[n]] = (frame[n] - mean - PREEMPHASIS * previous) * WINDOW_SHAPE[n];
    }
    for (let size = 2; size <= FFT; size *= 2) {
      const half = size / 2;
      const stride = FFT / size;
      for (let block = 0; block < FFT; block += size) {
        for (let k = 0; k < half; k++) {
          const a = block + k;
          const b = a + half;
          const c = COS[k * stride];
          const s = SIN[k * stride];
          const tr = re[b] * c - im[b] * s;
          const ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
    for (let bin = 0; bin < MEL_BINS; bin++) {
      const { first, weights } = FILTERS[bin];
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k] * (re[first + k] ** 2 + im[first + k] ** 2);
      out[at + bin] = sum > 0 ? Math.max(LOG_FLOOR, Math.log(sum)) : LOG_FLOOR;
    }
  }
}
