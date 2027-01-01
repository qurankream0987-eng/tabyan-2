import assert from "node:assert/strict";
import { test } from "node:test";
import type { SpeechRecognitionProviderEvents } from "../types";
import { PooledZipformerProvider, RecognitionPool, type FromWorker, type RecognitionProcess, type ToWorker } from "./recognitionPool";

class FakeProcess implements RecognitionProcess {
  sent: ToWorker[] = [];
  stopped = false;
  private listeners: Record<string, (value: never) => void> = {};
  send(message: ToWorker) { this.sent.push(message); }
  on(event: string, listener: (value: never) => void) { this.listeners[event] = listener; }
  say(event: string, value: unknown) { this.listeners[event]?.(value as never); }
  stop() { this.stopped = true; this.say("exit", 1); }
  get opened() { return this.sent.filter((message) => message.type === "open").length; }
}

function pool(max: number, idleMs = 60_000) {
  const processes: FakeProcess[] = [];
  const made = new RecognitionPool(() => { processes.push(new FakeProcess()); return processes[processes.length - 1]; }, max, idleMs);
  const reader = () => {
    const heard: string[] = [];
    const events = new Proxy({}, { get: (_, name: string) => (...args: unknown[]) => { heard.push([name, ...args].join(" ")); } }) as SpeechRecognitionProviderEvents;
    const provider = new PooledZipformerProvider(events, made);
    provider.connect();
    return { provider, heard };
  };
  const tell = (process: FakeProcess, id: number, name: string, ...args: unknown[]) => process.say("message", { id, name, args, stats: { decodes: 1 } } as FromWorker);
  return { made, processes, reader, tell };
}

test("each reader gets a process of his own while there are any, and two are loaded ahead", () => {
  const { made, processes, reader } = pool(4);
  made.warm();
  assert.equal(processes.length, 2);
  reader();
  assert.equal(processes.length, 3);
  reader();
  reader();
  assert.equal(processes.length, 4);
  reader();
  reader();
  assert.deepEqual(processes.map((process) => process.opened), [2, 1, 1, 1]);
});

test("a loaded process is taken before one still loading, and a free one before sharing", () => {
  const { made, processes, reader } = pool(3);
  made.warm();
  processes[1].say("message", { warm: true });
  reader();
  reader();
  assert.deepEqual(processes.map((process) => process.opened), [1, 1, 0]);
});

test("audio goes only to an open session, and its words come back to that reader alone", () => {
  const { processes, reader, tell } = pool(1);
  const a = reader();
  const b = reader();
  a.provider.appendAudioPcm16(Buffer.from([1, 2]));
  assert.equal(processes[0].sent.some((message) => message.type === "audio"), false);
  tell(processes[0], 1, "onReady");
  assert.deepEqual([a.provider.isOpen(), b.provider.isOpen()], [true, false]);
  a.provider.appendAudioPcm16(Buffer.from([1, 2, 3, 4]).subarray(2));
  assert.deepEqual(processes[0].sent.at(-1), { type: "audio", id: 1, pcm: new Uint8Array([3, 4]) });
  tell(processes[0], 1, "onFinalized", "end");
  assert.deepEqual(a.heard, ["onReady ", "onAudioForwarded 2", "onFinalized end"].map((text) => text.trim()));
  assert.deepEqual(b.heard, []);
  assert.deepEqual(a.provider.stats(), { decodes: 1 });
});

test("a closed session hears nothing more", () => {
  const { processes, reader, tell } = pool(1);
  const { provider, heard } = reader();
  tell(processes[0], 1, "onReady");
  provider.close();
  provider.close();
  tell(processes[0], 1, "onError", "late");
  assert.deepEqual(heard, ["onReady"]);
  assert.equal(processes[0].sent.filter((message) => message.type === "close").length, 1);
});

test("a process that fails ends its own readers only, and the next reader gets another", () => {
  const { made, processes, reader } = pool(2);
  const a = reader();
  const b = reader();
  processes[0].say("error", new Error("crash"));
  processes[0].say("exit", 1);
  assert.deepEqual(a.heard, ["onError Recognition process stopped", "onClose 1011 Zipformer model unavailable"]);
  assert.deepEqual(b.heard, []);
  assert.equal(made.size, 1);
  reader();
  assert.equal(processes.length, 3);
  assert.equal(processes[2].opened, 1);
});

test("processes too many stop after a quiet while, never one in use", async () => {
  const { made, processes, reader } = pool(5, 20);
  const a = reader();
  const b = reader();
  assert.equal(made.size, 4);
  b.provider.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(made.size, 3);
  assert.equal(processes[0].stopped, false);
  a.provider.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(made.size, 2);
});
