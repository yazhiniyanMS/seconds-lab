#!/bin/zsh
# Builds BrainOS.app for the iOS Simulator with swiftc (no Xcode project needed) and optionally installs/launches it.
# Usage: ios/build-sim.sh [device-name-or-udid]   (device defaults to the first booted simulator)
# A signed device/App Store build needs an Xcode project with your team's signing identity (docs/IOS.md).
set -euo pipefail
cd "$(dirname "$0")"
OUT=build/BrainOS.app; rm -rf build; mkdir -p "$OUT"
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun swiftc -sdk "$SDK" -target arm64-apple-ios17.0-simulator -O -parse-as-library -swift-version 5 -module-name BrainOS \
  App/*.swift Sources/BrainSyncKit/*.swift -o "$OUT/BrainOS" -framework SwiftUI -framework PhotosUI -framework Vision -framework VisionKit -lsqlite3
cat > "$OUT/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>BrainOS</string><key>CFBundleDisplayName</key><string>BrainOS</string><key>CFBundleIdentifier</key><string>app.brainos.ios</string>
<key>CFBundleExecutable</key><string>BrainOS</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>0.14.0</string><key>CFBundleVersion</key><string>1</string>
<key>MinimumOSVersion</key><string>17.0</string><key>UILaunchScreen</key><dict/><key>UIDeviceFamily</key><array><integer>1</integer></array>
<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string></array>
<key>NSCameraUsageDescription</key><string>To scan the pairing QR code and photograph text to capture.</string>
<key>NSPhotoLibraryUsageDescription</key><string>To read text from an image you choose.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$OUT" >/dev/null 2>&1
echo "Built $PWD/$OUT"
[[ $# -ge 1 ]] || exit 0
DEV="$1"; xcrun simctl boot "$DEV" 2>/dev/null || true; xcrun simctl bootstatus "$DEV" -b >/dev/null
xcrun simctl install "$DEV" "$OUT" && xcrun simctl launch "$DEV" app.brainos.ios
