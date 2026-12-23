#!/bin/bash
# walk.sh <results-dir> <name>...: each iphone-link/<name>.yaml, after opening the link anew.
set -uo pipefail
out=$(cd "$1" && pwd); shift; status=0
export JAVA_HOME=$JAVA_HOME_21_arm64 MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000
maestro=$RUNNER_TEMP/maestro/bin/maestro
for name in "$@"; do
  xcrun simctl terminate "$PHONE" host.exp.Exponent 2>/dev/null || true
  # What the link in the browser leads to.
  xcrun simctl openurl "$PHONE" "$(curl -s -o /dev/null -w '%{redirect_url}' 'http://127.0.0.1:8090/_expo/link?platform=ios')"
  began=$SECONDS
  if "$maestro" --device "$PHONE" test --test-output-dir "$RUNNER_TEMP/maestro-out/$name" "iphone-link/$name.yaml" 2>&1 | tee "$out/$name.txt"; then result=PASS; else result=FAIL; status=1; fi
  xcrun simctl io "$PHONE" screenshot "$out/$name-end.png" >/dev/null 2>&1
  "$maestro" --device "$PHONE" hierarchy 2>/dev/null | grep -oE '"(accessibilityText|text|title|value)" ?: ?"[^"]+"' | sort -u | cut -c1-200 >"$out/$name-end-words.txt" || true
  echo "$name $result $((SECONDS - began)) s" | tee -a "$out/result.txt"
done
find "$RUNNER_TEMP/maestro-out" . -maxdepth 6 -name '*.png' -not -path './apps/*' -not -path './node_modules/*' -not -path './docs/*' -newer "$RUNNER_TEMP/started" -exec cp {} "$out/" \; 2>/dev/null
exit $status
