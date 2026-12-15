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
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
P
cp ../shared/pet.html $A/Resources/
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 main.swift poller.swift overlay.swift features.swift -o $A/MacOS/QuotaPet
codesign --force -s - QuotaPet.app
