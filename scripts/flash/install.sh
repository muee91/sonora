#!/bin/bash
# Build-time only. End users extract this resource without Git, Cargo or uv.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git clone --depth 1 --branch v0.5.0 --filter=blob:none --sparse https://github.com/ACE-Music/ACE-Music-V1-Flash.git "$work/src"
git -C "$work/src" sparse-checkout set src acemusic skills
python3 scripts/flash/package_runtime.py "$work/src"
