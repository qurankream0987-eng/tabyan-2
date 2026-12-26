/**
 * Tells when the reciter has paused, from microphone audio before AutoGain: gain
 * raises a quiet room's noise to speech level, so it cannot be judged after it.
 *
 * The level is compared with the measured background noise. The noise estimate keeps
 * rising, slowly, while sound stays above the threshold too: frozen there, a room that
 * is noisy from the start would count as speech for the whole session.
 */
const MIN_SPEECH_RMS = 0.0008;
const SPEECH_OVER_NOISE = 2.5;
const NOISE_FALL = 0.7;
const NOISE_RISE = 1.02;
const NOISE_RISE_DURING_SPEECH = 1.002;
const MAX_NOISE = 0.015;
/** The level is judged, and the noise factors apply, per this much audio, whatever the chunk size. */
const STEP_SECONDS = 0.1;

export class SpeechActivity {
  private noise = 0.001;
  private quietSeconds = 0;
  private energy = 0;
  private samples = 0;
  /** Speech was heard that no pause has been reported for yet. */
  private unreported = false;

  observe(samples: Float32Array, sampleRate: number) {
    if (!samples.length) return;
    for (const sample of samples) this.energy += sample * sample;
    this.samples += samples.length;
    const seconds = this.samples / sampleRate;
    if (seconds < STEP_SECONDS - 1e-6) return;
    const level = Math.sqrt(this.energy / this.samples);
    this.energy = 0;
    this.samples = 0;
    const speech = level >= Math.max(MIN_SPEECH_RMS, this.noise * SPEECH_OVER_NOISE);
    if (speech) {
      this.quietSeconds = 0;
      this.unreported = true;
    } else {
      this.quietSeconds += seconds;
    }
    this.noise = level < this.noise
      ? this.noise * NOISE_FALL + level * (1 - NOISE_FALL)
      : Math.min(MAX_NOISE, level, this.noise * (speech ? NOISE_RISE_DURING_SPEECH : NOISE_RISE));
  }

  /** True once per pause: speech was heard, then at least `seconds` of quiet. */
  takePause(seconds: number) {
    if (!this.unreported || this.quietSeconds + 1e-6 < seconds) return false;
    this.unreported = false;
    return true;
  }
}
