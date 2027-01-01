import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpeechRecognitionProviderEvents } from "../types";
import { PooledZipformerProvider, RecognitionPool, type FromWorker, type RecognitionThread, type ToWorker } from "./recognitionPool";

class FakeThread implements RecognitionThread {
  sent: ToWorker[] = [];
  stopped = false;
  private listeners: Record<string, (value: never) => void> = {};
  postMessage(message: ToWorker) { this.sent.push(message); }
  on(event: string, listener: (value: never) => void) { this.listeners[event] = listener; }
  say(event: string, value: unknown) { this.listeners[event]?.(value as never); }
  async terminate() { this.stopped = true; this.say("exit", 1); }
  unref() {}
  get opened() { return this.sent.filter((message) => message.type === "open").length; }
}

function pool(max: number, idleMs = 60_000) {
  const threads: FakeThread[] = [];
  const made = new RecognitionPool(() => { threads.push(new FakeThread()); return threads[threads.length - 1]; }, max, idleMs);
  const reader = () => {
    const heard: string[] = [];
    const events = new Proxy({}, { get: (_, name: string) => (...args: unknown[]) => { heard.push([name, ...args].join(" ")); } }) as SpeechRecognitionProviderEvents;
    const provider = new PooledZipformerProvider(events, made);
    provider.connect();
    return { provider, heard };
  };
  const tell = (thread: FakeThread, id: number, name: string, ...args: unknown[]) => thread.say("message", { id, name, args, stats: { decodes: 1 } } as FromWorker);
  return { made, threads, reader, tell };
}

test("each reader gets a thread of his own, and the next one is loaded ahead", () => {
  const { made, threads, reader } = pool(3);
  made.warm();
  assert.equal(threads.length, 1);
  reader();
  assert.equal(threads.length, 2);
  reader();
  reader();
  assert.equal(threads.length, 3);
  reader();
  assert.deepEqual(threads.map((thread) => thread.opened), [2, 1, 1]);
});

test("a reader does not wait for a thread that is still loading", () => {
  const { made, threads, reader } = pool(3);
  made.warm();
  threads[0].say("message", { warm: true });
  reader();
  reader();
  assert.deepEqual(threads.map((thread) => thread.opened), [2, 0]);
  threads[1].say("message", { warm: true });
  reader();
  assert.deepEqual(threads.map((thread) => thread.opened), [2, 1, 0]);
});

test("audio goes only to an open session, and its words come back to that reader alone", () => {
  const { threads, reader, tell } = pool(1);
  const a = reader();
  const b = reader();
  a.provider.appendAudioPcm16(Buffer.from([1, 2]));
  assert.equal(threads[0].sent.some((message) => message.type === "audio"), false);
  tell(threads[0], 1, "onReady");
  assert.deepEqual([a.provider.isOpen(), b.provider.isOpen()], [true, false]);
  a.provider.appendAudioPcm16(Buffer.from([1, 2, 3, 4]).subarray(2));
  assert.deepEqual(threads[0].sent.at(-1), { type: "audio", id: 1, pcm: new Uint8Array([3, 4]) });
  tell(threads[0], 1, "onFinalized", "end");
  assert.deepEqual(a.heard, ["onReady ", "onAudioForwarded 2", "onFinalized end"].map((text) => text.trim()));
  assert.deepEqual(b.heard, []);
  assert.deepEqual(a.provider.stats(), { decodes: 1 });
});

test("a closed session hears nothing more", () => {
  const { threads, reader, tell } = pool(1);
  const { provider, heard } = reader();
  tell(threads[0], 1, "onReady");
  provider.close();
  provider.close();
  tell(threads[0], 1, "onError", "late");
  assert.deepEqual(heard, ["onReady"]);
  assert.equal(threads[0].sent.filter((message) => message.type === "close").length, 1);
});

test("a thread that fails ends its own readers only, and the next reader gets a new one", () => {
  const { threads, reader } = pool(2);
  const a = reader();
  const b = reader();
  threads[0].say("error", new Error("crash"));
  threads[0].say("exit", 1);
  assert.deepEqual(a.heard, ["onError Recognition thread stopped", "onClose 1011 Zipformer model unavailable"]);
  assert.deepEqual(b.heard, []);
  reader();
  assert.equal(threads.length, 3);
});

test("threads too many stop after a quiet while, never one in use", async () => {
  const { made, threads, reader } = pool(3, 20);
  const a = reader();
  const b = reader();
  assert.equal(made.threads, 3);
  b.provider.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(made.threads, 2);
  assert.equal(threads[0].stopped, false);
  a.provider.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(made.threads, 1);
});
