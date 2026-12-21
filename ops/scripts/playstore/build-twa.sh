#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Orebit (Ghozian Islam Karami)
# Build signed Android App Bundle (.aab) for Google Play Store using Bubblewrap TWA.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
TWA_DIR="$ROOT/android-twa"
cd "$TWA_DIR"

echo "==> Checking Node & Bubblewrap CLI"
node -v
if ! java -version >/dev/null 2>&1; then
  echo "INFO: Java JDK 17 belum terpasang di PATH."
  echo "      Saat menjalankan bubblewrap pertama kali, Bubblewrap akan menanyakan apakah"
  echo "      ingin mengunduh JDK 17 & Android Command-line Tools otomatis (jawab 'Y'),"
  echo "      atau pasang dulu via: brew install --cask temurin@17"
fi

if [ ! -f "$TWA_DIR/build.gradle" ]; then
  echo "==> Generating Android Gradle project from twa-manifest.json..."
  npx --yes @bubblewrap/cli update --skipVersionUpgrade
fi

echo "==> Building signed Android App Bundle (app-release-bundle.aab) & APK..."
npx --yes @bubblewrap/cli build

echo ""
echo "=== BUILD COMPLETE ==="
ls -lh "$TWA_DIR"/app-release-bundle.aab "$TWA_DIR"/app-release-signed.apk 2>/dev/null || true
echo ""
echo "Langkah berikutnya:"
echo "  1. Upload android-twa/app-release-bundle.aab ke Google Play Console (Closed Testing)."
echo "  2. Salin 'App signing key certificate' SHA-256 dari Play Console > Setup > App signing."
echo "  3. Jalankan: python3 ops/scripts/playstore/set-assetlinks.py <SHA256_PLAY_CONSOLE> [SHA256_UPLOAD_KEY]"
echo "  4. Commit & deploy atlas.orebit.id agar https://atlas.orebit.id/.well-known/assetlinks.json aktif."
