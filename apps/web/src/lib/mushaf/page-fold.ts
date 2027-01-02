/**
 * Geometry and paint of a turning leaf. The Mushaf is bound on the right, so a leaf is lifted
 * by its left edge: what lies left of the fold line has turned over and rests, mirrored about
 * that line, on what has not. The back of the leaf is left blank: ayahs are never drawn reversed.
 */
export type Point = readonly [number, number];

/** How far the fold leans (dx per dy), towards the corner the finger holds. */
const MAX_LEAN = 0.2;

export interface Fold {
  /** The fold line: x = at + (y - h / 2) * lean. */
  at: number;
  lean: number;
}

/** `hold` is -1 at the top of the page and 1 at its bottom. The leaf starts and ends flat. */
export function foldAt(w: number, at: number, hold: number): Fold {
  const t = Math.min(1, Math.max(0, at / w));
  return { at: t * w, lean: Math.max(-1, Math.min(1, hold)) * MAX_LEAN * Math.min(1, t / 0.25) * (1 - t) };
}

const side = (f: Fold, h: number, [x, y]: Point) => x - f.at - (y - h / 2) * f.lean;

/** The part of a polygon right of the fold (`keep` = 1) or left of it (-1). */
export function cutByFold(points: readonly Point[], f: Fold, h: number, keep: 1 | -1): Point[] {
  const out: Point[] = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const da = side(f, h, a) * keep;
    const db = side(f, h, b) * keep;
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  });
  return out;
}

export function mirrorInFold(p: Point, f: Fold, h: number): Point {
  const k = (2 * side(f, h, p)) / (1 + f.lean * f.lean);
  return [p[0] - k, p[1] + k * f.lean];
}

export const pageCorners = (w: number, h: number): Point[] => [[0, 0], [w, 0], [w, h], [0, h]];

/** clip-path of the leaf: what has not turned yet. */
export function leafClip(w: number, h: number, f: Fold): string {
  const kept = cutByFold(pageCorners(w, h), f, h, 1);
  if (kept.length < 3) return "polygon(0 0, 0 0, 0 0)";
  return `polygon(${kept.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(", ")})`;
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

/** Draws the turned part of the leaf and the shadows around it. */
export function paintFold(ctx: CanvasRenderingContext2D, w: number, h: number, f: Fold, paper: string, dark: boolean) {
  ctx.clearRect(0, 0, w, h);
  const page = pageCorners(w, h);
  const turned = cutByFold(page, f, h, -1);
  if (turned.length < 3) return;
  const rest = cutByFold(page, f, h, 1);
  const length = Math.hypot(1, f.lean);
  const nx = 1 / length;
  const ny = -f.lean / length;
  // Shadows come and go with the leaf's height above the page.
  const lift = Math.min(1, f.at / 40, (w - f.at) / 40);
  const shade = (a: number) => `rgba(24, 10, 4, ${(a * lift * (dark ? 1.6 : 1)).toFixed(3)})`;

  const reveal = Math.min(70, f.at);
  let g = ctx.createLinearGradient(f.at, h / 2, f.at - nx * reveal, h / 2 - ny * reveal);
  g.addColorStop(0, shade(0.34));
  g.addColorStop(0.35, shade(0.13));
  g.addColorStop(1, shade(0));
  trace(ctx, turned);
  ctx.fillStyle = g;
  ctx.fill();

  const flap = turned.map((p) => mirrorInFold(p, f, h));
  const top = mirrorInFold([0, 0], f, h);
  const foot = mirrorInFold([0, h], f, h);
  const ex = foot[1] - top[1];
  const ey = top[0] - foot[0];
  const el = Math.hypot(ex, ey) || 1;
  const reach = 26 * lift;
  if (rest.length > 2 && reach > 0) {
    const ox = (ex / el) * reach;
    const oy = (ey / el) * reach;
    ctx.save();
    trace(ctx, rest);
    ctx.clip();
    g = ctx.createLinearGradient(top[0], top[1], top[0] + ox, top[1] + oy);
    g.addColorStop(0, shade(0.26));
    g.addColorStop(1, shade(0));
    trace(ctx, [top, [top[0] + ox, top[1] + oy], [foot[0] + ox, foot[1] + oy], foot]);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  trace(ctx, flap);
  ctx.fillStyle = paper;
  ctx.fill();
  const depth = Math.max(1, ...flap.map((p) => side(f, h, p) / length));
  g = ctx.createLinearGradient(f.at, h / 2, f.at + nx * depth, h / 2 + ny * depth);
  const light = (a: number) => `rgba(255, 252, 240, ${dark ? a * 0.2 : a})`;
  g.addColorStop(0, shade(0.3));
  g.addColorStop(0.07, shade(0.14));
  g.addColorStop(0.2, light(0.1));
  g.addColorStop(0.32, light(0.55));
  g.addColorStop(0.55, light(0.1));
  g.addColorStop(1, shade(0.1));
  ctx.fillStyle = g;
  ctx.fill();
}
