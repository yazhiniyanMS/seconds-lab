#!/bin/zsh
# Builds BrainOS.app (native shell + bundled engine) and installs it into /Applications (or ~/Applications).
# Usage: macos/build-app.sh [--no-install]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/macos/build"; APP="$OUT/BrainOS.app"
VERSION=$(node -p "require('$ROOT/package.json').version")
echo "› engine: compile TypeScript → dist"
(cd "$ROOT" && node scripts/build.ts >/dev/null)
echo "› native shell: swift build"
(cd "$ROOT/macos" && swift build -c release >/dev/null)
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/brainos"
cp "$ROOT/macos/.build/release/BrainOS" "$APP/Contents/MacOS/BrainOS"
E="$APP/Contents/Resources/brainos"
cp -R "$ROOT/bin" "$ROOT/dist" "$E/"; cp "$ROOT/package.json" "$ROOT/package-lock.json" "$E/"
echo "› engine dependencies (production only)"
(cd "$E" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null)
echo "› icon"
swift "$ROOT/macos/make-icon.swift" "$OUT/AppIcon.iconset"
iconutil -c icns "$OUT/AppIcon.iconset" -o "$APP/Contents/Resources/AppIcon.icns"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>BrainOS</string>
  <key>CFBundleDisplayName</key><string>BrainOS</string>
  <key>CFBundleIdentifier</key><string>app.brainos.mac</string>
  <key>CFBundleExecutable</key><string>BrainOS</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$(date +%Y%m%d%H%M)</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>NSHumanReadableCopyright</key><string>Local-first: your vault stays in a folder you own.</string>
</dict></plist>
PLIST
echo "› sign (ad-hoc: runs on this Mac; distribution needs a Developer ID)"
codesign --force --deep --sign - "$APP" >/dev/null 2>&1
codesign --verify --deep "$APP"
[[ "${1:-}" == "--no-install" ]] && { echo "Built $APP"; exit 0; }
DEST=/Applications; [[ -w "$DEST" ]] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
if pgrep -xq BrainOS; then osascript -e 'tell application "BrainOS" to quit' >/dev/null 2>&1 || true; sleep 2; fi
rm -rf "$DEST/BrainOS.app"; ditto "$APP" "$DEST/BrainOS.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/BrainOS.app" >/dev/null 2>&1 || true
echo "Installed $DEST/BrainOS.app ($(du -sh "$DEST/BrainOS.app" | cut -f1))"
