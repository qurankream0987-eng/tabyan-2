#!/usr/bin/env python3
"""Fail-closed data manifest validator for Tilawa v6 fine-tuning in tabyan-2.

Inspired by `yazinsai/tilawa`'s `tools/v6_firewall.py`, this script validates a JSONL
data manifest where each line describes one audio clip:
    source, license, license_url, split (train|dev|eval), speaker_id, device_class,
    text, duration_sec, audio_sha256, consent_verified (bool)

Hard-blocked rules:
1. Forbidden sources (`Quran-Lab/*`, `Muno459/*`, `IqraEval/QuranMB.v2`, `QCRI/QASR`,
   `MohamedRashad/SADA22`, and unconsented `tabyan-users`) are ALWAYS rejected.
2. Eval-only benchmarks (`obadx/qdat_bench`, `QUD-Technologies/quran-alignment-benchmark`)
   are rejected from `train`.
3. `tabyan-users` (consented) clips require `consent_verified: true`.
4. Only approved permissive licenses are accepted (`mit`, `apache-2.0`, `cc-by-4.0`,
   `cc0-1.0`, `consented`).
5. Zero speaker overlap is permitted between `train` and `dev`/`eval`.

Usage:
    python3 tools/tilawa-prep/build_manifest.py validate <manifest.jsonl>
    python3 tools/tilawa-prep/build_manifest.py catalog
"""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
from typing import Any

APPROVED_LICENSES = frozenset({"mit", "apache-2.0", "cc-by-4.0", "cc0-1.0", "consented"})

# Verified against Hugging Face API on 2026-12-27.
CATALOG: dict[str, dict[str, Any]] = {
    "tarteel-ai/tlog": {
        "role": "train_candidate",
        "license": "cc-by-4.0",
        "hf_gated": "auto",
        "url": "https://huggingface.co/datasets/tarteel-ai/tlog",
        "notes": "Most valuable public phone crowd audio; gated (accept terms on HF).",
    },
    "Salama1429/tarteel-ai-everyayah-Quran": {
        "role": "train_candidate",
        "license": "mit",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/Salama1429/tarteel-ai-everyayah-Quran",
        "notes": "HF metadata says MIT; doc noted CC-BY-4.0 in card text. Underlying reciter rights unverified.",
    },
    "obadx/muaalem-annotated-v3": {
        "role": "train_candidate",
        "license": "mit",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/obadx/muaalem-annotated-v3",
        "notes": "Annotated recitations; use raw audio only.",
    },
    "fawazahmed0/quran-audio": {
        "role": "train_candidate",
        "license": "cc0-1.0",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/fawazahmed0/quran-audio",
        "notes": "CC0-1.0 in HF metadata; verify underlying reciter rights.",
    },
    "rabah2026/Quran-Ayah-Corpus": {
        "role": "train_candidate",
        "license": "apache-2.0",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/rabah2026/Quran-Ayah-Corpus",
        "notes": "Apache-2.0 in HF metadata.",
    },
    "zaibihassan/Quranic-Recitation-Data": {
        "role": "train_candidate",
        "license": "apache-2.0",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/zaibihassan/Quranic-Recitation-Data",
        "notes": "Apache-2.0 in HF metadata.",
    },
    "MBZUAI/ArVoice": {
        "role": "train_candidate",
        "license": "cc-by-4.0",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/MBZUAI/ArVoice",
        "notes": "General Modern Standard Arabic (broad Arabic regularization).",
    },
    "openslr-28-rirs": {
        "role": "train_candidate",
        "license": "apache-2.0",
        "hf_gated": False,
        "url": "https://www.openslr.org/28/",
        "notes": "Room impulse responses & noise for phone/room augmentation.",
    },
    "obadx/qdat_bench": {
        "role": "eval_only",
        "license": "apache-2.0",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/obadx/qdat_bench",
        "notes": "159 learner clips. HF API reports apache-2.0 (doc listed MIT/CC-BY).",
    },
    "QUD-Technologies/quran-alignment-benchmark": {
        "role": "eval_only",
        "license": "cc-by-4.0",
        "hf_gated": False,
        "url": "https://huggingface.co/datasets/QUD-Technologies/quran-alignment-benchmark",
        "notes": "Long continuous recitations for eval only.",
    },
    "tabyan-users": {
        "role": "consented_only",
        "license": "consented",
        "hf_gated": True,
        "url": "internal://tabyan-2/consented-recordings",
        "notes": "FORBIDDEN unless explicit per-speaker consent (and guardian consent for minors).",
    },
}

FORBIDDEN_PREFIXES = (
    "Quran-Lab/",
    "Muno459/",
    "IqraEval/",
    "QCRI/QASR",
    "MohamedRashad/SADA22",
)

REQUIRED_FIELDS = (
    "source",
    "license",
    "split",
    "speaker_id",
    "device_class",
    "text",
    "duration_sec",
    "audio_sha256",
)


class ManifestError(ValueError):
    """Raised when a manifest violates license, consent, or split-isolation rules."""


def validate_manifest(path: Path) -> dict[str, Any]:
    lines = [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    speakers_by_split: dict[str, set[str]] = defaultdict(set)
    seen_hashes: set[str] = set()
    counts: dict[str, int] = defaultdict(int)
    duration_by_split: dict[str, float] = defaultdict(float)

    for lineno, line in enumerate(lines, start=1):
        row = json.loads(line)
        for field in REQUIRED_FIELDS:
            if field not in row or row[field] in (None, ""):
                raise ManifestError(f"line {lineno}: missing required field '{field}'")

        source = str(row["source"])
        lic = str(row["license"]).lower()
        split = str(row["split"]).lower()
        speaker = str(row["speaker_id"])
        sha = str(row["audio_sha256"])
        dur = float(row["duration_sec"])

        if any(source.startswith(prefix) for prefix in FORBIDDEN_PREFIXES):
            raise ManifestError(f"line {lineno}: forbidden source '{source}'")
        if source not in CATALOG:
            raise ManifestError(f"line {lineno}: unapproved source '{source}'")
        if lic not in APPROVED_LICENSES:
            raise ManifestError(f"line {lineno}: unapproved license '{lic}'")
        if split not in {"train", "dev", "eval"}:
            raise ManifestError(f"line {lineno}: invalid split '{split}'")
        if dur <= 0:
            raise ManifestError(f"line {lineno}: duration_sec must be > 0")
        if sha in seen_hashes:
            raise ManifestError(f"line {lineno}: duplicate audio_sha256 '{sha}'")
        seen_hashes.add(sha)

        meta = CATALOG[source]
        if meta["role"] == "eval_only" and split == "train":
            raise ManifestError(f"line {lineno}: eval-only source '{source}' forbidden in train split")
        if source == "tabyan-users" and row.get("consent_verified") is not True:
            raise ManifestError(f"line {lineno}: 'tabyan-users' requires consent_verified=true")

        speakers_by_split[split].add(speaker)
        counts[split] += 1
        duration_by_split[split] += dur

    train_dev = speakers_by_split["train"] & speakers_by_split["dev"]
    train_eval = speakers_by_split["train"] & speakers_by_split["eval"]
    if train_dev:
        raise ManifestError(f"speaker leakage between train and dev: {sorted(train_dev)[:5]}")
    if train_eval:
        raise ManifestError(f"speaker leakage between train and eval: {sorted(train_eval)[:5]}")

    return {
        "rows": len(lines),
        "counts_by_split": dict(counts),
        "duration_sec_by_split": {k: round(v, 2) for k, v in duration_by_split.items()},
        "speakers_by_split": {k: len(v) for k, v in speakers_by_split.items()},
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_val = sub.add_parser("validate", help="Validate a JSONL manifest file")
    p_val.add_argument("manifest", type=Path)
    sub.add_parser("catalog", help="Print the verified source/license catalog as JSON")
    args = parser.parse_args()

    if args.cmd == "catalog":
        print(json.dumps(CATALOG, indent=2, ensure_ascii=False))
        return 0

    summary = validate_manifest(args.manifest)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
