#!/bin/bash
# GitHub runner only: why the search box loses the first letter, and what Back does.
# Usage: android-check/cause.sh <results-dir>
set -uo pipefail
export ANDROID_SERIAL=${ANDROID_SERIAL:-emulator-5554}
out=${1:?results directory}
mkdir -p "$out/work"
main=a326622b5903bb7ce6cc6abaefc7ac24191e996a

node android-check/stores.mjs >"$out/work/stores.log" 2>&1 &
metro=""
start_metro() {
  [[ -n $metro ]] && kill "$metro" && pkill -f "expo/bin/cli start"
  sleep 3
  (
    cd apps/mobile || exit 1
    export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1
    export EXPO_PUBLIC_STORE_MOCK_ORIGIN=http://127.0.0.1:9089
    exec node node_modules/expo/bin/cli start --localhost --port 8081 --clear --max-workers 4
  ) >"$out/work/metro.log" 2>&1 &
  metro=$!
  for _ in $(seq 1 90); do
    curl -fsS --max-time 1 http://127.0.0.1:8081/status >/dev/null 2>&1 && break
    sleep 2
  done
}
# checkout <build>: that build's app code, with the test entry and the field log.
checkout() {
  local from=HEAD
  [[ $1 == main ]] && from=$main
  git checkout -q "$from" -- apps/mobile packages
  cp android-check/index.view.ts apps/mobile/index.ts
  python3 android-check/variant.py "$1" || return 1
  corepack pnpm --filter @thriftto/capture... build >/dev/null &&
    corepack pnpm --filter @thriftto/mobile bundle:capture >/dev/null || return 1
  git diff --stat "$main" -- apps packages | tail -n 6
  start_metro
}
adb reverse tcp:9089 tcp:9089
adb reverse tcp:8081 tcp:8081

status=0
checkout as-is && python3 android-check/cause.py "$out/work" setup || exit 1
for build in as-is main no-select no-focus-state; do
  [[ $build == as-is ]] || checkout "$build" || { status=1; continue; }
  python3 android-check/cause.py "$out/work" type "$build" || status=1
done
checkout as-is
python3 android-check/cause.py "$out/work" back || status=1

cp "$out"/work/screens-*.txt "$out/"
cp "$out"/work/typing-*.png "$out"/work/failed-*.png "$out/" 2>/dev/null
exit $status
