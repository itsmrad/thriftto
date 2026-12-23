#!/bin/bash
# The checks, in order, on the booted emulator. Verdicts go to <results>/summary.txt.
# Usage: android-check/checks.sh <results-dir>   (after prepare.sh made .builds/fix and .builds/old)
set -uo pipefail
out=${1:?results directory}
mkdir -p "$out"
export MOCK_ROOT=$PWD/.builds/fix
all=blinkit,zepto,instamart,bigbasket,amazon-now,flipkart-minutes,jiomart
three=blinkit,zepto,instamart
metro=""

stop_metro() {
  [[ -n "$metro" ]] && kill "$metro" 2>/dev/null
  pkill -f "expo/bin/cli start" 2>/dev/null
  for _ in $(seq 1 30); do
    curl -fsS --max-time 1 http://127.0.0.1:8081/status >/dev/null 2>&1 || break
    sleep 1
  done
  metro=""
}
start_metro() {
  stop_metro
  (
    cd ".builds/$1/apps/mobile" || exit 1
    export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1
    export EXPO_PUBLIC_STORE_MOCK_ORIGIN=http://127.0.0.1:9089
    exec node node_modules/expo/bin/cli start --localhost --port 8081 --clear --max-workers 4
  ) >"$out/../metro-$1.log" 2>&1 &
  metro=$!
  for _ in $(seq 1 90); do
    curl -fsS --max-time 1 http://127.0.0.1:8081/status >/dev/null 2>&1 && return 0
    sleep 2
  done
  echo "Metro did not start for $1"
  tail -n 30 "$out/../metro-$1.log"
}
say() { tee -a "$out/summary.txt"; }
check() {
  local name=$1 kind=$2 stores=$3 log=$4
  node android-check/summarize.mjs "$name" "$kind" "$stores" "$log" | say
}
probe_report() {
  # 1a: the exact address a message names, and the order of the library's events.
  local log=$1 origin=http://127.0.0.1:9089 urls
  urls=$(grep -E "^APP probe run=[0-9]+ message " "$log" | sed -E 's/.* url=([^ ]*) data=.*/\1/' | sort | uniq -c | tr -s ' ' | tr '\n' ';')
  if [[ -z "$urls" ]]; then
    echo "1a NOT RUN no message arrived" | say
  elif [[ $(grep -cE "^APP probe run=[0-9]+ message url=$origin data=hello$" "$log") == 3 ]]; then
    echo "1a PASS message urls (count url):$urls" | say
  else
    echo "1a FAIL message urls (count url):$urls" | say
  fi
  echo "library events, run 1:" | say
  grep -E "^APP probe run=1 " "$log" | sed -e 's/^APP probe run=1 /  /' -e "s#$origin##g" | say
}

echo "emulator result, not a phone" | say
echo "with-fix $(git -C .builds/fix rev-parse HEAD)  without-fix $(git -C .builds/old rev-parse HEAD)" | say

start_metro fix
CHECK_STORES=$all CHECK_PROBE=1 bash android-check/run.sh "$out/1b-with-fix.log"
check "1b with-fix (location confirmed within 20 s)" confirmed "$all" "$out/1b-with-fix.log"

start_metro old
CHECK_STORES=$all bash android-check/run.sh "$out/1b-without-fix.log"
check "1b without-fix (location times out)" timed_out "$all" "$out/1b-without-fix.log"

start_metro fix
for mode in same-location moved-location same-search; do
  CHECK_STORES=$three CHECK_PUSH=$mode bash android-check/run.sh "$out/2a-$mode.log"
  check "2a $mode (confirmed and found, one load each)" push "$three" "$out/2a-$mode.log"
done
stop_metro

probe_report "$out/1b-with-fix.log"
