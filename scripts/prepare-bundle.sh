#!/usr/bin/env bash
set -euo pipefail
pnpm build
cargo build -p littlehq-service
mkdir -p src-tauri/resources
cp target/debug/littlehq-service src-tauri/resources/littlehq-service
cp "$(command -v herdr)" src-tauri/resources/herdr
chmod 755 src-tauri/resources/littlehq-service src-tauri/resources/herdr
# The capture helper must be built with Apple's toolchain, never Nix's SDK (same rule as Worklog).
env -u SDKROOT -u DEVELOPER_DIR /usr/bin/xcrun swiftc -O -swift-version 5 -target arm64-apple-macos14.0 \
  -framework ScreenCaptureKit -framework CoreImage -framework CoreMedia -framework AppKit \
  native/capture/main.swift -o src-tauri/resources/littlehq-capture
chmod 755 src-tauri/resources/littlehq-capture
