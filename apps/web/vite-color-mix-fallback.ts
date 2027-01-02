import type { Plugin as PostcssPlugin, Rule } from "postcss";

type Rgba = [number, number, number, number];
const MIX = "color-mix(in srgb";

function parts(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth -= 1;
    else if (text[i] === "," && depth === 0) { out.push(text.slice(from, i).trim()); from = i + 1; }
  }
  return [...out, text.slice(from).trim()];
}

function parse(text: string, vars: Record<string, string>, depth = 0): Rgba | null {
  const color = text.trim().toLowerCase();
  if (depth > 8) return null;
  if (color === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(color)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)).concat(1) as Rgba;
  }
  if (color.startsWith("var(")) {
    const [name] = parts(text.trim().slice(4, -1));
    return name in vars ? parse(vars[name], vars, depth + 1) : null;
  }
  return color.startsWith(`${MIX},`) ? mix(text.trim(), vars, depth + 1) : null;
}

function mix(text: string, vars: Record<string, string>, depth = 0): Rgba | null {
  const [, first, second] = parts(text.slice("color-mix(".length, -1));
  const share = (item: string) => /\s([\d.]+)%$/.exec(item);
  const p1 = share(first);
  const p2 = share(second);
  const a = parse(p1 ? first.slice(0, p1.index) : first, vars, depth);
  const b = parse(p2 ? second.slice(0, p2.index) : second, vars, depth);
  if (!a || !b) return null;
  let w1 = p1 ? Number(p1[1]) : p2 ? 100 - Number(p2[1]) : 50;
  let w2 = p2 ? Number(p2[1]) : 100 - w1;
  const sum = w1 + w2;
  if (sum <= 0) return null;
  [w1, w2] = [w1 / sum, w2 / sum];
  const alpha = a[3] * w1 + b[3] * w2;
  const channel = (i: number) => (alpha ? (a[i] * a[3] * w1 + b[i] * b[3] * w2) / alpha : 0);
  return [channel(0), channel(1), channel(2), alpha * Math.min(1, sum / 100)];
}

/** The value with every mix worked out, or null when one of its colours is only known in the page. */
export function resolveMixes(value: string, vars: Record<string, string>): string | null {
  let out = value;
  for (let at = out.indexOf("color-mix("); at >= 0; at = out.indexOf("color-mix(", at)) {
    let depth = 0;
    let end = at + "color-mix".length;
    do {
      if (out[end] === "(") depth += 1;
      else if (out[end] === ")") depth -= 1;
      end += 1;
    } while (depth > 0 && end < out.length);
    const text = out.slice(at, end);
    const color = text.startsWith(MIX) ? mix(text, vars) : null;
    if (!color) return null;
    const [r, g, b, alpha] = color;
    const solid = `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(alpha * 1000) / 1000})`;
    out = out.slice(0, at) + solid + out.slice(end);
    at += solid.length;
  }
  return out;
}

/**
 * Safari before 16.2 (iOS 15) does not know color-mix() and drops the whole declaration: the
 * mushaf lost its panels, borders and marks there. After each rule that mixes colours of the
 * reader, the same rule follows for those browsers
 * alone, with the mix worked out, and after it the night's where the reader's night colours
 * (.dark .tby-reader) give another. A mix of a colour that changes with the theme is left as it was.
 */
export function colorMixFallback(brand: Record<string, string>): PostcssPlugin {
  return {
    postcssPlugin: "tabyan-color-mix-fallback",
    OnceExit(root, { AtRule }) {
      const vars: Record<string, string> = { ...brand };
      root.walkRules((rule) => {
        if (!rule.selectors.every((selector) => selector === ".tby-reader")) return;
        // Only what the reader always has: not what a screen width or another state changes.
        if (rule.parent?.type === "atrule" && (rule.parent as { name?: string }).name !== "layer") return;
        rule.walkDecls(/^--/, (decl) => { vars[decl.prop] = decl.value; });
      });
      const night: Record<string, string> = { ...vars };
      root.walkRules((rule) => {
        if (rule.selectors.every((selector) => selector === ".dark .tby-reader")) rule.walkDecls(/^--/, (decl) => { night[decl.prop] = decl.value; });
      });
      const rules: Rule[] = [];
      root.walkRules((rule) => { if (rule.nodes?.some((node) => node.type === "decl" && node.value.includes("color-mix("))) rules.push(rule); });
      for (const rule of rules) {
        let up: typeof rule.parent | undefined = rule.parent;
        let skip = false;
        while (up && up.type !== "root") {
          const at = up as { name?: string; params?: string };
          if (at.name?.endsWith("keyframes")) skip = true;
          if (at.name === "supports" && at.params?.includes("color-mix")) skip = true;
          up = up.parent as typeof up;
        }
        if (skip) continue;
        const known = rule.nodes.flatMap((node) => {
          if (node.type !== "decl" || !node.value.includes("color-mix(")) return [];
          const value = resolveMixes(node.value, vars);
          return value ? [node.clone({ value })] : [];
        });
        if (!known.length) continue;
        const twin = rule.clone({ nodes: [] });
        twin.append(known);
        const guard = new AtRule({ name: "supports", params: "not (color: color-mix(in srgb, red, red))" });
        guard.append(twin);
        const dark = rule.nodes.flatMap((node) => {
          if (node.type !== "decl" || !node.value.includes("color-mix(")) return [];
          const value = resolveMixes(node.value, night);
          return value && value !== resolveMixes(node.value, vars) ? [node.clone({ value })] : [];
        });
        if (dark.length) {
          // :where adds no weight, so a state's own rule still wins as it does by day.
          const nightTwin = rule.clone({ nodes: [], selectors: rule.selectors.map((selector) => `:where(.dark) ${selector}`) });
          nightTwin.append(dark);
          guard.append(nightTwin);
        }
        rule.after(guard);
      }
    },
  };
}
