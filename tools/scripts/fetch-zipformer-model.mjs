#!/usr/bin/env node
// Puts the zipformer recitation model (live transcription, provider "zipformer") into
// apps/api/models/zipformer: the weights are downloaded and checked against their sha256;
// the unit list, the mushaf's phonemes and the license come from this repository.
//
// usage: node tools/scripts/fetch-zipformer-model.mjs [target dir]
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const target = path.resolve(process.argv[2] ?? path.join(root, "apps/api/models/zipformer"));
const bundled = path.join(root, "apps/api/src/recitation-providers/zipformer");

const NAME = "zipformer_p_arabic_v3.1.int8.onnx";
// The original on Hugging Face needs an account; this copy is the one alheekmahlib/quran_library ships.
const URL = `https://github.com/alheekmahlib/quran_audio/releases/download/zipformer-model-v1/${NAME}`;
const SHA256 = "31755836528da336a6192121cd7bc82cb41752dddb65566fd000b89c8686da6b";

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

await mkdir(target, { recursive: true });
for (const name of ["tokens.txt", "quran-phonemes.json.gz", "LICENSE-QuranLab-NPL-1.2.txt"]) {
  await copyFile(path.join(bundled, name), path.join(target, name));
}
const file = path.join(target, NAME);
const existing = await readFile(file).catch(() => null);
if (!existing || sha256(existing) !== SHA256) {
  const response = await fetch(URL);
  if (!response.ok) throw new Error(`download failed (${response.status}): ${URL}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (sha256(body) !== SHA256) throw new Error(`checksum mismatch for ${NAME}`);
  await writeFile(`${file}.part`, body);
  await rename(`${file}.part`, file);
  console.log(`fetched ${NAME} (${(body.length / 1e6).toFixed(1)} MB)`);
}
console.log(`recitation model ready in ${target}`);
