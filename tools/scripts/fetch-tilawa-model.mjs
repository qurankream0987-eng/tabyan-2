#!/usr/bin/env node
// Puts the second listener (Tilawa v6, MIT; TABYAN_AI_SECOND_LISTENER=tilawa) into
// apps/api/models/tilawa: the two networks are downloaded and checked against the sha256 that the
// pinned @tilawa/core package lists for them; their manifests come from that package.
//
// usage: node tools/scripts/fetch-tilawa-model.mjs [target dir]
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const target = path.resolve(process.argv[2] ?? path.join(root, "apps/api/models/tilawa"));
const { tiers, verifier } = JSON.parse(await readFile(path.join(root, "node_modules/@tilawa/core/dist/models-v6.json"), "utf8"));
const lite = tiers.find((tier) => tier.tier === "lite");

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

await mkdir(target, { recursive: true });
for (const { model, name, manifest } of [
  { model: lite, name: "model.onnx", manifest: "manifest.json" },
  { model: verifier, name: "verifier.onnx", manifest: "verifier-manifest.json" },
]) {
  const file = path.join(target, name);
  const existing = await readFile(file).catch(() => null);
  if (!existing || sha256(existing) !== model.sha256) {
    const url = `https://tilawa.dev/v6/${model.base}${name}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`download failed (${response.status}): ${url}`);
    const body = Buffer.from(await response.arrayBuffer());
    if (sha256(body) !== model.sha256) throw new Error(`checksum mismatch for ${name}`);
    await writeFile(`${file}.part`, body);
    await rename(`${file}.part`, file);
    console.log(`fetched ${name} (${(body.length / 1e6).toFixed(1)} MB)`);
  }
  await writeFile(path.join(target, manifest), JSON.stringify(model.manifest));
}
console.log(`second listener ready in ${target}`);
