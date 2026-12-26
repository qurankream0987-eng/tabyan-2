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

export class SpeechActivity {
  private noise = 0.001;
  private quietSeconds = 0;
  /** Speech was heard that no pause has been reported for yet. */
  private unreported = false;

  observe(samples: Float32Array, sampleRate: number) {
    if (!samples.length) return;
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const level = Math.sqrt(sum / samples.length);
    const speech = level >= Math.max(MIN_SPEECH_RMS, this.noise * SPEECH_OVER_NOISE);
    if (speech) {
      this.quietSeconds = 0;
      this.unreported = true;
    } else {
      this.quietSeconds += samples.length / sampleRate;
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
