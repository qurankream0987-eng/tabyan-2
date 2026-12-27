import { readFile } from "node:fs/promises";
import path from "node:path";
import type { InferenceSession, Tensor } from "onnxruntime-node";
import { logger } from "../../lib/logger";
import type { SecondListener } from "./agreement";
import { MEL_BINS, StreamingFbank } from "./fbank";

/** Tilawa v3 lite streaming geometry (`tilawa-v3-lite-c16-l256-int8`). */
export const TILAWA_V3_WINDOW_FRAMES = 45;
export const TILAWA_V3_SHIFT_FRAMES = 32;
export const TILAWA_V3_FRAME_SECONDS = 0.04; // 40 ms per CTC output step
export const TILAWA_V3_BLANK_ID = 0;
export const TILAWA_V3_WORD_BOUNDARY_ID = 1;
const EARLY_SECONDS = 0.5;
const KEEP_SECONDS = 12;
const MIN_MISMATCH_RATIO = 0.34;
const LOW_CONF_THRESHOLD = 0.55;

export interface TilawaV3Manifest {
  id: string;
  vocabSize: number;
  blank: number;
  wordBoundary: number;
  symbols: string[];
  window: number;
  shift: number;
  states: { name: string; shape: number[]; dtype: string }[];
}

export interface V3Step {
  atSeconds: number;
  tokenId: number;
  conf: number;
}

export interface V3StreamRunner {
  push(audio: Float32Array): Promise<V3Step[]>;
  reset(): void;
}

export interface V3Model {
  readonly manifest: TilawaV3Manifest;
  createStream(): V3StreamRunner;
}

/** Greedy CTC collapse over `[1, steps, vocabSize]` log-probs, paired with 20 ms `conf` logits. */
export function decodeV3Chunk(
  logProbs: Float32Array,
  steps: number,
  vocabSize: number,
  confLogits: Float32Array | null,
  chunkStartSeconds: number,
  prevTokenId: number,
  blankId = TILAWA_V3_BLANK_ID,
): { emitted: V3Step[]; lastTokenId: number } {
  const emitted: V3Step[] = [];
  let lastToken = prevTokenId;
  for (let t = 0; t < steps; t += 1) {
    let bestId = 0;
    let bestVal = -Infinity;
    const base = t * vocabSize;
    for (let v = 0; v < vocabSize; v += 1) {
      const val = logProbs[base + v];
      if (val > bestVal) {
        bestVal = val;
        bestId = v;
      }
    }
    if (bestId !== blankId && bestId !== lastToken) {
      let conf = 1;
      if (confLogits && confLogits.length >= steps * 2) {
        const logit = (confLogits[t * 2] + confLogits[t * 2 + 1]) / 2;
        conf = 1 / (1 + Math.exp(-logit));
      }
      emitted.push({ atSeconds: chunkStartSeconds + t * TILAWA_V3_FRAME_SECONDS, tokenId: bestId, conf });
    }
    lastToken = bestId;
  }
  return { emitted, lastTokenId: lastToken };
}

/** Maps an Arabic word string to a coarse base-consonant skeleton comparable with `tilawa-atomic-v3`. */
export function arabicConsonantSkeleton(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\s]/g, "")
    .replace(/[أإآٱ]/g, "ء")
    .replace(/ة/g, "ت")
    .replace(/ى/g, "ي");
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = next;
    }
  }
  return prev[b.length];
}

/**
 * Direct `onnxruntime-node` wrapper for Tilawa v3 lite (MIT) implementing `SecondListener`,
 * enabled by `TABYAN_AI_SECOND_LISTENER=tilawa-v3` without downgrading `@tilawa/core` 3.0.0.
 */
export class TilawaV3Model implements V3Model {
  private constructor(
    private readonly ort: typeof import("onnxruntime-node"),
    private readonly session: InferenceSession,
    readonly manifest: TilawaV3Manifest,
  ) {}

  static async load(modelDir: string): Promise<TilawaV3Model> {
    const ort = await import("onnxruntime-node");
    const [session, manifestRaw] = await Promise.all([
      ort.InferenceSession.create(path.join(modelDir, "model.onnx"), {
        graphOptimizationLevel: "all",
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
      }),
      readFile(path.join(modelDir, "manifest.json"), "utf8"),
    ]);
    const manifest = JSON.parse(manifestRaw) as TilawaV3Manifest;
    return new TilawaV3Model(ort, session, manifest);
  }

  private initialStates(): Record<string, Tensor> {
    const states: Record<string, Tensor> = {};
    for (const s of this.manifest.states) {
      const size = s.shape.reduce((p, d) => p * d, 1);
      states[s.name] = s.dtype === "int64"
        ? new this.ort.Tensor("int64", new BigInt64Array(size), s.shape)
        : new this.ort.Tensor("float32", new Float32Array(size), s.shape);
    }
    return states;
  }

  createStream(): V3StreamRunner {
    const fbank = new StreamingFbank();
    let features = new Float32Array(0);
    let states = this.initialStates();
    let chunkIndex = 0;
    let lastTokenId = this.manifest.blank ?? TILAWA_V3_BLANK_ID;
    const windowFrames = this.manifest.window || TILAWA_V3_WINDOW_FRAMES;
    const shiftFrames = this.manifest.shift || TILAWA_V3_SHIFT_FRAMES;

    return {
      reset: () => {
        features = new Float32Array(0);
        states = this.initialStates();
        chunkIndex = 0;
        lastTokenId = this.manifest.blank ?? TILAWA_V3_BLANK_ID;
      },
      push: async (audio: Float32Array) => {
        const fresh = fbank.push(audio);
        if (fresh.length) {
          const joined = new Float32Array(features.length + fresh.length);
          joined.set(features);
          joined.set(fresh, features.length);
          features = joined;
        }
        const out: V3Step[] = [];
        while (features.length >= windowFrames * MEL_BINS) {
          const chunk = features.slice(0, windowFrames * MEL_BINS);
          features = features.slice(shiftFrames * MEL_BINS);
          const feeds: Record<string, Tensor> = {
            ...states,
            x: new this.ort.Tensor("float32", chunk, [1, windowFrames, MEL_BINS]),
          };
          const result = await this.session.run(feeds);
          const nextStates: Record<string, Tensor> = {};
          for (const s of this.manifest.states) {
            nextStates[s.name] = (result[`new_${s.name}`] ?? result[s.name]) as Tensor;
          }
          states = nextStates;
          const lp = result.log_probs as Tensor;
          const conf = result.conf as Tensor | undefined;
          const decoded = decodeV3Chunk(
            lp.data as Float32Array,
            Number(lp.dims[1]),
            Number(lp.dims[2]),
            conf ? (conf.data as Float32Array) : null,
            chunkIndex * shiftFrames * 0.01,
            lastTokenId,
            this.manifest.blank ?? TILAWA_V3_BLANK_ID,
          );
          lastTokenId = decoded.lastTokenId;
          out.push(...decoded.emitted);
          chunkIndex += 1;
        }
        return out;
      },
    };
  }
}

export class TilawaV3Listener implements SecondListener {
  private readonly stream: V3StreamRunner;
  private readonly symbols: string[];
  private readonly history: V3Step[] = [];
  private work: Promise<unknown> = Promise.resolve();
  private lastFollowedPlace: number | null = null;
  private failed = false;

  constructor(
    model: V3Model,
    private readonly texts: readonly string[],
  ) {
    this.stream = model.createStream();
    this.symbols = model.manifest.symbols;
  }

  push(samples: Float32Array) {
    if (this.failed) return;
    this.work = this.work
      .then(() => this.stream.push(samples))
      .then((steps) => {
        if (!steps.length) return;
        this.history.push(...steps);
        const cutoff = steps[steps.length - 1].atSeconds - KEEP_SECONDS;
        while (this.history.length && this.history[0].atSeconds < cutoff) this.history.shift();
      })
      .catch((error: unknown) => {
        this.failed = true;
        logger.warn({ err: error }, "Tilawa v3 second listener stopped; the first one goes on alone");
      });
  }

  async caughtUp() {
    await this.work;
  }

  follow(place: number, _startSeconds: number) {
    if (!this.failed) this.lastFollowedPlace = place;
  }

  follows(place: number) {
    return !this.failed && this.lastFollowedPlace !== null && Math.abs(this.lastFollowedPlace - place) <= 30;
  }

  /** Doubts the word range when v3's decoded consonant skeleton diverges from the expected text or confidence drops. */
  suspects(from: number, to: number, sinceSeconds: number) {
    if (this.failed) return false;
    const windowSteps = this.history.filter(
      (step) => step.atSeconds >= sinceSeconds - EARLY_SECONDS && step.tokenId !== TILAWA_V3_WORD_BOUNDARY_ID,
    );
    if (!windowSteps.length) return false;
    const heardSkeleton = windowSteps
      .map((step) => this.symbols[step.tokenId] ?? "")
      .filter((sym) => sym.length === 1 && /[\u0621-\u064A]/.test(sym))
      .join("");
    const expectedSkeleton = this.texts
      .slice(from, to + 1)
      .map((word) => arabicConsonantSkeleton(word))
      .join("");
    if (!expectedSkeleton) return false;
    if (!heardSkeleton) return true;
    const dist = levenshtein(expectedSkeleton, heardSkeleton);
    const ratio = dist / Math.max(1, expectedSkeleton.length);
    const avgConf = windowSteps.reduce((acc, s) => acc + s.conf, 0) / windowSteps.length;
    return ratio >= MIN_MISMATCH_RATIO || (avgConf < LOW_CONF_THRESHOLD && dist >= 1);
  }

  close() {
    this.history.length = 0;
  }
}

let sharedV3: Promise<TilawaV3Model> | null = null;

/** Loaded once per process from TABYAN_TILAWA_V3_MODEL_DIR; never downloads at runtime. */
export function sharedTilawaV3(): Promise<TilawaV3Model> {
  if (!sharedV3) {
    const modelDir = process.env.TABYAN_TILAWA_V3_MODEL_DIR?.trim();
    sharedV3 = modelDir
      ? TilawaV3Model.load(modelDir)
      : Promise.reject(new Error("TABYAN_TILAWA_V3_MODEL_DIR is not configured"));
    sharedV3.catch(() => { sharedV3 = null; });
  }
  return sharedV3;
}
