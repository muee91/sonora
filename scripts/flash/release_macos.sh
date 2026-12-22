#!/bin/bash
# Package a Tauri-built staged Sonora.app into a DMG and run release smoke checks.
# Note: Production signing requires Developer ID and notary profile (use SONORA_SIGN_IDENTITY=- for local QA).
set -euo pipefail
app=${1:?expected staged Sonora.app}
out=${2:?expected new DMG path}
identity=${SONORA_SIGN_IDENTITY:?use - only for local QA}
[[ ! -e "$out" && "$out" == *.dmg ]]
tmp=$(mktemp -d)
trap 'if mount | grep -Fq " on $tmp/mount "; then hdiutil detach "$tmp/mount" || exit 1; fi; rm -rf "$tmp"' EXIT
mkdir "$tmp/image"
bundle="$tmp/image/Sonora.app"
ditto "$app" "$bundle"
args=(--force --sign "$identity")
if [[ "$identity" != "-" ]]; then
  : "${SONORA_NOTARY_PROFILE:?missing keychain profile}"
  [[ "$identity" == "Developer ID Application: "* ]]
  args+=(--options runtime --timestamp)
fi
bin="$bundle/Contents/MacOS"
res="$bundle/Contents/Resources/resources"
test -s "$res/ace-native.tar.gz"
for name in Sonora sonora-backend; do test -x "$bin/$name"; done
test -x "$res/ffmpeg" || test -x "$bin/ffmpeg"
for file in "$bin"/*; do
  if file -b "$file" | grep -q Mach-O; then codesign "${args[@]}" "$file"; fi
done
codesign "${args[@]}" "$bundle"
codesign --verify --deep --strict "$bundle"
hdiutil create -quiet -volname Sonora -srcfolder "$tmp/image" -format UDZO "$tmp/Sonora.dmg"
if [[ "$identity" != "-" ]]; then
  codesign --force --timestamp --sign "$identity" "$tmp/Sonora.dmg"
  xcrun notarytool submit "$tmp/Sonora.dmg" --keychain-profile "$SONORA_NOTARY_PROFILE" --wait
  xcrun stapler staple "$tmp/Sonora.dmg"
  xcrun stapler validate "$tmp/Sonora.dmg"
fi
hdiutil verify "$tmp/Sonora.dmg"
hdiutil attach -nobrowse -readonly -mountpoint "$tmp/mount" "$tmp/Sonora.dmg"
codesign --verify --deep --strict "$tmp/mount/Sonora.app"
mkdir "$tmp/home"
(
  export HOME="$tmp/home" CFFIXED_USER_HOME="$tmp/home" PATH=/usr/bin:/bin:/usr/sbin:/sbin
  mount_bin="$tmp/mount/Sonora.app/Contents/MacOS"
  mount_res="$tmp/mount/Sonora.app/Contents/Resources/resources"
  ff_bin="$mount_res/ffmpeg"
  if [[ ! -x "$ff_bin" ]]; then ff_bin="$mount_bin/ffmpeg"; fi
  fp_bin="$mount_res/ffprobe"
  if [[ ! -x "$fp_bin" ]]; then fp_bin="$mount_bin/ffprobe"; fi
  "$ff_bin" -v error -f lavfi -i sine=duration=1 "$HOME/sample.wav"
  if [[ -x "$fp_bin" ]]; then
    "$fp_bin" -v error -show_entries format=duration "$HOME/sample.wav"
  else
    echo "WARNING: bundled ffprobe not found in Resources/resources or MacOS" >&2
  fi
)
python3 "$(dirname "$0")/smoke_release.py" "$tmp/mount/Sonora.app/Contents/MacOS/sonora-backend"
hdiutil detach "$tmp/mount"
mv "$tmp/Sonora.dmg" "$out"
(
  cd "$(dirname "$out")"
  file=$(basename "$out")
  shasum -a 256 "$file" > "$file.sha256"
  shasum -a 256 -c "$file.sha256"
)
