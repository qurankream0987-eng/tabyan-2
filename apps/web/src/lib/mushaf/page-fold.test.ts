import { describe, expect, it } from "vitest";
import { cutByFold, foldAt, leafClip, mirrorInFold, pageCorners, type Point } from "./page-fold";

const W = 375, H = 640;
const area = (p: Point[]) => Math.abs(p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y; }, 0)) / 2;

describe("the fold of a turning leaf", () => {
  it("starts with the whole page flat and ends with all of it turned", () => {
    for (const hold of [-1, 0, 1]) {
      expect(area(cutByFold(pageCorners(W, H), foldAt(W, 0, hold), H, 1))).toBeCloseTo(W * H);
      expect(area(cutByFold(pageCorners(W, H), foldAt(W, W, hold), H, 1))).toBeCloseTo(0);
    }
    expect(leafClip(W, H, foldAt(W, W + 50, 1))).toBe("polygon(0 0, 0 0, 0 0)");
  });

  it("loses no part of the page between the two sides", () => {
    for (let at = 5; at < W; at += 23) {
      const f = foldAt(W, at, 0.8);
      expect(area(cutByFold(pageCorners(W, H), f, H, 1)) + area(cutByFold(pageCorners(W, H), f, H, -1))).toBeCloseTo(W * H);
    }
  });

  it("lays the free edge as far beyond the fold as it was before it", () => {
    expect(mirrorInFold([0, 100], foldAt(W, 120, 0), H)).toEqual([240, 100]);
    const f = foldAt(W, 120, 1);
    const back = mirrorInFold(mirrorInFold([10, 30], f, H), f, H);
    expect(back[0]).toBeCloseTo(10);
    expect(back[1]).toBeCloseTo(30);
  });

  it("lifts first the corner that is held", () => {
    const foot = cutByFold(pageCorners(W, H), foldAt(W, 60, 1), H, -1).filter(([, y]) => y === H).map(([x]) => x);
    const head = cutByFold(pageCorners(W, H), foldAt(W, 60, 1), H, -1).filter(([, y]) => y === 0).map(([x]) => x);
    expect(Math.max(...foot)).toBeGreaterThan(Math.max(...head));
  });
});
