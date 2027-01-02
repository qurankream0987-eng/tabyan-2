import { randomUUID } from "node:crypto";
import { logger } from "../../lib/logger";
import type { SpeechRecognitionProvider, SpeechRecognitionProviderEvents } from "../types";
import { pcm16ToModelInput } from "../tilawi/pcm";
import { Agreement, type AgreedWord, type SecondListener } from "./agreement";
import { SAMPLE_RATE_HZ } from "./fbank";
import { PhonemeReader, type ReadWord } from "./phonemeReader";
import { sharedZipformerModel, type PhonemeRecognizer, type PhonemeStream } from "./zipformerModel";

/** Sample rate the gateway announces to clients for this provider: the model's own rate. */
export const ZIPFORMER_INPUT_SAMPLE_RATE_HZ = SAMPLE_RATE_HZ;

/** Silence that carries the last sounds through the model's look-ahead when the session ends. */
const TAIL_SECONDS = 1.1;

/**
 * Live recitation on Quran-Lab's streaming zipformer: audio in, phonemes out, and the
 * PhonemeReader turns them into the mushaf's words. Speaks the same contract as Tilawi: settled
 * words are sent once as a final item, the words being said as that item's partial. Between two
 * chunks a look at the audio so far keeps the partial up to the sound being said; only whole
 * chunks settle, so what counts as read or as a mistake never rests on a look.
 */
export class ZipformerStreamingProvider implements SpeechRecognitionProvider {
  readonly name = "zipformer" as const;
  private stream: PhonemeStream | null = null;
  private reader: PhonemeReader | null = null;
  private second: SecondListener | null = null;
  private agreement: Agreement | null = null;
  private connecting = false;
  private closed = false;
  private failed = false;

  private queue: Float32Array[] = [];
  private working = false;
  private flushRequested = false;
  private finalCommit: { id?: string } | null = null;
  private finalized = false;

  private readonly itemPrefix = `zipformer-${randomUUID()}`;
  private itemSequence = 0;
  private pendingText = "";

  private decodes = 0;
  private peeks = 0;
  private units = 0;
  private audioSamples = 0;
  private workMs = 0;
  private zipformerPushMs = 0;
  private zipformerPeekMs = 0;
  private secondListenerWaitMs = 0;
  private readMsMax = 0;
  private doubts = 0;
  private pushedSamples = 0;

  constructor(
    private readonly events: SpeechRecognitionProviderEvents,
    private readonly loadModel: () => Promise<PhonemeRecognizer> = sharedZipformerModel,
    private readonly inputSampleRateHz: number = ZIPFORMER_INPUT_SAMPLE_RATE_HZ,
    /** Without one, the first recognizer decides alone. */
    private readonly loadSecond: (() => Promise<SecondListener>) | null = null,
  ) {}

  connect() {
    if (this.stream || this.closed || this.connecting) return;
    this.connecting = true;
    const second = this.loadSecond?.().catch((error: unknown) => {
      logger.warn({ err: error }, "Second listener unavailable; the first one goes on alone");
      return null;
    }) ?? null;
    Promise.all([this.loadModel(), second]).then(([model, listener]) => {
      if (this.closed) { listener?.close(); return; }
      if (listener) {
        this.second = listener;
        this.agreement = new Agreement(model.quran.texts, model.quran.mushafWords, listener);
      }
      this.stream = model.createStream();
      this.reader = new PhonemeReader(model.quran);
      this.events.onConnectionPhase?.("SESSION_CONFIGURED");
      this.events.onReady();
    }).catch((error: unknown) => {
      if (this.closed) return;
      this.closed = true;
      this.events.onError(error instanceof Error ? error.message : "Zipformer model failed to load");
      this.events.onClose(1011, "Zipformer model unavailable");
    });
  }

  noteExpected(words: readonly string[]) {
    this.reader?.expect(words.slice(0, 12).filter((word) => typeof word === "string" && word.length <= 40));
  }

  appendAudio(base64Audio: string) {
    if (!this.isOpen() || this.finalCommit) return;
    this.appendAudioPcm16(Buffer.from(base64Audio, "base64"));
  }

  appendAudioPcm16(pcm: Buffer) {
    if (!this.isOpen() || this.finalCommit) return;
    // Every message starts on a sample, so a stray last byte is dropped.
    const chunk = pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm;
    if (!chunk.length) return;
    this.events.onAudioForwarded?.(chunk.length);
    const samples = pcm16ToModelInput(chunk, this.inputSampleRateHz);
    this.audioSamples += samples.length;
    this.queue.push(samples);
    void this.work();
  }

  /** A pause needs nothing: finished words settle by themselves. A final commit reads to the end. */
  commit(finalize = false, commitId?: string) {
    if (!this.isOpen() || this.finalCommit) return;
    if (finalize) {
      this.finalCommit = { id: commitId };
      this.queue.push(new Float32Array(Math.round(TAIL_SECONDS * SAMPLE_RATE_HZ)));
    } else this.flushRequested = true;
    void this.work();
  }

  close() {
    this.closed = true;
    this.queue = [];
    this.second?.close();
  }

  isOpen() {
    return !!this.stream && !this.closed && !this.failed;
  }

  stats() {
    const audioSeconds = this.audioSamples / SAMPLE_RATE_HZ;
    const perSec = (ms: number) => (audioSeconds ? Math.round(ms / audioSeconds) : 0);
    return {
      decodes: this.decodes,
      peeks: this.peeks,
      phonemes: this.units,
      audioSeconds: Math.round(audioSeconds * 10) / 10,
      workMsPerAudioSecond: perSec(this.workMs),
      zipformerPushMsPerSec: perSec(this.zipformerPushMs),
      zipformerPeekMsPerSec: perSec(this.zipformerPeekMs),
      secondListenerWaitMsPerSec: perSec(this.secondListenerWaitMs),
      readMsMax: Math.round(this.readMsMax),
      ...(this.second ? { doubts: this.doubts } : {}),
    };
  }

  /** One pass at a time over whatever audio is waiting. */
  private async work() {
    const { stream, reader } = this;
    if (this.working || !stream || !reader || this.finalized) return;
    this.working = true;
    try {
      while (this.isOpen() && (this.queue.length || this.flushRequested)) {
        const waiting = this.queue;
        this.queue = [];
        const flushed = this.flushRequested;
        this.flushRequested = false;
        const startedAt = performance.now();
        const heardBefore = stream.heardSeconds;
        const units = [];
        const pushAt = performance.now();
        for (const samples of waiting) {
          this.second?.push(samples);
          this.pushedSamples += samples.length;
          units.push(...await stream.push(samples));
        }
        this.zipformerPushMs += performance.now() - pushAt;
        if (!this.isOpen()) return;
        const ending = this.finalCommit !== null && !this.queue.length;
        if (stream.heardSeconds > heardBefore || ending) {
          this.decodes += 1;
          this.units += units.length;
          this.events.onAudioAccepted?.("local_transcription_result");
          this.events.onProviderEvent();
          const readAt = performance.now();
          const { settled, pending } = reader.read(units, stream.heardSeconds, ending ? "all" : "agreed");
          this.readMsMax = Math.max(this.readMsMax, performance.now() - readAt);
          await this.agree(settled, pending, ending);
        } else if (this.agreement?.undecided) await this.agree([], null, false);
        if (!this.isOpen()) return;
        // Audio already waiting makes this look out of date.
        const peekAt = performance.now();
        const ahead = ending || this.queue.length ? null : await stream.peek();
        if (!this.isOpen()) return;
        if (ahead) {
          this.peeks += 1;
          this.emit([], reader.peek(ahead));
          this.zipformerPeekMs += performance.now() - peekAt;
        }
        this.workMs += performance.now() - startedAt;
        if (flushed || ending) this.events.onCommitAccepted?.("local_transcription_result");
        if (ending) {
          this.finalized = true;
          this.events.onFinalized?.(this.finalCommit?.id);
          return;
        }
      }
    } catch (error) {
      if (this.closed || this.failed) return;
      this.failed = true;
      this.events.onError(error instanceof Error ? error.message : "Zipformer transcription failed");
    } finally {
      this.working = false;
    }
  }

  /** Settled words go out once both recognizers were asked; `pending` null: nothing new is being said. */
  private async agree(settled: ReadWord[], pending: ReadWord[] | null, ending: boolean) {
    const { agreement, second } = this;
    if (!agreement || !second) { this.emit(settled, pending ?? []); return; }
    const now = this.pushedSamples / SAMPLE_RATE_HZ;
    agreement.add(settled, now);
    if (agreement.undecided) {
      const waitAt = performance.now();
      await second.caughtUp();
      this.secondListenerWaitMs += performance.now() - waitAt;
    }
    if (!this.isOpen()) return;
    const agreed = agreement.take(now, ending);
    this.doubts += agreed.filter((word) => word.doubt).length;
    if (pending || agreed.length) this.emit(agreed, pending ?? []);
  }

  private emit(settled: AgreedWord[], said: ReadWord[]) {
    const pending = this.agreement?.shown ?? said;
    if (settled.length) {
      this.send(settled, true);
      this.itemSequence += 1;
      this.pendingText = "";
    }
    const text = pending.map((word) => word.text).join(" ");
    if (text === this.pendingText) return;
    this.send(pending, false);
    this.pendingText = text;
  }

  private send(words: AgreedWord[], isFinal: boolean) {
    const last = words[words.length - 1];
    this.events.onTranscript({
      text: words.map((word) => word.text).join(" "),
      isFinal,
      itemId: `${this.itemPrefix}-${this.itemSequence}`,
      textIsDelta: false,
      startMs: words.length ? Math.round(words[0].startSeconds * 1000) : undefined,
      endMs: last ? Math.round(last.endSeconds * 1000) : undefined,
      confidence: words.length ? Math.min(...words.map((word) => word.confidence)) : undefined,
      wordConfidences: words.map((word) => Math.round(word.confidence * 1000) / 1000),
      ...(isFinal && words.some((word) => word.part !== undefined) ? { wordParts: words.map((word) => word.part ?? 1) } : {}),
      ...(isFinal && words.some((word) => word.doubt) ? { wordDoubts: words.map((word) => (word.doubt ? 1 : 0)) } : {}),
      ...(isFinal && words.some((word) => word.leap) ? { wordLeaps: words.map((word) => (word.leap ? 1 : 0)) } : {}),
      confirmationEligible: isFinal,
    });
  }
}
