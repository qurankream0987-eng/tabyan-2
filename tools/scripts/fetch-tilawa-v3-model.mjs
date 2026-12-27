#!/usr/bin/env node
// Downloads Tilawa v3 lite (MIT; TABYAN_AI_SECOND_LISTENER=tilawa-v3) into
// apps/api/models/tilawa-v3 and verifies pinned SHA-256 checksums from the
// yazinsai/tilawa `models-v3` GitHub release. Does NOT downgrade @tilawa/core.
//
// usage: node tools/scripts/fetch-tilawa-v3-model.mjs [target dir]
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const target = path.resolve(process.argv[2] ?? path.join(root, "apps/api/models/tilawa-v3"));
const RELEASE_BASE = "https://github.com/yazinsai/tilawa/releases/download/models-v3";

const FILES = [
  {
    remote: "tilawa-v3-lite-c16-l256-int8-1.onnx",
    local: "model.onnx",
    sha256: "532f6195f75e4801ce4f99797de891debc5dc6bde27d9cfc4d9a8ab87409533a",
  },
  {
    remote: "tilawa-v3-lite-c16-l256-int8-1.manifest.json",
    local: "manifest.json",
    sha256: "46980a373a5de9da34b74bf38b7cd43ae7c15d8de6824a2cb6f2ca75bfb24e7e",
  },
];

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

await mkdir(target, { recursive: true });
for (const { remote, local, sha256: expected } of FILES) {
  const file = path.join(target, local);
  const existing = await readFile(file).catch(() => null);
  if (!existing || sha256(existing) !== expected) {
    const url = `${RELEASE_BASE}/${remote}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`download failed (${response.status}): ${url}`);
    const body = Buffer.from(await response.arrayBuffer());
    if (sha256(body) !== expected) throw new Error(`checksum mismatch for ${local}`);
    await writeFile(`${file}.part`, body);
    await rename(`${file}.part`, file);
    console.log(`fetched ${local} (${(body.length / 1e6).toFixed(2)} MB)`);
  } else {
    console.log(`verified existing ${local}`);
  }
}
console.log(`tilawa-v3 second listener ready in ${target}`);
