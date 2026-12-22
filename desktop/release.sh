#!/bin/bash
# Builds the app and puts it in dist/Cota.dmg, ready to attach to a release.   bash desktop/release.sh
set -euo pipefail
cd "$(dirname "$0")/.."
bash desktop/build.sh
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
ditto dist/Cota.app "$WORK/Cota.app"; ln -s /Applications "$WORK/Applications"
cat > "$WORK/How to open Cota.txt" <<'T'
1. Drag Cota to Applications and open it from there.
2. macOS says it can't check the app, because it isn't registered with Apple. Close the message.
3. Go to System Settings > Privacy & Security, scroll down and click Open Anyway.

You do this once per version. More: https://github.com/emrailklmin/cota
T
rm -f dist/Cota.dmg
hdiutil create -quiet -volname Cota -srcfolder "$WORK" -fs HFS+ -format ULFO dist/Cota.dmg
(cd dist && shasum -a 256 Cota.dmg | tee Cota.dmg.sha256)
ls -lh dist/Cota.dmg | awk '{print $5}'
