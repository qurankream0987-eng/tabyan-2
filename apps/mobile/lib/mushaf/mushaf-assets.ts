/**
 * Mushaf page data, page fonts and canonical recitation words.
 *
 * Page layouts, recitation words and the search index ship inside the app in one data pack
 * (assets/mushaf/mushaf-data.mpack, see lib/mushaf/mushaf-pack.ts and
 * scripts/build-mushaf-pack.mjs), read one entry at a time on demand. If the pack cannot be
 * read, or holds another text version, the same file is fetched from the site.
 *
 * Each page has its own QCF v2 font; Android cannot load woff2, so the app uses the TTF copy
 * of the same font set. The fonts are too large to ship (153 MB), so they are downloaded once
 * and cached, and the fonts of nearby pages are warmed in the background.
 */
import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";
import * as Font from "expo-font";
import type { CanonicalQuranWord } from "@workspace/tabyan-domain/quran-live-matcher";
import type { MushafPageData } from "@workspace/tabyan-domain/mushaf-page-data";
import { pageOfAyah } from "@workspace/tabyan-domain/mushaf-page-index";
import { buildSearchIndex, type QuranSearchIndex, type SearchRow } from "@workspace/tabyan-domain/quran-search";
import { normalizeQuranText } from "../recitation/quran-normalizer";
import { recitedWords } from "@workspace/tabyan-domain/recited-words";
import { setQuranVocabulary } from "../recitation/quran-vocabulary";
import { apiOrigin } from "../trpc";
import { openMushafPack, type MushafPack } from "./mushaf-pack";
import mushafPackAsset from "../../assets/mushaf/mushaf-data.mpack";

export const QURAN_TEXT_VERSION = "qdc-uthmani-hafs-word-text-v1";

/** A matcher word that also knows where it sits on the printed page. */
export interface MushafCanonicalWord extends CanonicalQuranWord {
  page: number;
  line: number;
}

interface StoredPageWords {
  version: string;
  page: number;
  words: Omit<MushafCanonicalWord, "normalizedText">[];
}

export function mushafAssetUrl(path: string) {
  // EXPO_PUBLIC_MUSHAF_ORIGIN lets a development build load the assets from a local copy.
  const origin = process.env.EXPO_PUBLIC_MUSHAF_ORIGIN ?? apiOrigin();
  return `${origin.replace(/\/+$/, "")}/mushaf/${path}`;
}

/** Caches one request per key; a failed request is forgotten so a retry refetches. */
function memoized<T>(load: (page: number) => Promise<T>) {
  const cache = new Map<number, Promise<T>>();
  return (page: number) => {
    let request = cache.get(page);
    if (!request) {
      request = load(page);
      request.catch(() => cache.delete(page));
      cache.set(page, request);
    }
    return request;
  };
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(mushafAssetUrl(path));
  if (!response.ok) throw new Error(`Mushaf asset ${path} failed (HTTP ${response.status})`);
  return (await response.json()) as T;
}

const PAGE_COUNT = 604;

let localPack: Promise<MushafPack> | null = null;

/** Opens the bundled data pack once; a failure is forgotten so a later call retries. */
function openLocalPack() {
  localPack ??= (async () => {
    const asset = await Asset.fromModule(mushafPackAsset).downloadAsync();
    const uri = asset.localUri ?? asset.uri;
    if (!uri.startsWith("file:")) throw new Error("Mushaf data pack is not on the device");
    return openMushafPack((position, length) =>
      FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64, position, length }),
    );
  })().catch((error: unknown) => {
    localPack = null;
    throw error;
  });
  return localPack;
}

/** Reads from the bundled pack, else from the site. `check` rejects data in an unexpected shape. */
async function loadLocalFirst<T>(readLocal: (pack: MushafPack) => Promise<unknown>, path: string, check: (data: T) => boolean): Promise<T> {
  try {
    const data = (await readLocal(await openLocalPack())) as T;
    if (check(data)) return data;
  } catch {
    // fall back to the network copy below
  }
  return fetchJson<T>(path);
}

export function pageFontFamily(page: number) {
  return `QCF2_p${page}`;
}

const loadPageData = memoized((page) =>
  loadLocalFirst<MushafPageData>((pack) => pack.readLayout(page), `pages/${page}.json`, (data) => data?.p === page),
);

/** A page's layout; opening a page also warms the fonts of the pages around it. */
export function loadMushafPage(page: number) {
  // The page's own font first: neighbours warm once it is in, never competing with it.
  void ensurePageFont(page).catch(() => undefined).then(() => prefetchPageFonts(nearbyPages(page)));
  return loadPageData(page);
}

/** The first bytes of a TrueType font, base64. */
const TRUETYPE_SIGNATURE = "AAEAAA==";
const FONT_CACHE_DIR = `${FileSystem.cacheDirectory}mushaf-fonts-qcf2/`;

/**
 * Downloads a page font and keeps it only if it really is a font. The site answers an
 * unknown path with its HTML page and status 200, and expo-font would cache that for good
 * under the URL, leaving the page drawn in a fallback font.
 */
async function pageFontFile(page: number) {
  const target = `${FONT_CACHE_DIR}p${page}.ttf`;
  if ((await FileSystem.getInfoAsync(target)).exists) return target;
  await FileSystem.makeDirectoryAsync(FONT_CACHE_DIR, { intermediates: true });
  const partial = `${target}.part`;
  const { status } = await FileSystem.downloadAsync(mushafAssetUrl(`fonts-android/p${page}.ttf`), partial);
  const signature = await FileSystem.readAsStringAsync(partial, { encoding: FileSystem.EncodingType.Base64, position: 0, length: 4 });
  if (status !== 200 || signature !== TRUETYPE_SIGNATURE) {
    await FileSystem.deleteAsync(partial, { idempotent: true });
    throw new Error(`Mushaf font for page ${page} is not a font (HTTP ${status})`);
  }
  await FileSystem.moveAsync({ from: partial, to: target });
  return target;
}

export const ensurePageFont = memoized(async (page) => {
  const family = pageFontFamily(page);
  if (!Font.isLoaded(family)) await Font.loadAsync({ [family]: { uri: await pageFontFile(page) } });
});

/** At most this many background font downloads at once, so prefetching never floods the network. */
const FONT_PREFETCH_CONCURRENCY = 2;
const fontPrefetchQueue: number[] = [];
let fontPrefetchesRunning = 0;

function nearbyPages(page: number, radius = 2) {
  const pages: number[] = [];
  for (let offset = 1; offset <= radius; offset++) pages.push(page + offset, page - offset);
  return pages.filter((p) => p >= 1 && p <= PAGE_COUNT);
}

/**
 * Warms page fonts in the background: newest requests go first, a page already loaded or queued
 * is skipped, and failures are ignored (the page retries when it is opened).
 */
export function prefetchPageFonts(pages: number[]) {
  const wanted = pages.filter((page) => Number.isInteger(page) && page >= 1 && page <= PAGE_COUNT && !Font.isLoaded(pageFontFamily(page)));
  if (wanted.length === 0) return;
  const queued = new Set(wanted);
  const rest = fontPrefetchQueue.filter((page) => !queued.has(page));
  fontPrefetchQueue.splice(0, fontPrefetchQueue.length, ...new Set(wanted), ...rest);
  pumpFontPrefetch();
}

function pumpFontPrefetch() {
  while (fontPrefetchesRunning < FONT_PREFETCH_CONCURRENCY && fontPrefetchQueue.length > 0) {
    const page = fontPrefetchQueue.shift()!;
    if (Font.isLoaded(pageFontFamily(page))) continue;
    fontPrefetchesRunning++;
    ensurePageFont(page)
      .catch(() => undefined)
      .finally(() => {
        fontPrefetchesRunning--;
        pumpFontPrefetch();
      });
  }
}

const loadPageWords = memoized(async (page): Promise<MushafCanonicalWord[]> => {
  const isPageWords = (data: StoredPageWords) => data?.version === QURAN_TEXT_VERSION && data.page === page && Array.isArray(data.words);
  const data = await loadLocalFirst<StoredPageWords>((pack) => pack.readWords(page), `quran-words/pages/${page}.json`, isPageWords);
  if (!isPageWords(data)) {
    throw new Error(`Quran words for page ${page} are not in the expected format`);
  }
  return recitedWords(data.words);
});

/**
 * The words of a surah range, numbered exactly like the Mushaf page glyphs, so
 * matcher feedback keys (`verseKey:position`) colour the right word on the page.
 */
/**
 * The words from `surah:startAyah` through `endSurah:endAyah` in reading order. The end may be
 * in a later surah (a reader who goes on past the end of one); by default it is in the same one.
 */
/** Pages of a recitation range, for warming their fonts once the reader's page is shown. */
export function rangePages(surah: number, startAyah: number, endAyah: number, endSurah = surah) {
  const firstPage = pageOfAyah(surah, startAyah);
  const lastPage = Math.max(firstPage, pageOfAyah(endSurah, endAyah));
  return Array.from({ length: lastPage - firstPage + 1 }, (_, index) => firstPage + index);
}

export async function loadRangeWords(surah: number, startAyah: number, endAyah: number, endSurah = surah) {
  const firstPage = pageOfAyah(surah, startAyah);
  const lastPage = Math.max(firstPage, pageOfAyah(endSurah, endAyah));
  const pages = Array.from({ length: lastPage - firstPage + 1 }, (_, index) => firstPage + index);
  const words = (await Promise.all(pages.map(loadPageWords))).flat();
  const after = (word: { surah: number; ayah: number }, s: number, a: number) => word.surah > s || (word.surah === s && word.ayah >= a);
  const before = (word: { surah: number; ayah: number }, s: number, a: number) => word.surah < s || (word.surah === s && word.ayah <= a);
  return words
    .filter((word) => after(word, surah, startAyah) && before(word, endSurah, endAyah))
    .sort((a, b) => a.surah - b.surah || a.ayah - b.ayah || a.position - b.position);
}

const SEARCH_INDEX_VERSION = "tabyan-quran-search-v1";
interface StoredSearchIndex {
  version: string;
  rows: SearchRow[];
}

let searchIndex: Promise<QuranSearchIndex> | null = null;

/** The Quran search index (about 850 KB), loaded on the first search only. */
export function loadSearchIndex() {
  const isSearchIndex = (data: StoredSearchIndex) => data?.version === SEARCH_INDEX_VERSION && Array.isArray(data.rows);
  searchIndex ??= loadLocalFirst<StoredSearchIndex>((pack) => pack.readSearchIndex(), "quran-words/search-index.json", isSearchIndex)
    .then((data) => {
      if (!isSearchIndex(data)) throw new Error("Quran search index is not in the expected format");
      setQuranVocabulary(data.rows);
      return buildSearchIndex(data.rows);
    })
    .catch((error: unknown) => {
      searchIndex = null;
      throw error;
    });
  return searchIndex;
}
