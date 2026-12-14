/**
 * Reader for the Mushaf data pack shipped with the app (assets/mushaf/mushaf-data.mpack,
 * built by scripts/build-mushaf-pack.mjs from apps/web/public/mushaf/).
 *
 * Layout: 8 bytes magic "TBYNPK01", 8 bytes header length (ASCII decimal), a UTF-8 JSON
 * header with [offset, length] per entry, then the JSON blobs back to back (offsets count
 * from the end of the header). Only the header and the entries asked for are ever read, so
 * opening a page costs one small file read and one small JSON.parse.
 *
 * This module has no Expo imports: the caller supplies `readRange`, which returns the bytes
 * at [position, position + length) of the pack as base64 (what expo-file-system reads).
 */

export const PACK_MAGIC = "TBYNPK01";
export const PACK_FORMAT = "tabyan-mushaf-pack-v1";
const PREFIX_LENGTH = 16;

type Entry = [offset: number, length: number];

export interface MushafPackHeader {
  format: string;
  pageCount: number;
  quranTextVersion: string | null;
  searchVersion: string | null;
  layout: Entry[];
  words: Entry[];
  search: Entry;
}

export type ReadRange = (position: number, length: number) => Promise<string>;

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i++) table[BASE64_ALPHABET.charCodeAt(i)] = i;
  table["-".charCodeAt(0)] = 62;
  table["_".charCodeAt(0)] = 63;
  return table;
})();

export function base64ToBytes(base64: string): Uint8Array {
  let end = base64.length;
  while (end > 0 && (base64[end - 1] === "=" || base64[end - 1] === "\n" || base64[end - 1] === "\r")) end--;
  const out = new Uint8Array(Math.floor((end * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (let i = 0; i < end; i++) {
    const code = base64.charCodeAt(i);
    const value = code < 128 ? BASE64_LOOKUP[code] : -1;
    if (value < 0) {
      if (code === 10 || code === 13) continue;
      throw new Error("Invalid base64 in Mushaf pack");
    }
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (buffer >> bits) & 0xff;
    }
  }
  return index === out.length ? out : out.subarray(0, index);
}

/** UTF-8 decoder for runtimes without TextDecoder (Expo installs one; this is the fallback). */
function decodeUtf8Fallback(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk: number[] = [];
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i++];
    let code: number;
    if (b < 0x80) code = b;
    else if (b < 0xe0) code = ((b & 0x1f) << 6) | (bytes[i++] & 0x3f);
    else if (b < 0xf0) code = ((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    else {
      code = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      code -= 0x10000;
      chunk.push(0xd800 + (code >> 10));
      code = 0xdc00 + (code & 0x3ff);
    }
    chunk.push(code);
    if (chunk.length >= 8192) {
      parts.push(String.fromCharCode(...chunk));
      chunk = [];
    }
  }
  parts.push(String.fromCharCode(...chunk));
  return parts.join("");
}

export function decodeUtf8(bytes: Uint8Array): string {
  const Decoder = (globalThis as { TextDecoder?: new (label?: string) => { decode(input: Uint8Array): string } }).TextDecoder;
  if (Decoder) {
    try {
      return new Decoder("utf-8").decode(bytes);
    } catch {
      // fall through to the plain decoder
    }
  }
  return decodeUtf8Fallback(bytes);
}

async function readExact(readRange: ReadRange, position: number, length: number) {
  const bytes = base64ToBytes(await readRange(position, length));
  if (bytes.length !== length) throw new Error(`Mushaf pack read ${bytes.length} of ${length} bytes at ${position}`);
  return bytes;
}

export interface MushafPack {
  header: MushafPackHeader;
  /** The page layout JSON (apps/web/public/mushaf/pages/<page>.json). */
  readLayout(page: number): Promise<unknown>;
  /** The canonical words JSON (quran-words/pages/<page>.json). */
  readWords(page: number): Promise<unknown>;
  /** The search index JSON (quran-words/search-index.json). */
  readSearchIndex(): Promise<unknown>;
}

/** Reads and checks the pack header; entries are then read one at a time on demand. */
export async function openMushafPack(readRange: ReadRange): Promise<MushafPack> {
  const prefix = decodeUtf8(await readExact(readRange, 0, PREFIX_LENGTH));
  if (prefix.slice(0, 8) !== PACK_MAGIC) throw new Error("Not a Mushaf pack");
  const headerLength = Number(prefix.slice(8));
  if (!Number.isInteger(headerLength) || headerLength <= 0) throw new Error("Mushaf pack header length is invalid");
  const header = JSON.parse(decodeUtf8(await readExact(readRange, PREFIX_LENGTH, headerLength))) as MushafPackHeader;
  if (header.format !== PACK_FORMAT || !Array.isArray(header.layout) || !Array.isArray(header.words) || !Array.isArray(header.search)) {
    throw new Error("Mushaf pack header is not in the expected format");
  }
  const dataStart = PREFIX_LENGTH + headerLength;
  const readEntry = async (entry: Entry | undefined, label: string) => {
    if (!entry) throw new Error(`Mushaf pack has no ${label}`);
    return JSON.parse(decodeUtf8(await readExact(readRange, dataStart + entry[0], entry[1]))) as unknown;
  };
  return {
    header,
    readLayout: (page) => readEntry(header.layout[page - 1], `layout for page ${page}`),
    readWords: (page) => readEntry(header.words[page - 1], `words for page ${page}`),
    readSearchIndex: () => readEntry(header.search, "search index"),
  };
}
