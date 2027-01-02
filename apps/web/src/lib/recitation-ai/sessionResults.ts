import type { RecitationMistakeKind, RecitationStateEngine, RecitationSummary } from "./recitationStateEngine";

const MIN_ACCURACY_SAMPLE = 20;

type Ayah = ReturnType<RecitationStateEngine["ayahResults"]>[number];
type Mistake = ReturnType<RecitationStateEngine["mistakeRecords"]>[number];

/** What a reader did at one place before going on to read another. */
export interface PlaceResults { ayahs: Ayah[]; mistakes: Mistake[] }

/**
 * Closes a place the reader has left. Ayahs with no word read right come from the first words
 * of the new place judged against the old one, as does the stop he was on: neither is kept.
 */
export function closePlace(engine: RecitationStateEngine): PlaceResults {
  const hold = engine.strictHoldAt;
  const stop = hold === null ? null : engine.mistakeAt(hold)?.word ?? null;
  engine.finalize();
  const ayahs = engine.ayahResults()
    .map((ayah) => (stop?.verseKey === ayah.verseKey ? { ...ayah, confirmed: Math.max(0, ayah.confirmed - 1) } : ayah))
    .filter((ayah) => ayah.correctWords > 0);
  const kept = new Set(ayahs.map((ayah) => ayah.verseKey));
  const mistakes = engine.mistakeRecords().filter((mistake) => kept.has(mistake.verseKey)
    && !(stop && stop.verseKey === mistake.verseKey && stop.position === mistake.position));
  return { ayahs, mistakes };
}

/** The session's summary with the places read before the last one. */
export function withEarlierPlaces(summary: RecitationSummary, earlier: readonly PlaceResults[]): RecitationSummary {
  if (!earlier.length) return summary;
  const total: RecitationSummary = { ...summary, mistakesByKind: { ...summary.mistakesByKind } };
  for (const { ayahs, mistakes } of earlier) {
    total.ayahsCovered += ayahs.length;
    for (const ayah of ayahs) {
      total.correctFirstTry += ayah.correctWords;
      total.confirmedMistakes += ayah.confirmed;
      total.correctedMistakes += ayah.corrected;
      total.peeks += ayah.peeks;
      total.wordsHeard += ayah.correctWords + ayah.confirmed + ayah.corrected;
    }
    for (const { kind, status } of mistakes) {
      if (status === "dismissed") total.dismissed += 1;
      else total.mistakesByKind[kind as RecitationMistakeKind] = (total.mistakesByKind[kind] ?? 0) + 1;
    }
  }
  const assessed = total.correctFirstTry + total.confirmedMistakes + total.correctedMistakes;
  total.accuracyPercent = assessed >= MIN_ACCURACY_SAMPLE ? Math.round((total.correctFirstTry / assessed) * 100) : null;
  return total;
}

/** The surahs with a word read right, in the order they were read. */
export function surahsRead(ayahs: readonly { verseKey: string; correctWords: number }[]): number[] {
  return [...new Set(ayahs.filter((ayah) => ayah.correctWords > 0).map((ayah) => Number(ayah.verseKey.split(":")[0])))];
}
