import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import type { CanonicalTranscriptEvent } from "../types";
import { MEL_BINS, StreamingFbank } from "./fbank";
import { PhonemeReader } from "./phonemeReader";
import { QuranPhonemes, type PhonemeRow } from "./quranPhonemes";
import { PEEK_FRAMES, type HeardUnit, type PhonemeRecognizer } from "./zipformerModel";
import { ZipformerStreamingProvider } from "./ZipformerStreamingProvider";

const dir = import.meta.dirname;
const rows = JSON.parse(gunzipSync(readFileSync(path.join(dir, "quran-phonemes.json.gz"))).toString("utf8")) as PhonemeRow[];
const quran = new QuranPhonemes(readFileSync(path.join(dir, "tokens.txt"), "utf8"), rows);

const ayah = (key: string) => {
  const row = rows.find(([name]) => name === key)!;
  return { words: row[1], sounds: row[2].map((ids) => ids.map((id) => quran.names[id]).join("")) };
};

/** The units of these words, said evenly; "|" is a second of silence. */
function say(sounds: readonly string[], from = 0): HeardUnit[] {
  let at = from;
  return sounds.flatMap((word) => {
    if (word === "|") { at += 1; return []; }
    return quran.tokenize(word).map((id) => {
      at += 0.12;
      const scores = new Float32Array(quran.size).fill(-12);
      scores[id] = -0.01;
      return { id, at, probability: 0.99, scores };
    });
  });
}

/** Everything heard, unit by unit, then the end of the session. */
function read(units: HeardUnit[], expected: readonly string[] = []) {
  const reader = new PhonemeReader(quran);
  reader.expect(expected);
  const words = units.flatMap((unit) => reader.read([unit], unit.at, "agreed").settled);
  words.push(...reader.read([], (units.at(-1)?.at ?? 0) + 1, "all").settled);
  return words.map((word) => word.text);
}

test("the reference covers the mushaf and leaves no word without sounds", () => {
  assert.equal(rows.length, 6236);
  assert.ok(rows.every(([, words, units]) => words.length === units.length && units.every((list) => list.length > 0)));
});

test("a correct reading comes back word for word, wherever it starts", () => {
  for (const key of ["1:2", "2:5", "7:176", "19:1", "67:3", "112:4"]) {
    assert.deepEqual(read(say(ayah(key).sounds)), ayah(key).words, key);
  }
});

test("another word of the Quran is reported as said, not read over", () => {
  const { words, sounds } = ayah("67:1");
  const wrong = [...sounds];
  wrong[words.indexOf("الملك")] = "لكِتَاابُ";
  const heard = read(say(wrong), words);
  assert.equal(heard[words.indexOf("الملك")], "الكتاب");
  assert.deepEqual(heard.filter((word) => word !== "الكتاب"), words.filter((word) => word !== "الملك"));
});

test("a word left out is not reported", () => {
  const { words, sounds } = ayah("67:1");
  const skipped = words.indexOf("الملك");
  assert.deepEqual(read(say(sounds.filter((_, at) => at !== skipped)), words), words.filter((_, at) => at !== skipped));
});

test("a fast reading swallows sounds without mistakes, a whole word left out still shows", () => {
  const { words, sounds } = ayah("36:8");
  const paced = (seconds: number) => (units: HeardUnit[]) => units.map((unit, at) => ({ ...unit, at: at * seconds }));
  const fast = paced(0.11);
  const before = ayah("36:7");
  const both = [...before.words, ...words];
  const swallowed = say([...before.sounds, ...sounds.slice(1)]);
  assert.deepEqual(read(fast(swallowed), both), both);
  assert.deepEqual(read(paced(0.2)(swallowed), both), [...before.words, ...words.slice(1)], "measured: the missing word shows");
  const gone = words.indexOf("اعناقهم");
  assert.ok(gone > 0);
  assert.deepEqual(read(fast(say(sounds.filter((_, at) => at !== gone))), words), words.filter((_, at) => at !== gone));
});

test("going back after a pause repeats only what was said again", () => {
  const { words, sounds } = ayah("67:1");
  assert.deepEqual(read(say([...sounds.slice(0, 4), "|", ...sounds.slice(2)]), words), [...words.slice(0, 4), ...words.slice(2)]);
});

test("sounds the model misses after a silence are not a mistake", () => {
  const { words, sounds } = ayah("1:4");
  assert.deepEqual(read(say(sounds).slice(2), words), words);
});

test("the last word settles in a pause, once", () => {
  const { words, sounds } = ayah("112:1");
  const reader = new PhonemeReader(quran);
  const units = say(sounds);
  const settled = units.flatMap((unit) => reader.read([unit], unit.at, "agreed").settled);
  const end = units.at(-1)!.at;
  for (const later of [0.5, 1, 1.5]) settled.push(...reader.read([], end + later, "agreed").settled);
  assert.deepEqual(settled.map((word) => word.text), words);
});

test("a word being said is shown only as far as it was said", () => {
  const { words, sounds } = ayah("1:2");
  const reader = new PhonemeReader(quran);
  reader.expect(words);
  const units = say(sounds);
  const { pending } = reader.read(units.slice(0, -2), units.at(-3)!.at, "agreed");
  const last = pending.at(-1)!.text;
  assert.ok("العالمين".startsWith(last) && last !== "العالمين", last);
});

test("a letter missing from a word is told, and where", () => {
  const { words, sounds } = ayah("1:2");
  const heard = (units: HeardUnit[], after = 0) => {
    const reader = new PhonemeReader(quran);
    reader.expect(words);
    const paced = units.map((unit) => ({ ...unit, at: unit.at * 1.8 }));
    const settled = paced.flatMap((unit) => reader.read([unit], unit.at, "agreed").settled);
    settled.push(...reader.read([], paced.at(-1)!.at + after, "agreed").settled);
    return settled.map((word) => [word.text, word.part ?? 1]);
  };
  const short = sounds[0].slice(0, -"دُ".length);
  assert.deepEqual(heard(say(sounds), 1.5), words.map((word) => [word, 1]));
  assert.deepEqual(heard(say([short, ...sounds.slice(1)]), 1.5)[0], ["الحمد", 0.8]);
  assert.deepEqual(heard(say([short]), 0.6), [], "a short breath proves nothing");
  assert.deepEqual(heard(say([short]), 1.2), [["الحمد", 0.8]]);
  // «العالـ...» with its long vowel still sounding.
  assert.deepEqual(heard(say([...sounds.slice(0, 3), sounds[3].slice(0, sounds[3].indexOf("ۦ"))]), 3).length, 3);
});

test("an ending unheard at a stop is no mistake, the same ending left out before a word is", () => {
  const judged = (key: string, word: string, stop: boolean) => {
    const { words, sounds } = ayah(key);
    const at = words.indexOf(word);
    const said = [...sounds];
    said[at] = quran.tokenize(said[at]).slice(0, -1).map((id) => quran.names[id]).join("");
    if (stop) said.splice(at + 1, 0, "|");
    const units = say(said).map((unit) => ({ ...unit, at: unit.at * 2 })); // Not a fast reading.
    const reader = new PhonemeReader(quran);
    reader.expect(words);
    const settled = units.flatMap((unit) => reader.read([unit], unit.at, "agreed").settled);
    settled.push(...reader.read([], (units.at(-1)?.at ?? 0) + 1, "all").settled);
    const heard = settled.find((read) => read.text === word);
    return heard ? heard.part ?? 1 : 0;
  };
  // The noon of a tanween: never.
  assert.equal(judged("4:14", "نارا", true), 1);
  assert.equal(judged("4:14", "نارا", false), 1);
  // A ta marbuta: a faint ha at a stop, a ta before «ثم».
  assert.equal(judged("3:55", "القيامة", true), 1);
  assert.notEqual(judged("3:55", "القيامة", false), 1);
});

test("a look ahead shows the next sounds and changes nothing", () => {
  const { words, sounds } = ayah("67:1");
  const units = say(sounds);
  const plain = new PhonemeReader(quran);
  const looking = new PhonemeReader(quran);
  for (const reader of [plain, looking]) reader.expect(words);
  let ahead = 0;
  for (let at = 0; at < units.length; at += 4) {
    const seen = looking.peek(units.slice(at, at + 6)).map((word) => word.text).join("");
    const one = plain.read(units.slice(at, at + 4), units[at].at, "agreed");
    assert.deepEqual(looking.read(units.slice(at, at + 4), units[at].at, "agreed"), one);
    if (seen.length > one.pending.map((word) => word.text).join("").length) ahead += 1;
  }
  assert.ok(ahead > 3, String(ahead));
});

test("features do not depend on how the audio is cut", () => {
  const audio = Float32Array.from({ length: 16_000 }, (_, n) => 0.3 * Math.sin((2 * Math.PI * 440 * n) / 16_000));
  const whole = new StreamingFbank().push(audio);
  const cut = new StreamingFbank();
  const parts: number[] = [];
  for (let at = 0; at < audio.length; at += 777) parts.push(...cut.push(audio.subarray(at, at + 777)));
  assert.deepEqual(parts, [...whole]);
  assert.equal(whole.length % MEL_BINS, 0);
  const frame = whole.subarray(50 * MEL_BINS, 51 * MEL_BINS);
  // 440 Hz falls in the 14th of 80 mel bins between 20 and 7600 Hz.
  assert.ok(Math.abs(frame.indexOf(Math.max(...frame)) - 14) <= 1);
});

test("the provider sends every word in one final and acknowledges the last commit", async () => {
  const { words, sounds } = ayah("112:1");
  const units = say(sounds);
  const model: PhonemeRecognizer = {
    quran,
    createStream() {
      let seconds = 0;
      return {
        get heardSeconds() { return seconds; },
        async push(audio) {
          const before = seconds;
          seconds += audio.length / 16_000;
          return units.filter((unit) => unit.at > before && unit.at <= seconds);
        },
        peek: async () => null,
      };
    },
  };
  const finals: CanonicalTranscriptEvent[] = [];
  let ready = false;
  const finalized = new Promise<string | undefined>((resolve, reject) => {
    const provider = new ZipformerStreamingProvider({
      onReady: () => { ready = true; },
      onTranscript: (event) => { if (event.isFinal) finals.push(event); },
      onProviderEvent: () => {},
      onFinalized: resolve,
      onError: (message) => reject(new Error(message)),
      onClose: () => {},
    }, async () => model);
    provider.connect();
    setImmediate(() => {
      for (let i = 0; i < 20; i++) provider.appendAudioPcm16(Buffer.alloc(3200));
      provider.commit(true, "end");
    });
  });
  assert.equal(await finalized, "end");
  assert.ok(ready);
  assert.equal(finals.map((event) => event.text).join(" "), words.join(" "));
  assert.equal(new Set(finals.map((event) => event.itemId)).size, finals.length);
});

test("PEEK_FRAMES is raised to 16 and decodeStats splits push, peek and second-listener wait", async () => {
  assert.equal(PEEK_FRAMES, 16);
  const { words, sounds } = ayah("112:1");
  const units = say(sounds);
  const runWithPeek = async (peekEveryFrames: number, wrongWord: boolean) => {
    const usedSounds = [...sounds];
    if (wrongWord) usedSounds[1] = "لكِتَاابُ";
    const activeUnits = say(usedSounds);
    let caughtUpCalls = 0;
    const model: PhonemeRecognizer = {
      quran,
      createStream() {
        let seconds = 0;
        let frames = 0;
        let peeked = 0;
        return {
          get heardSeconds() { return seconds; },
          async push(audio) {
            const before = seconds;
            seconds += audio.length / 16_000;
            frames += audio.length / 160;
            return activeUnits.filter((unit) => unit.at > before && unit.at <= seconds);
          },
          async peek() {
            if (frames < peeked + peekEveryFrames) return null;
            peeked = frames;
            return activeUnits.filter((unit) => unit.at <= seconds);
          },
        };
      },
    };
    const second = {
      push: () => {},
      caughtUp: async () => { caughtUpCalls += 1; },
      follow: () => {},
      follows: () => true,
      suspects: () => wrongWord,
      close: () => {},
    };
    const finals: CanonicalTranscriptEvent[] = [];
    let provider!: ZipformerStreamingProvider;
    const finalized = new Promise<string | undefined>((resolve, reject) => {
      provider = new ZipformerStreamingProvider({
        onReady: () => {},
        onTranscript: (event) => { if (event.isFinal) finals.push(event); },
        onProviderEvent: () => {},
        onFinalized: resolve,
        onError: (message) => reject(new Error(message)),
        onClose: () => {},
      }, async () => model, 16_000, async () => second);
      provider.connect();
      setImmediate(async () => {
        // One at a time, as a microphone sends it: audio already waiting leaves no room for a peek.
        for (let i = 0; i < 40; i++) {
          provider.appendAudioPcm16(Buffer.alloc(3200)); // 4s total, 100ms chunks
          await new Promise((done) => setImmediate(done));
        }
        provider.commit(true, "end");
      });
    });
    await finalized;
    return {
      text: finals.map((e) => e.text).join(" "),
      stats: provider.stats(),
      caughtUpCalls,
    };
  };

  // Correct recitation: caughtUp() must NEVER be called, and peek=16 matches peek=5 text exactly.
  const ok5 = await runWithPeek(5, false);
  const ok16 = await runWithPeek(16, false);
  assert.equal(ok16.text, words.join(" "));
  assert.equal(ok16.text, ok5.text);
  assert.equal(ok16.caughtUpCalls, 0);
  assert.ok(ok16.stats.peeks < ok5.stats.peeks);
  assert.equal(typeof ok16.stats.zipformerPushMsPerSec, "number");
  assert.equal(typeof ok16.stats.zipformerPeekMsPerSec, "number");
  assert.equal(ok16.stats.secondListenerWaitMsPerSec, 0);

  // Wrong word: caughtUp() IS called, and settled error detection matches peek=5 exactly.
  const err5 = await runWithPeek(5, true);
  const err16 = await runWithPeek(16, true);
  assert.equal(err16.text, err5.text);
  assert.ok(err16.caughtUpCalls > 0);
  assert.equal(typeof err16.stats.secondListenerWaitMsPerSec, "number");
});
