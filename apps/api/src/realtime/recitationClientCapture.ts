/** Each number a browser reports about its microphone, with the range it must be in. */
const RANGES = {
  contextHz: [0, 400_000],
  trackHz: [0, 400_000],
  heardPercent: [0, 1_000],
  idleBlocks: [0, 1e9],
  longestGapMs: [0, 1e9],
  quietDb: [0, 100],
  middleDb: [0, 100],
  loudDb: [0, 100],
  clippedPercent: [0, 100],
  lowPercent: [0, 100],
  noisyPercent: [0, 100],
  interruptions: [0, 1e6],
  reopened: [0, 1e6],
  maxUnsentBytes: [0, 1e10],
  autoGain: [-1, 1],
  noiseSuppression: [-1, 1],
  echoCancellation: [-1, 1],
  headset: [-1, 1],
} as const;
/** How long the reader waited, in milliseconds. */
const WAITS = ["waitMs", "delayMs", "delayHighMs", "delayMaxMs"] as const;
export type ClientCapture = Record<keyof typeof RANGES, number> & { scriptCapture?: number } & Partial<Record<(typeof WAITS)[number], number>>;

/** The browser's microphone numbers for the session log: these, bounded, and nothing else it sent. */
export function readClientCapture(value: unknown): ClientCapture | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const result = {} as ClientCapture;
  for (const [field, [least, most]] of Object.entries(RANGES)) {
    const number = source[field];
    if (typeof number !== "number" || !(number >= least && number <= most)) return null;
    result[field as keyof typeof RANGES] = Math.round(number);
  }
  // Pages opened before this was added do not send it.
  if (source.scriptCapture === 0 || source.scriptCapture === 1) result.scriptCapture = source.scriptCapture;
  for (const field of WAITS) {
    const ms = source[field];
    if (typeof ms === "number" && ms >= 0 && ms <= 1e7) result[field] = Math.round(ms);
  }
  return result;
}
