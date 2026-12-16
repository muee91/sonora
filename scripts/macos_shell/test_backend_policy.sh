#!/usr/bin/env bash
# Regression tests for the macOS shell:
#   1) pure orphan-backend decision policy (idle orphan / busy orphan / live sibling app)
#   2) typecheck of Main.swift + ShellBackendPolicy.swift as compiled into Sonora.app
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# 1) Policy assertions (top-level code only allowed in main.swift for multi-file swiftc).
cat "$DIR/ShellBackendPolicy.swift" "$DIR/ShellBackendPolicyTests.swift" > "$TMP/main.swift"
swiftc -swift-version 5 "$TMP/main.swift" -o "$TMP/policy_test"
"$TMP/policy_test"

# 2) Typecheck the real app sources staged the same way build_macos_app.py compiles them.
mkdir -p "$TMP/app"
cp "$DIR/Main.swift" "$TMP/app/main.swift"
cp "$DIR/ShellBackendPolicy.swift" "$TMP/app/ShellBackendPolicy.swift"
swiftc -swift-version 5 -typecheck \
  -framework Cocoa -framework WebKit \
  "$TMP/app/main.swift" "$TMP/app/ShellBackendPolicy.swift"
echo "Main.swift typecheck OK"
