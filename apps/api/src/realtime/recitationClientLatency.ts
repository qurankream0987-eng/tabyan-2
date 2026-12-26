const FIELDS = ["samples", "wordP50Ms", "wordP90Ms", "drawSamples", "drawP50Ms", "drawP90Ms"] as const;
export type ClientLatency = Record<(typeof FIELDS)[number], number>;

/** The phone's latency summary for the session log: these numbers, bounded, and nothing else it sent. */
export function readClientLatency(value: unknown): ClientLatency | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const result = {} as ClientLatency;
  for (const field of FIELDS) {
    const number = source[field];
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 60_000) return null;
    result[field] = Math.round(number);
  }
  return result;
}
