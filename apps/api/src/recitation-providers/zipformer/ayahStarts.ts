interface WordRef { surah: number; ayah: number; word: number }

/** First word of every ayah, by its number in the mushaf. */
export class AyahStarts {
  private readonly starts = new Map<string, number>();
  private readonly keys: { surah: number; ayah: number; start: number }[] = [];
  readonly words: number;

  constructor(rows: readonly (readonly [key: string, words: readonly string[], ...rest: unknown[]])[]) {
    let start = 0;
    for (const [key, words] of rows) {
      const [surah, ayah] = key.split(":").map(Number);
      this.starts.set(key, start);
      this.keys.push({ surah, ayah, start });
      start += words.length;
    }
    this.words = start;
  }

  number({ surah, ayah, word }: WordRef) {
    const start = this.starts.get(`${surah}:${ayah}`);
    return start === undefined ? null : start + word - 1;
  }

  ayahOf(place: number) {
    let low = 0;
    let high = this.keys.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.keys[middle].start <= place) low = middle;
      else high = middle - 1;
    }
    return this.keys[low];
  }
}
