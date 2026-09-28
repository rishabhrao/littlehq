#!/usr/bin/env bash
# Builds the macOS app and signs it with a stable local identity, like Worklog's mac/build.sh.
# A stable self-signed certificate keeps macOS permission grants (Screen Recording for the
# Chrome TV, for example) valid across rebuilds; ad-hoc signatures change on every build.
# Usage: ./scripts/build-app.sh [release]   (inside `nix develop`)
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-debug}
if [[ "$mode" == release ]]; then pnpm exec tauri build --bundles app; app="src-tauri/target/release/bundle/macos/Little HQ.app"
else pnpm exec tauri build --debug --bundles app; app="src-tauri/target/debug/bundle/macos/Little HQ.app"; fi
identity=${LITTLEHQ_SIGN_IDENTITY:-}
if [[ -z "$identity" ]]; then
  for candidate in "Little HQ Local Dev" "Worklog Local Dev"; do
    if /usr/bin/security find-identity -p codesigning -v 2>/dev/null | grep -qF "\"$candidate\""; then identity=$candidate; break; fi
  done
fi
if [[ -z "$identity" ]]; then echo "No stable signing identity found; signing ad-hoc (permissions reset on each rebuild)."; identity=-; fi
# Nested executables first, then the app around them.
for binary in "$app/Contents/Resources/bin/"* "$app/Contents/Resources/"*; do
  [[ -f "$binary" && -x "$binary" ]] || continue
  /usr/bin/codesign --force --sign "$identity" --timestamp=none "$binary"
done
/usr/bin/codesign --force --sign "$identity" --timestamp=none "$app"
/usr/bin/codesign --verify --strict "$app" && echo "Signed $app with: $identity"
/usr/bin/codesign -dr - "$app" 2>&1 | tail -1
