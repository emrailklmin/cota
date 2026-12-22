#!/bin/bash
# Puts the front page and the app together in one new folder, the way they are published.   bash site/build.sh <folder>
set -euo pipefail
OUT="${1:?Say which folder to write to}"; cd "$(dirname "$0")/.."
mkdir -p "$OUT/app/examples" "$OUT/app/brand"
cp -R site/index.html site/demo.js site/img "$OUT/"
cp index.html field.html ./*.js ./*.css manifest.webmanifest LICENSE THIRD-PARTY.md "$OUT/app/"
cp -R vendor licenses "$OUT/app/"; cp examples/*.* "$OUT/app/examples/"; cp brand/*.svg "$OUT/app/brand/"
