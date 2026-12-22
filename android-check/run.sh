#!/bin/bash
# Run the Android emulator checks against an already installed development build.
# Usage: android-check/run.sh <confirmed|timed_out> <results-dir>
set -euo pipefail
expect=${1:?expect confirmed or timed_out}
out=${2:?results directory}
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$out"
cd "$root"

if [[ -z "${ANDROID_SERIAL:-}" ]]; then
  export ANDROID_SERIAL
  ANDROID_SERIAL=$(adb devices | awk '/emulator-/{print $1; exit}')
fi
[[ -n "${ANDROID_SERIAL:-}" ]] || { echo "no emulator"; exit 1; }

adb wait-for-device
adb reverse tcp:9089 tcp:9089
adb reverse tcp:8081 tcp:8081

# Block every outside address on the emulator. Loopback stays open for adb reverse.
adb root >/dev/null
adb wait-for-device
adb shell "iptables -F OUTPUT || true"
adb shell "iptables -A OUTPUT -o lo -j ACCEPT"
adb shell "iptables -P OUTPUT DROP"
outside_ok=0
if adb shell "toybox wget -T 8 -O /dev/null https://example.com" >/dev/null 2>&1; then
  outside_ok=1
elif adb shell "toybox nc -w 5 example.com 443" </dev/null >/dev/null 2>&1; then
  outside_ok=1
fi
if [[ "$outside_ok" == "1" ]]; then
  echo "outside address was reachable"
  exit 1
fi
echo "outside address example.com failed as required"

if ! curl -fsS --max-time 2 http://127.0.0.1:9089/store/https%3A%2F%2Fblinkit.com%2F >/dev/null; then
  node scripts/mock-stores.mjs >/tmp/android-check-mock.log 2>&1 &
  echo $! >/tmp/android-check-mock.pid
  for _ in $(seq 1 30); do
    curl -fsS --max-time 1 http://127.0.0.1:9089/store/https%3A%2F%2Fblinkit.com%2F >/dev/null && break
    sleep 1
  done
fi

adb logcat -c
adb shell am force-stop com.itsmrad.thriftto >/dev/null || true
adb shell am start -n com.itsmrad.thriftto/.MainActivity >/dev/null

# Seven stores, three runs. Timeouts on the old build need about 20 s each.
deadline=$((SECONDS + 900))
: >"$out/logcat.txt"
while (( SECONDS < deadline )); do
  adb logcat -d -s ReactNativeJS:V >"$out/logcat.txt" || true
  if grep -q "\[android-check\] done" "$out/logcat.txt"; then
    break
  fi
  sleep 5
done

if ! grep -q "\[android-check\] done" "$out/logcat.txt"; then
  echo "1b NOT RUN"
  echo "harness did not finish"
  exit 1
fi

node android-check/summarize.mjs "$expect" "$out/logcat.txt" | tee "$out/1b.txt"
