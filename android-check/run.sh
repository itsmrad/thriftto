#!/bin/bash
# One app launch against the mock stores, on a booted emulator with outside addresses blocked.
# Needs Metro on 8081 and MOCK_ROOT (the checkout whose mock pages are served).
# Usage: [CHECK_JOB=stores|events|crash|hidden] [CHECK_STORES=a,b] [CHECK_PUSH=mode]
#        [CHECK_LINGER=ms] android-check/run.sh <results-file>
set -uo pipefail
export ANDROID_SERIAL=${ANDROID_SERIAL:-emulator-5554}
export CHECK_LOG=${1:?results file}
: "${MOCK_ROOT:?}"
: >"$CHECK_LOG"

node android-check/server.mjs >"${CHECK_LOG%.log}.server-error.txt" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null; wait $server 2>/dev/null; timeout 30 adb shell am force-stop com.itsmrad.thriftto >/dev/null 2>&1' EXIT

diagnose() {
  echo "--- app and crash lines from logcat"
  timeout 30 adb logcat -d -t 400 ReactNativeJS:V ReactNative:V AndroidRuntime:E '*:S' |
    tail -n 60 | cut -c1-300 | sed -E -f android-check/public-log.sed
  echo "--- results so far"
  tail -n 20 "$CHECK_LOG" | cut -c1-300
  cat "${CHECK_LOG%.log}.server-error.txt"
  timeout 30 adb exec-out screencap -p >"${CHECK_LOG%.log}.png"
}
wait_for() {
  local line=$1 until=$((SECONDS + $2))
  while ((SECONDS < until)); do
    grep -qxF "APP $line" "$CHECK_LOG" && return 0
    sleep 3
  done
  return 1
}

for _ in $(seq 1 30); do
  curl -fsS --max-time 1 http://127.0.0.1:9089/check.json >/dev/null && break
  sleep 1
done
curl -fsS --max-time 2 http://127.0.0.1:9089/check.json || { cat "${CHECK_LOG%.log}.server-error.txt"; exit 1; }
echo
timeout 30 adb reverse tcp:9089 tcp:9089
timeout 30 adb reverse tcp:8081 tcp:8081
# The app would look for Metro at 10.0.2.2, which is blocked; this sends it through adb instead.
timeout 30 adb shell setprop metro.host localhost
timeout 30 adb shell am force-stop com.itsmrad.thriftto
timeout 30 adb logcat -c
timeout 60 adb shell am start -n com.itsmrad.thriftto/.MainActivity >/dev/null

if ! wait_for start 240; then
  echo "the harness did not start within 240 s"
  diagnose
  exit 1
fi
echo "harness started"
sleep 5
timeout 30 adb exec-out screencap -p >"${CHECK_LOG%.log}.png"
if ! wait_for "done" 1500; then
  echo "the harness did not finish within 1500 s"
  diagnose
  exit 1
fi
echo "harness finished"
