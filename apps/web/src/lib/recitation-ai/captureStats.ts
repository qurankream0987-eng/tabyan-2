import type { AudioFrameStats, AudioQualityIssue } from "./audioQuality";

/** What kind of microphone it is, never its name: a headset's name often holds a person's. */
export type MicrophoneKind = "headset" | "other";

/** Coarse numeric device/OS/browser codes: never the raw User-Agent string or device model. */
export const DEVICE_KIND = { unknown: 0, desktop: 1, phone: 2, tablet: 3 } as const;
export const OS_KIND = { unknown: 0, ios: 1, android: 2, windows: 3, macos: 4, linux: 5, chromeos: 6 } as const;
export const BROWSER_KIND = { unknown: 0, safari: 1, chrome: 2, edge: 3, firefox: 4, samsung: 5, opera: 6, other: 7 } as const;

export interface ClientEnvironment {
  deviceKind: number;
  osKind: number;
  osMajor: number;
  browserKind: number;
  browserMajor: number;
}

export interface CaptureSummary extends ClientEnvironment {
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
}

const flag = (value: unknown) => (typeof value === "boolean" ? Number(value) : -1);
const boundedInt = (value: number, max: number) => (Number.isFinite(value) ? Math.max(0, Math.min(max, Math.floor(value))) : 0);

export function microphoneKind(label: string): MicrophoneKind {
  return /bluetooth|airpods|buds|headset|headphone|hands-?free|earphone|سماع/i.test(label) ? "headset" : "other";
}

/** Parses only coarse device class, OS + major version, and browser + major version; discards the raw UA. */
export function clientEnvironment(userAgent = "", maxTouchPoints = 0): ClientEnvironment {
  const ua = userAgent || "";
  if (!ua) {
    return { deviceKind: DEVICE_KIND.unknown, osKind: OS_KIND.unknown, osMajor: 0, browserKind: BROWSER_KIND.unknown, browserMajor: 0 };
  }

  // OS & major version
  let osKind: number = OS_KIND.unknown;
  let osMajor = 0;
  const iosMatch = ua.match(/(?:iPhone|CPU(?:\s+iPhone)?)\s+OS\s+(\d+)[_.]/i) ?? ua.match(/iPad.*?OS\s+(\d+)[_.]/i);
  const androidMatch = ua.match(/Android\s+(\d+)/i);
  const winMatch = ua.match(/Windows\s+NT\s+(\d+)/i);
  const macMatch = ua.match(/Mac\s+OS\s+X\s+(\d+)[_.]/i);
  if (iosMatch) {
    osKind = OS_KIND.ios;
    osMajor = boundedInt(Number(iosMatch[1]), 99);
  } else if (/Macintosh/i.test(ua) && maxTouchPoints > 1) {
    // iPadOS 13+ reports Macintosh in the UA with multi-touch.
    osKind = OS_KIND.ios;
    osMajor = macMatch ? boundedInt(Number(macMatch[1]), 99) : 0;
  } else if (androidMatch) {
    osKind = OS_KIND.android;
    osMajor = boundedInt(Number(androidMatch[1]), 99);
  } else if (/CrOS/i.test(ua)) {
    osKind = OS_KIND.chromeos;
  } else if (winMatch) {
    osKind = OS_KIND.windows;
    osMajor = boundedInt(Number(winMatch[1]), 99);
  } else if (macMatch) {
    osKind = OS_KIND.macos;
    osMajor = boundedInt(Number(macMatch[1]), 99);
  } else if (/Linux/i.test(ua)) {
    osKind = OS_KIND.linux;
  }

  // Device class
  let deviceKind: number = DEVICE_KIND.desktop;
  if (/iPad|Tablet/i.test(ua) || (osKind === OS_KIND.ios && /Macintosh/i.test(ua) && maxTouchPoints > 1) || (osKind === OS_KIND.android && !/Mobile/i.test(ua))) {
    deviceKind = DEVICE_KIND.tablet;
  } else if (/iPhone|iPod|Mobile|Android/i.test(ua)) {
    deviceKind = DEVICE_KIND.phone;
  }

  // Browser family & major version (order matters: Edge/Samsung/Opera include "Chrome")
  let browserKind: number = BROWSER_KIND.other;
  let browserMajor = 0;
  const edgeMatch = ua.match(/(?:EdgA|EdgiOS|Edg)\/(\d+)/i);
  const samsungMatch = ua.match(/SamsungBrowser\/(\d+)/i);
  const operaMatch = ua.match(/(?:OPR|Opera)\/(\d+)/i);
  const firefoxMatch = ua.match(/(?:Firefox|FxiOS)\/(\d+)/i);
  const chromeMatch = ua.match(/(?:CriOS|Chrome)\/(\d+)/i);
  const safariMatch = ua.match(/Version\/(\d+).*Safari/i);
  if (edgeMatch) {
    browserKind = BROWSER_KIND.edge;
    browserMajor = boundedInt(Number(edgeMatch[1]), 999);
  } else if (samsungMatch) {
    browserKind = BROWSER_KIND.samsung;
    browserMajor = boundedInt(Number(samsungMatch[1]), 999);
  } else if (operaMatch) {
    browserKind = BROWSER_KIND.opera;
    browserMajor = boundedInt(Number(operaMatch[1]), 999);
  } else if (firefoxMatch) {
    browserKind = BROWSER_KIND.firefox;
    browserMajor = boundedInt(Number(firefoxMatch[1]), 999);
  } else if (chromeMatch) {
    browserKind = BROWSER_KIND.chrome;
    browserMajor = boundedInt(Number(chromeMatch[1]), 999);
  } else if (safariMatch) {
    browserKind = BROWSER_KIND.safari;
    browserMajor = boundedInt(Number(safariMatch[1]), 999);
  } else if (osKind === OS_KIND.ios && /AppleWebKit/i.test(ua)) {
    browserKind = BROWSER_KIND.safari;
    browserMajor = osMajor;
  }

  return { deviceKind, osKind, osMajor, browserKind, browserMajor };
}

function readBrowserEnvironment(): ClientEnvironment {
  if (typeof navigator === "undefined") return clientEnvironment();
  return clientEnvironment(navigator.userAgent ?? "", navigator.maxTouchPoints ?? 0);
}

/** Numbers about the microphone for the session log: no sound, no words and no device name. */
export class CaptureStats {
  private contextHz = 0;
  private settings: MediaTrackSettings = {};
  private headset = -1;
  private env: ClientEnvironment;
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

  constructor(env?: ClientEnvironment) {
    this.env = env ?? readBrowserEnvironment();
  }

  opened(contextHz: number, settings: MediaTrackSettings, label: string) {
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
      ...this.env,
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
    };
  }
}
