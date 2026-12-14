import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain ESM build script without type declarations
import { buildMushafPack } from "../scripts/build-mushaf-pack.mjs";
import { pageOfAyah } from "@workspace/tabyan-domain/mushaf-page-index";
import { base64ToBytes, decodeUtf8, openMushafPack, type ReadRange } from "../lib/mushaf/mushaf-pack";

const SOURCE = join(__dirname, "../../web/public/mushaf");
const PACK_FILE = join(__dirname, "../assets/mushaf/mushaf-data.mpack");

/** Reads a byte range of a file as base64, like expo-file-system's readAsStringAsync. */
function fileRange(path: string): ReadRange & { calls: number } {
  const read = Object.assign(
    async (position: number, length: number) => {
      read.calls++;
      const handle = await open(path, "r");
      try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        return buffer.subarray(0, bytesRead).toString("base64");
      } finally {
        await handle.close();
      }
    },
    { calls: 0 },
  );
  return read;
}

const sourceJson = (path: string) => JSON.parse(readFileSync(join(SOURCE, path), "utf8"));

describe("mushaf data pack", () => {
  it("decodes base64 and UTF-8 without platform helpers", () => {
    const text = "بِسْمِ ٱللَّهِ ﱁ 𝄞 abc";
    const bytes = base64ToBytes(Buffer.from(text, "utf8").toString("base64"));
    expect(Buffer.from(bytes).toString("utf8")).toBe(text);
    const saved = globalThis.TextDecoder;
    try {
      // @ts-expect-error simulate a runtime without TextDecoder
      delete globalThis.TextDecoder;
      expect(decodeUtf8(bytes)).toBe(text);
    } finally {
      globalThis.TextDecoder = saved;
    }
  });

  it("builds a pack the reader opens entry by entry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mushaf-pack-"));
    mkdirSync(join(dir, "pages"));
    mkdirSync(join(dir, "quran-words", "pages"), { recursive: true });
    for (const page of [1, 2]) {
      writeFileSync(join(dir, "pages", `${page}.json`), JSON.stringify({ p: page, v: [{ k: `1:${page}`, w: [[1, 2, 0, "ﱁ"]] }] }, null, 2));
      writeFileSync(join(dir, "quran-words", "pages", `${page}.json`), JSON.stringify({ version: "v-test", page, words: [{ displayText: "بِسْمِ" }] }));
    }
    writeFileSync(join(dir, "quran-words", "search-index.json"), JSON.stringify({ version: "s-test", rows: [["1:1", 1, "بسم"]] }));
    const file = join(dir, "test.mpack");
    writeFileSync(file, buildMushafPack(dir, 2));

    const pack = await openMushafPack(fileRange(file));
    expect(pack.header).toMatchObject({ pageCount: 2, quranTextVersion: "v-test", searchVersion: "s-test" });
    expect(await pack.readLayout(2)).toEqual({ p: 2, v: [{ k: "1:2", w: [[1, 2, 0, "ﱁ"]] }] });
    expect(await pack.readWords(1)).toEqual({ version: "v-test", page: 1, words: [{ displayText: "بِسْمِ" }] });
    expect(await pack.readSearchIndex()).toEqual({ version: "s-test", rows: [["1:1", 1, "بسم"]] });
    await expect(pack.readLayout(3)).rejects.toThrow(/no layout/);
  });

  it("rejects a file that is not a pack or is cut short", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mushaf-pack-"));
    writeFileSync(join(dir, "html"), "<!doctype html><html>…</html>");
    await expect(openMushafPack(fileRange(join(dir, "html")))).rejects.toThrow(/Not a Mushaf pack/);
    const pack = readFileSync(PACK_FILE);
    writeFileSync(join(dir, "short"), pack.subarray(0, 20_000));
    const short = await openMushafPack(fileRange(join(dir, "short")));
    await expect(short.readWords(604)).rejects.toThrow(/read \d+ of \d+ bytes/);
  });

  it("the shipped pack matches the site's files", async () => {
    const pack = await openMushafPack(fileRange(PACK_FILE));
    expect(pack.header.pageCount).toBe(604);
    for (const page of [1, 2, 293, 604]) {
      expect(await pack.readLayout(page)).toEqual(sourceJson(`pages/${page}.json`));
      expect(await pack.readWords(page)).toEqual(sourceJson(`quran-words/pages/${page}.json`));
    }
    expect(await pack.readSearchIndex()).toEqual(sourceJson("quran-words/search-index.json"));
  });
});

const mocks = vi.hoisted(() => ({
  packUri: "" as string,
  readFails: false,
  loaded: new Set<string>(),
  downloads: [] as number[],
  activeDownloads: 0,
  maxActiveDownloads: 0,
  fetched: [] as string[],
}));

vi.mock("../assets/mushaf/mushaf-data.mpack", () => ({ default: 1 }));
vi.mock("../lib/trpc", () => ({ apiOrigin: () => "https://site.test" }));
vi.mock("expo-asset", () => ({
  Asset: { fromModule: () => ({ downloadAsync: async () => ({ localUri: mocks.packUri, uri: mocks.packUri }) }) },
}));
vi.mock("expo-font", () => ({
  isLoaded: (family: string) => mocks.loaded.has(family),
  loadAsync: async (fonts: Record<string, unknown>) => Object.keys(fonts).forEach((family) => mocks.loaded.add(family)),
}));
vi.mock("expo-file-system/legacy", async () => {
  const { open: openFile } = await import("node:fs/promises");
  const files = new Set<string>();
  return {
    cacheDirectory: "file:///cache/",
    EncodingType: { Base64: "base64" },
    getInfoAsync: async (uri: string) => ({ exists: files.has(uri) }),
    makeDirectoryAsync: async () => undefined,
    deleteAsync: async (uri: string) => void files.delete(uri),
    moveAsync: async ({ from, to }: { from: string; to: string }) => {
      files.delete(from);
      files.add(to);
    },
    downloadAsync: async (url: string, target: string) => {
      const page = Number(/p(\d+)\.ttf$/.exec(url)?.[1]);
      mocks.downloads.push(page);
      mocks.activeDownloads++;
      mocks.maxActiveDownloads = Math.max(mocks.maxActiveDownloads, mocks.activeDownloads);
      await new Promise((resolve) => setTimeout(resolve, 5));
      mocks.activeDownloads--;
      files.add(target);
      return { status: 200 };
    },
    readAsStringAsync: async (uri: string, options: { position: number; length: number }) => {
      if (uri.startsWith("file:///cache/")) return "AAEAAA=="; // a font's signature
      if (mocks.readFails) throw new Error("read failed");
      const handle = await openFile(uri.replace(/^file:\/\//, ""), "r");
      try {
        const buffer = Buffer.alloc(options.length);
        const { bytesRead } = await handle.read(buffer, 0, options.length, options.position);
        return buffer.subarray(0, bytesRead).toString("base64");
      } finally {
        await handle.close();
      }
    },
  };
});

describe("mushaf assets", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.packUri = `file://${PACK_FILE.replace(/\\/g, "/")}`;
    mocks.readFails = false;
    mocks.loaded.clear();
    mocks.downloads = [];
    mocks.activeDownloads = 0;
    mocks.maxActiveDownloads = 0;
    mocks.fetched = [];
    vi.stubGlobal("fetch", async (url: string) => {
      mocks.fetched.push(url);
      const path = url.replace("https://site.test/mushaf/", "");
      return { ok: true, status: 200, json: async () => sourceJson(path) };
    });
  });

  it("loads pages and recitation words from the pack without the network", async () => {
    const assets = await import("../lib/mushaf/mushaf-assets");
    expect(await assets.loadMushafPage(1)).toEqual(sourceJson("pages/1.json"));
    await vi.waitFor(() => expect(mocks.loaded.size).toBe(3)); // page 1's own font, then pages 2 and 3 warmed
    const words = await assets.loadRangeWords(1, 1, 7);
    expect(words).toHaveLength(29);
    expect(words[0]).toMatchObject({ verseKey: "1:1", position: 1, page: 1, normalizedText: expect.any(String) });
    await assets.loadSearchIndex();
    expect(mocks.fetched).toEqual([]);
  });

  it("falls back to the site when the pack cannot be read", async () => {
    mocks.readFails = true;
    const assets = await import("../lib/mushaf/mushaf-assets");
    expect(await assets.loadMushafPage(3)).toEqual(sourceJson("pages/3.json"));
    expect(mocks.fetched).toContain("https://site.test/mushaf/pages/3.json");
    // Let page 3's font and the warm-up of pages 1, 2, 4 and 5 finish before the next test.
    await vi.waitFor(() => expect(mocks.loaded.size).toBe(5));
  });

  it("loads the page's own font first, then warms neighbouring page fonts two at a time", async () => {
    const assets = await import("../lib/mushaf/mushaf-assets");
    await assets.loadMushafPage(10);
    await vi.waitFor(() => expect(new Set(mocks.downloads)).toEqual(new Set([10, 8, 9, 11, 12])), { timeout: 2000 });
    expect(mocks.downloads[0]).toBe(10);
    expect(mocks.maxActiveDownloads).toBeLessThanOrEqual(2);

    mocks.maxActiveDownloads = 0;
    await assets.loadRangeWords(2, 1, 141);
    expect(mocks.downloads.length).toBe(5); // loading words alone warms no fonts (teacher review screens)
    assets.prefetchPageFonts(assets.rangePages(2, 1, 141));
    const rangePages: number[] = [];
    for (let page = pageOfAyah(2, 1); page <= pageOfAyah(2, 141); page++) rangePages.push(page);
    expect(rangePages.length).toBeGreaterThan(15);
    const expected = new Set([10, 8, 9, 11, 12, ...rangePages].map((page) => `QCF2_p${page}`));
    await vi.waitFor(() => expect(mocks.loaded).toEqual(expected), { timeout: 8000 });
    expect(mocks.maxActiveDownloads).toBeLessThanOrEqual(2);
    expect(new Set(mocks.downloads).size).toBe(mocks.downloads.length); // each font downloaded once
  }, 15000);
});
