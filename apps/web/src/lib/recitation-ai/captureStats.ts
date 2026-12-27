import type { AudioFrameStats, AudioQualityIssue } from "./audioQuality";

/** What kind of microphone it is, never its name: a headset's name often holds a person's. */
export type MicrophoneKind = "headset" | "other";

export interface CaptureSummary {
  contextHz: number;
  trackHz: number;
  /** Sound received against time passed: 100 is a whole recitation, 75 lost a quarter. */
  heardPercent: number;
  /** Render blocks in which the browser had no microphone sound to give. */
  idleBlocks: number;
  longestGapMs: number;
  /** Levels in dB below full scale: the quiet moments, the middle, and the loud moments. */
  quietDb: number;
  middleDb: number;
  loudDb: number;
  clippedPercent: number;
  lowPercent: number;
  noisyPercent: number;
  interruptions: number;
  reopened: number;
  maxUnsentBytes: number;
  /** What the browser really applied, which can differ from what was asked; -1 is unknown. */
  autoGain: number;
  noiseSuppression: number;
  echoCancellation: number;
  headset: number;
  /** 1 where the sound comes through a script processor, on iPhones whose worklet loses it. */
  scriptCapture: number;
}

const flag = (value: unknown) => (typeof value === "boolean" ? Number(value) : -1);

export function microphoneKind(label: string): MicrophoneKind {
  return /bluetooth|airpods|buds|headset|headphone|hands-?free|earphone|سماع/i.test(label) ? "headset" : "other";
}

/** Numbers about the microphone for the session log: no sound, no words and no device name. */
export class CaptureStats {
  private contextHz = 0;
  private settings: MediaTrackSettings = {};
  private headset = -1;
  private scriptCapture = 0;
  private runStart: number | null = null;
  private runMs = 0;
  private lastFrameAt = 0;
  private elapsedMs = 0;
  private heardMs = 0;
  private longestGapMs = 0;
  private idleBlocks = 0;
  private frames = 0;
  private clipped = 0;
  private low = 0;
  private noisy = 0;
  /** Frames per dB below full scale, 0 to 100: a session of any length takes the same room. */
  private readonly levels = new Array<number>(101).fill(0);
  interruptions = 0;
  reopened = 0;
  maxUnsentBytes = 0;

  opened(contextHz: number, settings: MediaTrackSettings, label: string, kind: "worklet" | "script" = "worklet") {
    this.scriptCapture = Number(kind === "script");
    this.endRun();
    this.contextHz = contextHz;
    this.settings = settings;
    this.headset = label ? Number(microphoneKind(label) === "headset") : -1;
  }

  idle(blocks: number) {
    this.idleBlocks += blocks;
  }

  frame(samples: number, stats: AudioFrameStats, issue: AudioQualityIssue | null, now: number) {
    // The first frame only starts the clock: its sound was made before it arrived.
    if (this.runStart === null) {
      this.runStart = now;
    } else {
      this.runMs += (samples / this.contextHz) * 1_000;
      this.longestGapMs = Math.max(this.longestGapMs, now - this.lastFrameAt);
    }
    this.lastFrameAt = now;
    this.frames += 1;
    if (stats.clippedRatio > 0.01) this.clipped += 1;
    if (issue === "low_volume") this.low += 1;
    if (issue === "noisy") this.noisy += 1;
    const db = stats.rms > 0 ? -20 * Math.log10(stats.rms) : 100;
    this.levels[Math.max(0, Math.min(100, Math.round(db)))] += 1;
  }

  private endRun() {
    if (this.runStart !== null) {
      this.elapsedMs += this.lastFrameAt - this.runStart;
      this.heardMs += this.runMs;
    }
    this.runStart = null;
    this.runMs = 0;
  }

  /** The level that this share of the frames is quieter than. */
  private level(share: number) {
    let left = this.frames * share;
    for (let db = 100; db >= 0; db -= 1) {
      left -= this.levels[db];
      if (left <= 0 && this.levels[db] > 0) return db;
    }
    return 0;
  }

  summary(): CaptureSummary | null {
    if (this.frames === 0) return null;
    const running = this.runStart === null ? 0 : this.lastFrameAt - this.runStart;
    const elapsed = this.elapsedMs + running;
    const percent = (count: number) => Math.round((100 * count) / this.frames);
    return {
      contextHz: this.contextHz,
      trackHz: this.settings.sampleRate ?? 0,
      heardPercent: elapsed > 0 ? Math.round((100 * (this.heardMs + this.runMs)) / elapsed) : 0,
      idleBlocks: this.idleBlocks,
      longestGapMs: Math.round(this.longestGapMs),
      quietDb: this.level(0.1),
      middleDb: this.level(0.5),
      loudDb: this.level(0.95),
      clippedPercent: percent(this.clipped),
      lowPercent: percent(this.low),
      noisyPercent: percent(this.noisy),
      interruptions: this.interruptions,
      reopened: this.reopened,
      maxUnsentBytes: this.maxUnsentBytes,
      autoGain: flag(this.settings.autoGainControl),
      noiseSuppression: flag(this.settings.noiseSuppression),
      echoCancellation: flag(this.settings.echoCancellation),
      headset: this.headset,
      scriptCapture: this.scriptCapture,
    };
  }
}
