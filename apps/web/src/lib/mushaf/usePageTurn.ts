/**
 * Turning a leaf under the finger. The page beside the current one is mounted when a drag
 * starts; from then on each frame only moves a clip-path and paints a canvas, without React.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ensurePageFont } from "./fonts";
import { foldAt, leafClip, paintFold } from "./page-fold";
import { loadPage } from "./pages";
import type { MushafPageData } from "./types";

export type TurnDir = "next" | "prev";

export interface PageTurnGesture {
  /** False when this drag cannot turn a leaf; the caller then moves the page as before. */
  begin: (dir: TurnDir, clientX: number) => boolean;
  move: (dx: number, clientY: number) => void;
  end: (turned: boolean) => void;
}

export interface TurningLeaf {
  dir: TurnDir;
  page: number;
  data: MushafPageData | null;
  /** Long pages scroll: the other page is shown from its top, as it will be after the turn. */
  scrollTop: number;
}

const SETTLE_MS = 300;
/** How long the turned page waits for the reader's own copy of it. */
const HANDOVER_MS = 1500;

interface Options {
  /** The page drawn now, or null while none is. */
  page: number | null;
  /** The page to turn to, or null when turning is not allowed now. */
  target: (dir: TurnDir) => number | null;
  onTurned: (page: number) => void;
  width: number;
  height: number;
  scroller: React.RefObject<HTMLElement | null>;
}

export function usePageTurn({ page, target, onTurned, width, height, scroller }: Options) {
  const [leaf, setLeaf] = useState<TurningLeaf | null>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const besideRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const run = useRef<{
    dir: TurnDir; from: number; page: number; phase: "drag" | "settle" | "handover";
    at: number; hold: number; gain: number; turned: boolean; paper: string; dark: boolean;
    /** The leaf being clipped: the reader's own page (next) or the one beside it (prev). */
    clipped: HTMLElement | null;
  } | null>(null);
  const frame = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ page, target, onTurned, width, height });
  latest.current = { page, target, onTurned, width, height };

  const stopClock = useCallback(() => {
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
  }, []);

  const clear = useCallback(() => {
    stopClock();
    const r = run.current;
    run.current = null;
    if (r?.clipped) {
      r.clipped.style.clipPath = "";
      r.clipped.style.willChange = "";
    }
    setLeaf(null);
  }, [stopClock]);

  const draw = useCallback(() => {
    const r = run.current;
    const canvas = canvasRef.current;
    const clipped = r?.dir === "next" ? currentRef.current : besideRef.current;
    if (!r || !canvas || !clipped || !besideRef.current) return;
    const { width: w, height: h } = latest.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (!r.paper) {
      const sheet = getComputedStyle(besideRef.current).backgroundColor;
      const rgb = sheet.match(/[\d.]+/g)?.map(Number) ?? [245, 239, 224];
      r.paper = sheet;
      r.dark = rgb[0] + rgb[1] + rgb[2] < 380;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }
    if (r.clipped !== clipped) {
      r.clipped = clipped;
      clipped.style.willChange = "transform";
    }
    const fold = foldAt(w, r.at, r.hold);
    clipped.style.clipPath = leafClip(w, h, fold);
    paintFold(ctx, w, h, fold, r.paper, r.dark);
  }, []);

  const requestDraw = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; draw(); });
  }, [draw]);

  /** The leaf has landed: change the page, and keep this copy until the reader shows its own. */
  const land = useCallback(() => {
    stopClock();
    const r = run.current;
    if (!r) return;
    if (!r.turned) { clear(); return; }
    r.phase = "handover";
    r.at = r.dir === "next" ? latest.current.width : 0;
    draw();
    // Above the reader's page while that one loads, so that nothing flashes between them.
    if (besideRef.current?.parentElement) besideRef.current.parentElement.style.zIndex = "2";
    const until = performance.now() + HANDOVER_MS;
    timer.current = setTimeout(clear, HANDOVER_MS);
    const wait = () => {
      const own = currentRef.current?.querySelector(`[data-mushaf-page="${r.page}"]`);
      if ((own && getComputedStyle(own).opacity === "1") || performance.now() > until) clear();
      else frame.current = requestAnimationFrame(wait);
    };
    frame.current = requestAnimationFrame(wait);
    latest.current.onTurned(r.page);
  }, [clear, draw, stopClock]);

  const begin = useCallback((dir: TurnDir, clientX: number) => {
    // A new drag while the last leaf is still falling: let it land now, and turn the next one after it.
    if (run.current?.phase === "settle") land();
    if (run.current) return false;
    const { page: from, target: to, width: w, height: h } = latest.current;
    const next = to(dir);
    const box = currentRef.current?.getBoundingClientRect();
    if (from === null || next === null || !box || w <= 0 || h <= 0) return false;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    const x = Math.min(w * 0.9, Math.max(w * 0.1, clientX - box.left));
    run.current = {
      dir, from, page: next, phase: "drag", at: dir === "next" ? 0 : w, hold: 0, turned: false, paper: "", dark: false, clipped: null,
      // The free edge goes with the finger and meets the spine (next), or the fold meets the free edge (prev).
      gain: dir === "next" ? Math.min(1.8, w / (w - x)) / 2 : Math.min(1.6, w / x),
    };
    setLeaf({ dir, page: next, data: null, scrollTop: scroller.current?.scrollTop ?? 0 });
    Promise.all([loadPage(next), ensurePageFont(next)]).then(
      ([data]) => setLeaf((now) => (now?.page === next ? { ...now, data } : now)),
      () => {},
    );
    return true;
  }, [land, scroller]);

  const move = useCallback((dx: number, clientY: number) => {
    const r = run.current;
    const box = currentRef.current?.getBoundingClientRect();
    if (r?.phase !== "drag" || !box) return;
    const w = latest.current.width;
    r.at = r.dir === "next" ? Math.max(0, dx) * r.gain : w + Math.min(0, dx) * r.gain;
    r.at = Math.min(w, Math.max(0, r.at));
    const view = Math.min(box.height, window.innerHeight);
    r.hold = ((clientY - Math.max(0, box.top)) / view) * 2 - 1;
    requestDraw();
  }, [requestDraw]);

  const end = useCallback((turned: boolean) => {
    const r = run.current;
    if (r?.phase !== "drag") return;
    stopClock();
    r.phase = "settle";
    r.turned = turned && latest.current.target(r.dir) === r.page;
    const w = latest.current.width;
    const from = r.at;
    const to = (r.dir === "next") === r.turned ? w : 0;
    const ms = Math.max(140, SETTLE_MS * Math.sqrt(Math.abs(to - from) / w));
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / ms));
      r.at = from + (to - from) * (1 - (1 - t) ** 2.2);
      draw();
      if (t < 1) frame.current = requestAnimationFrame(step);
      else land();
    };
    frame.current = requestAnimationFrame(step);
    // A hidden tab draws no frames.
    timer.current = setTimeout(land, ms + 200);
  }, [draw, land, stopClock]);

  useLayoutEffect(() => { if (run.current && leaf) draw(); }, [leaf, draw]);

  // The page or its size changed by other means (the reciter went on, the phone was rotated).
  useLayoutEffect(() => {
    const r = run.current;
    if (r && page !== null && page !== r.from && !(r.phase === "handover" && page === r.page)) clear();
  }, [page, clear]);
  useLayoutEffect(() => { if (run.current) clear(); }, [width, height, clear]);
  useEffect(() => () => { run.current = null; stopClock(); }, [stopClock]);

  const gesture = useRef<PageTurnGesture>({ begin, move, end });
  gesture.current = { begin, move, end };
  return { leaf, currentRef, besideRef, canvasRef, gesture };
}
