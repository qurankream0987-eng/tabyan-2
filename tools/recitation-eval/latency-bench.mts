// Latency / false-stop bench against the PRODUCTION recitation server.
//
// Stream one recording (16 kHz PCM16 wav) in real time over the live socket, as the phone does,
// and save every transcript event with its arrival time:
//   node_modules/.bin/tsx tools/recitation-eval/latency-bench.mts stream <rec.wav> --password-file <sp.txt>
//        [--out <dir>] [--start 2:1] [--end 2:20] [--wordtimes <wordtimes.json>] [--codecs mulaw,adpcm]
//        [--origin https://tibyanquran.com]
//   The range comes from --start/--end, else from the recording's <rec>.json startVerseKey, else is
//   located from the faster-whisper words in --wordtimes (as the app's "anywhere" search does).
//   Writes <out>/<rec>.events.json. Streams one recording per run; run them one after another.
//
// Re-analyse saved events offline (no network) through the mobile matcher, once per earlyReveal mode:
//   node_modules/.bin/tsx tools/recitation-eval/latency-bench.mts analyse <a.events.json> [...more]
//        [--wordtimes <wordtimes.json>] [--modes off,exact,prefix] [--json <report.json>]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { AdpcmEncoder, encodeMulaw, RECITATION_AUDIO_CODECS } from "../../packages/domain/src/recitation-audio-codec";
import { pageOfAyah } from "../../packages/domain/src/mushaf-page-index";
import { buildSearchIndex, type SearchRow } from "../../packages/domain/src/quran-search";
import { NativeQuranLiveMatcher, type CanonicalQuranWord, type NativeRecitationMatch } from "../../apps/mobile/lib/recitation/native-recitation-matcher";
import { normalizeQuranText } from "../../apps/mobile/lib/recitation/quran-normalizer";
import { setQuranVocabulary } from "../../apps/mobile/lib/recitation/quran-vocabulary";
import { findRecitationPlace } from "../../apps/mobile/lib/recitation/recitation-anywhere";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WORDS_DIR = path.join(ROOT, "apps/web/public/mushaf/quran-words");
const MATCHER_SOURCE = path.join(ROOT, "apps/mobile/lib/recitation/native-recitation-matcher.ts");
const CHUNK_MS = 100;
const COMMIT_EVERY_MS = 5_000; // as the phone controller
const PING_EVERY_MS = 10_000;

type Mode = "off" | "exact" | "prefix";
type WordTimes = Record<string, [string, number, number][]>;

interface RawEvent {
  t: number; // ms since the first audio frame was sent
  isFinal: boolean;
  text: string; // as received
  textIsDelta: boolean;
  itemId: string | null;
  eventId: string | null;
  wordConfidences: number[] | null;
}

interface EventLog {
  version: 1;
  recording: string;
  origin: string;
  streamedAt: string;
  range: { start: string; startWord?: number; endSurah: number; endAyah: number; source: string };
  ready: { provider?: string; audioSampleRateHz?: number; audioCodec?: string | null; readyMs: number };
  audioSeconds: number;
  streamWallSeconds: number;
  finalized: boolean;
  /** Every audio frame was sent; logs without it are written as .error.json and are re-streamed. */
  audioComplete?: boolean;
  error: string | null;
  expectsSent: { t: number; words: string[] }[];
  events: RawEvent[];
}

// ---------------------------------------------------------------- shared data

let pageCache: CanonicalQuranWord[][] | null = null;
function pageWords(page: number): CanonicalQuranWord[] {
  pageCache ??= [];
  pageCache[page] ??= (JSON.parse(readFileSync(path.join(WORDS_DIR, "pages", `${page}.json`), "utf8")).words as CanonicalQuranWord[])
    .map((word) => ({ ...word, normalizedText: normalizeQuranText(word.displayText) }));
  return pageCache[page];
}

let lastAyahCache: Map<number, number> | null = null;
function lastAyah(surah: number) {
  if (!lastAyahCache) {
    lastAyahCache = new Map();
    for (const [verseKey] of searchRows()) {
      const [s, a] = verseKey.split(":").map(Number);
      lastAyahCache.set(s, Math.max(lastAyahCache.get(s) ?? 0, a));
    }
  }
  return lastAyahCache.get(surah) ?? 1;
}

let rowsCache: SearchRow[] | null = null;
function searchRows(): SearchRow[] {
  rowsCache ??= JSON.parse(readFileSync(path.join(WORDS_DIR, "search-index.json"), "utf8")).rows as SearchRow[];
  return rowsCache;
}

/** Same words, order and filter as the app's loadRangeWords. */
function rangeWords(start: string, endSurah: number, endAyah: number): CanonicalQuranWord[] {
  const [surah, startAyah] = start.split(":").map(Number);
  const first = pageOfAyah(surah, startAyah);
  const last = Math.max(first, pageOfAyah(endSurah, endAyah));
  const out: CanonicalQuranWord[] = [];
  for (let page = first; page <= last; page += 1) out.push(...pageWords(page));
  return out
    .filter((w) => (w.surah > surah || (w.surah === surah && w.ayah >= startAyah)) && (w.surah < endSurah || (w.surah === endSurah && w.ayah <= endAyah)))
    .sort((a, b) => a.surah - b.surah || a.ayah - b.ayah || a.position - b.position);
}

function earlyRevealSupported() {
  return readFileSync(MATCHER_SOURCE, "utf8").includes("earlyReveal");
}

function makeMatcher(words: CanonicalQuranWord[], start: string, mode: Mode, startWord?: number) {
  setQuranVocabulary(searchRows());
  // The option defaults to "exact" now, so "off" is always passed explicitly when it exists.
  const options = earlyRevealSupported() ? { earlyReveal: mode } : {};
  const Ctor = NativeQuranLiveMatcher as unknown as new (w: CanonicalQuranWord[], o: Record<string, unknown>) => NativeQuranLiveMatcher;
  const matcher = new Ctor(words, options);
  matcher.setStartPosition({ verseKey: start, ...(startWord ? { wordPosition: startWord } : {}) });
  return matcher;
}

/** The controller's transcript handling (dedupe, deltas, late items) before it calls feed(). */
function controllerFilter() {
  const items = new Map<string, { text: string; final: boolean }>();
  const eventIds = new Set<string>();
  return (event: RawEvent): { text: string; itemId: string; isFinal: boolean; wordConfidences?: number[] } | null => {
    const itemId = event.itemId ?? "native";
    if (event.eventId) {
      if (eventIds.has(event.eventId)) return null;
      eventIds.add(event.eventId);
    }
    const previous = items.get(itemId);
    if (previous?.final) return null;
    const text = !event.isFinal && event.textIsDelta ? (previous?.text ?? "") + event.text : event.text;
    if (!event.isFinal && previous?.text === text) return null;
    items.set(itemId, { text, final: event.isFinal });
    const wc = event.wordConfidences?.every((v) => typeof v === "number" && v >= 0 && v <= 1) ? event.wordConfidences : undefined;
    return { text, itemId, isFinal: event.isFinal, wordConfidences: wc };
  };
}

// ---------------------------------------------------------------- wav / whisper helpers

function readWav16(file: string): { samples: Float32Array; rate: number } {
  const buf = readFileSync(file);
  if (buf.toString("ascii", 0, 4) !== "RIFF") throw new Error("not a wav file");
  let offset = 12;
  let rate = 16000;
  let bits = 16;
  let channels = 1;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      channels = buf.readUInt16LE(offset + 10);
      rate = buf.readUInt32LE(offset + 12);
      bits = buf.readUInt16LE(offset + 22);
    } else if (id === "data") {
      if (bits !== 16) throw new Error(`unsupported wav: ${bits} bits`);
      const end = Math.min(buf.length, offset + 8 + size);
      const frames = Math.floor((end - offset - 8) / (2 * channels));
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i += 1) samples[i] = buf.readInt16LE(offset + 8 + i * 2 * channels) / 32768;
      return { samples, rate };
    }
    offset += 8 + size + (size & 1);
  }
  throw new Error("wav has no data chunk");
}

function resample(samples: Float32Array, from: number, to: number) {
  if (from === to) return samples;
  const out = new Float32Array(Math.round((samples.length * to) / from));
  const step = from / to;
  for (let i = 0; i < out.length; i += 1) {
    const pos = i * step;
    const left = Math.floor(pos);
    const a = samples[left] ?? 0;
    const b = samples[Math.min(samples.length - 1, left + 1)] ?? a;
    out[i] = a + (b - a) * (pos - left);
  }
  return out;
}

function loadWordTimes(file?: string): WordTimes {
  if (!file || !existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as WordTimes;
}

/** Where the recording begins and ends, from what whisper heard (the app's anywhere search). */
function locateRange(heard: [string, number, number][]): { start: string; startWord?: number; endSurah: number; endAyah: number } | null {
  const index = buildSearchIndex(searchRows());
  const text = heard.map((w) => w[0]).join(" ");
  const tokens = text.split(/\s+/).filter(Boolean);
  // First 10-word window (sliding from the start) that points to one place; else the best of several.
  let startLoc: ReturnType<typeof placeOf> = null;
  let fallback: ReturnType<typeof placeOf> = null;
  for (let offset = 0; offset <= Math.min(40, Math.max(0, tokens.length - 3)) && !startLoc; offset += 2) {
    const found = findRecitationPlace(index, tokens.slice(offset, offset + 10).join(" "), false);
    if (found?.kind === "found") startLoc = found.location;
    else if (found && !fallback) fallback = found.candidates[0];
  }
  startLoc ??= fallback;
  if (!startLoc) return null;
  let endSurah = startLoc.surah;
  let endAyah = startLoc.ayah;
  // Scan forward windows to find the furthest place read (same or later surah).
  for (let i = 10; i < tokens.length; i += 8) {
    const found = findRecitationPlace(index, tokens.slice(Math.max(0, i - 10), i).join(" "), false);
    const loc = found ? (found.kind === "found" ? found.location : found.candidates.find((c) => c.surah >= startLoc.surah) ?? null) : null;
    if (!loc) continue;
    if (loc.surah < startLoc.surah || (loc.surah === startLoc.surah && loc.ayah < startLoc.ayah)) continue;
    if (loc.surah - startLoc.surah > 2) continue;
    if (loc.surah > endSurah || (loc.surah === endSurah && loc.ayah > endAyah)) { endSurah = loc.surah; endAyah = loc.ayah; }
  }
  endAyah = Math.min(lastAyah(endSurah), endAyah + 3);
  return { start: `${startLoc.surah}:${startLoc.ayah}`, startWord: startLoc.position > 1 && startLoc.ayah > 1 ? startLoc.position : undefined, endSurah, endAyah };
}
function placeOf(found: ReturnType<typeof findRecitationPlace>) {
  return found ? (found.kind === "found" ? found.location : found.candidates[0]) : null;
}

// ---------------------------------------------------------------- stream mode

async function stream(args: Map<string, string>, wavPath: string) {
  const origin = args.get("origin") ?? "https://tibyanquran.com";
  const passwordFile = args.get("password-file");
  if (!passwordFile) throw new Error("--password-file is required");
  const identifier = args.get("identifier") ?? "+96551234987";
  const recording = path.basename(wavPath).replace(/\.wav$/i, "");
  // The phone offers RECITATION_AUDIO_CODECS (the gateway picks); --codecs adpcm forces ADPCM frames.
  const codecs = args.get("codecs")?.split(",") ?? [...RECITATION_AUDIO_CODECS];
  const outDir = args.get("out") ?? path.dirname(wavPath);
  mkdirSync(outDir, { recursive: true });

  // Range: explicit, else recording metadata, else located from whisper words.
  let range: EventLog["range"] | null = null;
  if (args.get("start")) {
    const [es, ea] = (args.get("end") ?? "").split(":").map(Number);
    const [ss] = args.get("start")!.split(":").map(Number);
    range = { start: args.get("start")!, endSurah: es || ss, endAyah: ea || lastAyah(es || ss), source: "cli" };
  }
  const located = locateRange(loadWordTimes(args.get("wordtimes"))[recording] ?? []);
  const metaPath = wavPath.replace(/\.wav$/i, ".json");
  const metaStart = existsSync(metaPath) ? (JSON.parse(readFileSync(metaPath, "utf8")).startVerseKey as string | null) : null;
  if (!range && metaStart) {
    const [s] = metaStart.split(":").map(Number);
    const end = located && located.endSurah >= s ? located : { endSurah: s, endAyah: lastAyah(s) };
    range = { start: metaStart, endSurah: end.endSurah, endAyah: end.endAyah, source: "metadata" };
  }
  if (!range && located) range = { ...located, source: "whisper-locate" };
  if (!range) throw new Error(`no range for ${recording}: pass --start or --wordtimes`);
  const words = rangeWords(range.start, range.endSurah, range.endAyah);
  if (!words.length) throw new Error(`empty range ${JSON.stringify(range)}`);
  console.log(`${recording}: range ${range.start} .. ${range.endSurah}:${range.endAyah} (${words.length} words, ${range.source})`);

  const { samples: source, rate: sourceRate } = readWav16(wavPath);
  const trpc = async (procedure: string, input: unknown, token?: string) => {
    const response = await fetch(`${origin}/api/trpc/${procedure}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ json: input }),
    });
    const body = await response.json() as { result?: { data: { json?: Record<string, unknown> } & Record<string, unknown> }; error?: unknown };
    if (!body.result) throw new Error(`${procedure}: ${JSON.stringify(body.error).slice(0, 300)}`);
    return (body.result.data.json ?? body.result.data) as Record<string, unknown>;
  };

  const login = await trpc("auth.studentPasswordLogin", { identifier, password: readFileSync(passwordFile, "utf8").trim() });
  const token = String(login.token);
  let sessionId: string | null = null;
  const log: EventLog = {
    version: 1, recording, origin, streamedAt: new Date().toISOString(), range,
    ready: { readyMs: -1 }, audioSeconds: 0, streamWallSeconds: 0, finalized: false, error: null, expectsSent: [], events: [],
  };
  const outFile = path.join(outDir, `${recording}.events.json`);
  let cancelled = false;
  const cancel = async () => {
    if (cancelled || !sessionId) return;
    cancelled = true;
    await trpc("recitation.cancel", { sessionId }, token).then(() => console.log("session cancelled"), (error) => console.log("cancel failed", String(error)));
  };
  const onSignal = () => { void cancel().finally(() => process.exit(130)); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    const started = await trpc("recitation.start", { mode: "general", hideMode: "visible_review", startContext: { startVerseKey: range.start, ...(range.startWord ? { startWordPosition: range.startWord } : {}) } }, token);
    sessionId = String(started.sessionId);
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(`${origin.replace(/^http/, "ws")}/api/ws/recitation`);
      const openedAt = Date.now();
      let streamStartedAt = 0;
      let audioSinceCommit = false;
      let lastExpected = "";
      let done = false;
      let audioDone = false;
      const timers: NodeJS.Timeout[] = [];
      // The phone runs this matcher live and tells the server which words come next ("off" = the
      // behaviour of the app in the field).
      const live = makeMatcher(words, range!.start, "off", range!.startWord);
      const filter = controllerFilter();
      const finish = (error?: string) => {
        if (done) return;
        done = true;
        if (error) log.error = error;
        timers.forEach(clearInterval);
        timers.forEach(clearTimeout);
        log.streamWallSeconds = streamStartedAt ? (Date.now() - streamStartedAt) / 1000 : 0;
        try { socket.send(JSON.stringify({ t: "close" })); } catch { /* closed */ }
        socket.close();
        resolve();
      };
      const publishExpected = (mode?: string) => {
        const next = mode === "recovery" ? [] : live.expectedWords(12);
        const key = next.join("\n");
        if (key === lastExpected || socket.readyState !== WebSocket.OPEN) return;
        lastExpected = key;
        socket.send(JSON.stringify({ t: "expect", words: next }));
        log.expectsSent.push({ t: streamStartedAt ? Date.now() - streamStartedAt : 0, words: next });
      };
      socket.on("open", () => socket.send(JSON.stringify({ t: "auth", token, sessionId, audioCodecs: codecs })));
      socket.on("error", (error) => { if (!done) { finish(`socket error: ${String(error)}`); } });
      socket.on("close", () => { if (!done) finish(audioDone ? undefined : "socket closed early"); });
      socket.on("message", (raw, isBinary) => {
        if (isBinary) return;
        let message: Record<string, unknown>;
        try { message = JSON.parse(String(raw)); } catch { return; }
        if (message.t === "ready") {
          log.ready = {
            provider: message.provider as string | undefined,
            audioSampleRateHz: message.audioSampleRateHz as number | undefined,
            audioCodec: (message.audioCodec as string | undefined) ?? null,
            readyMs: Date.now() - openedAt,
          };
          console.log(`ready in ${log.ready.readyMs} ms | ${log.ready.provider} | ${log.ready.audioSampleRateHz} Hz | ${log.ready.audioCodec ?? "pcm"}`);
          publishExpected();
          void sendAudio(log.ready.audioCodec ?? undefined, Number(log.ready.audioSampleRateHz) || 16000);
        } else if (message.t === "transcript") {
          const event = (message.event ?? message) as Record<string, unknown>;
          if (typeof event.text !== "string") return;
          const raw: RawEvent = {
            t: Date.now() - streamStartedAt,
            isFinal: event.isFinal === true || event.final === true,
            text: event.text,
            textIsDelta: event.textIsDelta === true,
            itemId: typeof event.itemId === "string" ? event.itemId : null,
            eventId: typeof event.eventId === "string" ? event.eventId : null,
            wordConfidences: Array.isArray(event.wordConfidences) ? event.wordConfidences as number[] : null,
          };
          log.events.push(raw);
          const fed = filter(raw);
          if (fed) {
            const match = live.feed(fed.text, fed.itemId, fed.isFinal, fed.wordConfidences);
            publishExpected(match.diagnostics.mode);
          }
          if (raw.isFinal) console.log(`${String(raw.t).padStart(7)} ms final ${raw.text}`);
        } else if (message.t === "finalized") {
          log.finalized = true;
          finish();
        } else if (message.t === "error") {
          console.log("server error", message.code, message.message);
          finish(`server error ${String(message.code)}: ${String(message.message)}`);
        }
      });

      async function sendAudio(codec: string | undefined, rate: number) {
        const samples = resample(source, sourceRate, rate);
        log.audioSeconds = Math.round((samples.length / rate) * 10) / 10;
        const encoder = new AdpcmEncoder();
        const chunk = Math.round((rate * CHUNK_MS) / 1000);
        streamStartedAt = Date.now();
        timers.push(setInterval(() => { try { socket.send(JSON.stringify({ t: "ping" })); } catch { /* closed */ } }, PING_EVERY_MS));
        timers.push(setInterval(() => {
          if (!audioSinceCommit || audioDone) return;
          try { socket.send(JSON.stringify({ t: "commit" })); audioSinceCommit = false; } catch { /* closed */ }
        }, COMMIT_EVERY_MS));
        for (let offset = 0; offset < samples.length && !done; offset += chunk) {
          const part = samples.subarray(offset, Math.min(samples.length, offset + chunk));
          if (codec === "adpcm") socket.send(encoder.encode(part));
          else if (codec === "mulaw") socket.send(encodeMulaw(part));
          else {
            const pcm16 = Int16Array.from(part, (s) => Math.round(Math.max(-1, Math.min(1, s)) * 32767));
            socket.send(JSON.stringify({ t: "audio", audio: Buffer.from(pcm16.buffer).toString("base64") }));
          }
          audioSinceCommit = true;
          const due = streamStartedAt + ((offset + chunk) / rate) * 1000;
          await new Promise((r) => setTimeout(r, Math.max(0, due - Date.now())));
        }
        if (done) return;
        audioDone = true;
        log.audioComplete = true;
        console.log(`audio sent: ${log.audioSeconds} s`);
        socket.send(JSON.stringify({ t: "commit", final: true, commitId: "end" }));
        timers.push(setTimeout(() => finish("no finalized within 20 s"), 20_000));
      }
      void reject;
    });
  } catch (error) {
    log.error = String(error);
    throw error;
  } finally {
    await cancel();
    const target = log.audioComplete ? outFile : outFile.replace(/\.events\.json$/, ".error.json");
    writeFileSync(target, JSON.stringify(log, null, 1));
    if (!log.audioComplete) process.exitCode = 3;
    console.log(`events: ${log.events.length} -> ${target}${log.error ? ` | error: ${log.error}` : ""}`);
  }
}

// ---------------------------------------------------------------- analysis

function levenshtein(a: string, b: string) {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
function similarity(a: string, b: string) {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

/** Monotonic alignment of whisper words to canonical words: canonical index -> whisper word. */
function alignWhisper(words: CanonicalQuranWord[], heard: [string, number, number][]) {
  const spoken = heard.map(([w, s, e]) => ({ text: normalizeQuranText(w).replace(/\s+/g, ""), start: s, end: e })).filter((w) => w.text.length > 0);
  const n = words.length;
  const m = spoken.length;
  const MATCH = 0.6;
  // score DP (maximize): match = sim, gaps = 0 for canonical skip at edges, -0.2 inside.
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const back = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i += 1) { score[i][0] = score[i - 1][0] - 0.2; back[i][0] = 1; }
  for (let j = 1; j <= m; j += 1) { score[0][j] = score[0][j - 1] - 0.1; back[0][j] = 2; }
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const sim = similarity(words[i - 1].normalizedText.replace(/\s+/g, ""), spoken[j - 1].text);
      const diag = score[i - 1][j - 1] + (sim >= MATCH ? sim : -0.5);
      const up = score[i - 1][j] - (j === m ? 0 : 0.3); // canonical word not heard (free past the end)
      const left = score[i][j - 1] - 0.1; // extra heard word (repeat, noise)
      if (diag >= up && diag >= left) { score[i][j] = diag; back[i][j] = 0; }
      else if (up >= left) { score[i][j] = up; back[i][j] = 1; }
      else { score[i][j] = left; back[i][j] = 2; }
    }
  }
  const map = new Map<number, { text: string; start: number; end: number; sim: number }>();
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (back[i][j] === 0) {
      const sim = similarity(words[i - 1].normalizedText.replace(/\s+/g, ""), spoken[j - 1].text);
      if (sim >= MATCH) map.set(i - 1, { ...spoken[j - 1], sim });
      i -= 1; j -= 1;
    } else if (back[i][j] === 1) i -= 1;
    else j -= 1;
  }
  return { map, spoken };
}

const pct = (values: number[], p: number) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]);
};

interface ModeResult {
  recording: string;
  mode: Mode;
  words: number;
  recitedSpan: number; // canonical words up to the last one whisper heard
  shown: number;
  firstShownMs: number | null;
  shownMinusSpokenEnd: number[];
  pointerMinusSpokenEnd: number[];
  gaps: number[];
  stops: { key: string; text: string; heard: string | null; outcome: string; atMs: number | null; whisperHeard: string | null; likelyFalse: boolean }[];
  pendingOnlyHolds: number;
  neverReached: string[];
  perWord: { key: string; text: string; shownMs: number | null; pointerMs: number | null; spokenEndMs: number | null }[];
}

function analyseOne(log: EventLog, mode: Mode, heard: [string, number, number][]): ModeResult {
  const words = rangeWords(log.range.start, log.range.endSurah, log.range.endAyah);
  const matcher = makeMatcher(words, log.range.start, mode, log.range.startWord);
  const filter = controllerFilter();
  const keyIndex = new Map(words.map((w, i) => [`${w.verseKey}:${w.position}`, i]));
  const shownAt = new Array<number | null>(words.length).fill(null);
  const pointerAt = new Array<number | null>(words.length).fill(null);
  const errorAt = new Map<number, { state: string; t: number }>();
  const pendingSeen = new Set<number>();
  const startIndex = Math.max(0, words.findIndex((w) => w.verseKey === log.range.start && w.position >= (log.range.startWord ?? 1)));
  let last: NativeRecitationMatch | null = null;
  for (const event of log.events) {
    const fed = filter(event);
    if (!fed) continue;
    last = matcher.feed(fed.text, fed.itemId, fed.isFinal, fed.wordConfidences);
    const shownKeys = new Set(last.confirmedWordKeys);
    for (const [key, fb] of last.wordFeedback) if (fb === "correct" || fb === "corrected") shownKeys.add(key);
    for (const key of shownKeys) {
      const i = keyIndex.get(key);
      if (i !== undefined && shownAt[i] === null) shownAt[i] = event.t;
    }
    for (let i = 0; i < Math.min(words.length, last.readingWords); i += 1) if (pointerAt[i] === null) pointerAt[i] = event.t;
    for (const change of last.changedWordStates) {
      const i = keyIndex.get(change.key);
      if (i === undefined) continue;
      if (change.state === "CONFIRMED_ERROR" && errorAt.get(i)?.state !== "CONFIRMED_ERROR") errorAt.set(i, { state: change.state, t: event.t });
      if (change.state === "POSSIBLE_ERROR") { pendingSeen.add(i); if (!errorAt.has(i)) errorAt.set(i, { state: change.state, t: event.t }); }
    }
  }
  matcher.finish();
  const mistakes = matcher.mistakes();
  const { map: aligned } = alignWhisper(words, heard);
  const lastHeardIndex = aligned.size ? Math.max(...aligned.keys()) : Math.max(-1, ...shownAt.map((t, i) => (t === null ? -1 : i)));
  const shownMinusSpokenEnd: number[] = [];
  const pointerMinusSpokenEnd: number[] = [];
  const perWord: ModeResult["perWord"] = [];
  for (let i = 0; i < words.length; i += 1) {
    const spokenEndMs = aligned.has(i) ? Math.round(aligned.get(i)!.end * 1000) : null;
    if (spokenEndMs !== null && shownAt[i] !== null) shownMinusSpokenEnd.push(shownAt[i]! - spokenEndMs);
    if (spokenEndMs !== null && pointerAt[i] !== null) pointerMinusSpokenEnd.push(pointerAt[i]! - spokenEndMs);
    if (i <= Math.max(lastHeardIndex, shownAt.findLastIndex((t) => t !== null))) {
      perWord.push({ key: `${words[i].verseKey}:${words[i].position}`, text: words[i].displayText, shownMs: shownAt[i], pointerMs: pointerAt[i], spokenEndMs });
    }
  }
  const shownTimes: number[] = [];
  for (let i = startIndex; i < words.length; i += 1) if (shownAt[i] !== null) shownTimes.push(shownAt[i]!);
  const gaps: number[] = [];
  const sortedShown = [...shownTimes].sort((a, b) => a - b);
  for (let k = 1; k < sortedShown.length; k += 1) gaps.push(sortedShown[k] - sortedShown[k - 1]);
  const stops = mistakes.map((m) => {
    const i = keyIndex.get(m.key)!;
    const w = aligned.get(i);
    const whisperHeard = w ? w.text : null;
    // Likely false: whisper heard the printed word (near-exact) where the reader was stopped.
    const likelyFalse = !!w && w.sim >= 0.8;
    return { key: m.key, text: m.text, heard: m.heard, outcome: m.outcome, atMs: errorAt.get(i)?.t ?? null, whisperHeard, likelyFalse };
  });
  const stopKeys = new Set(stops.map((s) => s.key));
  const neverReached: string[] = [];
  for (let i = startIndex; i <= lastHeardIndex; i += 1) if (shownAt[i] === null && !stopKeys.has(`${words[i].verseKey}:${words[i].position}`)) neverReached.push(`${words[i].verseKey}:${words[i].position} ${words[i].displayText}`);
  return {
    recording: log.recording,
    mode,
    words: words.length,
    recitedSpan: lastHeardIndex - startIndex + 1,
    shown: shownTimes.length,
    firstShownMs: sortedShown[0] ?? null,
    shownMinusSpokenEnd,
    pointerMinusSpokenEnd,
    gaps,
    stops,
    pendingOnlyHolds: [...pendingSeen].filter((i) => !stops.some((s) => keyIndex.get(s.key) === i)).length,
    neverReached,
    perWord,
  };
}

function analyse(args: Map<string, string>, files: string[]) {
  const supported = earlyRevealSupported();
  const requested = (args.get("modes") ?? "off,exact,prefix").split(",") as Mode[];
  const modes = requested.filter((mode) => mode === "off" || supported);
  if (modes.length < requested.length) console.log(`earlyReveal option not found in the matcher yet: running ${modes.join(",")} only (skipped ${requested.filter((m) => !modes.includes(m)).join(",")})`);
  const wordTimes = loadWordTimes(args.get("wordtimes"));
  const results: ModeResult[] = [];
  for (const file of files) {
    const log = JSON.parse(readFileSync(file, "utf8")) as EventLog;
    const heard = wordTimes[log.recording] ?? [];
    for (const mode of modes) results.push(analyseOne(log, mode, heard));
  }
  const fmt = (v: number | null) => (v === null ? "-" : String(v));
  for (const mode of modes) {
    const rows = results.filter((r) => r.mode === mode);
    console.log(`\n=== mode ${mode} ===`);
    console.log("recording  span shown stops falseQ never  first  shown-spoken med/p90   pointer-spoken med/p90   gap med/p90/max");
    for (const r of rows) {
      console.log(`${r.recording.slice(0, 8)}  ${String(r.recitedSpan).padStart(4)} ${String(r.shown).padStart(5)} ${String(r.stops.length).padStart(5)} ${String(r.stops.filter((s) => s.likelyFalse).length).padStart(6)} ${String(r.neverReached.length).padStart(5)} ${fmt(r.firstShownMs).padStart(6)}  ${`${fmt(pct(r.shownMinusSpokenEnd, 0.5))}/${fmt(pct(r.shownMinusSpokenEnd, 0.9))}`.padStart(20)}   ${`${fmt(pct(r.pointerMinusSpokenEnd, 0.5))}/${fmt(pct(r.pointerMinusSpokenEnd, 0.9))}`.padStart(20)}   ${fmt(pct(r.gaps, 0.5))}/${fmt(pct(r.gaps, 0.9))}/${fmt(r.gaps.length ? Math.max(...r.gaps) : null)}`);
    }
    const all = (pick: (r: ModeResult) => number[]) => rows.flatMap(pick);
    const sum = (pick: (r: ModeResult) => number) => rows.reduce((a, r) => a + pick(r), 0);
    console.log(`TOTAL     ${String(sum((r) => r.recitedSpan)).padStart(5)} ${String(sum((r) => r.shown)).padStart(5)} ${String(sum((r) => r.stops.length)).padStart(5)} ${String(sum((r) => r.stops.filter((s) => s.likelyFalse).length)).padStart(6)} ${String(sum((r) => r.neverReached.length)).padStart(5)}         ${`${fmt(pct(all((r) => r.shownMinusSpokenEnd), 0.5))}/${fmt(pct(all((r) => r.shownMinusSpokenEnd), 0.9))}`.padStart(20)}   ${`${fmt(pct(all((r) => r.pointerMinusSpokenEnd), 0.5))}/${fmt(pct(all((r) => r.pointerMinusSpokenEnd), 0.9))}`.padStart(20)}   ${fmt(pct(all((r) => r.gaps), 0.5))}/${fmt(pct(all((r) => r.gaps), 0.9))}`);
    console.log(`(pending-only holds: ${sum((r) => r.pendingOnlyHolds)})`);
    console.log("stops for review (L = likely false: whisper heard the printed word there):");
    for (const r of rows) for (const s of r.stops) console.log(`  ${s.likelyFalse ? "L" : " "} ${r.recording.slice(0, 8)} ${s.key.padEnd(10)} @${fmt(s.atMs).padStart(7)} ms  printed ${s.text}  asr ${s.heard ?? "(left out)"}  whisper ${s.whisperHeard ?? "-"}  ${s.outcome}`);
  }
  if (args.get("json")) {
    writeFileSync(args.get("json")!, JSON.stringify({ modes, earlyRevealSupported: supported, results }, null, 1));
    console.log(`\nreport -> ${args.get("json")}`);
  }
}

// ---------------------------------------------------------------- cli

function parseArgs(argv: string[]) {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) {
      const name = argv[i].slice(2);
      if (name === "analyse") { flags.set("command", "analyse"); continue; }
      flags.set(name, argv[i + 1]);
      i += 1;
    } else positional.push(argv[i]);
  }
  return { flags, positional };
}

const { flags, positional } = parseArgs(process.argv.slice(2));
const command = flags.get("command") ?? positional.shift();
if (command === "stream" && positional[0]) await stream(flags, positional[0]);
else if (command === "analyse" && positional.length) analyse(flags, positional);
else if (command === "locate" && positional.length) {
  // Print the range each recording would be streamed with (from whisper words).
  const times = loadWordTimes(flags.get("wordtimes"));
  for (const name of positional) console.log(name, JSON.stringify(locateRange(times[name] ?? [])));
} else {
  console.log("usage: latency-bench.mts stream <rec.wav> --password-file <file> [--wordtimes f] [--start s:a --end s:a] [--out dir]");
  console.log("       latency-bench.mts analyse <x.events.json>... [--wordtimes f] [--modes off,exact,prefix] [--json out]");
  console.log("       latency-bench.mts locate <recording-id>... --wordtimes f");
  process.exit(2);
}
process.exit(process.exitCode ?? 0);
