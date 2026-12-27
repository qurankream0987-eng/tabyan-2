/**
 * Converts the microphone's PCM16 stream to the rate the server asked for in its ready
 * message. Phones record at 44.1 or 48 kHz and capture starts before that message arrives,
 * so the rate cannot be chosen when the microphone opens; sending the captured rate as it
 * is makes the recognizer hear the reciter slowed down and lower in pitch.
 *
 * A windowed-sinc low-pass is applied on the way down, and the position is carried from
 * frame to frame, so frames join without clicks and no sample is lost or repeated.
 */
const MIN_HALF_WIDTH = 24;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export class PcmRateConverter {
  /** Input not yet fully used: starts halfWidth samples of silence before the stream. */
  private tail: Float32Array;
  /** The next output sample is at `centre + phase / phases` input samples into `tail`. */
  private centre: number;
  private phase = 0;
  private readonly phases: number;
  private readonly step: number;
  private readonly halfWidth: number;
  private readonly cutoff: number;
  /** The filter for each phase, worked out once: 48 kHz needs one, 44.1 kHz needs 160. */
  private readonly filters = new Map<number, Float32Array>();

  constructor(readonly fromHz: number, readonly toHz: number) {
    if (!(fromHz > 0) || !(toHz > 0)) throw new Error("Invalid sample rate");
    const from = Math.round(fromHz);
    const to = Math.round(toHz);
    const common = gcd(from, to);
    this.phases = to / common;
    this.step = from / common;
    // The lower the target, the longer the filter must be to stay as sharp.
    this.halfWidth = Math.max(MIN_HALF_WIDTH, Math.ceil((16 * from) / to));
    this.cutoff = Math.min(1, to / from) * 0.94;
    this.tail = new Float32Array(this.halfWidth);
    this.centre = this.halfWidth;
  }

  convert(samples: Int16Array): Int16Array {
    if (this.fromHz === this.toHz) return samples;
    const input = new Float32Array(this.tail.length + samples.length);
    input.set(this.tail);
    input.set(samples, this.tail.length);
    const out: number[] = [];
    while (this.centre + this.halfWidth < input.length) {
      const filter = this.filterFor(this.phase);
      const start = this.centre - this.halfWidth + 1;
      let sum = 0;
      for (let i = 0; i < filter.length; i += 1) sum += input[start + i] * filter[i];
      out.push(Math.max(-32768, Math.min(32767, Math.round(sum))));
      const next = this.phase + this.step;
      this.centre += Math.floor(next / this.phases);
      this.phase = next % this.phases;
    }
    const drop = Math.max(0, this.centre - this.halfWidth);
    this.tail = input.slice(drop);
    this.centre -= drop;
    return Int16Array.from(out);
  }

  private filterFor(phase: number): Float32Array {
    const known = this.filters.get(phase);
    if (known) return known;
    const filter = new Float32Array(2 * this.halfWidth);
    let total = 0;
    for (let i = 0; i < filter.length; i += 1) {
      const x = i - this.halfWidth + 1 - phase / this.phases;
      const angle = Math.PI * x * this.cutoff;
      const sinc = Math.abs(angle) < 1e-9 ? 1 : Math.sin(angle) / angle;
      filter[i] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / (this.halfWidth + 1)));
      total += filter[i];
    }
    for (let i = 0; i < filter.length; i += 1) filter[i] /= total;
    this.filters.set(phase, filter);
    return filter;
  }
}
