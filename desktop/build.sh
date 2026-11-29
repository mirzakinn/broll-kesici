#!/bin/zsh
# Builds "build/B-roll kesici.app". Needs only Apple's Command Line Tools (no Xcode).
set -euo pipefail
cd "$(dirname "$0")/.."
APP="build/B-roll kesici.app"
TARGET="$(uname -m)-apple-macos13.0"

rm -rf "$APP" build/AppIcon.iconset
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app"

echo "Derleniyor (yaklaşık bir dakika)..."
swiftc -O -target "$TARGET" desktop/main.swift -o "$APP/Contents/MacOS/broll-kesici"
if [[ ! -f build/AppIcon.icns || desktop/icon.swift -nt build/AppIcon.icns ]]; then
  swiftc -target "$TARGET" desktop/icon.swift -o build/icon
  build/icon build/AppIcon.iconset
  iconutil -c icns build/AppIcon.iconset -o build/AppIcon.icns
  rm -rf build/icon build/AppIcon.iconset
fi

cp desktop/Info.plist "$APP/Contents/Info.plist"
cp build/AppIcon.icns "$APP/Contents/Resources/"
cp -R server.py taxonomy.py static "$APP/Contents/Resources/app/"
codesign --force --sign - "$APP"

# first build: start with the browser version's settings
SUPPORT="$HOME/Library/Application Support/B-roll kesici"
for f in config.json state.json; do
  if [[ -f "data/$f" && ! -f "$SUPPORT/$f" ]]; then
    mkdir -p "$SUPPORT" && cp "data/$f" "$SUPPORT/$f"
  fi
done
echo "Hazır: $PWD/$APP"
