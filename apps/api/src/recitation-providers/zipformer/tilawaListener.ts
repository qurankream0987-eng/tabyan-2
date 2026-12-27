import { createTilawa, type Tilawa } from "@tilawa/core/node";
import { logger } from "../../lib/logger";
import type { SecondListener } from "./agreement";
import type { AyahStarts } from "./ayahStarts";
import { SAMPLE_RATE_HZ } from "./fbank";

/** Kept to begin again elsewhere from the first word read there. */
const KEPT_SECONDS = 20;
/** Before the word it begins at. */
const LEAD_SECONDS = 0.3;
/** Farther than this from the reader, it is not with him. */
const NEAR_WORDS = 30;
/** Its doubt may come a little before the first recognizer's start of the word, and fall one word aside. */
const EARLY_SECONDS = 0.5;
const ASIDE_WORDS = 1;

const CONSONANTS = [
  "consonant_h_ha", "consonant_ain_hamza", "consonant_sad_sin", "consonant_dad_dal", "consonant_ta_ta", "consonant_qaf_kaf",
  "consonant_dhal_zay", "consonant_tha_sin", "consonant_zha_dhal", "consonant_kha_ha", "consonant_shin_sin", "consonant_other",
] as const;

type Session = ReturnType<Tilawa["startMemorization"]>;

/** Tilawa (MIT) beside the first recognizer. It has to be told where the reader is, so it begins with the first words read. */
export class TilawaListener implements SecondListener {
  private session: Session | null = null;
  private sessionStart = 0;
  private from = 0;
  private at: number | null = null;
  private doubts: { place: number; at: number }[] = [];
  private kept: Float32Array[] = [];
  private keptSamples = 0;
  private samples = 0;
  private run: { place: number; start: number; first: number } | null = null;
  private work: Promise<unknown> = Promise.resolve();
  private failed = false;

  constructor(private readonly tilawa: Tilawa, private readonly ayahs: AyahStarts) {}

  push(samples: Float32Array) {
    if (this.failed) return;
    this.kept.push(samples);
    this.keptSamples += samples.length;
    this.samples += samples.length;
    while (this.kept.length > 1 && this.keptSamples - this.kept[0].length >= KEPT_SECONDS * SAMPLE_RATE_HZ) this.keptSamples -= this.kept.shift()!.length;
    if (this.session) this.hear(this.session, samples);
  }

  private hear(session: Session, samples: Float32Array) {
    this.work = session.pushAudio(samples, SAMPLE_RATE_HZ).catch((error: unknown) => {
      // One it left for another place: nothing is lost.
      if (session !== this.session) return;
      this.failed = true;
      logger.warn({ err: error }, "Second listener stopped; the first one goes on alone");
    });
  }

  async caughtUp() {
    await this.work;
  }

  follow(place: number, startSeconds: number) {
    if (this.failed) return;
    // Two words in a row: one alone may be placed wrong.
    this.run = this.run && place === this.run.place + 1 ? { ...this.run, place } : { place, start: startSeconds, first: place };
    if (this.run.first === place) return;
    if (this.session && place >= this.from && this.at === null && place - this.from <= NEAR_WORDS) return;
    if (this.follows(place)) return;
    this.begin(this.run.first, this.run.start);
  }

  private begin(place: number, startSeconds: number) {
    this.session?.dispose();
    const { surah, ayah, start } = this.ayahs.ayahOf(place);
    this.from = start;
    this.at = null;
    this.doubts = [];
    const keptFrom = this.samples - this.keptSamples;
    const begin = Math.max(keptFrom, Math.round((startSeconds - LEAD_SECONDS) * SAMPLE_RATE_HZ));
    this.sessionStart = begin / SAMPLE_RATE_HZ;
    const session = this.tilawa.startMemorization(
      { from: { surah, ayah }, to: { surah: 114, ayah: 6 } },
      { pronunciation: { classes: CONSONANTS } },
    );
    this.session = session;
    session.subscribe((event) => {
      if (session !== this.session) return;
      if (event.type === "position") {
        const word = event.state === "locked" ? event.observed[0]?.word : undefined;
        if (word) this.at = this.ayahs.number(word);
      } else if (event.type === "checker" && event.state !== "resolved") {
        const doubted = this.ayahs.number(event.location);
        if (doubted === null) return;
        this.doubts.push({ place: doubted, at: this.sessionStart + session.now() / 1000 });
        if (this.doubts.length > 200) this.doubts.shift();
      }
    });
    const audio = new Float32Array(this.samples - begin);
    let offset = keptFrom - begin;
    for (const samples of this.kept) {
      if (offset + samples.length > 0) audio.set(offset < 0 ? samples.subarray(-offset) : samples, Math.max(0, offset));
      offset += samples.length;
    }
    if (audio.length) this.hear(session, audio);
  }

  follows(place: number) {
    return !this.failed && this.at !== null && place >= this.from && Math.abs(this.at - place) <= NEAR_WORDS;
  }

  suspects(from: number, to: number, sinceSeconds: number) {
    return this.doubts.some((doubt) => doubt.at >= sinceSeconds - EARLY_SECONDS && doubt.place >= from - ASIDE_WORDS && doubt.place <= to + ASIDE_WORDS);
  }

  close() {
    this.session?.dispose();
    this.session = null;
    this.kept = [];
  }
}

let shared: Promise<Tilawa> | null = null;

export type SecondListenerMode = "tilawa" | "tilawa-v3";

export function secondListenerMode(): SecondListenerMode | null {
  const mode = process.env.TABYAN_AI_SECOND_LISTENER?.trim();
  if (mode === "tilawa" || mode === "tilawa-v3") return mode;
  return null;
}

export function secondListenerEnabled() {
  return secondListenerMode() !== null;
}

/** Loaded once per process from TABYAN_TILAWA_MODEL_DIR; never downloads and never reports usage. */
export function sharedTilawa(): Promise<Tilawa> {
  if (!shared) {
    const modelDir = process.env.TABYAN_TILAWA_MODEL_DIR?.trim();
    shared = modelDir
      ? createTilawa({ modelDir, telemetry: false })
      : Promise.reject(new Error("TABYAN_TILAWA_MODEL_DIR is not configured"));
    shared.catch(() => { shared = null; });
  }
  return shared;
}
