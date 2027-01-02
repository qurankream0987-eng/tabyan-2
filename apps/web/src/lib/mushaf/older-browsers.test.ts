import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { colorMixFallback, resolveMixes } from "../../../vite-color-mix-fallback";
import { getSayingStyle } from "./word-presentation";

const brand = { "--burgundy": "#800020", "--gold": "#D4AF37", "--cream": "#F5EFE0" };
const run = (css: string) => postcss([colorMixFallback(brand)]).process(css, { from: undefined }).css;

describe("colours on browsers without color-mix()", () => {
  it("works out the mix as the browser does", () => {
    expect(resolveMixes("color-mix(in srgb, var(--burgundy) 12%, transparent)", brand)).toBe("rgba(128, 0, 32, 0.12)");
    expect(resolveMixes("1px solid color-mix(in srgb, #ffffff, #000)", brand)).toBe("1px solid rgba(128, 128, 128, 1)");
    expect(resolveMixes("color-mix(in srgb, var(--gold, #fff) 45%, var(--cream))", brand)).toBe("rgba(230, 210, 148, 1)");
    expect(resolveMixes("color-mix(in srgb, var(--gone, #d4af37) 45%, #fff)", brand)).toBeNull();
    expect(resolveMixes("color-mix(in srgb, var(--card) 80%, transparent)", brand)).toBeNull();
  });

  it("follows the rule with a twin for those browsers alone", () => {
    const css = run(".tby-reader { --ink: var(--burgundy, #000); --soft: color-mix(in srgb, var(--ink) 50%, transparent); }\n.a { color: red; background: color-mix(in srgb, var(--ink) 10%, transparent); }\n.b { color: color-mix(in srgb, var(--card) 10%, transparent); }");
    expect(css).toContain(".a { color: red; background: color-mix(");
    expect(css).toMatch(/@supports not \(color: color-mix\(in srgb, red, red\)\)[\s\S]*\.a \{ background: rgba\(128, 0, 32, 0\.1\)/);
    expect(css).toContain("--soft: rgba(128, 0, 32, 0.5)");
    expect(css.match(/@supports/g)).toHaveLength(2);
  });
});

describe("the night's colours on those browsers", () => {
  it("follow the day's where they differ, with no more weight", () => {
    const css = run(".tby-reader { --ink: #000; }\n.dark .tby-reader { --ink: #fff; }\n.a { color: color-mix(in srgb, var(--ink) 50%, transparent); }\n.b { color: color-mix(in srgb, var(--gold) 50%, transparent); }");
    expect(css).toMatch(/\.a \{ color: rgba\(0, 0, 0, 0\.5\); ?\}\s*:where\(\.dark\) \.a \{ color: rgba\(255, 255, 255, 0\.5\)/);
    expect(css).not.toContain(":where(.dark) .b");
  });
});

describe("the word being said", () => {
  it("is moved from outside only where the browser cannot move it", () => {
    expect(getSayingStyle(0.5, false, false, false, true).backgroundImage).not.toContain("-now");
    const old = getSayingStyle(0.5, false, false, false, false);
    expect(old.backgroundImage).toContain("var(--tby-said-now, 0)");
    expect(old).toMatchObject({ transition: "none", animation: "none", "--tby-said": "0.5" });
    expect(getSayingStyle(0.5, false, true, false, false).backgroundImage).not.toContain("-now");
  });
});
