#!/usr/bin/env bash
set -euo pipefail
pnpm build
cargo build -p littlehq-service
mkdir -p src-tauri/resources
cp target/debug/littlehq-service src-tauri/resources/littlehq-service
cp "$(command -v herdr)" src-tauri/resources/herdr
chmod 755 src-tauri/resources/littlehq-service src-tauri/resources/herdr
