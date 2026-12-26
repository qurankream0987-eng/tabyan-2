/**
 * How long the reciter waits for a word to show, measured on the phone. No clock is shared with
 * the server: a transcript says where in the audio its last word ends, and the phone knows how
 * much audio it has sent. Numbers only; no audio, no text.
 */
export interface RecitationLatencySummary {
  /** Words whose appearance was timed. */
  samples: number;
  /** From the end of a word in the audio to the pointer moving for it. */
  wordP50Ms: number;
  wordP90Ms: number;
  /** From the match being ready to the page being redrawn with it. */
  drawSamples: number;
  drawP50Ms: number;
  drawP90Ms: number;
}

const MAX_SAMPLES = 4_096;
/** Beyond this the reader was paused or reconnecting, not waiting for a word. */
const MAX_LAG_MS = 15_000;

function quantile(values: number[], share: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.floor((sorted.length - 1) * share)]);
}

export class LatencyStats {
  private sentSeconds = 0;
  private lastSentAt = 0;
  private furthest = 0;
  private readonly words: number[] = [];
  private readonly draws: number[] = [];
  private matchedAt: number | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  /** A new connection: the provider counts its audio from zero again. */
  connected() {
    this.sentSeconds = 0;
    this.lastSentAt = this.now();
  }

  sent(seconds: number) {
    this.sentSeconds += seconds;
    this.lastSentAt = this.now();
  }

  /** `readingWords` as shown after this transcript; only the first time a word is reached counts. */
  matched(readingWords: number, endMs: unknown) {
    this.matchedAt = this.now();
    if (readingWords <= this.furthest) return;
    this.furthest = readingWords;
    if (typeof endMs !== "number" || !Number.isFinite(endMs)) return;
    const lag = this.sentSeconds * 1_000 - endMs + (this.now() - this.lastSentAt);
    if (lag >= 0 && lag <= MAX_LAG_MS && this.words.length < MAX_SAMPLES) this.words.push(lag);
  }

  /** The page has been redrawn with the newest match. */
  drawn() {
    if (this.matchedAt === null) return;
    const took = this.now() - this.matchedAt;
    this.matchedAt = null;
    if (took <= MAX_LAG_MS && this.draws.length < MAX_SAMPLES) this.draws.push(took);
  }

  summary(): RecitationLatencySummary {
    return {
      samples: this.words.length,
      wordP50Ms: quantile(this.words, 0.5),
      wordP90Ms: quantile(this.words, 0.9),
      drawSamples: this.draws.length,
      drawP50Ms: quantile(this.draws, 0.5),
      drawP90Ms: quantile(this.draws, 0.9),
    };
  }
}
