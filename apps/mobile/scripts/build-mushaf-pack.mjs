/**
 * Builds the Mushaf data pack the app ships, so page layouts, recitation words and the
 * search index load from the device instead of the site.
 *
 * Source: apps/web/public/mushaf/ (the files the site serves):
 *   pages/<p>.json, quran-words/pages/<p>.json, quran-words/search-index.json
 * Output: apps/mobile/assets/mushaf/mushaf-data.mpack
 *
 * Regenerate whenever those files change (new text version, layout fix):
 *   node apps/mobile/scripts/build-mushaf-pack.mjs
 * then rebuild the app. The reader is lib/mushaf/mushaf-pack.ts; the format is described there.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PACK_MAGIC = "TBYNPK01";
export const PACK_FORMAT = "tabyan-mushaf-pack-v1";
export const PAGE_COUNT = 604;

/** Re-serialises a JSON file so the pack holds compact, known-valid JSON. */
function compactJson(file, check) {
  const value = JSON.parse(readFileSync(file, "utf8"));
  if (check) check(value);
  return Buffer.from(JSON.stringify(value), "utf8");
}

/**
 * Packs `sourceDir` (a copy of apps/web/public/mushaf) into one buffer:
 *   8 bytes magic, 8 bytes header length (ASCII decimal, zero padded), UTF-8 JSON header,
 *   then the JSON blobs back to back. Header offsets count from the end of the header.
 */
export function buildMushafPack(sourceDir, pageCount = PAGE_COUNT) {
  const blobs = [];
  let offset = 0;
  const add = (buffer) => {
    blobs.push(buffer);
    const entry = [offset, buffer.length];
    offset += buffer.length;
    return entry;
  };

  let quranTextVersion = null;
  let searchVersion = null;
  const layout = [];
  const words = [];
  for (let page = 1; page <= pageCount; page++) {
    layout.push(add(compactJson(join(sourceDir, "pages", `${page}.json`), (data) => {
      if (data.p !== page) throw new Error(`pages/${page}.json is page ${data.p}`);
    })));
    words.push(add(compactJson(join(sourceDir, "quran-words", "pages", `${page}.json`), (data) => {
      if (data.page !== page || !Array.isArray(data.words)) throw new Error(`quran-words/pages/${page}.json is malformed`);
      quranTextVersion ??= data.version;
      if (data.version !== quranTextVersion) throw new Error(`quran-words/pages/${page}.json has version ${data.version}`);
    })));
  }
  const search = add(compactJson(join(sourceDir, "quran-words", "search-index.json"), (data) => {
    if (!Array.isArray(data.rows)) throw new Error("search-index.json has no rows");
    searchVersion = data.version;
  }));

  const header = Buffer.from(JSON.stringify({ format: PACK_FORMAT, pageCount, quranTextVersion, searchVersion, layout, words, search }), "utf8");
  const prefix = Buffer.from(PACK_MAGIC + String(header.length).padStart(8, "0"), "ascii");
  return Buffer.concat([prefix, header, ...blobs]);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourceDir = resolve(here, "../../web/public/mushaf");
  const target = resolve(here, "../assets/mushaf/mushaf-data.mpack");
  const pack = buildMushafPack(sourceDir);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, pack);
  console.log(`Wrote ${target} (${(pack.length / 1048576).toFixed(2)} MB)`);
}
