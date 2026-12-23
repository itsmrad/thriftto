#!/bin/bash
# GitHub runner only, on a booted emulator with outside addresses blocked: one part of the
# check of typing in the search box and of the Back button, against made-up stores.
# Usage: android-check/check.sh <results-dir> type|clear|screens|setup|home|closed|paybar fix|base|typing|now|later|alone light|dark
set -uo pipefail
export ANDROID_SERIAL=${ANDROID_SERIAL:-emulator-5554}
out=${1:?results directory}
build=${3:?which build}
base=b40837f91a9e212edcc75b2ee36902002b7d1711
mkdir -p "$out/work"

# That build's app code, with the test entry and the field log.
case $build in
  base) code=$base ;;
  typing) code=533d8c95166f762aa5c374e828e147feca34b1d5 ;; # only the typing repair
  now | later) code=37657854965d432e9bef63af2e75b441fce91105 ;; # what the next build holds
  *) code= ;;
esac
if [[ -n $code ]]; then
  git checkout -q "$code" -- apps/mobile packages || exit 1
  echo "== app code of $code"
fi
origin=http://127.0.0.1:9089
cp android-check/index.view.ts apps/mobile/index.ts
if [[ $2 == paybar ]]; then
  # The page as it is on a phone, without the made-up stores in between.
  origin=""
  cp android-check/index.paybar.ts apps/mobile/index.ts
  node android-check/frames.mjs >"$out/frames.txt" 2>&1 &
  adb reverse tcp:9090 tcp:9090
fi
python3 android-check/variant.py "$build" || exit 1
corepack pnpm --filter @thriftto/capture... build >/dev/null &&
  corepack pnpm --filter @thriftto/mobile bundle:capture >/dev/null || exit 1
echo "== build $build, against $base:"
git diff --stat "$base" -- apps packages | tail -n 6

node android-check/stores.mjs >"$out/work/stores.log" 2>&1 &
(
  cd apps/mobile || exit 1
  export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1
  export EXPO_PUBLIC_STORE_MOCK_ORIGIN=$origin
  exec node node_modules/expo/bin/cli start --localhost --port 8081 --clear --max-workers 4
) >"$out/work/metro.log" 2>&1 &
for _ in $(seq 1 90); do
  curl -fsS --max-time 1 http://127.0.0.1:8081/status >/dev/null 2>&1 && break
  sleep 2
done
adb reverse tcp:9089 tcp:9089
adb reverse tcp:8081 tcp:8081

python3 android-check/check.py "$out/work" "${@:2}"
status=$?
{
  echo "app errors"
  adb logcat -d AndroidRuntime:E ReactNativeJS:E '*:S' | cut -c1-300 | tail -n 60
} | sed -E -f android-check/public-log.sed >"$out/errors.txt"
cp "$out"/work/screens-*.txt "$out"/work/*.png "$out/" 2>/dev/null
exit $status
