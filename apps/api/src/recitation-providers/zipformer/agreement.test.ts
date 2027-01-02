import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import type { CanonicalTranscriptEvent } from "../types";
import { Agreement, AGREEMENT_SECONDS, type SecondListener } from "./agreement";
import { AyahStarts } from "./ayahStarts";
import type { ReadWord } from "./phonemeReader";
import { QuranPhonemes, type PhonemeRow } from "./quranPhonemes";
import { ZipformerStreamingProvider } from "./ZipformerStreamingProvider";
import type { HeardUnit, PhonemeRecognizer } from "./zipformerModel";

const texts = "الحمد لله رب العالمين الرحمان الرحيم مالك يوم الدين امين".split(" ");

class Second implements SecondListener {
  doubted: number[] = [];
  near = true;
  followed: number[] = [];
  push() {}
  async caughtUp() {}
  follow(place: number) { this.followed.push(place); }
  follows() { return this.near; }
  suspects(from: number, to: number) { return this.doubted.some((place) => place >= from - 1 && place <= to + 1); }
  close() {}
}

const said = (place: number, text = texts[place], part?: number): ReadWord => (
  { text, startSeconds: place, endSeconds: place + 0.8, confidence: 0.99, place, ...(part === undefined ? {} : { part }) }
);
const out = (words: { text: string; doubt?: true }[]) => words.map((word) => word.text + (word.doubt ? "?" : "")).join(" ");
const setup = () => {
  const second = new Second();
  return { second, agreement: new Agreement(texts, 9, second) };
};

test("words read right pass at once and keep the second listener in place", () => {
  const { second, agreement } = setup();
  agreement.add([said(0), said(1)], 2);
  assert.equal(out(agreement.take(2, false)), "الحمد لله");
  assert.deepEqual(second.followed, [0, 1]);
});

test("a wrong word stops only once the second listener doubts it too", () => {
  const { second, agreement } = setup();
  agreement.add([said(0), said(1, "الله"), said(2)], 3);
  assert.equal(out(agreement.take(3, false)), "الحمد");
  assert.equal(agreement.undecided, true);
  assert.equal(out(agreement.shown!), "الله");
  second.doubted = [1];
  assert.equal(out(agreement.take(3.4, false)), "الله رب");
  assert.equal(agreement.shown, null);
});

test("words both recognizers missed mark the word after them, once", () => {
  const { second, agreement } = setup();
  agreement.add([said(0), said(1), said(4)], 5);
  second.doubted = [2];
  const words = agreement.take(5.2, false);
  assert.equal(out(words), "الحمد لله الرحمان");
  assert.deepEqual(words.map((word) => word.leap ?? false), [false, false, true]);
  agreement.add([said(5)], 6);
  assert.deepEqual(agreement.take(6, false).map((word) => word.leap ?? false), [false]);
});

test("words only one recognizer missed mark nothing as left out", () => {
  const { agreement } = setup();
  agreement.add([said(0), said(1), said(4)], 5);
  const words = agreement.take(5 + AGREEMENT_SECONDS, false);
  assert.equal(out(words), "الحمد لله رب? العالمين? الرحمان");
  assert.ok(words.every((word) => !word.leap));
});

test("not agreed on in time, it goes on as the word of the mushaf, marked", () => {
  const { agreement } = setup();
  agreement.add([said(0), said(1, "لله", 0.5), said(2)], 3);
  assert.equal(out(agreement.take(3 + AGREEMENT_SECONDS - 0.1, false)), "الحمد");
  const words = agreement.take(3 + AGREEMENT_SECONDS, false);
  assert.equal(out(words), "لله? رب");
  assert.equal(words[0].part, undefined);
});

test("words left out need both too; a jump farther is no omission", () => {
  const { second, agreement } = setup();
  agreement.add([said(0), said(2)], 3);
  assert.equal(out(agreement.take(3, false)), "الحمد");
  assert.equal(out(agreement.take(4.5, false)), "لله? رب");
  second.doubted = [3];
  agreement.add([said(4)], 5);
  assert.equal(out(agreement.take(5, false)), "الرحمان");
  second.doubted = [];
  agreement.add([said(8)], 9);
  assert.equal(agreement.undecided, true);
  const jumped = setup();
  jumped.agreement.add([said(0), said(7)], 3);
  assert.equal(out(jumped.agreement.take(3, false)), "الحمد يوم");
});

test("where the second listener is not with the reader, the first decides as before", () => {
  const { second, agreement } = setup();
  second.near = false;
  agreement.add([said(0), said(1, "الله"), said(3)], 3);
  assert.equal(out(agreement.take(3, false)), "الحمد الله العالمين");
});

test("the session's end leaves nothing waiting", () => {
  const { agreement } = setup();
  agreement.add([said(0, "الهمد")], 1);
  assert.equal(out(agreement.take(1, true)), "الحمد?");
});

const dir = import.meta.dirname;
const rows = JSON.parse(gunzipSync(readFileSync(path.join(dir, "quran-phonemes.json.gz"))).toString("utf8")) as PhonemeRow[];
const quran = new QuranPhonemes(readFileSync(path.join(dir, "tokens.txt"), "utf8"), rows);

test("every ayah has its number, there and back", () => {
  const ayahs = new AyahStarts(rows);
  assert.equal(ayahs.words, quran.mushafWords);
  assert.equal(ayahs.number({ surah: 1, ayah: 2, word: 1 }), 4);
  assert.equal(ayahs.number({ surah: 115, ayah: 1, word: 1 }), null);
  const place = ayahs.number({ surah: 67, ayah: 1, word: 4 })!;
  assert.equal(quran.texts[place], "الملك");
  assert.deepEqual([ayahs.ayahOf(place).surah, ayahs.ayahOf(place).ayah], [67, 1]);
  assert.deepEqual([ayahs.ayahOf(0).surah, ayahs.ayahOf(ayahs.words - 1).surah], [1, 114]);
});

test("the provider sends a word only one recognizer doubted as read, with its doubt", async () => {
  const row = rows.find(([name]) => name === "67:1")!;
  const sounds = row[2].map((ids) => ids.map((id) => quran.names[id]).join(""));
  const wrong = row[1].indexOf("الملك");
  sounds[wrong] = "لكِتَاابُ";
  let at = 0;
  const units: HeardUnit[] = sounds.flatMap((word) => quran.tokenize(word).map((id) => {
    at += 0.12;
    const scores = new Float32Array(quran.size).fill(-12);
    scores[id] = -0.01;
    return { id, at, probability: 0.99, scores };
  }));
  const recite = async (second: Second | null) => {
    const events: CanonicalTranscriptEvent[] = [];
    let heard = 0;
    let next = 0;
    const model = { quran, createStream: () => ({
      get heardSeconds() { return heard; },
      async push(samples: Float32Array) {
        heard += samples.length / 16_000;
        const from = next;
        while (next < units.length && units[next].at <= heard) next += 1;
        return units.slice(from, next);
      },
      async peek() { return null; },
    }) } as unknown as PhonemeRecognizer;
    const provider = new ZipformerStreamingProvider({
      onReady() {}, onProviderEvent() {}, onError(error: Error) { throw error; }, onClose() {}, onTranscript(event: CanonicalTranscriptEvent) { events.push(event); },
    } as never, async () => model as never, 16_000, second && (async () => second));
    provider.connect();
    while (!provider.isOpen()) await new Promise((resolve) => setTimeout(resolve, 1));
    provider.noteExpected(row[1]);
    for (let i = 0; i < (at + 3) * 5; i++) {
      provider.appendAudioPcm16(Buffer.alloc(6400));
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    provider.close();
    const finals = events.filter((event) => event.isFinal);
    return {
      text: finals.map((event) => event.text).join(" ").split(" "),
      doubts: finals.flatMap((event) => event.wordDoubts ?? event.text.split(" ").map(() => 0)),
    };
  };
  const alone = await recite(null);
  assert.equal(alone.text[wrong], "الكتاب");
  const second = new Second();
  const doubted = await recite(second);
  assert.deepEqual(doubted.text, row[1].slice(0, doubted.text.length));
  assert.deepEqual(doubted.doubts.flatMap((doubt, i) => (doubt ? [i] : [])), [wrong]);
  second.suspects = () => true;
  assert.deepEqual((await recite(second)).text, alone.text);
});
