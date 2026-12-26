/** Steps a hidden word takes to its own colour, and the time each stays. The first is already readable. */
export const REVEAL_LEVELS = [0.4, 0.65, 0.85] as const;
export const REVEAL_STEP_MS = 40;

function channels(color: string): [number, number, number, number] | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const value = parseInt(hex[1], 16);
    return [value >> 16, (value >> 8) & 255, value & 255, 1];
  }
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(color);
  return rgba ? [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])] : null;
}

/** `ink` laid over `paper` at `level`, as a solid colour: Android drops transparent nested text. */
export function inkOver(ink: string, paper: string, level: number): string {
  const top = channels(ink);
  const base = channels(paper);
  if (!top || !base) return ink;
  const share = top[3] * level;
  const mixed = [0, 1, 2].map((i) => Math.round(base[i] + (top[i] - base[i]) * share));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Whether two rows of word styles draw the same line. Styles are shared constants, so identity is enough. */
export function sameInks(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((ink, index) => ink === b[index]);
}

/**
 * The words still appearing after a line's inks changed from `before` to `after`: those already
 * under way that are still shown, and those that were hidden and now are not. A word shown as a
 * mistake block, or hidden again, does not fade.
 */
export function nextReveals(
  running: ReadonlyMap<number, number>,
  before: readonly unknown[],
  after: readonly unknown[],
  hidden: unknown,
  block: unknown,
): ReadonlyMap<number, number> {
  const next = new Map<number, number>();
  after.forEach((ink, index) => {
    if (ink === hidden || ink === block) return;
    if (before[index] === hidden) next.set(index, 0);
    else if (running.has(index)) next.set(index, running.get(index)!);
  });
  return next;
}
