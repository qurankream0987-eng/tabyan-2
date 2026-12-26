import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NativeRecitationControllerCore,
  type NativeAudioBuffer,
  type NativeAudioRecorder,
  type NativeRecitationRuntime,
  type NativeSocket,
} from "../lib/recitation/native-recitation-controller";
import {
  confirmedWordKey,
  NativeQuranLiveMatcher,
  type CanonicalQuranWord,
  type NativeRecitationState,
} from "../lib/recitation/native-recitation-matcher";
import { normalizeQuranText } from "../lib/recitation/quran-normalizer";
import { decodeAdpcm } from "@workspace/tabyan-domain/recitation-audio-codec";

const canonicalWords = ["بسم", "الله", "الرحمن", "الرحيم"].map((displayText, index) => ({
  surah: 1,
  ayah: 1,
  verseKey: "1:1",
  position: index + 1,
  displayText,
  normalizedText: normalizeQuranText(displayText),
})) satisfies CanonicalQuranWord[];

class FakeSocket implements NativeSocket {
  readyState = 0;
  sent: string[] = [];
  /** Binary frames: audio in the codec the gateway agreed to. */
  binary: ArrayBuffer[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {}

  send(data: string | ArrayBuffer) {
    if (typeof data !== "string") {
      this.binary.push(data);
      return;
    }
    this.sent.push(data);
    const message = JSON.parse(data);
    if (message.t === "commit" && message.final) {
      queueMicrotask(() => this.receive({ t: "finalized", commitId: message.commitId }));
    }
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
  }

  disconnect() {
    this.readyState = 3;
    this.onclose?.();
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

class FakeRecorder implements NativeAudioRecorder {
  callback: ((event: { buffer: NativeAudioBuffer }) => void) | null = null;
  started = false;
  stopped = false;

  onAudioReady(
    _options: { sampleRate: number; bufferLength: number; channelCount: number },
    callback: (event: { buffer: NativeAudioBuffer }) => void,
  ) {
    this.callback = callback;
    return { status: "ok" };
  }

  async start() {
    this.started = true;
    return { status: "ok" };
  }

  pause() {
    this.started = false;
  }

  resume() {
    this.started = true;
  }

  stop() {
    this.stopped = true;
    this.started = false;
  }

  clearOnAudioReady() {
    this.callback = null;
  }

  isRecording() {
    return this.started;
  }
}

class DeferredFakeRecorder extends FakeRecorder {
  private resolveStart!: (result: { status: string }) => void;
  private readonly pendingStart = new Promise<{ status: string }>((resolve) => {
    this.resolveStart = resolve;
  });

  override start() {
    this.started = true;
    return this.pendingStart;
  }

  completeStart() {
    this.resolveStart({ status: "ok" });
  }
}

function monoBuffer(samples: number[]): NativeAudioBuffer {
  const data = Float32Array.from(samples);
  return { numberOfChannels: 1, sampleRate: 24_000, getChannelData: () => data };
}

function pcmBase64(samples: number[]) {
  const bytes = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => bytes.writeInt16LE(Math.trunc(sample < 0 ? sample * 0x8000 : sample * 0x7fff), index * 2));
  return bytes.toString("base64");
}

function makeRig(
  permission: boolean | Promise<boolean> = true,
  createRecorder?: () => FakeRecorder,
  timing: Pick<NativeRecitationRuntime, "keepaliveIntervalMs" | "gatewaySilenceTimeoutMs" | "conditionAudio" | "reconnectDelaysMs" | "maxReconnects" | "readyTimeoutMs"> = {},
) {
  const sockets: FakeSocket[] = [];
  const recorders: FakeRecorder[] = [];
  const states: NativeRecitationState[] = [];
  const matches: ReturnType<NativeQuranLiveMatcher["feed"]>[] = [];
  const runtime: NativeRecitationRuntime = {
    ...timing,
    isWeb: false,
    requestMicrophonePermission: async () => await permission,
    getWebSocketUrl: () => "wss://test.invalid/api/ws/recitation",
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    createRecorder: () => {
      const recorder = createRecorder?.() ?? new FakeRecorder();
      recorders.push(recorder);
      return recorder;
    },
  };
  const matcher = new NativeQuranLiveMatcher(canonicalWords);
  const controller = new NativeRecitationControllerCore(
    matcher,
    {
      onState: (state) => states.push(state),
      onMatch: (match) => matches.push(match),
    },
    runtime,
  );
  return { controller, sockets, recorders, states, matches };
}

async function openSession(rig: ReturnType<typeof makeRig>) {
  const starting = rig.controller.start("user-session-token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  assert.ok(socket);
  socket.open();
  socket.receive({ t: "authenticated" });
  socket.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await starting;
  return socket;
}

test("Native matcher exposes position and committed progression without a score or completion state", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords);
  const result = matcher.feed("بسم", "item-1", true);

  assert.equal(result.current?.verseKey, "1:1");
  assert.equal(result.current?.position, 1);
  assert.equal(result.progressionWords, 1);
  assert.equal(result.totalWords, 4);
  assert.equal(result.diagnostics.unmatched, false);
  assert.equal("accuracyScore" in result, false);
  assert.equal("completionState" in result, false);
});

test("Native matcher shows the next words a partial heard exactly as read, and judges only from finals", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords);
  const partial = matcher.feed("بسم الله", "item-1", false);
  assert.equal(partial.confirmedWordKeys.size, 0);
  assert.equal(partial.wordFeedback.get("1:1:1"), "correct");
  assert.equal(partial.wordFeedback.get("1:1:2"), "correct");
  // A partial with a word not as written shows nothing past it and marks no mistake.
  const forming = matcher.feed("بسم الله الرحيم", "item-1", false);
  assert.equal(forming.wordFeedback.get("1:1:3"), undefined);
  assert.equal([...forming.wordFeedback.values()].some((value) => value === "mistake" || value === "pending"), false);
  const final = matcher.feed("بسم الله", "item-1", true);
  assert.deepEqual([...final.confirmedWordKeys].sort(), ["1:1:1", "1:1:2"]);
});

test("A short last word of a partial may still be forming and is not shown early", () => {
  const words = ["قال", "او", "اولئك"].map((displayText, index) => ({ surah: 2, ayah: 1, verseKey: "2:1", position: index + 1, displayText, normalizedText: normalizeQuranText(displayText) }));
  const matcher = new NativeQuranLiveMatcher(words);
  matcher.feed("قال", "item-1", true);
  assert.equal(matcher.feed("او", "item-2", false).wordFeedback.get("2:1:2"), undefined);
  // The final judges as without early display: the same states as a matcher that waits for finals.
  const off = new NativeQuranLiveMatcher(words, { earlyReveal: "off" });
  off.feed("قال", "item-1", true);
  off.feed("او", "item-2", false);
  assert.deepEqual([...matcher.feed("اولئك", "item-2", true).wordFeedback], [...off.feed("اولئك", "item-2", true).wordFeedback]);
});

test("Prefix reveal moves the pointer onto the next word from its first letters", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords, { earlyReveal: "prefix" });
  matcher.feed("بسم الله", "item-1", true);
  assert.equal(matcher.feed("الرح", "item-2", false).readingWords, 3);
});

test("Final reveal (hidden modes) shows a word only once a final confirms it, never from a partial", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords, { earlyReveal: "final" });
  matcher.feed("بسم الله", "item-1", true);
  // The next word half said, then said in full in a partial: still hidden.
  assert.equal(matcher.feed("الر", "item-2", false).readingWords, 2);
  const partial = matcher.feed("الرحمن", "item-2", false);
  assert.equal(partial.readingWords, 2);
  assert.equal(partial.wordFeedback.has("1:1:3"), false);
  assert.equal(matcher.feed("الرحمن", "item-2", true).readingWords, 3);
});

test("Whole reveal (hidden modes) shows a word once a partial has it whole, never from its first letters", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords, { earlyReveal: "whole" });
  matcher.feed("بسم الله", "item-1", true);
  assert.equal(matcher.feed("الر", "item-2", false).readingWords, 2);
  assert.equal(matcher.feed("الرح", "item-2", false).readingWords, 2);
  const whole = matcher.feed("الرحمن", "item-2", false);
  assert.equal(whole.readingWords, 3);
  assert.equal(whole.progressionWords, 2, "shown early, judged only by the final");
  assert.equal(matcher.feed("الرحمن", "item-2", true).progressionWords, 3);
});

test("Whole reveal keeps a shown word while the recognizer revises its guess, so words and pages never blink", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords, { earlyReveal: "whole" });
  matcher.feed("بسم الله", "item-1", true);
  assert.equal(matcher.feed("الرحمن", "item-2", false).readingWords, 3);
  assert.equal(matcher.feed("الر", "item-2", false).readingWords, 3, "a shorter revised partial does not hide it");
  assert.equal(matcher.feed("", "item-2", false).readingWords, 3);
  assert.equal(matcher.feed("الرحمن", "item-2", true).readingWords, 3);
});

test("Whole reveal takes a word the recognizer spells another way, and a short word heard whole", () => {
  const words = ["قل", "هو", "الصلاة", "أولئك"].map((displayText, index) => ({
    surah: 2, ayah: 1, verseKey: "2:1", position: index + 1, displayText, normalizedText: normalizeQuranText(displayText),
  })) satisfies CanonicalQuranWord[];
  const matcher = new NativeQuranLiveMatcher(words, { earlyReveal: "whole" });
  matcher.setStartPosition({ verseKey: "2:1" });
  assert.equal(matcher.feed("قل", "item-1", false).readingWords, 1, "a short word heard whole");
  assert.equal(matcher.feed("قل هو الصلاه", "item-1", false).readingWords, 3, "ta marbuta heard as ha is one word");
  assert.equal(matcher.feed("قل هو الصلاه اول", "item-1", false).readingWords, 3, "never from its first letters");
  assert.equal(matcher.feed("قل هو الصلاه اولىك", "item-1", false).readingWords, 4);
  const other = new NativeQuranLiveMatcher(words, { earlyReveal: "whole" });
  other.setStartPosition({ verseKey: "2:1" });
  assert.equal(other.feed("قل هو الصلح", "item-1", false).readingWords, 2, "another word is not shown");
});

test("A word the Mushaf spells with a last hamza on waw or ya, or an open ta, is not a mistake in everyday spelling", () => {
  for (const [printed, heard] of [["جَزَٰٓؤُا۟", "جزاء"], ["أَنۢبَـٰٓؤُا۟", "أنباء"], ["تِلْقَآئِ", "تلقاء"], ["يَبْدَؤُا۟", "يبدأ"], ["شَجَرَتَ", "شجرة"]]) {
    const words = ["وذلك", printed, "الظالمين"].map((displayText, index) => ({
      surah: 59, ayah: 17, verseKey: "59:17", position: index + 1, displayText, normalizedText: normalizeQuranText(displayText),
    })) satisfies CanonicalQuranWord[];
    const matcher = new NativeQuranLiveMatcher(words, { earlyReveal: "whole" });
    matcher.setStartPosition({ verseKey: "59:17" });
    matcher.feed("وذلك", "item-1", true);
    assert.equal(matcher.feed(heard, "item-2", true).readingWords, 2, heard);
    assert.equal(matcher.feed("الظالمين", "item-3", true).readingWords, 3, heard);
    matcher.finish();
    assert.deepEqual(matcher.mistakes(), [], heard);
  }
});

test("Native matcher with earlyReveal off lists confirmed word positions from final alignments only", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords, { earlyReveal: "off" });
  const partial = matcher.feed("بسم الله", "item-1", false);
  assert.equal(partial.confirmedWordKeys.size, 0);
  const final = matcher.feed("بسم الله", "item-1", true);
  assert.deepEqual([...final.confirmedWordKeys].sort(), ["1:1:1", "1:1:2"]);
  assert.equal(final.confirmedWordKeys.has(confirmedWordKey(canonicalWords[2])), false);
});

test("Native matcher reports a repeated position and leaves committed progression unchanged", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords);
  matcher.feed("بسم", "item-1", true);
  const repeated = matcher.feed("بسم", "item-2", true);
  const unrelated = matcher.feed("نص بعيد", "item-3", true);

  assert.equal(repeated.diagnostics.repeatedPosition, true);
  assert.equal(repeated.progressionWords, 1);
  assert.equal(unrelated.diagnostics.unmatched, true);
  assert.equal(unrelated.diagnostics.unmatchedTokenCount, 2);
  assert.equal(unrelated.progressionWords, 1);
});

test("Native reading pointer follows partials forward and holds through an unaligned partial", () => {
  const matcher = new NativeQuranLiveMatcher(canonicalWords);
  assert.equal(matcher.feed("بسم الله", "item-1", false).reading?.position, 2);
  assert.equal(matcher.feed("بسم الله الرحمن", "item-1", false).reading?.position, 3);
  // A garbled partial does not send the pointer back to the start.
  const garbled = matcher.feed("بسم الله الرحمن كذا وكذا وكذا وكذا", "item-1", false);
  assert.equal(garbled.reading?.position, 3);
  const final = matcher.feed("بسم الله الرحمن", "item-1", true);
  assert.equal(final.reading?.position, 3);
  assert.equal(final.readingWords, 3);
});

test("Native matcher stops a reader who goes on past words left out, at the first of them", () => {
  const words = ["بسم", "الله", "الرحمن", "الرحيم", "الحمد", "لله"].map((displayText, index) => ({
    surah: 1, ayah: 1, verseKey: "1:1", position: index + 1, displayText, normalizedText: normalizeQuranText(displayText),
  })) satisfies CanonicalQuranWord[];
  // Two heard words cannot carry the reader over a gap: a wrong ending often repeats a nearby
  // one. They wait for the next phrase; three can, and stop the reader at the gap.
  const waiting = new NativeQuranLiveMatcher(words).feed("الرحمن الرحيم", "item-1", true);
  assert.equal(waiting.progressionWords, 0);
  const result = new NativeQuranLiveMatcher(words).feed("الرحمن الرحيم الحمد", "item-1", true);

  assert.equal(result.wordFeedback.get("1:1:1"), "mistake");
  assert.equal(result.progressionWords, 0);
  assert.equal(result.readingWords, 0);
  assert.equal(result.wordFeedback.has("1:1:3"), false);
  assert.equal("completionState" in result, false);
});

const fatihaWords = [
  ["1:2", ["الحمد", "لله", "رب", "العالمين"]],
  ["1:3", ["الرحمن", "الرحيم"]],
  ["1:4", ["مالك", "يوم", "الدين"]],
].flatMap(([verseKey, words]) => (words as string[]).map((displayText, index) => ({
  surah: 1,
  ayah: Number((verseKey as string).split(":")[1]),
  verseKey: verseKey as string,
  position: index + 1,
  displayText,
  normalizedText: normalizeQuranText(displayText),
}))) satisfies CanonicalQuranWord[];

test("Native matcher stops on a wrong word at once and holds there until it is read right or the next four are", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  const first = matcher.feed("الحمد لله قال العالمين الرحمن الرحيم", "item-1", true);
  assert.equal(first.wordFeedback.get("1:2:3"), "mistake");
  assert.equal(first.wordFeedback.get("1:2:1"), "correct");
  assert.ok(first.changedWordStates.some((change) => change.key === "1:2:3" && change.state === "CONFIRMED_ERROR"));
  assert.equal(first.reading?.position, 2);
  assert.equal(first.progressionWords, 2);
  assert.equal(first.stopped, true);

  // Three words past it are not enough; the fourth shows he went on, and the word stays wrong.
  const wentOn = new NativeQuranLiveMatcher(fatihaWords);
  wentOn.feed("الحمد لله قال العالمين الرحمن الرحيم", "item-1", true);
  const followed = wentOn.feed("مالك", "item-2", true);
  assert.equal(followed.reading?.verseKey, "1:4");
  assert.equal(followed.stopped, false);
  assert.equal(followed.wordFeedback.get("1:2:3"), "mistake");
  assert.equal(followed.wordFeedback.get("1:3:2"), "correct");
  wentOn.feed("يوم الدين", "item-3", true);
  assert.equal(wentOn.finish().wordsRecited, 8);
  assert.equal(wentOn.mistakes()[0].outcome, "uncorrected");

  const corrected = matcher.feed("رب العالمين الرحمن الرحيم مالك يوم الدين", "item-3", true);
  assert.equal(corrected.wordFeedback.get("1:2:3"), "corrected");
  assert.equal(corrected.reading?.verseKey, "1:4");
  assert.deepEqual(matcher.finish(), {
    wordsRecited: 9,
    totalWords: 9,
    confirmedMistakes: 1,
    skippedWords: 0,
    correctedWords: 1,
    peekedWords: 0,
  });
});

test("Native matcher takes a single short word the recognizer dropped as heard", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.feed("الحمد لله العالمين الرحمن الرحيم", "item-1", true);
  const result = matcher.feed("مالك يوم الدين", "item-2", true);
  assert.equal(result.wordFeedback.get("1:2:3"), "correct");
  assert.equal(result.reading?.verseKey, "1:4");
  const summary = matcher.finish();
  assert.equal(summary.confirmedMistakes, 0);
  assert.equal(summary.skippedWords, 0);
});

test("Native matcher stops at words left out, and never counts them as skipped", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.feed("الحمد الرحمن الرحيم", "item-1", true);
  const result = matcher.feed("مالك يوم الدين", "item-2", true);
  assert.equal(result.wordFeedback.get("1:2:2"), "mistake");
  assert.equal(result.reading?.position, 1);
  for (const key of ["1:2:3", "1:2:4", "1:3:1"]) assert.equal(result.wordFeedback.has(key), false);
  const summary = matcher.finish();
  assert.equal(summary.skippedWords, 0);
  assert.equal(summary.confirmedMistakes, 1);
});

test("Native hint on the word a reader is stopped on lets him go on once he reads it", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  assert.equal(matcher.feed("الحمد لله الدين", "item-1", true).wordFeedback.get("1:2:3"), "mistake");
  assert.equal(matcher.peek(1)?.wordFeedback.get("1:2:3"), "peeked");
  const result = matcher.feed("رب العالمين الرحمن الرحيم", "item-2", true);
  assert.equal(result.wordFeedback.get("1:2:3"), "peeked");
  assert.equal(result.reading?.verseKey, "1:3");
  const summary = matcher.finish();
  assert.equal(summary.confirmedMistakes, 1);
  assert.equal(summary.peekedWords, 1);
  assert.equal(summary.correctedWords, 0);
});

test("Hinting a whole ayah does not freeze recitation when the reader continues", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.peek(1);
  matcher.peek(2);
  matcher.peek(3);
  assert.equal(matcher.peek(3)?.wordFeedback.get("1:2:4"), "peeked");
  const continued = matcher.feed("رب العالمين الرحمن الرحيم مالك يوم الدين", "item-1", true);
  assert.equal(continued.reading?.verseKey, "1:4");
  assert.equal(continued.wordFeedback.get("1:2:1"), "peeked");
  assert.equal(continued.wordFeedback.get("1:2:3"), "peeked");
  assert.equal(continued.wordFeedback.get("1:4:1"), "correct");
  assert.equal(matcher.finish().confirmedMistakes, 0);
});

test("A hint on the word a reader is stopped on lets him go straight on without saying it", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  assert.equal(matcher.feed("الحمد لله الدين", "item-1", true).wordFeedback.get("1:2:3"), "mistake");
  matcher.peek(1);
  const result = matcher.feed("العالمين الرحمن الرحيم", "item-2", true);
  assert.equal(result.wordFeedback.get("1:2:3"), "peeked");
  assert.equal(result.wordFeedback.get("1:2:4"), "correct");
  assert.equal(result.wordFeedback.get("1:3:2"), "correct");
  assert.equal(result.reading?.verseKey, "1:3");
  assert.equal(matcher.finish().confirmedMistakes, 1);
});

test("Hinting the rest of the ayah a reader is stopped in moves him on to the next ayah", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.feed("الحمد لله الدين", "item-1", true);
  const hinted = matcher.peek(3);
  assert.equal(hinted?.wordFeedback.get("1:2:4"), "peeked");
  // The recognizer is told the next ayah at once, not the words just shown.
  assert.deepEqual(matcher.expectedWords(2), ["الرحمن", "الرحيم"]);
  const result = matcher.feed("الرحمن الرحيم مالك", "item-2", true);
  assert.equal(result.wordFeedback.get("1:3:1"), "correct");
  assert.equal(result.wordFeedback.get("1:3:2"), "correct");
  assert.equal(result.wordFeedback.get("1:4:1"), "correct");
  assert.equal(result.reading?.verseKey, "1:4");
  const summary = matcher.finish();
  assert.equal(summary.confirmedMistakes, 1);
  assert.equal(summary.peekedWords, 2);
});

test("Words cut short by the recognizer do not stop a correct reading on the next word heard whole", () => {
  // Al-Mujadila 22 read by Al-Husary, as the live recognizer sent it: one item a word, long
  // vowels cut short («ال» for «الآخر», «يوا» for «يوادون», «حا» for «حاد»).
  const text = "لَّا تَجِدُ قَوْمًا يُؤْمِنُونَ بِٱللَّهِ وَٱلْيَوْمِ ٱلْـَٔاخِرِ يُوَآدُّونَ مَنْ حَآدَّ ٱللَّهَ وَرَسُولَهُۥ وَلَوْ كَانُوٓا۟ ءَابَآءَهُمْ";
  const words = text.split(" ").map((displayText, index) => ({
    surah: 58, ayah: 22, verseKey: "58:22", position: index + 1, displayText, normalizedText: normalizeQuranText(displayText),
  })) satisfies CanonicalQuranWord[];
  const matcher = new NativeQuranLiveMatcher(words);
  const heard: [string, number][] = [
    ["لا", 1], ["تجد", 0.89], ["قوما", 0.864], ["يؤمن", 0.998], ["بالله", 0.904], ["واليوم", 0.95],
    ["ال", 0.319], ["يوا", 0.453], ["من", 0.58], ["حا", 0.534], ["الله", 0.991], ["ورسوله", 0.993],
    ["ول", 0.682], ["كان", 0.982], ["آباءهم", 0.977],
  ];
  heard.forEach(([word, confidence], item) => matcher.feed(word, `item-${item}`, true, [confidence]));
  assert.deepEqual(matcher.mistakes().map((mistake) => mistake.text), []);
  assert.equal(matcher.finish().confirmedMistakes, 0);
});

test("Native hint reveals the words after the reading pointer as peeked, not correct", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.feed("الحمد لله", "item-1", true);
  assert.equal(matcher.peek(1)?.wordFeedback.get("1:2:3"), "peeked");
  const more = matcher.peek(2);
  assert.deepEqual(["1:2:3", "1:2:4", "1:3:1"].map((key) => more?.wordFeedback.get(key)), ["peeked", "peeked", "peeked"]);
  const summary = matcher.finish();
  assert.equal(summary.peekedWords, 3);
  assert.equal(summary.confirmedMistakes, 0);
});

test("Native matcher lists flagged words for an assignment submission", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.feed("الحمد لله قال العالمين الرحمن الرحيم", "item-1", true);
  matcher.feed("مالك يوم الدين", "item-2", true);
  matcher.finish();
  assert.deepEqual(matcher.flaggedWords(), [{ key: "1:2:3", kind: "mistake" }]);
});

test("Native matcher shows an immediate self-correction as corrected", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  const result = matcher.feed("الحمد لله قال رب العالمين", "item-1", true);
  assert.equal(result.wordFeedback.get("1:2:3"), "corrected");
  assert.equal(matcher.finish().correctedWords, 1);
});

test("Native matcher counts a wrong word the session ended on as a mistake", () => {
  const matcher = new NativeQuranLiveMatcher(fatihaWords);
  matcher.feed("الحمد لله قال العالمين", "item-1", true);
  const summary = matcher.finish();
  assert.equal(summary.confirmedMistakes, 1);
  assert.equal(summary.wordsRecited, 2);
});

test("controller authenticates before recording and ignores malformed or empty transcript events", async () => {
  const rig = makeRig();
  const socket = await openSession(rig);
  const auth = JSON.parse(socket.sent[0]) as { t: string; token: string; sessionId: string };
  assert.deepEqual(auth, { t: "auth", token: "user-session-token", sessionId: "session-1", audioCodecs: ["mulaw", "adpcm"] });
  assert.equal(rig.recorders[0]?.started, true);

  socket.receive("{not json");
  socket.receive({ t: "transcript", isFinal: true, itemId: "missing-text" });
  assert.equal(rig.matches.length, 0);

  socket.receive({ t: "transcript", text: "بسم", isFinal: true, itemId: "valid" });
  assert.equal(rig.matches.length, 1);
  assert.equal(rig.matches[0]?.current?.position, 1);

  await rig.controller.stop();
  assert.equal(rig.recorders[0]?.stopped, true);
  assert.ok(socket.sent.some((item) => JSON.parse(item).t === "close"));
  assert.equal(rig.states.at(-1), "stopped");
});

test("audio goes as compact binary frames once the gateway agrees to a codec", async () => {
  const rig = makeRig();
  const starting = rig.controller.start("user-session-token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  assert.ok(socket);
  socket.open();
  socket.receive({ t: "authenticated" });
  socket.receive({ t: "ready", audioSampleRateHz: 16_000, audioCodec: "adpcm" });
  await starting;

  // A 100 ms tone at the recorder's 24 kHz: 1600 samples at the gateway's 16 kHz, four bits each.
  const tone = Array.from({ length: 2_400 }, (_, index) => 0.4 * Math.sin((2 * Math.PI * 300 * index) / 24_000));
  rig.recorders[0]?.callback?.({ buffer: monoBuffer(tone) });
  assert.equal(socket.sent.some((item) => JSON.parse(item).t === "audio"), false);
  assert.equal(socket.binary.length, 1);
  assert.equal(socket.binary[0].byteLength, 3 + 800);
  const heard = decodeAdpcm(new Uint8Array(socket.binary[0]));
  assert.equal(heard.length, 1_600);
  // The decoded frame is the tone that went in, not noise: its level is the tone's.
  const level = Math.sqrt(heard.reduce((sum, sample) => sum + (sample / 0x8000) ** 2, 0) / heard.length);
  assert.ok(Math.abs(level - 0.4 / Math.SQRT2) < 0.03, `level ${level}`);
  await rig.controller.dispose();
});

test("microphone denial fails closed before socket or recorder creation", async () => {
  const rig = makeRig(false);

  await assert.rejects(rig.controller.start("token", "session-1"));
  assert.equal(rig.sockets.length, 0);
  assert.equal(rig.recorders.length, 0);
  assert.equal(rig.states.at(-1), "error");
});

test("disposing while microphone permission is pending cannot open a socket later", async () => {
  let resolvePermission!: (granted: boolean) => void;
  const permission = new Promise<boolean>((resolve) => {
    resolvePermission = resolve;
  });
  const rig = makeRig(permission);
  const starting = rig.controller.start("token", "session-1");

  await rig.controller.dispose();
  resolvePermission(true);

  await assert.rejects(starting);
  assert.equal(rig.sockets.length, 0);
  assert.equal(rig.recorders.length, 0);
});

test("disposing during recorder startup stops capture when startup eventually resolves", async () => {
  const recorder = new DeferredFakeRecorder();
  const rig = makeRig(true, () => recorder);
  const starting = rig.controller.start("token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  assert.ok(socket);
  socket.open();
  socket.receive({ t: "authenticated" });
  socket.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await new Promise<void>((resolve) => setImmediate(resolve));

  await rig.controller.dispose();
  recorder.completeStart();

  await assert.rejects(starting);
  assert.equal(recorder.stopped, true);
  assert.equal(rig.states.at(-1), "stopped");
});

test("WebSocket disconnect during authorization rejects start, stops early capture and sends no audio", async () => {
  const rig = makeRig();
  const starting = rig.controller.start("token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  assert.ok(socket);
  socket.open();
  rig.recorders[0]?.callback?.({ buffer: monoBuffer([0.1, 0.2]) });
  socket.disconnect();

  await assert.rejects(starting);
  assert.equal(rig.recorders[0]?.stopped, true);
  assert.equal(socket.sent.some((item) => JSON.parse(item).t === "audio"), false);
  assert.equal(rig.states.at(-1), "error");
});

test("audio captured before the provider is ready is buffered, then flushed in order before live audio", async () => {
  // Exact sample values: filtering and gain are covered by their own tests.
  const rig = makeRig(true, undefined, { conditionAudio: false });
  const starting = rig.controller.start("token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  assert.ok(socket);
  const recorder = rig.recorders[0];
  assert.equal(recorder?.started, true);
  socket.open();
  recorder?.callback?.({ buffer: monoBuffer([0.5]) });
  recorder?.callback?.({ buffer: monoBuffer([-0.5]) });
  assert.equal(socket.sent.filter((item) => JSON.parse(item).t === "audio").length, 0);
  socket.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await starting;
  recorder?.callback?.({ buffer: monoBuffer([0.25]) });

  const audio = socket.sent.map((item) => JSON.parse(item)).filter((item) => item.t === "audio");
  assert.deepEqual(audio.map((item) => item.audio), [[0.5], [-0.5], [0.25]].map((samples) => pcmBase64(samples)));
  assert.equal(rig.states.at(-1), "recording");
  await rig.controller.dispose();
});

test("pre-ready audio buffer is bounded and keeps the most recent audio", async () => {
  const rig = makeRig(true, undefined, { conditionAudio: false });
  const starting = rig.controller.start("token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  assert.ok(socket);
  socket.open();
  // Twenty-two one-second chunks exceed the twenty-second bound.
  for (let second = 0; second < 22; second += 1) {
    rig.recorders[0]?.callback?.({ buffer: monoBuffer(new Array(24_000).fill(second / 100)) });
  }
  socket.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await starting;

  const audio = socket.sent.map((item) => JSON.parse(item)).filter((item) => item.t === "audio");
  assert.equal(audio.length, 20);
  assert.equal(audio[0].audio, pcmBase64(new Array(24_000).fill(0.02)));
  await rig.controller.dispose();
});

test("keepalive pings continue while paused, and a silent gateway reconnects on resume then fails closed", async () => {
  const rig = makeRig(true, undefined, {
    keepaliveIntervalMs: 10,
    gatewaySilenceTimeoutMs: 45,
    reconnectDelaysMs: [15],
    maxReconnects: 1,
    readyTimeoutMs: 20,
  });
  const socket = await openSession(rig);
  rig.controller.pause();
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  assert.ok(socket.sent.some((item) => JSON.parse(item).t === "ping"));
  assert.equal(rig.states.at(-1), "paused");
  socket.receive({ t: "pong" });
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  assert.equal(rig.states.at(-1), "paused");
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
  assert.equal(socket.readyState, 3, "the silent connection was given up");
  assert.equal(rig.states.at(-1), "paused");
  assert.equal(rig.sockets.length, 1);
  rig.controller.resume();
  assert.equal(rig.states.at(-1), "reconnecting");
  assert.equal(rig.recorders[0]?.stopped, false);
  await new Promise<void>((resolve) => setTimeout(resolve, 80));
  assert.equal(rig.states.at(-1), "error");
  assert.equal(rig.recorders[0]?.stopped, true);
});

test("WebSocket disconnect during recording keeps the microphone and resumes the same session", async () => {
  const rig = makeRig(true, undefined, { reconnectDelaysMs: [10], maxReconnects: 2, conditionAudio: false });
  const socket = await openSession(rig);

  socket.disconnect();

  assert.equal(rig.recorders[0]?.stopped, false);
  assert.equal(rig.matches.length, 0);
  assert.equal(rig.states.at(-1), "reconnecting");
  rig.recorders[0]?.callback?.({ buffer: monoBuffer([0.25]) });

  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  const next = rig.sockets[1];
  assert.ok(next);
  next.open();
  next.receive({ t: "authenticated" });
  next.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await new Promise<void>((resolve) => setTimeout(resolve, 10));

  assert.equal(rig.states.at(-1), "recording");
  assert.equal(rig.recorders[0]?.stopped, false);
  assert.equal(rig.recorders.length, 1);
  const sent = next.sent.map((item) => JSON.parse(item));
  assert.equal(sent.find((item) => item.t === "auth")?.sessionId, "session-1");
  assert.equal(sent.some((item) => item.t === "audio"), true);
  await rig.controller.dispose();
});

test("speech not yet decoded when the socket drops is sent again first, decoded speech is not", async () => {
  const reconnectAfter = async (decodedBeforeDrop: boolean) => {
    const rig = makeRig(true, undefined, { reconnectDelaysMs: [10], maxReconnects: 2, conditionAudio: false });
    const socket = await openSession(rig);
    rig.recorders[0]?.callback?.({ buffer: monoBuffer([0.5]) });
    if (decodedBeforeDrop) socket.receive({ t: "transcript", text: "بسم الله", itemId: "a", isFinal: true });
    socket.disconnect();
    rig.recorders[0]?.callback?.({ buffer: monoBuffer([0.25]) });
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const next = rig.sockets[1];
    next.open();
    next.receive({ t: "authenticated" });
    next.receive({ t: "ready", audioSampleRateHz: 24_000 });
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    const audio = next.sent.map((item) => JSON.parse(item)).filter((item) => item.t === "audio").map((item) => item.audio as string);
    await rig.controller.dispose();
    return audio;
  };
  const replayed = await reconnectAfter(false);
  assert.equal(replayed.length, 2);
  assert.notEqual(replayed[0], replayed[1]);
  const decoded = await reconnectAfter(true);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0], replayed[1]);
});

test("a provider stream error reconnects, and a refusal does not", async () => {
  const rig = makeRig(true, undefined, { reconnectDelaysMs: [5], maxReconnects: 1, readyTimeoutMs: 15 });
  const socket = await openSession(rig);
  socket.receive({ t: "error", code: "PROVIDER_CLOSED", message: "انقطع اتصال خدمة التفريغ الحي" });
  assert.equal(rig.states.at(-1), "reconnecting");
  assert.equal(rig.recorders[0]?.stopped, false);

  await new Promise<void>((resolve) => setTimeout(resolve, 40));
  assert.equal(rig.states.at(-1), "error");
  assert.equal(rig.recorders[0]?.stopped, true);

  const refused = makeRig(true, undefined, { reconnectDelaysMs: [5], maxReconnects: 2 });
  const refusedSocket = await openSession(refused);
  refusedSocket.receive({ t: "error", code: "UNAUTHORIZED", message: "رمز الجلسة غير صالح" });
  assert.equal(refused.states.at(-1), "error");
  assert.equal(refused.sockets.length, 1);
  assert.equal(refused.recorders[0]?.stopped, true);
});

test("paused capture is stopped and the controller cannot silently reconnect", async () => {
  const rig = makeRig();
  const socket = await openSession(rig);

  rig.controller.pause();
  assert.equal(rig.states.at(-1), "paused");
  rig.controller.resume();
  assert.equal(rig.states.at(-1), "recording");
  await rig.controller.stop();
  assert.equal(rig.recorders[0]?.stopped, true);
  await assert.rejects(rig.controller.start("token", "session-2"));
  assert.equal(rig.sockets.length, 1);
});

// 240 samples stand for 100 ms, so one chunk is one step of the gain.
const RATE = 2_400;

test("automatic gain raises quiet speech, leaves loud speech and never clips", async () => {
  const { AutoGain } = await import("../lib/recitation/auto-gain");
  const gain = new AutoGain();
  const peak = (samples: Float32Array) => Math.max(...Array.from(samples, Math.abs));
  let quiet = new Float32Array();
  for (let chunk = 0; chunk < 30; chunk += 1) quiet = gain.apply(Float32Array.from({ length: 240 }, (_, i) => 0.06 * Math.sin(i / 5)), RATE);
  assert.ok(peak(quiet) > 0.25, "quiet speech is raised");
  assert.ok(peak(quiet) <= 0.06 * 16 + 1e-6, "gain is bounded");
  const loud = gain.apply(Float32Array.from({ length: 240 }, (_, i) => 0.9 * Math.sin(i / 5)), RATE);
  assert.ok(peak(loud) <= 1, "loud speech never clips");
});

test("automatic gain raises recitation under the breath above a quiet room", async () => {
  const { AutoGain } = await import("../lib/recitation/auto-gain");
  const gain = new AutoGain();
  const peak = (samples: Float32Array) => Math.max(...Array.from(samples, Math.abs));
  // A quiet room first, then a whisper at 1% of full scale.
  for (let chunk = 0; chunk < 20; chunk += 1) gain.apply(Float32Array.from({ length: 240 }, (_, i) => 0.001 * Math.sin(i * 1.7)), RATE);
  let whisper = new Float32Array();
  for (let chunk = 0; chunk < 30; chunk += 1) whisper = gain.apply(Float32Array.from({ length: 240 }, (_, i) => 0.01 * Math.sin(i / 5)), RATE);
  assert.ok(peak(whisper) > 0.1, "a whisper is raised well above its recorded level");
});

test("automatic gain is the same for 50 ms chunks as for 100 ms ones", async () => {
  const { AutoGain } = await import("../lib/recitation/auto-gain");
  // A quiet room, quiet recitation, then the room again, at 24 kHz.
  const audio = Float32Array.from({ length: 24_000 * 12 }, (_, i) => (i < 48_000 || i > 216_000 ? 0.001 : 0.05) * Math.sin(i / 5));
  const run = (size: number) => {
    const gain = new AutoGain();
    const out = new Float32Array(audio.length);
    for (let at = 0; at < audio.length; at += size) out.set(gain.apply(audio.slice(at, at + size), 24_000), at);
    return out;
  };
  const whole = run(2_400);
  const halves = run(1_200);
  const peakAt = (samples: Float32Array, second: number) => Math.max(...Array.from(samples.slice(second * 24_000, second * 24_000 + 2_400), Math.abs));
  for (const second of [1, 4, 6, 8, 10, 11]) {
    const ratio = peakAt(halves, second) / peakAt(whole, second);
    assert.ok(ratio > 0.9 && ratio < 1.1, `second ${second}: ${ratio}`);
  }
});

test("the time a word takes to show is measured from its end in the audio", async () => {
  const { LatencyStats } = await import("../lib/recitation/latency-stats");
  let now = 1_000;
  const stats = new LatencyStats(() => now);
  stats.connected();
  stats.sent(2);
  now += 40;
  stats.matched(1, 1_800); // ended 200 ms before the newest audio, 40 ms ago
  now += 12;
  stats.drawn();
  stats.drawn();
  stats.matched(1, 1_000); // the same place again is not a new word
  stats.matched(2, undefined); // an older server does not say where the word ends
  stats.connected(); // a new connection counts its audio from zero
  stats.sent(0.5);
  stats.matched(3, 400);
  assert.deepEqual(stats.summary(), { samples: 2, wordP50Ms: 100, wordP90Ms: 100, drawSamples: 1, drawP50Ms: 12, drawP90Ms: 12 });
});

test("speech filter keeps the speech band and removes hiss above it and DC below it", async () => {
  const { SpeechFilter } = await import("../lib/recitation/speech-filter");
  const rate = 24_000;
  const level = (hz: number, offset = 0) => {
    const filter = new SpeechFilter();
    let out = new Float32Array();
    // Several chunks, so the filter state carries over and settles.
    for (let chunk = 0; chunk < 10; chunk += 1) {
      out = filter.apply(Float32Array.from({ length: 2_400 }, (_, i) => offset + Math.sin((2 * Math.PI * hz * (chunk * 2_400 + i)) / rate)), rate);
    }
    return Math.max(...out.map(Math.abs));
  };
  assert.ok(level(1_000) > 0.95, "speech passes");
  assert.ok(level(10_000) < 0.15, "hiss that would alias at 16 kHz is removed");
  assert.ok(level(1_000, 0.5) < 1.1, "DC offset is removed");
});

const until = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function reopen(rig: ReturnType<typeof makeRig>, index: number) {
  await until(20);
  const socket = rig.sockets[index];
  assert.ok(socket);
  socket.open();
  socket.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await until(1);
  return socket;
}

test("a session paused while its connection is down reconnects only on resume, as the gateway refuses a paused one", async () => {
  const rig = makeRig(true, undefined, { reconnectDelaysMs: [5] });
  // Paused while a reconnect is waiting.
  (await openSession(rig)).disconnect();
  assert.equal(rig.controller.pause(), true);
  assert.equal(rig.controller.pause(), true, "a second pause is no failure");
  await until(20);
  assert.equal(rig.sockets.length, 1);
  assert.equal(rig.states.at(-1), "paused");
  assert.equal(rig.controller.resume(), true);
  assert.equal(rig.states.at(-1), "reconnecting", "not shown as recording before the connection is back");
  const second = await reopen(rig, 1);
  assert.equal(rig.states.at(-1), "recording");

  // Dropped while already paused.
  rig.controller.pause();
  second.disconnect();
  await until(20);
  assert.equal(rig.sockets.length, 2);
  assert.equal(rig.states.at(-1), "paused");
  rig.controller.resume();
  const third = await reopen(rig, 2);
  assert.equal(rig.states.at(-1), "recording");

  // Paused while the next connection is being opened.
  third.disconnect();
  await until(20);
  assert.equal(rig.sockets.length, 4);
  rig.controller.pause();
  await until(20);
  assert.equal(rig.sockets.length, 4);
  assert.equal(rig.states.at(-1), "paused");
  rig.controller.resume();
  await reopen(rig, 4);
  assert.equal(rig.states.at(-1), "recording");
  assert.equal(rig.recorders.length, 1, "the microphone is the same throughout");

  await rig.controller.dispose();
  assert.equal(rig.controller.pause(), false);
  assert.equal(rig.controller.resume(), false);
});

test("a partial left open by a dropped socket does not keep decoded speech for the next drop", async () => {
  const rig = makeRig(true, undefined, { conditionAudio: false, reconnectDelaysMs: [1] });
  const first = await openSession(rig);
  first.receive({ t: "transcript", itemId: "old", text: "بسم", isFinal: false });
  first.disconnect();
  await until(10);
  const second = rig.sockets[1];
  second.open();
  second.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await until(1);
  rig.recorders[0].callback?.({ buffer: monoBuffer([0.5, 0.5]) });
  second.receive({ t: "transcript", itemId: "new", text: "بسم", isFinal: true });
  second.disconnect();
  await until(10);
  const third = rig.sockets[2];
  third.open();
  third.receive({ t: "ready", audioSampleRateHz: 24_000 });
  await until(1);
  assert.equal(third.sent.some((raw) => JSON.parse(raw).t === "audio"), false);
  await rig.controller.dispose();
});

test("Tilawi is asked to settle once per pause of the reader, never mid-recitation or in silence", async () => {
  const rig = makeRig(true, undefined, { conditionAudio: false });
  const starting = rig.controller.start("user-session-token", "session-1");
  await new Promise<void>((resolve) => setImmediate(resolve));
  const socket = rig.sockets[0];
  socket.open();
  socket.receive({ t: "ready", provider: "tilawi", audioSampleRateHz: 24_000 });
  await starting;
  const hear = (level: number, seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 10); i += 1) rig.recorders[0].callback?.({ buffer: monoBuffer(new Array(2_400).fill(level)) });
  };
  const commits = () => socket.sent.filter((raw) => JSON.parse(raw).t === "commit").length;
  hear(0.1, 1);
  await until(250);
  assert.equal(commits(), 0);
  hear(0.0003, 1);
  await until(250);
  assert.equal(commits(), 1);
  hear(0.0003, 1);
  await until(250);
  assert.equal(commits(), 1);
  await rig.controller.dispose();
});

test("words read twice in the Quran are kept when the connection drops between them", async () => {
  const words = ["هيهات", "هيهات", "لما", "توعدون"].map((text, index) => ({
    surah: 23, ayah: 36, verseKey: "23:36", position: index + 1, displayText: text, normalizedText: text,
  }));
  const split = new NativeQuranLiveMatcher(words);
  split.feed("هيهات", "a", true);
  assert.equal(split.feed("هيهات لما توعدون", "b", true).stopped, false);
  // The same word decoded again after a reconnect is a repeat, and costs nothing.
  const replayed = new NativeQuranLiveMatcher(words);
  replayed.feed("هيهات هيهات", "a", true);
  assert.equal(replayed.feed("هيهات لما توعدون", "b", true).stopped, false);
  assert.equal(replayed.finish().confirmedMistakes, 0);
});
