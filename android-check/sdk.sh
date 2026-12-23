#!/bin/bash
# GitHub runner only: install SDK packages and put the SDK tools on PATH for later steps.
# Usage: android-check/sdk.sh <package>...
set -euo pipefail
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
test -n "$sdk"
sdkmanager=""
for candidate in "$sdk/cmdline-tools/latest/bin/sdkmanager" "$sdk/cmdline-tools/"*/bin/sdkmanager; do
  if [[ -x "$candidate" ]]; then sdkmanager=$candidate; break; fi
done
test -n "$sdkmanager"
{
  dirname "$sdkmanager"
  echo "$sdk/platform-tools"
  echo "$sdk/emulator"
} >>"$GITHUB_PATH"
yes | "$sdkmanager" --licenses >/dev/null || true
"$sdkmanager" "$@" >/dev/null
