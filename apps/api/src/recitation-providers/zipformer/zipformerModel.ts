import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { InferenceSession, Tensor } from "onnxruntime-node";
import { logger } from "../../lib/logger";
import { MEL_BINS, StreamingFbank } from "./fbank";
import { QuranPhonemes, type PhonemeRow } from "./quranPhonemes";

export const ZIPFORMER_MODEL_FILE = "zipformer_p_arabic_v3.1.int8.onnx";
export const ZIPFORMER_TOKENS_FILE = "tokens.txt";
export const ZIPFORMER_PHONEMES_FILE = "quran-phonemes.json.gz";

/** The exported graph reads 61 feature frames (10 ms each) and moves on by 48. */
const CHUNK_FRAMES = 61;
const SHIFT_FRAMES = 48;
const SHIFT_SECONDS = SHIFT_FRAMES / 100;
/** A look ahead of the next chunk needs this many of its frames, and as many new ones since the last look. */
export const PEEK_FRAMES = 16;
/**
 * When the reader falls silent inside a word the model often finishes it for him: «الحم», then
 * silence, is heard «الحمد» or even «الرحيم». A sound really said is within 20 dB of the voice
 * before it, a closing one that fades within 27; one this far below was never said. (Log-power,
 * 33 dB.) A sound is told up to a few frames after it was made.
 */
const SILENT = 7.6;
const VOICE_FRAMES = 80;
const SOUND_FRAMES = 9;
const LATE_FRAMES = 4;
/** A long vowel, noon or meem sounds at least this long after the letter before it. */
const DRAWN_FRAMES = 10;

/** One phoneme unit the model heard. */
export interface HeardUnit {
  id: number;
  /** Seconds since the stream started. */
  at: number;
  /** The model's own probability of the unit. */
  probability: number;
  /** Log-probabilities of every unit at the moment this one was clearest. */
  scores: Float32Array;
}

export interface PhonemeStream {
  /** Adds 16 kHz mono audio; resolves with the units that became certain. */
  push(audio: Float32Array): Promise<HeardUnit[]>;
  /**
   * What the audio waiting for the next chunk seems to say, without taking it in: a chunk
   * takes half a second to fill. Null when there is nothing new to look at, or no core free.
   */
  peek(): Promise<HeardUnit[] | null>;
  /** How much audio the units returned so far cover. */
  readonly heardSeconds: number;
}

export interface PhonemeRecognizer {
  readonly quran: QuranPhonemes;
  createStream(): PhonemeStream;
}

/**
 * Quran-Lab's streaming zipformer (NPL-1.2, see NOTICE.md) on onnxruntime. Unlike Tilawi it
 * is truly streaming: each audio frame is read once and what it said never changes, so a
 * reciter costs a few percent of a core. It hears phonemes, not words.
 */
export class ZipformerModel implements PhonemeRecognizer {
  private running = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly maxConcurrent = Math.max(1, availableParallelism());

  private constructor(
    private readonly ort: typeof import("onnxruntime-node"),
    private readonly session: InferenceSession,
    readonly quran: QuranPhonemes,
  ) {}

  static async load(modelDir: string): Promise<ZipformerModel> {
    const ort = await import("onnxruntime-node");
    const [session, tokens, phonemes] = await Promise.all([
      ort.InferenceSession.create(path.join(modelDir, ZIPFORMER_MODEL_FILE), {
        graphOptimizationLevel: "all",
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
      }),
      readFile(path.join(modelDir, ZIPFORMER_TOKENS_FILE), "utf8"),
      readFile(path.join(modelDir, ZIPFORMER_PHONEMES_FILE)),
    ]);
    const quran = new QuranPhonemes(tokens, JSON.parse(gunzipSync(phonemes).toString("utf8")) as PhonemeRow[]);
    const model = new ZipformerModel(ort, session, quran);
    // The first inference also allocates; do it before anyone recites.
    await model.createStream().push(new Float32Array(16_000));
    return model;
  }

  createStream(): PhonemeStream {
    return new ZipformerStream(
      (x, states) => this.run(x, states),
      this.initialStates(),
      this.quran,
      () => this.running < Math.max(1, this.maxConcurrent - 1),
    );
  }

  private initialStates(): Record<string, Tensor> {
    const states: Record<string, Tensor> = {};
    for (const input of this.session.inputMetadata) {
      if (!input.isTensor || input.name === "x") continue;
      const dims = input.shape.map((dim) => (typeof dim === "number" ? dim : 1));
      const size = dims.reduce((product, dim) => product * dim, 1);
      states[input.name] = input.type === "int64"
        ? new this.ort.Tensor("int64", new BigInt64Array(size), dims)
        : new this.ort.Tensor("float32", new Float32Array(size), dims);
    }
    return states;
  }

  private async run(features: Float32Array, states: Record<string, Tensor>) {
    if (this.running >= this.maxConcurrent) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.running += 1;
    try {
      const outputs = await this.session.run({ ...states, x: new this.ort.Tensor("float32", features, [1, CHUNK_FRAMES, MEL_BINS]) });
      const next: Record<string, Tensor> = {};
      for (const name of Object.keys(states)) next[name] = outputs[`new_${name}`] as Tensor;
      const scores = outputs.log_probs as Tensor;
      return { states: next, scores: scores.data as Float32Array, steps: Number(scores.dims[1]), units: Number(scores.dims[2]) };
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}

type RunChunk = (features: Float32Array, states: Record<string, Tensor>) => Promise<{
  states: Record<string, Tensor>; scores: Float32Array; steps: number; units: number;
}>;

class ZipformerStream implements PhonemeStream {
  private readonly fbank = new StreamingFbank();
  private features = new Float32Array(0);
  private chunks = 0;
  /** The unit still sounding when the last chunk ended, already returned. */
  private sounding: number;
  /** Frames of the next chunk already looked at. */
  private peeked = 0;
  /** The frame of the last letter told when it was struck, not when it ended. */
  private struck = 0;
  /** How loud the last frames were, the newest last, and how many frames came in all. */
  private levels: number[] = [];
  private frames = 0;

  constructor(
    private readonly run: RunChunk,
    private states: Record<string, Tensor>,
    private readonly quran: QuranPhonemes,
    private readonly idle: () => boolean,
  ) {
    this.sounding = quran.blank;
  }

  get heardSeconds() {
    return this.chunks * SHIFT_SECONDS;
  }

  async push(audio: Float32Array): Promise<HeardUnit[]> {
    const fresh = this.fbank.push(audio);
    if (fresh.length) {
      for (let at = 0; at < fresh.length; at += MEL_BINS) this.levels.push(Math.max(...fresh.subarray(at, at + MEL_BINS)));
      this.frames += fresh.length / MEL_BINS;
      const joined = new Float32Array(this.features.length + fresh.length);
      joined.set(this.features);
      joined.set(fresh, this.features.length);
      this.features = joined;
    }
    const heard: HeardUnit[] = [];
    while (this.features.length >= CHUNK_FRAMES * MEL_BINS) {
      const chunk = this.features.slice(0, CHUNK_FRAMES * MEL_BINS);
      this.features = this.features.slice(SHIFT_FRAMES * MEL_BINS);
      const { states, scores, steps, units } = await this.run(chunk, this.states);
      this.states = states;
      this.sounding = this.read(scores, steps, units, heard);
      this.chunks += 1;
      this.peeked = 0;
    }
    if (this.levels.length > 1000) this.levels = this.levels.slice(-CHUNK_FRAMES - VOICE_FRAMES);
    return heard;
  }

  async peek(): Promise<HeardUnit[] | null> {
    const frames = this.features.length / MEL_BINS;
    if (frames < this.peeked + PEEK_FRAMES || !this.idle()) return null;
    this.peeked = frames;
    // The rest of the chunk repeats the last frame; what the model makes of that is left out.
    const chunk = new Float32Array(CHUNK_FRAMES * MEL_BINS);
    chunk.set(this.features);
    const last = this.features.subarray(this.features.length - MEL_BINS);
    for (let frame = frames; frame < CHUNK_FRAMES; frame++) chunk.set(last, frame * MEL_BINS);
    const { scores, steps, units } = await this.run(chunk, this.states);
    const heard: HeardUnit[] = [];
    const { struck } = this;
    this.read(scores, Math.min(steps, Math.floor((steps * frames) / SHIFT_FRAMES)), units, heard, steps);
    this.struck = struck;
    return heard;
  }

  /**
   * A sound the model supplied where the voice had already stopped. A long vowel, noon or meem
   * that closes a word is told late, when it ends: those are looked for from the letter before.
   */
  private unsaid({ id, at }: HeardUnit) {
    const first = this.frames - this.levels.length;
    const frame = Math.round(at * 100) - first;
    const drawn = this.quran.drawn(id);
    const from = drawn ? Math.min(frame - LATE_FRAMES, this.struck + DRAWN_FRAMES - first) : frame - LATE_FRAMES;
    const loudest = (from: number, to: number) => Math.max(...this.levels.slice(Math.max(0, from), Math.max(0, to)));
    if (loudest(from, frame + SOUND_FRAMES) < loudest(frame - VOICE_FRAMES, frame) - SILENT) return true;
    if (!drawn) this.struck = frame + first;
    return false;
  }

  /** Greedy CTC: a unit is heard where it first wins a frame. Returns the unit still sounding. */
  private read(scores: Float32Array, steps: number, units: number, heard: HeardUnit[], chunkSteps = steps) {
    let current: HeardUnit | null = null;
    let sounding = this.sounding;
    for (let step = 0; step < steps; step++) {
      const row = scores.subarray(step * units, (step + 1) * units);
      let best = 0;
      for (let id = 1; id < units; id++) if (row[id] > row[best]) best = id;
      if (best !== this.quran.blank) {
        const probability = Math.exp(row[best]);
        if (best !== sounding) {
          current = { id: best, at: this.heardSeconds + (step * SHIFT_SECONDS) / chunkSteps, probability, scores: row.slice() };
          if (!this.unsaid(current)) heard.push(current);
        } else if (current && probability > current.probability) {
          current.probability = probability;
          current.scores = row.slice();
        }
      } else current = null;
      sounding = best;
    }
    return sounding;
  }
}

let shared: Promise<ZipformerModel> | null = null;

/** Lazily loads the model once per process from TABYAN_ZIPFORMER_MODEL_DIR. */
export function sharedZipformerModel(): Promise<ZipformerModel> {
  if (!shared) {
    const modelDir = process.env.TABYAN_ZIPFORMER_MODEL_DIR?.trim();
    shared = modelDir
      ? ZipformerModel.load(modelDir)
      : Promise.reject(new Error("TABYAN_ZIPFORMER_MODEL_DIR is not configured"));
    shared.then(() => logger.info("Zipformer model ready"), () => undefined);
    // A failed load is retried by the next session instead of being cached.
    shared.catch(() => { shared = null; });
  }
  return shared;
}
