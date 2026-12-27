/** Safari before 16.2 does not know color-mix(). */
export function knowsColorMix() {
  return typeof CSS === "undefined" || !CSS.supports || CSS.supports("color", "color-mix(in srgb, red, red)");
}

const MIXES = knowsColorMix();

/** For styles written in the page itself: the mix, or on an older browser the colour it comes to in the reader. */
export const mixed = (mix: string, solid: string) => (MIXES ? mix : solid);

/** Without @property (Safari before 16.4) a custom property jumps from value to value instead of moving. */
export function glidesByItself() {
  return typeof CSS === "undefined" || typeof (CSS as { registerProperty?: unknown }).registerProperty === "function";
}

/** The letter reached is caught up with in about this time. */
const CATCH_UP_MS = 60;
const FADE_MS = 320;
const gliding = new Set<HTMLElement>();
let frame = 0;
let last = 0;

function step(now: number) {
  const passed = Math.min(100, now - last);
  last = now;
  for (const word of gliding) {
    const { style } = word;
    const said = parseFloat(style.getPropertyValue("--tby-said"));
    if (!word.isConnected || Number.isNaN(said)) {
      style.removeProperty("--tby-said-now");
      style.removeProperty("--tby-wash-now");
      gliding.delete(word);
      continue;
    }
    const saidNow = parseFloat(style.getPropertyValue("--tby-said-now")) || 0;
    const wash = parseFloat(style.getPropertyValue("--tby-wash")) || 0;
    const washNow = parseFloat(style.getPropertyValue("--tby-wash-now"));
    const left = (said - saidNow) * Math.exp(-passed / CATCH_UP_MS);
    const next = String(Math.abs(left) < 0.005 ? said : Math.round((said - left) * 1000) / 1000);
    if (next !== String(saidNow)) style.setProperty("--tby-said-now", next);
    const nextWash = wash >= washNow ? wash : Math.max(wash, Math.round((washNow - passed / FADE_MS) * 100) / 100);
    if (nextWash !== washNow) style.setProperty("--tby-wash-now", String(nextWash));
  }
  frame = gliding.size ? requestAnimationFrame(step) : 0;
}

/** Moves the colour over a word's letters where the browser cannot: a ref for the word being said. */
export function glideWord(word: HTMLElement | null) {
  if (!word || gliding.has(word)) return;
  if (!word.style.getPropertyValue("--tby-said-now")) word.style.setProperty("--tby-said-now", "0");
  word.style.setProperty("--tby-wash-now", word.style.getPropertyValue("--tby-wash") || "1");
  gliding.add(word);
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(step);
  }
}
