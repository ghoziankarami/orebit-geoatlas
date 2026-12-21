#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
"""Update app/public/.well-known/assetlinks.json with validated Android SHA-256 certificate fingerprints."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
TARGET = ROOT / "app" / "public" / ".well-known" / "assetlinks.json"
PACKAGE_NAME = "id.orebit.geoatlas"
SHA256_RE = re.compile(r"^[0-9A-F]{2}(:[0-9A-F]{2}){31}$")


def normalize_fp(raw: str) -> str:
    cleaned = raw.strip().upper().replace(" ", "")
    if re.fullmatch(r"[0-9A-F]{64}", cleaned):
        cleaned = ":".join(cleaned[i : i + 2] for i in range(0, 64, 2))
    if not SHA256_RE.fullmatch(cleaned):
        raise ValueError(f"Invalid SHA-256 fingerprint (expected 32 hex bytes separated by ':'): {raw!r}")
    return cleaned


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("Usage: python3 ops/scripts/playstore/set-assetlinks.py <SHA256_PLAY_SIGNING> [SHA256_UPLOAD_KEY...]")
        return 2
    fingerprints = []
    for arg in argv[1:]:
        fp = normalize_fp(arg)
        if fp not in fingerprints:
            fingerprints.append(fp)

    payload = [
        {
            "relation": ["delegate_permission/common.handle_all_urls"],
            "target": {
                "namespace": "android_app",
                "package_name": PACKAGE_NAME,
                "sha256_cert_fingerprints": fingerprints,
            },
        }
    ]
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {TARGET} for {PACKAGE_NAME} with {len(fingerprints)} fingerprint(s):")
    for fp in fingerprints:
        print(f"  - {fp}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
