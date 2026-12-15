#!/bin/bash
# Builds NongMha.app next to this script, with the page from ../shared.
set -e
cd "$(dirname "$0")"
A=NongMha.app/Contents
mkdir -p $A/MacOS $A/Resources
cat > $A/Info.plist <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.nongmha.usage</string>
<key>CFBundleName</key><string>NongMha</string>
<key>CFBundleDisplayName</key><string>น้องหมา</string>
<key>CFBundleExecutable</key><string>NongMha</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
P
cp ../shared/dog.html $A/Resources/
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 main.swift poller.swift overlay.swift features.swift -o $A/MacOS/NongMha
codesign --force -s - NongMha.app
