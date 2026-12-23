#!/bin/bash
# The chosen checks on the booted emulator. Verdicts go to <results>/summary.txt.
# Usage: android-check/checks.sh <results-dir> <groups: 1b,events,2a,2b,late,repair,after,1c,3,4>
#        (after prepare.sh made .builds/fix, and .builds/old for 1b)
set -uo pipefail
out=${1:?results directory}
groups=,${2:?groups},
mkdir -p "$out"
export MOCK_ROOT=$PWD/.builds/fix
all=blinkit,zepto,instamart,bigbasket,amazon-now,flipkart-minutes,jiomart
three=blinkit,zepto,instamart
metro=""

wanted() { [[ "$groups" == *",$1,"* ]]; }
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
report() { node android-check/summarize.mjs "$@" | say; }
# The store page brings its storefront back once the prices are checked, so lingering loads it twice.
# fixture <group> <mode> <what must happen> [stores] [actions per run] [loads per run] [linger ms]
fixture() {
  local stores=${4:-$three} log="$out/$1-$2.log"
  CHECK_STORES=$stores CHECK_PUSH=$2 CHECK_LINGER=${7:-0} bash android-check/run.sh "$log"
  report "$1 $2 ($3)" push "$stores" "$log" "${5:-1}" "${6:-1}"
}

echo "emulator result, not a phone" | say
echo "checked build $(git -C .builds/fix rev-parse HEAD)" | say
[[ -d .builds/old ]] && echo "without-fix build $(git -C .builds/old rev-parse HEAD)" | say

if wanted 1b; then
  start_metro fix
  CHECK_STORES=$all bash android-check/run.sh "$out/1b-with-fix.log"
  report "1b with-fix (location confirmed within 20 s)" confirmed "$all" "$out/1b-with-fix.log"
  start_metro old
  CHECK_STORES=$all bash android-check/run.sh "$out/1b-without-fix.log"
  if [[ -n ${CHECK_BASE:-} ]]; then
    report "1b before the repair (location confirmed within 20 s)" confirmed "$all" "$out/1b-without-fix.log"
  else
    report "1b without-fix (location times out)" timed_out "$all" "$out/1b-without-fix.log"
  fi
fi

start_metro fix
if wanted events; then
  CHECK_JOB=events bash android-check/run.sh "$out/events.log"
  report "library events (react-native-webview $(node -p "require('./.builds/fix/apps/mobile/package.json').dependencies['react-native-webview']"))" events - "$out/events.log"
fi
if wanted 2a; then
  fixture 2a same-location "pushState to the same address before the reply"
  fixture 2a hash-location "hash change before the reply"
  fixture 2a same-search "pushState to the same address before the reply"
  fixture 2a query-search "pushState to a new query before the reply"
  # Last, because each lost reply takes three store timeouts to show.
  fixture 2a query-location "pushState to a new query before the reply"
fi
if wanted 2b; then
  fixture 2b reload-location "reload: old reply refused, new one counts" "" 1 2
  fixture 2b reload-search "reload: old reply refused, new one counts" "" 1 2
fi
if wanted late; then
  # accept: the control. late: ids as they come. copied: the new page's id matches the old one's.
  for mode in accept late; do
    log="$out/late-$mode.log"
    CHECK_STORES=$three CHECK_PUSH=$mode-search CHECK_LINGER=4000 bash android-check/run.sh "$log"
    report "late search reply, $mode" "${mode/#copied/late}" "$three" "$log"
  done
fi
# The cases for the address-change repair. An old answer that meets a live question must be refused.
repair_cases() {
  local when=$1 mode log
  log="$out/$when-2a-hash-search.log"
  CHECK_STORES=$three CHECK_PUSH=hash-search bash android-check/run.sh "$log"
  report "$when: 2a hash-search (hash change before the reply)" push "$three" "$log"
  for mode in stale-location stale-search copies-location copies-search invents-location invents-search; do
    log="$out/$when-$mode.log"
    CHECK_STORES=$three CHECK_PUSH=$mode CHECK_LINGER=2000 bash android-check/run.sh "$log"
    report "$when: $mode" refused "$three" "$log"
  done
}
if wanted repair; then
  repair_cases after
  if [[ -n ${CHECK_BASE:-} ]]; then
    start_metro old
    repair_cases before
    start_metro fix
  fi
fi
if wanted after; then
  fixture after after-location "new address right after the reply" "" 1 2 4000
  fixture after after-search "new address right after the reply" "" 1 2 4000
fi
if wanted 1c; then
  fixture 1c code-location+search "another job's code is refused" "" 2
  fixture 1c origin-location "right code from another origin's frame is refused"
  fixture 1c origin-search "right code from another origin's frame is refused"
fi
if wanted 3; then
  CHECK_JOB=crash bash android-check/run.sh "$out/3.log"
  report "crash of one of three pages" crash - "$out/3.log"
fi
if wanted 4; then
  CHECK_JOB=hidden bash android-check/run.sh "$out/4.log"
  report "page behind a full-screen Modal" hidden - "$out/4.log"
fi
stop_metro
