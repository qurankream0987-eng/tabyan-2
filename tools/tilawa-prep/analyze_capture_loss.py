#!/usr/bin/env python3
"""Separate client-side audio capture loss from model quality using session telemetry.

Reads JSON rows exported from staging `recitation realtime client closed` logs
(anonymous `clientCapture` + `decodeStats` only; never touches audio or text).
Sessions with `heardPercent < 98` are flagged as CAPTURE_LOSS and excluded from
model evaluation, per Step 2 of `tabyan-training-doc.md`.

Usage:
    python3 tools/tilawa-prep/analyze_capture_loss.py <logs.json> [--min-heard 98]
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any


def classify_session(attr: dict[str, Any], min_heard: float = 98.0) -> dict[str, Any]:
    capture = attr.get("clientCapture")
    audio_bytes = attr.get("audioBytesCount") or 0
    audio_sec = round(audio_bytes / 32000.0, 2)
    decode = attr.get("decodeStats") or {}
    dropped = attr.get("droppedAudioChunkCount") or 0
    provider_errors = attr.get("providerErrorCount") or 0

    if audio_bytes == 0:
        status = "NO_AUDIO"
        reason = "zero_bytes"
    elif not capture:
        status = "LEGACY_NO_CAPTURE"
        reason = "missing_clientCapture"
    elif capture.get("heardPercent", 0) < min_heard:
        status = "CAPTURE_LOSS"
        if (capture.get("interruptions") or 0) > 0:
            reason = f"heardPercent={capture['heardPercent']}%<min ({capture['interruptions']} interruption(s), gap={capture.get('longestGapMs')}ms)"
        else:
            reason = f"heardPercent={capture['heardPercent']}%<min (gap={capture.get('longestGapMs')}ms, idleBlocks={capture.get('idleBlocks')})"
    else:
        status = "MODEL_EVAL_ELIGIBLE"
        reason = f"heardPercent={capture.get('heardPercent')}%>=min"

    return {
        "status": status,
        "reason": reason,
        "audioSeconds": audio_sec,
        "droppedAudioChunkCount": dropped,
        "providerErrorCount": provider_errors,
        "contextHz": capture.get("contextHz") if capture else None,
        "trackHz": capture.get("trackHz") if capture else None,
        "heardPercent": capture.get("heardPercent") if capture else None,
        "longestGapMs": capture.get("longestGapMs") if capture else None,
        "interruptions": capture.get("interruptions") if capture else None,
        "reopened": capture.get("reopened") if capture else None,
        "workMsPerAudioSecond": decode.get("workMsPerAudioSecond"),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="JSON file with log rows or {rows:{rows:[...]}}")
    parser.add_argument("--min-heard", type=float, default=98.0, help="Minimum heardPercent for model eval")
    args = parser.parse_args()

    raw = json.loads(args.input.read_text(encoding="utf-8"))
    if isinstance(raw, dict) and "rows" in raw and isinstance(raw["rows"], dict):
        rows = raw["rows"]["rows"]
        attrs = [(r[0], r[3]) for r in rows if len(r) >= 4 and isinstance(r[3], dict)]
    elif isinstance(raw, list):
        attrs = [(r.get("timestamp", ""), r.get("attributes", r)) for r in raw if isinstance(r, dict)]
    else:
        raise ValueError("Unsupported JSON format")

    counts: dict[str, int] = {}
    print(f"Threshold: heardPercent >= {args.min_heard:.1f}%\n")
    for ts, attr in attrs:
        res = classify_session(attr, min_heard=args.min_heard)
        counts[res["status"]] = counts.get(res["status"], 0) + 1
        if res["status"] in {"CAPTURE_LOSS", "MODEL_EVAL_ELIGIBLE"}:
            print(
                f"{ts} | {res['status']:19s} | {res['audioSeconds']:5.2f}s | "
                f"ctx={res['contextHz']} trk={res['trackHz']} | "
                f"work={res['workMsPerAudioSecond']}ms/s | {res['reason']}"
            )

    print("\nSummary:")
    for status in sorted(counts):
        print(f"  {status}: {counts[status]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
