import { LatencyStats } from "./latency-stats";
import { AutoGain } from "./auto-gain";
import { SpeechActivity } from "./speech-activity";
import { SpeechFilter } from "./speech-filter";
import {
  providerAcknowledgesFinalization,
  providerFinalizationTimeoutMs,
  RECITATION_GATEWAY_SILENCE_TIMEOUT_MS,
  RECITATION_KEEPALIVE_INTERVAL_MS,
} from "@workspace/tabyan-domain";
import {
  AdpcmEncoder,
  encodeMulaw,
  isRecitationAudioCodec,
  RECITATION_AUDIO_CODECS,
  type RecitationAudioCodec,
} from "@workspace/tabyan-domain/recitation-audio-codec";
import type {
  NativeQuranLiveMatcher,
  NativeRecitationCallbacks,
  NativeRecitationState,
  TranscriptContext,
} from "./native-recitation-matcher";
import { NativeRecitationFeedback, type NativeRecitationCue } from "./native-recitation-feedback";

export interface NativeSocket {
  readyState: number;
  send(data: string | ArrayBuffer): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
}

export interface NativeAudioBuffer {
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface NativeAudioRecorder {
  onAudioReady(
    options: { sampleRate: number; bufferLength: number; channelCount: number },
    callback: (event: { buffer: NativeAudioBuffer }) => void,
  ): { status: string; message?: string };
  start(): Promise<{ status: string; message?: string }>;
  pause(): void;
  resume(): void;
  stop(): void | Promise<unknown>;
  clearOnAudioReady(): void;
  isRecording(): boolean;
}

export interface NativeRecitationRuntime {
  isWeb: boolean;
  requestMicrophonePermission(): Promise<boolean>;
  getWebSocketUrl(): string;
  createSocket(url: string): NativeSocket;
  createRecorder(): NativeAudioRecorder;
  playCue?(cue: NativeRecitationCue): unknown;
  /**
   * Opens audio output (for the cues) before the microphone starts. Some phones stop feeding
   * a recorder that was already running when an app opens audio output: it then delivers
   * nothing but digital silence.
   */
  prepareAudio?(): unknown;
  disposeAudio?(): void;
  /** Digital silence (exact zeros) from the microphone after which it is restarted. Default 1 s. */
  deadMicrophoneSeconds?: number;
  readyTimeoutMs?: number;
  finalTimeoutMs?: number;
  keepaliveIntervalMs?: number;
  gatewaySilenceTimeoutMs?: number;
  /** Delays before each automatic reconnect after a live socket drop. Empty disables it. */
  reconnectDelaysMs?: readonly number[];
  /** Reconnects per session, across drops. Defaults to 3. */
  maxReconnects?: number;
  /** Band-limit and raise quiet microphone audio before streaming (default on). */
  conditionAudio?: boolean;
}

export interface NativeMatcherLike {
  feed(text: string, itemId: string, isFinal: boolean, wordConfidences?: number[], context?: TranscriptContext): ReturnType<NativeQuranLiveMatcher["feed"]>;
  /** Words ahead of a known place. Omitted by matchers that do not follow one. */
  expectedWords?(count?: number): string[];
}

const SOCKET_OPEN = 1;
/** Providers told to settle what they heard at the reader's pauses, not on a timer that may cut a word. */
const PAUSE_COMMIT_PROVIDERS = new Set(["tilawi", "zipformer"]);
const PAUSE_COMMIT_SECONDS = 0.8;
const PAUSE_CHECK_INTERVAL_MS = 200;
/** The recorder's rate, and 50 ms of it a message: audio waits half as long in the phone as with 100 ms. */
const RECORDER_SAMPLE_RATE_HZ = 24_000;
const RECORDER_BUFFER_SAMPLES = 1_200;
/** Audio captured before the provider is ready is kept up to this long. */
const MAX_PENDING_AUDIO_SECONDS = 20;
/** Microphone restarts per session after digital silence; a phone that keeps cutting it off is not fought forever. */
const MAX_RECORDER_RESTARTS = 5;
/** Audio sent but not yet decoded into a final transcript, kept to send again after a drop. */
const MAX_UNCONFIRMED_AUDIO_SECONDS = 15;
/** Same recovery the web session uses: a broken stream can be opened again; auth and policy errors cannot. */
const RETRYABLE_GATEWAY_ERRORS = new Set(["PROVIDER_STREAM_ERROR", "PROVIDER_CLOSED", "SESSION_IDLE"]);
/** A weak mobile network drops often and comes back within seconds: three tries a drop, eight drops a session. */
const DEFAULT_RECONNECT_DELAYS_MS = [600, 1_500, 4_000];
const DEFAULT_MAX_RECONNECTS = 8;

function resampleMono(channels: Float32Array[], sourceRate: number, targetRate: number) {
  const sourceLength = channels[0]?.length ?? 0;
  if (!sourceLength) return new Float32Array();
  const mono = new Float32Array(sourceLength);
  for (let index = 0; index < sourceLength; index += 1) {
    mono[index] = channels.reduce((sum, channel) => sum + (channel[index] ?? 0), 0) / Math.max(channels.length, 1);
  }
  if (sourceRate === targetRate) return mono;
  const targetLength = Math.max(1, Math.round(sourceLength * targetRate / sourceRate));
  const result = new Float32Array(targetLength);
  const ratio = sourceRate / targetRate;
  for (let index = 0; index < targetLength; index += 1) {
    const sourceIndex = index * ratio;
    const left = Math.floor(sourceIndex);
    const right = Math.min(sourceLength - 1, left + 1);
    const amount = sourceIndex - left;
    result[index] = mono[left] * (1 - amount) + mono[right] * amount;
  }
  return result;
}

function pcm16leBase64(samples: Float32Array) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    output += alphabet[a >> 2];
    output += alphabet[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)];
    output += b === undefined ? "=" : alphabet[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)];
    output += c === undefined ? "=" : alphabet[c & 63];
  }
  return output;
}

function safeError(error: unknown) {
  return error instanceof Error ? error : new Error("Native recitation failed");
}

/**
 * Platform-independent lifecycle core. The Native adapter injects audio and
 * WebSocket implementations; tests inject deterministic fakes.
 */
export class NativeRecitationControllerCore {
  private socket: NativeSocket | null = null;
  private recorder: NativeAudioRecorder | null = null;
  private closed = false;
  private hasStarted = false;
  private recorderStarted = false;
  private paused = false;
  private targetSampleRate = 24_000;
  /** Compact codec the gateway agreed to for this socket; without one, audio goes as base64 PCM. */
  private audioCodec: RecitationAudioCodec | null = null;
  private adpcm = new AdpcmEncoder();
  private readyResolve: (() => void) | null = null;
  private readyReject: ((error: Error) => void) | null = null;
  private readyTimer: ReturnType<typeof setTimeout> | null = null;
  private commitTimer: ReturnType<typeof setInterval> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private lastGatewayMessageAt = 0;
  /** Seconds of unbroken digital silence from the current recorder. */
  private silentSeconds = 0;
  private recorderRestarts = 0;
  private restartingRecorder = false;
  private streaming = false;
  private pendingAudio: { samples: Float32Array; sampleRate: number }[] = [];
  /** Speech-band filter then automatic gain, on mono audio at the device rate. */
  private readonly condition: (samples: Float32Array, sampleRate: number) => Float32Array;
  private readonly speech = new SpeechActivity();
  private pendingAudioSeconds = 0;
  /**
   * Audio the provider had but had not turned into a final transcript yet. A dropped socket
   * takes that speech with it: the reader is then stopped on a word he did say. It goes out
   * again first on the new socket; a word decoded twice is a repeat, which costs nothing.
   */
  private unconfirmedAudio: { samples: Float32Array; sampleRate: number }[] = [];
  private unconfirmedAudioSeconds = 0;
  private stopFlight: Promise<boolean> | null = null;
  private stopping = false;
  private provider = "tilawi";
  private audioSinceCommit = false;
  private finalCommitId: string | null = null;
  private finalResolve: (() => void) | null = null;
  private finalReject: ((error: Error) => void) | null = null;
  private items = new Map<string, { text: string; final: boolean }>();
  private eventIds = new Set<string>();
  private finalizedSuccessfully = false;
  private cancelled = false;
  private credentials: { token: string; sessionId: string } | null = null;
  /** The first stream succeeded, so a later drop is a transport blip rather than a failed start. */
  private acceptReconnect = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** The connection dropped while paused: the gateway refuses a paused session, so it is opened again on resume. */
  private reconnectOnResume = false;
  /** Attempts used on the current drop. Reset when a reconnect reaches streaming again. */
  private reconnectBurst = 0;
  /** Attempts used across the whole session. */
  private reconnectsUsed = 0;
  private readonly feedback = new NativeRecitationFeedback((cue) => this.runtime.playCue?.(cue));
  /** Last expected-word list sent, so a steady place is not repeated on every partial. */
  private lastExpected = "";
  private readonly latency = new LatencyStats();

  constructor(
    private readonly matcher: NativeMatcherLike,
    private readonly callbacks: NativeRecitationCallbacks,
    private readonly runtime: NativeRecitationRuntime,
  ) {
    if (this.runtime.conditionAudio === false) {
      this.condition = (samples, sampleRate) => {
        this.speech.observe(samples, sampleRate);
        return samples;
      };
    } else {
      const filter = new SpeechFilter();
      const gain = new AutoGain();
      this.condition = (samples, sampleRate) => {
        const filtered = filter.apply(samples, sampleRate);
        // Before the gain, which raises room noise to the level of speech.
        this.speech.observe(filtered, sampleRate);
        return gain.apply(filtered, sampleRate);
      };
    }
  }

  async start(token: string, sessionId: string) {
    if (this.hasStarted) throw new Error("Create a new controller for another session");
    this.hasStarted = true;
    if (this.runtime.isWeb) throw new Error("Live recitation requires a Native device");
    if (!token || !sessionId) throw new Error("Session authorization is required");
    this.closed = false;
    this.credentials = { token, sessionId };
    this.callbacks.onState?.("connecting");

    try {
      if (!(await this.runtime.requestMicrophonePermission())) {
        throw new Error("Microphone permission was not granted");
      }
      if (this.closed) throw new Error("Recitation session was stopped");
      await this.prepareAudioOutput();
      if (this.closed) throw new Error("Recitation session was stopped");
      // Capture starts with the connection so the first words, spoken while
      // the provider is still connecting, are buffered instead of lost.
      const recording = this.startRecorder();
      void recording.catch(() => {});
      await Promise.all([this.connectSocket(), recording]);
      if (this.closed) throw new Error("Recitation session was stopped");
      this.beginStreaming();
    } catch (error) {
      if (!this.closed) this.fail(safeError(error));
      throw safeError(error);
    }
  }

  /** Opens one gateway socket and resolves when the provider is ready to take audio. */
  private connectSocket() {
    const credentials = this.credentials;
    if (!credentials) return Promise.reject(new Error("Session authorization is required"));
    this.detachLiveSocket();
    return new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        this.rejectReady(new Error("Live provider readiness timed out"));
      }, this.runtime.readyTimeoutMs ?? 15_000);
      const socket = this.runtime.createSocket(this.runtime.getWebSocketUrl());
      this.socket = socket;
      const drop = (error: Error) => {
        if (this.closed || this.socket !== socket) return;
        this.socket = null;
        this.detachSocket(socket);
        if (this.readyReject) {
          this.rejectReady(error);
          return;
        }
        this.loseConnection(error);
      };
      socket.onopen = () => {
        if (!this.closed && this.socket === socket) {
          socket.send(JSON.stringify({
            t: "auth", token: credentials.token, sessionId: credentials.sessionId, audioCodecs: RECITATION_AUDIO_CODECS,
          }));
        }
      };
      socket.onmessage = (event) => {
        if (this.socket === socket) this.handleMessage(String(event.data));
      };
      socket.onerror = () => drop(new Error("Live recitation connection failed"));
      socket.onclose = () => drop(new Error("Live recitation connection closed"));
    });
  }

  private rejectReady(error: Error) {
    const reject = this.readyReject;
    this.readyResolve = null;
    this.readyReject = null;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
    reject?.(error);
  }

  /**
   * The live socket died after streaming had started. Keep the microphone and
   * the matcher, buffer what is said meanwhile, and open the same session again.
   * A start that never became ready, or a refusal from the server, still fails closed.
   */
  private loseConnection(error: Error) {
    if (this.closed || this.stopping) {
      if (!this.closed) this.fail(error);
      return;
    }
    // onerror and onclose of one socket, or a drop while the next socket is dialing.
    if (this.reconnectTimer || this.readyReject) return;
    // While paused nothing is retried, so resuming starts with a full set of attempts.
    if (this.paused) this.reconnectBurst = 0;
    const delays = this.runtime.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS;
    const maxReconnects = this.runtime.maxReconnects ?? DEFAULT_MAX_RECONNECTS;
    if (!this.acceptReconnect || this.reconnectsUsed >= maxReconnects || this.reconnectBurst >= delays.length) {
      this.fail(error);
      return;
    }
    this.streaming = false;
    this.clearStreamTimers();
    this.detachLiveSocket();
    // Speech the dropped socket had not decoded yet goes out first on the next one.
    const waiting = this.pendingAudio;
    this.pendingAudio = [];
    this.pendingAudioSeconds = 0;
    for (const chunk of [...this.unconfirmedAudio, ...waiting]) this.bufferAudio(chunk.samples, chunk.sampleRate);
    this.unconfirmedAudio = [];
    this.unconfirmedAudioSeconds = 0;
    // The next provider never finalizes the dropped one's open items; left here they would
    // keep confirmAudio from ever clearing the audio to send again.
    for (const [id, item] of this.items) if (!item.final) this.items.delete(id);
    if (this.paused) {
      this.reconnectOnResume = true;
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    this.reconnectOnResume = false;
    const delays = this.runtime.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS;
    const delay = delays[this.reconnectBurst] ?? delays[delays.length - 1] ?? 0;
    this.reconnectBurst += 1;
    this.reconnectsUsed += 1;
    this.callbacks.onState?.("reconnecting", "انقطع الاتصال — جارٍ إعادة المحاولة…");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectSocket()
        .then(() => {
          if (this.closed || this.stopping) {
            this.detachLiveSocket();
            return;
          }
          this.reconnectBurst = 0;
          this.beginStreaming();
        })
        .catch((cause) => {
          if (!this.closed && !this.stopping) this.loseConnection(safeError(cause));
        });
    }, delay);
  }

  /**
   * Tells Tilawi which words come next, so a near miss stays the expected word.
   * Recovery, and a search that has not found a place, send nothing and stay open.
   */
  /** After a hint moved the place being followed: tell Tilawi the new next words at once. */
  refreshExpected() {
    this.publishExpected();
  }

  private publishExpected(mode?: "tracking" | "recovery") {
    const words = mode === "recovery" ? [] : this.matcher.expectedWords?.(12);
    if (!words) return;
    const key = words.join("\n");
    if (key === this.lastExpected) return;
    if (this.socket?.readyState !== SOCKET_OPEN) return;
    this.lastExpected = key;
    this.socket.send(JSON.stringify({ t: "expect", words }));
  }

  private handleMessage(raw: string) {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    this.lastGatewayMessageAt = Date.now();
    if (message.t === "authenticated" || message.t === "pong") return;
    if (message.t === "ready") {
      if (!this.readyResolve || this.closed) return;
      if (this.readyTimer) clearTimeout(this.readyTimer);
      this.readyTimer = null;
      if (typeof message.provider === "string") this.provider = message.provider;
      const rate = message.audioSampleRateHz;
      if (typeof rate === "number" && Number.isFinite(rate) && rate >= 8_000 && rate <= 48_000) {
        this.targetSampleRate = rate;
      }
      // Agreed per socket: a gateway that names no codec takes base64 PCM.
      this.audioCodec = isRecitationAudioCodec(message.audioCodec) ? message.audioCodec : null;
      this.adpcm = new AdpcmEncoder();
      this.readyResolve?.();
      this.readyResolve = null;
      this.readyReject = null;
      this.lastExpected = "";
      this.publishExpected();
      return;
    }
    if (message.t === "transcript") {
      if (typeof message.text !== "string") return;
      const isFinal = message.isFinal === true;
      const itemId = typeof message.itemId === "string" ? message.itemId : "native";
      const eventId = typeof message.eventId === "string" ? message.eventId : null;
      if (eventId && this.eventIds.has(eventId)) return;
      if (eventId) {
        this.eventIds.add(eventId);
        if (this.eventIds.size > 4096) this.eventIds.delete(this.eventIds.values().next().value!);
      }
      const previous = this.items.get(itemId);
      if (previous?.final) return; // Late delta or replayed final cannot commit twice.
      const text = !isFinal && message.textIsDelta === true
        ? (previous?.text ?? "") + message.text : message.text;
      if (text.length > 32_000) { this.fail(new Error("Transcript item too large")); return; }
      if (!isFinal && previous?.text === text) return;
      this.items.set(itemId, { text, final: isFinal });
      // Retain a bounded finalized-item replay history; never evict open items.
      if (this.items.size > 512) {
        const completed = [...this.items].find(([, item]) => item.final);
        if (completed) this.items.delete(completed[0]);
        else { this.fail(new Error("Too many pending transcript items")); return; }
      }
      const shares = (values: unknown) => (Array.isArray(values)
        && values.every((value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1)
        ? values as number[]
        : undefined);
      const wordConfidences = shares(message.wordConfidences);
      const wordParts = shares(message.wordParts);
      if (isFinal) this.confirmAudio();
      const match = this.matcher.feed(text, itemId, isFinal, wordConfidences, wordParts && { wordParts });
      this.latency.matched(match.readingWords, message.endMs);
      this.callbacks.onMatch?.(match);
      this.publishExpected(match.diagnostics.mode);
      return;
    }
    if (message.t === "finalized" && this.stopping && message.commitId === this.finalCommitId) {
      this.finalResolve?.();
      return;
    }
    if (message.t === "error") {
      const code = typeof message.code === "string" ? message.code : "";
      const retryable = RETRYABLE_GATEWAY_ERRORS.has(code);
      const error = new Error(typeof message.message === "string" && message.message
        ? message.message
        : "Live transcription provider failed");
      // A refusal (auth, replaced session, disabled feature) must not be retried.
      if (!retryable) this.acceptReconnect = false;
      if (this.readyReject) {
        this.rejectReady(error);
        this.detachLiveSocket();
        return;
      }
      if (retryable) this.loseConnection(error);
      else this.fail(error);
    }
  }

  /** Bounded: a cue output that fails or hangs must not hold up the session. */
  private async prepareAudioOutput() {
    if (!this.runtime.prepareAudio) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve(this.runtime.prepareAudio()).then(() => {}, () => {}),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, 500); }),
      ]);
    } catch { /* Cues are optional. */ }
    finally { clearTimeout(timer); }
  }

  /**
   * A live microphone always carries some noise; exact zeros mean the system has stopped feeding
   * this recorder (another capture or audio output took the input). The reader would otherwise
   * recite into silence with the screen stuck, so the recorder is started again.
   */
  private watchForDeadMicrophone(recorder: NativeAudioRecorder, channels: Float32Array[], sampleRate: number) {
    if (this.recorder !== recorder || !this.streaming || this.paused || this.restartingRecorder) return;
    const silent = channels.every((channel) => {
      for (let index = 0; index < channel.length; index += 1) if (channel[index] !== 0) return false;
      return true;
    });
    if (!silent) {
      this.silentSeconds = 0;
      return;
    }
    this.silentSeconds += (channels[0]?.length ?? 0) / (sampleRate || 24_000);
    if (this.silentSeconds + 1e-6 < (this.runtime.deadMicrophoneSeconds ?? 1) || this.recorderRestarts >= MAX_RECORDER_RESTARTS) return;
    void this.restartRecorder();
  }

  private async restartRecorder() {
    this.restartingRecorder = true;
    this.recorderRestarts += 1;
    this.silentSeconds = 0;
    try {
      this.stopRecorder();
      if (this.closed || this.stopping) return;
      await this.startRecorder();
      // The session began ending while the new recorder started.
      if (this.stopping) this.stopRecorder();
    } catch (error) {
      if (!this.closed) this.fail(safeError(error));
    } finally {
      this.restartingRecorder = false;
    }
  }

  private async startRecorder() {
    if (this.closed) throw new Error("Recitation session was stopped");
    const recorder = this.runtime.createRecorder();
    this.recorder = recorder;
    const callbackResult = recorder.onAudioReady(
      { sampleRate: RECORDER_SAMPLE_RATE_HZ, bufferLength: RECORDER_BUFFER_SAMPLES, channelCount: 1 },
      ({ buffer }) => {
        if (this.closed) return;
        const channels = Array.from(
          { length: buffer.numberOfChannels },
          (_, channel) => buffer.getChannelData(channel),
        );
        this.watchForDeadMicrophone(recorder, channels, buffer.sampleRate);
        // Mixing to mono copies the samples out of the reused native buffer.
        const mono = this.condition(resampleMono(channels, buffer.sampleRate, buffer.sampleRate), buffer.sampleRate);
        if (!this.streaming) {
          this.bufferAudio(mono, buffer.sampleRate);
          return;
        }
        this.keepUnconfirmed(mono, buffer.sampleRate);
        this.sendAudio(resampleMono([mono], buffer.sampleRate, this.targetSampleRate));
      },
    );
    if (callbackResult.status === "error") throw new Error(callbackResult.message ?? "Audio recorder setup failed");
    const startResult = await recorder.start();
    if (startResult.status === "error") throw new Error(startResult.message ?? "Audio recorder failed to start");
    if (this.closed) {
      this.cleanupRecorderInstance(recorder);
      throw new Error("Recitation session was stopped");
    }
    this.recorderStarted = true;
  }

  private bufferAudio(samples: Float32Array, sampleRate: number) {
    if (!samples.length) return;
    this.pendingAudio.push({ samples, sampleRate });
    this.pendingAudioSeconds += samples.length / sampleRate;
    while (this.pendingAudioSeconds > MAX_PENDING_AUDIO_SECONDS && this.pendingAudio.length > 1) {
      const dropped = this.pendingAudio.shift()!;
      this.pendingAudioSeconds -= dropped.samples.length / dropped.sampleRate;
    }
  }

  private keepUnconfirmed(samples: Float32Array, sampleRate: number) {
    if (!samples.length) return;
    this.unconfirmedAudio.push({ samples, sampleRate });
    this.unconfirmedAudioSeconds += samples.length / sampleRate;
    while (this.unconfirmedAudioSeconds > MAX_UNCONFIRMED_AUDIO_SECONDS && this.unconfirmedAudio.length > 1) {
      const dropped = this.unconfirmedAudio.shift()!;
      this.unconfirmedAudioSeconds -= dropped.samples.length / dropped.sampleRate;
    }
  }

  /** Everything said so far is in a final transcript: nothing left to send again. */
  private confirmAudio() {
    for (const item of this.items.values()) if (!item.final) return;
    this.unconfirmedAudio = [];
    this.unconfirmedAudioSeconds = 0;
  }

  private sendAudio(samples: Float32Array) {
    if (!samples.length || !this.socket || this.socket.readyState !== SOCKET_OPEN) return;
    this.audioSinceCommit = true;
    try {
      if (this.audioCodec) {
        // A binary frame of four or eight bits a sample, against 21 for base64 PCM.
        const frame = this.audioCodec === "adpcm" ? this.adpcm.encode(samples) : encodeMulaw(samples);
        this.socket.send(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer);
        this.latency.sent(samples.length / this.targetSampleRate);
        return;
      }
      this.socket.send(JSON.stringify({
        t: "audio",
        audio: pcm16leBase64(samples),
        timing: { audioChunkCreatedAt: Date.now(), audioChunkSentAt: Date.now() },
      }));
      this.latency.sent(samples.length / this.targetSampleRate);
    } catch (error) { this.loseConnection(safeError(error)); }
  }

  /** Provider ready and microphone running: flush buffered audio, then stream live. */
  private beginStreaming() {
    this.acceptReconnect = true;
    this.latency.connected();
    const pending = this.pendingAudio;
    this.pendingAudio = [];
    this.pendingAudioSeconds = 0;
    for (const chunk of pending) {
      // A send failure schedules a reconnect; don't keep streaming on the dead socket.
      if (this.closed || this.reconnectTimer) return;
      this.keepUnconfirmed(chunk.samples, chunk.sampleRate);
      this.sendAudio(resampleMono([chunk.samples], chunk.sampleRate, this.targetSampleRate));
    }
    if (this.closed || this.reconnectTimer) return;
    this.streaming = true;
    this.lastGatewayMessageAt = Date.now();
    // Keepalive also runs while paused, so a thinking pause never idles out.
    this.keepaliveTimer = setInterval(() => {
      if (this.closed) return;
      const silenceMs = this.runtime.gatewaySilenceTimeoutMs ?? RECITATION_GATEWAY_SILENCE_TIMEOUT_MS;
      if (Date.now() - this.lastGatewayMessageAt > silenceMs) {
        this.loseConnection(new Error("Live recitation connection stopped responding"));
        return;
      }
      try {
        this.socket?.send(JSON.stringify({ t: "ping" }));
      } catch (error) { this.loseConnection(safeError(error)); }
    }, this.runtime.keepaliveIntervalMs ?? RECITATION_KEEPALIVE_INTERVAL_MS);
    // Bound uninterrupted provider buffers without creating an automatic retry.
    const atPauses = PAUSE_COMMIT_PROVIDERS.has(this.provider);
    this.commitTimer = setInterval(() => {
      if (this.closed || this.stopping || this.paused || !this.audioSinceCommit) return;
      if (atPauses && !this.speech.takePause(PAUSE_COMMIT_SECONDS)) return;
      try {
        this.socket?.send(JSON.stringify({ t: "commit" }));
        this.audioSinceCommit = false;
      } catch (error) { this.loseConnection(safeError(error)); }
    }, atPauses ? PAUSE_CHECK_INTERVAL_MS : 5_000);
    this.callbacks.onState?.(this.paused ? "paused" : "recording");
    this.feedback.ready();
  }

  /** Whether the session can be paused or resumed: connected, or between two connections of it. */
  private canPause() {
    return !this.closed && !this.stopping && !!this.recorder
      && (this.acceptReconnect || this.socket?.readyState === SOCKET_OPEN);
  }

  /** Also works while reconnecting, which then waits for resume(). */
  pause() {
    if (!this.canPause() || !this.recorder) return false;
    if (this.paused) return true;
    try {
      this.recorder.pause();
      this.paused = true;
    } catch (error) {
      this.fail(safeError(error));
      return false;
    }
    this.callbacks.onState?.("paused");
    if (this.streaming && this.socket?.readyState === SOCKET_OPEN) {
      try {
        this.socket.send(JSON.stringify({ t: "commit" }));
        this.audioSinceCommit = false;
      } catch (error) { this.loseConnection(safeError(error)); }
    } else if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.reconnectBurst = 0;
      this.reconnectOnResume = true;
    } else if (this.acceptReconnect) {
      // A connection still being opened is given up; its rejection leads to loseConnection().
      this.detachLiveSocket();
    }
    return !this.closed;
  }

  resume() {
    if (!this.canPause() || !this.recorder) return false;
    if (!this.paused) return true;
    try {
      this.recorder.resume();
      this.paused = false;
      if (this.reconnectOnResume) this.scheduleReconnect();
      else this.callbacks.onState?.(this.streaming ? "recording" : "reconnecting");
      return true;
    } catch (error) {
      this.fail(safeError(error));
      return false;
    }
  }

  stop(): Promise<boolean> {
    if (this.stopFlight) return this.stopFlight;
    this.stopping = true;
    this.stopFlight = this.finalize();
    return this.stopFlight;
  }

  private async finalize(): Promise<boolean> {
    const socket = this.socket;
    if (this.closed || !this.recorderStarted || !this.streaming || socket?.readyState !== SOCKET_OPEN) {
      this.abort();
      return false;
    }
    if (this.commitTimer) clearInterval(this.commitTimer);
    this.commitTimer = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // AudioRecorder.stop is asynchronous on real Native. Keep the callback
      // alive until it finishes so queued final PCM precedes the final commit.
      const recorder = this.recorder;
      const result = await recorder?.stop();
      if (result && typeof result === "object" && "status" in result && result.status === "error") {
        throw new Error("Audio recorder could not flush");
      }
      recorder?.clearOnAudioReady();
      this.recorder = null;
      this.recorderStarted = false;
      if (this.closed || socket.readyState !== SOCKET_OPEN) throw new Error("Transport closed before finalization");
      // Unchanged providers without a drain acknowledgement fail closed here.
      if (!providerAcknowledgesFinalization(this.provider)) {
        throw new Error("Provider finalization acknowledgement unavailable");
      }
      this.finalCommitId = `native-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const drained = new Promise<void>((resolve, reject) => {
        this.finalResolve = resolve;
        this.finalReject = reject;
        timer = setTimeout(() => reject(new Error("Final audio acknowledgement timed out")),
          this.runtime.finalTimeoutMs ?? providerFinalizationTimeoutMs(this.provider));
      });
      // A synchronous send failure must not leave an unobserved rejected waiter.
      void drained.catch(() => {});
      socket.send(JSON.stringify({ t: "commit", final: true, commitId: this.finalCommitId }));
      await drained;
      clearTimeout(timer);
      if (this.closed) throw new Error("Finalization cancelled");
      this.closed = true;
      if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
      const disconnected = new Promise<void>((resolve, reject) => {
        // The final audio is already acknowledged, so an error while closing
        // loses nothing; Android reports the server's close this way at times.
        socket.onclose = () => resolve();
        socket.onerror = () => resolve();
        timer = setTimeout(() => reject(new Error("Transport close timed out")), 3_000);
      });
      void disconnected.catch(() => {});
      socket.send(JSON.stringify({ t: "client_stats", stats: this.latency.summary() }));
      socket.send(JSON.stringify({ t: "close" }));
      socket.close();
      await disconnected;
      this.detachSocket(socket);
      this.socket = null;
      this.items.clear();
      this.eventIds.clear();
      this.finalizedSuccessfully = true;
      this.callbacks.onState?.("stopped");
      return true;
    } catch (error) {
      if (!this.cancelled) {
        this.closed = false; // Failure during the close handshake also needs cleanup.
        this.fail(safeError(error));
      }
      return false;
    } finally {
      clearTimeout(timer);
      this.finalResolve = null;
      this.finalReject = null;
      this.finalCommitId = null;
    }
  }

  /** The page has been redrawn with the last match given to onMatch. */
  noteMatchDrawn() { this.latency.drawn(); }

  setSoundsEnabled(enabled: boolean) { this.feedback.enabled = enabled; }

  observeWordState(key: string, state: string, authoritativeEvidence = false) {
    this.feedback.observeWordState(key, state, authoritativeEvidence);
  }

  /** Called only after both drained transport and successful server persistence. */
  async completeSuccessfully() {
    if (this.finalizedSuccessfully) await this.feedback.complete(true);
    this.runtime.disposeAudio?.();
  }

  releaseFeedbackAudio() {
    this.runtime.disposeAudio?.();
  }

  async dispose() {
    const wasOpen = !this.closed;
    this.cancelled = true;
    this.finalizedSuccessfully = false;
    this.finalReject?.(new Error("Finalization cancelled"));
    this.feedback.complete(false);
    this.abort();
    this.runtime.disposeAudio?.();
    if (wasOpen) this.callbacks.onState?.("stopped");
  }

  private abort() {
    this.hasStarted = true;
    this.closed = true;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    if (this.commitTimer) clearInterval(this.commitTimer);
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.readyTimer = null;
    this.commitTimer = null;
    this.keepaliveTimer = null;
    this.reconnectTimer = null;
    this.streaming = false;
    this.pendingAudio = [];
    this.pendingAudioSeconds = 0;
    this.readyReject?.(new Error("Recitation session stopped"));
    this.readyResolve = null;
    this.readyReject = null;
    this.stopRecorder();
    const socket = this.socket;
    this.socket = null;
    this.detachSocket(socket);
    try { socket?.close(); } catch { /* Already disconnected. */ }
    this.items.clear();
    this.eventIds.clear();
  }

  private stopRecorder() {
    const recorder = this.recorder;
    if (!recorder) return;
    try {
      recorder.clearOnAudioReady();
    } catch {
      // Keep trying to stop capture even if callback cleanup fails.
    }
    this.cleanupRecorderInstance(recorder);
  }

  private cleanupRecorderInstance(recorder: NativeAudioRecorder) {
    try {
      if (this.recorderStarted || recorder.isRecording()) Promise.resolve(recorder.stop()).catch(() => {});
    } catch {
      // Cleanup remains best-effort after the session is closed.
    }
    if (this.recorder === recorder) {
      this.recorderStarted = false;
      this.recorder = null;
    }
    this.paused = false;
  }

  private clearStreamTimers() {
    if (this.commitTimer) clearInterval(this.commitTimer);
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.commitTimer = null;
    this.keepaliveTimer = null;
  }

  /** Drops the current gateway socket without stopping the microphone. */
  private detachLiveSocket() {
    const socket = this.socket;
    this.socket = null;
    this.detachSocket(socket);
    try { socket?.close(); } catch { /* Already disconnected. */ }
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
    const reject = this.readyReject;
    this.readyResolve = null;
    this.readyReject = null;
    reject?.(new Error("Recitation connection replaced"));
  }

  private detachSocket(socket: NativeSocket | null) {
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
  }

  private fail(error: Error) {
    if (this.closed) return;
    this.finalReject?.(error);
    this.readyReject?.(error);
    this.readyResolve = null;
    this.readyReject = null;
    this.feedback.complete(false);
    this.abort();
    this.runtime.disposeAudio?.();
    this.callbacks.onState?.("error", "تعذر متابعة جلسة التسميع الحي.");
  }
}
