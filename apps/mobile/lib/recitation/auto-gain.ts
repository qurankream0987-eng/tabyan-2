/**
 * Automatic gain for microphone audio before it is streamed for recognition.
 *
 * Android records live recitation from the speech-recognition input, which has
 * no automatic gain, so a reciter at normal distance, or one reciting under
 * their breath, arrives too quiet for the recognizer. This raises quiet speech
 * towards TARGET_PEAK with a bounded, slowly changing gain: loud speech is never
 * boosted and is clipped only at full scale.
 *
 * Speech is told from silence by its level above the measured background noise,
 * not by a fixed level, so even very quiet recitation steers the gain while the
 * room's own noise never does.
 */
const TARGET_PEAK = 0.5;
const MAX_GAIN = 16;
/** Peaks below this are never speech, whatever the noise floor. */
const MIN_SPEECH_PEAK = 0.004;
/** A chunk is speech when its peak is this many times the background noise. */
const SPEECH_OVER_NOISE = 3;
/** The factors below are per this much audio, whatever the size of the recorder's chunks. */
const STEP_SECONDS = 0.1;
/** Per-step decay of the tracked speech level (~2 s). */
const LEVEL_RELEASE = 0.95;
/** Fraction of the distance to the target gain covered per step. */
const GAIN_SMOOTHING = 0.3;
/** The noise floor follows quieter chunks quickly and louder ones slowly (~5 s to double). */
const NOISE_FALL = 0.5;
const NOISE_RISE = 1.015;

export class AutoGain {
  // Start as if speech were quiet: phones record recitation quietly, and a loud
  // first word is still capped below full scale.
  private level = 0.1;
  private gain = 1;
  private noise = 0.002;
  /** Peaks of the last step's chunks, so half-size chunks are judged on the same stretch of audio. */
  private recent: { peak: number; seconds: number }[] = [];

  /** Scales `samples` in place and returns them. */
  apply(samples: Float32Array, sampleRate = 24_000): Float32Array {
    if (!samples.length) return samples;
    let chunkPeak = 0;
    for (const sample of samples) chunkPeak = Math.max(chunkPeak, Math.abs(sample));
    const seconds = samples.length / sampleRate;
    const steps = seconds / STEP_SECONDS;
    this.recent.push({ peak: chunkPeak, seconds });
    let kept = this.recent.reduce((sum, chunk) => sum + chunk.seconds, 0);
    while (kept - this.recent[0].seconds >= STEP_SECONDS - 1e-6) kept -= this.recent.shift()!.seconds;
    const peak = Math.max(...this.recent.map((chunk) => chunk.peak));
    const release = LEVEL_RELEASE ** steps;
    const fall = NOISE_FALL ** steps;
    const speech = peak >= Math.max(MIN_SPEECH_PEAK, this.noise * SPEECH_OVER_NOISE);
    if (speech) {
      this.level = peak > this.level ? peak : this.level * release + peak * (1 - release);
    }
    this.noise = peak < this.noise
      ? this.noise * fall + peak * (1 - fall)
      : Math.min(peak, this.noise * NOISE_RISE ** steps);
    const target = Math.min(MAX_GAIN, Math.max(1, TARGET_PEAK / this.level));
    this.gain += (target - this.gain) * (1 - (1 - GAIN_SMOOTHING) ** steps);
    // A sudden loud peak must not clip because the gain was raised for quiet speech.
    const gain = Math.max(1, chunkPeak > 0 ? Math.min(this.gain, 1 / chunkPeak) : this.gain);
    if (gain === 1) return samples;
    for (let index = 0; index < samples.length; index += 1) samples[index] *= gain;
    return samples;
  }
}
