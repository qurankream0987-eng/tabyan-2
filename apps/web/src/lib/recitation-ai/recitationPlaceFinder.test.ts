import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RecitationPlaceFinder } from "@workspace/tabyan-domain/recitation-place-finder";
import { NativeQuranLiveMatcher } from "@workspace/tabyan-domain/native-recitation-matcher";
import { buildSearchIndex, quranVocabulary, type SearchRow } from "@workspace/tabyan-domain/quran-search";
import type { CanonicalQuranWord } from "./canonicalWords";
import { closePlace, withEarlierPlaces } from "./sessionResults";

const rows = (JSON.parse(readFileSync(resolve(__dirname, "../../../public/mushaf/v1/quran-words/search-index.json"), "utf8")) as { rows: SearchRow[] }).rows;
const index = buildSearchIndex(rows);
const vocabulary = quranVocabulary(rows);
const words = rows.flatMap(([verseKey, page, text]) => {
  const [surah, ayah] = verseKey.split(":").map(Number);
  return text.split(" ").map((word, i) => ({ verseKey, surah, ayah, position: i + 1, page, normalizedText: word, displayText: word }) as unknown as CanonicalQuranWord);
});
const BASMALA = ["بسم", "الله", "الرحمان", "الرحيم"];
const surahWords = (surah: number) => words.filter((word) => word.surah === surah);
const text = (list: CanonicalQuranWord[]) => list.map((word) => word.normalizedText);

/** The reader screen without the screen: a judge on the open page and the finder that moves it. */
function reader(openPage: number, withFinder = true) {
  const finder = withFinder ? new RecitationPlaceFinder(index) : null;
  let start = 0;
  let item = 0;
  let held: string[] = [];
  const open = (page: number) => new NativeQuranLiveMatcher(words.filter((word) => word.page === page || word.page === page + 1), {
    isQuranWord: (word: string) => vocabulary.has(word),
  });
  const state = { page: openPage, judge: open(openPage), moves: [] as string[], left: [] as ReturnType<typeof closePlace>[], waited: [] as number[] };
  const say = (list: string[]) => {
    for (const word of list) {
      const next = state.judge.engine.strictHoldAt ?? state.judge.matcher.committedIndex();
      const place = finder?.hear(word, {
        next: state.judge.matcher.wordAt(next) ?? state.judge.matcher.wordAt(next - 1),
        atEnd: !state.judge.matcher.wordAt(next),
        placed: next - start,
        visiblePage: state.page,
      });
      if (!place) {
        held.push(word);
        if (finder?.undecided) continue;
        for (const late of held) state.judge.feed(late, `i${item++}`, true, [0.95]);
        held = [];
        continue;
      }
      held = [];
      state.waited.push(place.heard.length);
      state.left.push(closePlace(state.judge.engine));
      state.page = place.page;
      state.judge = open(place.page);
      state.judge.setStartPosition(place);
      start = state.judge.matcher.committedIndex();
      finder!.reset();
      state.moves.push(`${place.verseKey}:${place.position}`);
      state.judge.feed(place.heard.join(" "), `i${item++}`, true);
    }
  };
  return { state, say };
}

describe("following a reader who reads another place than the open one", () => {
  it("stays stuck without the finder (what a reader of another surah met)", () => {
    const { state, say } = reader(1, false);
    say([...BASMALA, ...text(surahWords(67)).slice(0, 30)]);
    expect(state.judge.engine.strictHoldAt).not.toBeNull();
  });

  it("follows every surah from its first word while al-Fatiha is open, without a mistake", () => {
    const wrong: string[] = [];
    for (let surah = 2; surah <= 114; surah += 1) {
      const { state, say } = reader(1);
      const said = surahWords(surah).slice(0, 30);
      say([...(surah === 9 ? [] : BASMALA), ...text(said)]);
      const last = said.at(-1)!;
      const at = state.judge.matcher.wordAt(state.judge.matcher.committedIndex() - 1);
      if (at?.verseKey !== last.verseKey || state.judge.flaggedWords().length) {
        wrong.push(`${surah} at ${at?.verseKey} moves ${state.moves.join(",")} flags ${state.judge.flaggedWords().map((f) => f.key).join(",")}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it("follows every surah opened from the index, which may start in the middle of its page", () => {
    const wrong: string[] = [];
    for (let surah = 1; surah <= 114; surah += 1) {
      const said = surahWords(surah).slice(0, 30);
      const { state, say } = reader(said[0].page);
      say([...(surah === 9 || surah === 1 ? [] : BASMALA), ...text(said)]);
      const at = state.judge.matcher.wordAt(state.judge.matcher.committedIndex() - 1);
      if (at?.verseKey !== said.at(-1)!.verseKey || state.judge.flaggedWords().length) wrong.push(`${surah} at ${at?.verseKey} moves ${state.moves.join(",")} flags ${state.judge.flaggedWords().map((f) => f.key + f.kind).join(",")}`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it("tells surahs apart by their opening letters, whatever is misheard after them", () => {
    const { state, say } = reader(1);
    say(["الر", "تلك", "ايات", "الكتاب", "المبين", "اكان", "للناس", "قرءانا", "عربيا", "لعلكم", "تعقلون"]);
    expect(state.moves).toEqual(["12:1:1"]);
  });

  it("never moves a reader who reads on from the open page", () => {
    for (const page of [1, 2, 50, 106, 293, 440, 502, 531, 562, 582, 596, 601]) {
      const { state, say } = reader(page);
      say(["اعوذ", "بالله", "من", "الشيطان", "الرجيم"]);
      say(text(words.filter((word) => word.page === page || word.page === page + 1)));
      expect([page, state.moves]).toEqual([page, []]);
    }
  }, 120_000);

  it("goes on to another surah after one is read, and keeps the first one's result", () => {
    const { state, say } = reader(1);
    say(text(surahWords(1)));
    say([...BASMALA, ...text(surahWords(112)), ...BASMALA, ...text(surahWords(113))]);
    expect(state.moves).toEqual(["112:1:1"]);
    expect(state.judge.matcher.wordAt(state.judge.matcher.committedIndex() - 1)?.verseKey).toBe("113:5");
    const total = withEarlierPlaces(state.judge.engine.summary(), state.left);
    expect(state.left.flatMap((place) => place.ayahs).map((ayah) => ayah.verseKey)).toEqual(["1:1", "1:2", "1:3", "1:4", "1:5", "1:6", "1:7"]);
    expect(total.confirmedMistakes + total.correctedMistakes).toBe(0);
    expect(total.correctFirstTry).toBe(29 + 15 + 23);
  });

  it("after al-Fatiha goes to whichever surah is begun, from its first words and with no mistake", () => {
    const wrong: string[] = [];
    const waited: number[] = [];
    for (const between of [[], ["امين"], BASMALA]) {
      for (let surah = 1; surah <= 114; surah += 1) {
        const { state, say } = reader(1);
        const said = surah === 1 ? surahWords(1).slice(4) : surahWords(surah).slice(0, 24);
        say(text(surahWords(1)));
        say([...between, ...text(said)]);
        waited.push(...state.waited);
        const at = state.judge.matcher.wordAt(state.judge.matcher.committedIndex() - 1);
        const flags = [...state.left.flatMap((place) => place.mistakes), ...state.judge.flaggedWords()];
        if (at?.verseKey !== said.at(-1)!.verseKey || flags.length) wrong.push(`${between.length}/${surah} at ${at?.verseKey} moves ${state.moves.join(",")} flags ${JSON.stringify(flags)}`);
      }
    }
    waited.sort((a, b) => a - b);
    // Most surahs are known by two words; five were needed before.
    expect(waited[waited.length >> 1]).toBeLessThanOrEqual(2);
    expect(wrong).toEqual([]);
  }, 120_000);

  it("after a surah goes to an ayah inside another one", () => {
    for (const [surah, ayah] of [[2, 255], [18, 10], [36, 12], [24, 35], [59, 22]]) {
      const { state, say } = reader(1);
      say(text(surahWords(1)));
      say(text(words.filter((word) => word.surah === surah && (word.ayah === ayah || word.ayah === ayah + 1))));
      expect(state.judge.matcher.wordAt(state.judge.matcher.committedIndex() - 1)?.verseKey).toBe(`${surah}:${ayah + 1}`);
      expect(state.judge.flaggedWords()).toEqual([]);
    }
  });

  it("goes on after the last surah, and still stops on a wrong first ayah of the next", () => {
    const last = reader(604);
    last.say(text(surahWords(114)));
    last.say([...BASMALA, ...text(surahWords(67)).slice(0, 12)]);
    expect(last.state.moves).toEqual(["114:1:1", "67:1:1"]);
    const slip = reader(562);
    slip.say(["تبارك", "الذي", "نبيه", "الملك"]);
    expect(slip.state.judge.engine.strictHoldAt).not.toBeNull();
  });

  it("knows a surah by its letters when its first words are heard badly, as from a phone", () => {
    const heard: [string, string][] = [
      ["108", "نادينا الكوثر فصل ربك وانحر ان شانئك هو الابتر"],
      ["86", "السماء وطا رزقا وما ادرياكم الطارق النجم الثاقب ان كل نفس"],
      ["106", "لله ريب الا فيهم رحلة الشتاء والصيف فليعبدوا رب هاذا البيت"],
      ["98", "يكن الذين كفروا من اهل الكتاب والمشركين منفكين حتيا تاتيهم"],
      ["54", "تسعة والقمر وما يروا اية يعرضوا ويقولوا سحر مستمر"],
    ];
    for (const [surah, words] of heard) {
      for (const before of [surahWords(1), surahWords(1).filter((word) => word.ayah < 5)]) {
        const { state, say } = reader(1);
        say(text(before));
        say(words.split(" "));
        expect([surah, state.moves.length, state.moves[0]?.split(":")[0]]).toEqual([surah, 1, surah]);
        expect(state.judge.engine.strictHoldAt).toBeNull();
      }
    }
  });

  it("does not take one surah for another that opens almost alike", () => {
    const { state, say } = reader(1);
    say(text(surahWords(1)));
    say(["الم", "تلك", "ايات", "الكتاب", "الحكيم"]); // Yunus, its «الر» misheard as the «الم» of Luqman.
    expect(state.moves).toEqual([]);
    say(["اكان", "للناس", "عجبا", "ان", "اوحينا"]);
    expect(state.moves.map((move) => move.split(":")[0])).toEqual(["10"]);
  });

  it("goes to another surah from the middle of one, after a few words", () => {
    const { state, say } = reader(1);
    say(text(surahWords(1).filter((word) => word.ayah < 4)));
    say(["تبارك", "الذي", "بيده", "الملك"]);
    expect(state.moves).toEqual(["67:1:1"]);
  });

  it("has the page of the surah being begun ready before moving", () => {
    const finder = new RecitationPlaceFinder(index);
    const at = { next: { verseKey: "2:1", position: 1 }, placed: 29, visiblePage: 1 };
    expect(finder.likelyPage).toBeNull();
    for (const word of ["قد", "سمع"]) expect(finder.hear(word, at)?.verseKey ?? "58:1").toBe("58:1");
    expect(finder.likelyPage).toBe(542);
  });

  it("lets a reader begin at any ayah of the open page", () => {
    for (const [page, surah, ayah] of [[1, 1, 2], [1, 1, 5], [562, 67, 5], [3, 2, 8], [50, 3, 3]]) {
      const { state, say } = reader(page);
      say(text(surahWords(surah).filter((word) => word.ayah >= ayah)).slice(0, 14));
      expect([surah, ayah, state.moves]).toEqual([surah, ayah, [`${surah}:${ayah}:1`]]);
      expect(state.judge.engine.strictHoldAt).toBeNull();
      expect(state.judge.engine.mistakeRecords()).toEqual([]);
    }
    const { state, say } = reader(1);
    say(["اعوذ", "بالله", "من", "الشيطان", "الرجيم", "الحمد", "لله", "رب", "العالمين"]);
    expect([state.moves, state.judge.engine.strictHoldAt]).toEqual([["1:2:1"], null]);
  });

  it("still stops a reader whose first words are wrong or left out", () => {
    const wrong = reader(1);
    wrong.say([...BASMALA.slice(0, 2), "الرحيم", "الحمد", "لله"]);
    expect(wrong.state.judge.engine.strictHoldAt).not.toBeNull();
    const middle = reader(2);
    middle.say(["الكتاب", "لا", "ريب"]); // «ذلك» left out.
    expect(middle.state.moves).toEqual([]);
    expect(middle.state.judge.engine.strictHoldAt).not.toBeNull();
  });

  it("still stops a followed reader who skips an ayah or slips into another surah", () => {
    const skipped = reader(562);
    const mulk = surahWords(67);
    skipped.say(text(mulk.filter((word) => word.ayah <= 2)));
    skipped.say(text(mulk.filter((word) => word.ayah >= 4 && word.ayah <= 5)));
    expect(skipped.state.moves).toEqual([]);
    expect(skipped.state.judge.engine.strictHoldAt).not.toBeNull();
    const slipped = reader(562);
    slipped.say(text(mulk.filter((word) => word.ayah <= 2)));
    slipped.say(text(words.filter((word) => word.surah === 36 && word.ayah >= 38 && word.ayah <= 40)));
    expect(slipped.state.moves).toEqual([]);
    expect(slipped.state.judge.engine.strictHoldAt).not.toBeNull();
  });
});

it("the search index and the page words number words alike", () => {
  for (const page of [1, 2, 187, 440, 604]) {
    const stored = JSON.parse(readFileSync(resolve(__dirname, `../../../public/mushaf/v1/quran-words/pages/${page}.json`), "utf8")) as { words: { verseKey: string; position: number }[] };
    expect(stored.words.map((word) => `${word.verseKey}:${word.position}`)).toEqual(words.filter((word) => word.page === page).map((word) => `${word.verseKey}:${word.position}`));
  }
});

describe("knowing the surah sooner", () => {
  /** Al-Fatiha read to its end, with its last word still the one before `next`. */
  const afterFatiha = () => {
    const finder = new RecitationPlaceFinder(index);
    const fatiha = surahWords(1);
    fatiha.forEach((word, i) => finder.hear(word.normalizedText, { next: word, atEnd: false, placed: i, visiblePage: 1 }));
    const next = words.find((word) => word.surah === 2)!;
    return { finder, place: { next, atEnd: false, placed: fatiha.length, visiblePage: 1 } };
  };

  it("needs one word only when no other surah opens with it", () => {
    const { finder, place } = afterFatiha();
    expect(finder.hear("والعصر", place)?.verseKey).toBe("103:1");
    for (const shared of ["قل", "اذا", "الحمد", "انا", "الرحمان"]) expect([shared, afterFatiha().finder.hear(shared, place)]).toEqual([shared, null]);
  });

  it("opens the page from a partial transcript and remembers nothing of it", () => {
    const { finder, place } = afterFatiha();
    const page = words.find((word) => word.surah === 103)!.page;
    expect(finder.foresee("والعصر ان", place)).toBe(page);
    expect(finder.foresee("والعصر ان", place)).toBe(page);
    expect(finder.foresee("وا", place)).toBeNull();
    expect(finder.hear("والعصر", place)?.verseKey).toBe("103:1");
  });

  it("foresees nothing in the middle of a surah", () => {
    const finder = new RecitationPlaceFinder(index);
    const at = words.findIndex((word) => word.verseKey === "2:100");
    for (let i = at; i < at + 20; i += 1) {
      const place = { next: words[i], atEnd: false, placed: i - at, visiblePage: words[i].page };
      expect(finder.foresee("والعصر ان الانسان لفي", place)).toBeNull();
      finder.hear(words[i].normalizedText, place);
    }
  });
});
