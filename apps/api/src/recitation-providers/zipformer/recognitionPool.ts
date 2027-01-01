import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { logger } from "../../lib/logger";
import type { SpeechRecognitionProvider, SpeechRecognitionProviderEvents } from "../types";

export type ToWorker =
  | { type: "open" | "close"; id: number }
  | { type: "audio"; id: number; pcm: Uint8Array }
  | { type: "expect"; id: number; words: string[] }
  | { type: "commit"; id: number; finalize: boolean; commitId?: string };

export type FromWorker =
  | { warm: true }
  | { id: number; name: keyof SpeechRecognitionProviderEvents; args: unknown[]; stats: Record<string, number | string> };

type Told = Extract<FromWorker, { id: number }>;
interface Listener {
  told(message: Told): void;
  lost(): void;
}

/** What the pool needs of a worker thread. */
export interface RecognitionThread {
  postMessage(message: ToWorker, transfer?: ArrayBuffer[]): void;
  on(event: "message", listener: (message: FromWorker) => void): unknown;
  on(event: "error", listener: (error: unknown) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  terminate(): Promise<unknown>;
  unref(): void;
}

interface Seat {
  thread: RecognitionThread;
  sessions: Map<number, Listener>;
  /** Its models are loaded. */
  warm: boolean;
  gone: boolean;
}

/**
 * A reader fills most of a core on the server: two on one thread are both late to the end,
 * while an empty thread still loading is late only for its first seconds.
 */
const LOADING = 0.5;

const MAX_THREADS = 7;
/** Kept loaded: this many when nobody recites, and this many free ones while somebody does. */
const SPARE = 2;
const IDLE_MS = 10 * 60_000;

/** One core is left to the server itself. TABYAN_RECOGNITION_THREADS overrides. */
function threadsAllowed() {
  const asked = Number(process.env.TABYAN_RECOGNITION_THREADS);
  return Number.isInteger(asked) && asked > 0 ? asked : Math.min(MAX_THREADS, Math.max(1, availableParallelism() - 1));
}

function startThread(): RecognitionThread {
  // The build puts the thread's file beside the server's; run from source, it is beside this one.
  const file = import.meta.url.endsWith(".ts") ? "./recognitionWorker.ts" : "./recognitionWorker.mjs";
  return new Worker(new URL(file, import.meta.url)) as RecognitionThread;
}

/**
 * onnxruntime-node runs the model on the thread that asks, so on the server's own thread all
 * readers and every request shared one core. Here each reader goes to the thread with the fewest;
 * the next ones are kept loaded ahead, and the ones too many stop after a quiet while.
 */
export class RecognitionPool {
  private seats: Seat[] = [];
  private nextId = 1;
  private quiet: NodeJS.Timeout | null = null;

  constructor(
    private readonly start: () => RecognitionThread = startThread,
    private readonly max = threadsAllowed(),
    private readonly idleMs = IDLE_MS,
  ) {}

  get threads() {
    return this.seats.length;
  }

  /** Loads threads before they are needed. */
  warm() {
    while (this.seats.length < this.max && this.free().length < SPARE) this.add();
  }

  private free() {
    return this.seats.filter((seat) => !seat.sessions.size);
  }

  open(listener: Listener) {
    this.warm();
    const load = (seat: Seat) => seat.sessions.size + (seat.warm ? 0 : LOADING);
    const seat = this.seats.reduce((least, other) => (load(other) < load(least) ? other : least));
    const id = this.nextId++;
    seat.sessions.set(id, listener);
    seat.thread.postMessage({ type: "open", id });
    this.warm();
    return {
      send: (message: ToWorker, transfer?: ArrayBuffer[]) => { if (!seat.gone) seat.thread.postMessage(message, transfer); },
      id,
      leave: () => {
        if (!seat.sessions.delete(id) || seat.gone) return;
        seat.thread.postMessage({ type: "close", id });
        this.restLater();
      },
    };
  }

  private add() {
    const seat: Seat = { thread: this.start(), sessions: new Map(), warm: false, gone: false };
    this.seats.push(seat);
    seat.thread.unref();
    const startedAt = performance.now();
    seat.thread.on("message", (message) => {
      if ("warm" in message) {
        seat.warm = true;
        logger.info({ threads: this.seats.length, ms: Math.round(performance.now() - startedAt) }, "Recognition thread ready");
      } else seat.sessions.get(message.id)?.told(message);
    });
    seat.thread.on("error", (error) => {
      logger.error({ err: error }, "Recognition thread failed");
      this.drop(seat);
    });
    seat.thread.on("exit", () => this.drop(seat));
  }

  private drop(seat: Seat) {
    if (seat.gone) return;
    seat.gone = true;
    this.seats = this.seats.filter((other) => other !== seat);
    const lost = [...seat.sessions.values()];
    seat.sessions.clear();
    for (const listener of lost) listener.lost();
  }

  /** After a quiet while, the spare ones are enough. */
  private restLater() {
    if (this.quiet) clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      this.quiet = null;
      for (const seat of this.free().slice(SPARE)) {
        this.drop(seat);
        void seat.thread.terminate();
      }
    }, this.idleMs);
    this.quiet.unref();
  }
}

/** The zipformer provider on a thread of the pool, with the same contract. */
export class PooledZipformerProvider implements SpeechRecognitionProvider {
  readonly name = "zipformer" as const;
  private seat: ReturnType<RecognitionPool["open"]> | null = null;
  private open = false;
  private closed = false;
  private last: Record<string, number | string> = {};

  constructor(private readonly events: SpeechRecognitionProviderEvents, private readonly pool: RecognitionPool) {}

  connect() {
    if (this.seat || this.closed) return;
    this.seat = this.pool.open({
      told: ({ name, args, stats }) => {
        if (this.closed) return;
        this.last = stats;
        if (name === "onReady") this.open = true;
        else if (name === "onError" || name === "onClose") this.open = false;
        (this.events[name] as ((...args: unknown[]) => void) | undefined)?.(...args);
      },
      lost: () => {
        if (this.closed) return;
        this.closed = true;
        this.open = false;
        this.events.onError("Recognition thread stopped");
        this.events.onClose(1011, "Zipformer model unavailable");
      },
    });
  }

  noteExpected(words: readonly string[]) {
    if (this.seat) this.seat.send({ type: "expect", id: this.seat.id, words: words.slice(0, 12).filter((word) => typeof word === "string") });
  }

  appendAudio(base64Audio: string) {
    this.appendAudioPcm16(Buffer.from(base64Audio, "base64"));
  }

  appendAudioPcm16(pcm: Buffer) {
    if (!this.seat || !this.open || !pcm.length) return;
    this.events.onAudioForwarded?.(pcm.length);
    // Its own copy, handed over: the socket's buffer is part of a larger one.
    const own = new Uint8Array(pcm);
    this.seat.send({ type: "audio", id: this.seat.id, pcm: own }, [own.buffer]);
  }

  commit(finalize = false, commitId?: string) {
    if (this.seat && this.open) this.seat.send({ type: "commit", id: this.seat.id, finalize, commitId });
  }

  close() {
    this.closed = true;
    this.open = false;
    this.seat?.leave();
  }

  isOpen() {
    return this.open;
  }

  stats() {
    return this.last;
  }
}

let shared: RecognitionPool | null = null;

/** One pool per process. */
export function recognitionPool() {
  return shared ??= new RecognitionPool();
}
