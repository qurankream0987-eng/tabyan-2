/**
 * Converts the microphone's PCM16 stream to the rate the server asked for in its ready
 * message. Capture starts before that message arrives, so the rate cannot be chosen when
 * the microphone opens; sending the captured rate as it is makes the recognizer hear the
 * reciter slowed down and lower in pitch.
 *
 * A windowed-sinc low-pass is applied on the way down, and the position is carried from
 * frame to frame, so frames join without clicks and no sample is lost or repeated.
 */
const HALF_WIDTH = 24;

export class PcmRateConverter {
  /** Input not yet fully used: starts HALF_WIDTH samples of silence before the stream. */
  private tail = new Float32Array(HALF_WIDTH);
  /** Position of the next output sample, in input samples from the start of `tail`. */
  private position = HALF_WIDTH;
  private readonly step: number;
  private readonly cutoff: number;

  constructor(readonly fromHz: number, readonly toHz: number) {
    if (!(fromHz > 0) || !(toHz > 0)) throw new Error("Invalid sample rate");
    this.step = fromHz / toHz;
    this.cutoff = Math.min(1, toHz / fromHz) * 0.94;
  }

  convert(samples: Int16Array): Int16Array {
    if (this.fromHz === this.toHz) return samples;
    const input = new Float32Array(this.tail.length + samples.length);
    input.set(this.tail);
    input.set(samples, this.tail.length);
    const out: number[] = [];
    let position = this.position;
    while (Math.floor(position) + HALF_WIDTH < input.length) {
      out.push(Math.max(-32768, Math.min(32767, Math.round(this.sampleAt(input, position)))));
      position += this.step;
    }
    const drop = Math.max(0, Math.floor(position) - HALF_WIDTH);
    this.tail = input.slice(drop);
    this.position = position - drop;
    return Int16Array.from(out);
  }

  private sampleAt(input: Float32Array, position: number) {
    const centre = Math.floor(position);
    let sum = 0;
    let weights = 0;
    for (let i = Math.max(0, centre - HALF_WIDTH + 1); i <= centre + HALF_WIDTH; i += 1) {
      const x = i - position;
      const angle = Math.PI * x * this.cutoff;
      const sinc = Math.abs(angle) < 1e-9 ? 1 : Math.sin(angle) / angle;
      const weight = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / (HALF_WIDTH + 1)));
      sum += input[i] * weight;
      weights += weight;
    }
    return sum / weights;
  }
}
