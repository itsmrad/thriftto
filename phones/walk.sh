#!/bin/bash
# GitHub runner only: walks the journeys on the booted simulator $PHONE, against the made-up
# stores. Usage: phones/walk.sh <results-dir> <journey.yaml>...
set -uo pipefail
out=$(cd "${1:?results directory}" && pwd)
shift
export JAVA_HOME=$JAVA_HOME_21_arm64
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000
maestro=$RUNNER_TEMP/maestro/bin/maestro
data=$(xcrun simctl get_app_container "$PHONE" com.itsmrad.thriftto data)
node phones/stores.mjs "$out/events.jsonl" "$data" &
server=$!
trap 'kill $server' EXIT
curl -fsS --retry 20 --retry-connrefused --retry-delay 1 -o /dev/null http://127.0.0.1:9089/photo || exit 1

status=0
for journey in "$@"; do
  name=$(basename "$journey" .yaml)
  began=$(date +%s)
  "$maestro" --device "$PHONE" test --test-output-dir "$RUNNER_TEMP/maestro-out/$name" "$journey" 2>&1 |
    tee "$out/$name.txt"
  if [[ ${PIPESTATUS[0]} == 0 ]]; then result=PASS; else
    result=FAIL
    status=1
    xcrun simctl io "$PHONE" screenshot "$out/$name-failed.png"
  fi
  echo "$name $result $(($(date +%s) - began)) s" | tee -a "$out/result.txt"
done
# Pictures wherever this Maestro version put them.
find "$RUNNER_TEMP/maestro-out" . -maxdepth 6 -name '[0-9]*-*.png' -not -path './apps/*' -not -path './node_modules/*' -exec cp {} "$out/" \; 2>/dev/null
node phones/report.mjs "$out/events.jsonl" | tee "$out/numbers.md"
exit $status
