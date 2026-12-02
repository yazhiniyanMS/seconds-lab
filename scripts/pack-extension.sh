#!/bin/zsh
# Zips the browser extension for loading/submission: dist/brainos-capture-<version>.zip
set -euo pipefail
cd "$(dirname "$0")/../extension"
V=$(node -p "require('./manifest.json').version")
mkdir -p ../dist-ext && rm -f "../dist-ext/brainos-capture-$V.zip"
zip -qr "../dist-ext/brainos-capture-$V.zip" manifest.json *.js *.html
echo "dist-ext/brainos-capture-$V.zip ($(unzip -Z1 "../dist-ext/brainos-capture-$V.zip" | wc -l | tr -d ' ') files)"
