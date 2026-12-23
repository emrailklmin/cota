#!/bin/bash
# Builds dist/Cota.app from the files in this project.   bash desktop/build.sh [other folder than dist]
set -euo pipefail
cd "$(dirname "$0")/.."
V=45.8.2
SUM=4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e
ZIP="electron-v$V-darwin-arm64.zip"
CACHE="$HOME/Library/Caches/cota-build"
OUT="${1:-dist}"; mkdir -p "$CACHE" "$OUT"
# Electron is downloaded once, from its official releases, and always checked against the checksum published there.
[ -f "$CACHE/$ZIP" ] || curl -fL -o "$CACHE/$ZIP" "https://github.com/electron/electron/releases/download/v$V/$ZIP"
echo "$SUM  $CACHE/$ZIP" | shasum -a 256 -c - >/dev/null
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
ditto -xk "$CACHE/$ZIP" "$WORK"
A="$WORK/Cota.app"; mv "$WORK/Electron.app" "$A"
R="$A/Contents/Resources"; P="$A/Contents/Info.plist"; ID=io.github.emrailklmin.cota
VERSION=$(plutil -extract version raw desktop/package.json)

rm -f "$R/default_app.asar"
mkdir -p "$R/app/web/examples" "$R/app/web/brand"
cp desktop/main.js desktop/preload.js desktop/package.json "$R/app/"
cp index.html field.html ./*.js ./*.css manifest.webmanifest "$R/app/web/"
cp -R vendor "$R/app/web/"; cp examples/*.* "$R/app/web/examples/"; cp brand/cota.svg brand/favicon.svg "$R/app/web/brand/"
cp LICENSE THIRD-PARTY.md "$R/"; cp -R licenses "$R/"
cp desktop/cota.icns "$R/cota.icns"; rm -f "$R/electron.icns"
cp "$WORK/LICENSE" "$R/LICENSE-electron.txt"; cp "$WORK/LICENSES.chromium.html" "$R/"

mv "$A/Contents/MacOS/Electron" "$A/Contents/MacOS/Cota"
for S in "" " (GPU)" " (Plugin)" " (Renderer)"; do
  H="$A/Contents/Frameworks/Cota Helper$S.app"
  mv "$A/Contents/Frameworks/Electron Helper$S.app" "$H"; mv "$H/Contents/MacOS/Electron Helper$S" "$H/Contents/MacOS/Cota Helper$S"
  for K in CFBundleExecutable CFBundleName CFBundleDisplayName; do plutil -replace $K -string "Cota Helper$S" "$H/Contents/Info.plist"; done
  plutil -replace CFBundleIdentifier -string "$ID.helper" "$H/Contents/Info.plist"
done
for K in CFBundleExecutable CFBundleName CFBundleDisplayName; do plutil -replace $K -string Cota "$P"; done
plutil -replace CFBundleIdentifier -string $ID "$P"
plutil -replace CFBundleIconFile -string cota.icns "$P"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$P"
plutil -replace CFBundleVersion -string "$VERSION" "$P"
plutil -replace LSApplicationCategoryType -string public.app-category.graphics-design "$P"
for K in ElectronAsarIntegrity NSAppTransportSecurity NSAudioCaptureUsageDescription NSCameraUsageDescription NSMicrophoneUsageDescription; do plutil -remove $K "$P" 2>/dev/null || true; done
for K in NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription; do plutil -replace $K -string "Cota reads distances from your laser meter over Bluetooth." "$P"; done
plutil -replace CFBundleDocumentTypes -json '[{"CFBundleTypeName":"Cota project","CFBundleTypeRole":"Editor","LSHandlerRank":"Owner","LSItemContentTypes":["io.github.emrailklmin.cota.project"],"CFBundleTypeIconFile":"cota.icns"}]' "$P"
plutil -replace UTExportedTypeDeclarations -json '[{"UTTypeIdentifier":"io.github.emrailklmin.cota.project","UTTypeDescription":"Cota project","UTTypeConformsTo":["public.data","public.content"],"UTTypeIconFile":"cota.icns","UTTypeTagSpecification":{"public.filename-extension":["cota"]}}]' "$P"

# Signed without an Apple Developer certificate: on other Macs, people have to choose Open Anyway once.
xattr -cr "$A"
codesign --force --deep --sign - "$A" 2>/dev/null
codesign --verify --deep --strict "$A"
rm -rf "$OUT/Cota.app"; ditto "$A" "$OUT/Cota.app"
echo "Built $OUT/Cota.app $VERSION ($(du -sh "$OUT/Cota.app" | cut -f1 | tr -d ' '))"
