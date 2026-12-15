#!/bin/bash
# Builds QuotaPet.app next to this script, with the page from ../shared.
set -e
cd "$(dirname "$0")"
A=QuotaPet.app/Contents
mkdir -p $A/MacOS $A/Resources
cat > $A/Info.plist <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.quotapet.usage</string>
<key>CFBundleName</key><string>QuotaPet</string>
<key>CFBundleDisplayName</key><string>น้องโควตา</string>
<key>CFBundleExecutable</key><string>QuotaPet</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
P
cp ../shared/pet.html $A/Resources/
# The app icon, from ../assets/icon-mac.png (made by `npm run icon` in ../windows).
I=$(mktemp -d)/AppIcon.iconset; mkdir -p "$I"
for s in 16 32 128 256 512; do
  sips -z $s $s ../assets/icon-mac.png --out "$I/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) ../assets/icon-mac.png --out "$I/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$I" -o $A/Resources/AppIcon.icns
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 main.swift poller.swift overlay.swift features.swift -o $A/MacOS/QuotaPet
codesign --force -s - QuotaPet.app
