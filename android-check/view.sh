#!/bin/bash
# GitHub runner only, on a booted emulator with outside addresses blocked: the app against
# made-up stores, walked in light, dark and once more for the recording.
# Usage: android-check/view.sh <results-dir> <label-commit-text>
set -uo pipefail
export ANDROID_SERIAL=${ANDROID_SERIAL:-emulator-5554}
out=${1:?results directory}
build=${2:?which build}
mkdir -p "$out/shots" "$out/work"

node android-check/stores.mjs >"$out/work/stores.log" 2>&1 &
(
  cd apps/mobile || exit 1
  export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1
  export EXPO_PUBLIC_STORE_MOCK_ORIGIN=http://127.0.0.1:9089
  exec node node_modules/expo/bin/cli start --localhost --port 8081 --clear --max-workers 4
) >"$out/work/metro.log" 2>&1 &
for _ in $(seq 1 90); do
  curl -fsS --max-time 1 http://127.0.0.1:8081/status >/dev/null 2>&1 && break
  sleep 2
done
adb reverse tcp:9089 tcp:9089
adb reverse tcp:8081 tcp:8081
# A tidy status bar: fixed clock, full battery, no notification icons.
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
adb shell settings put global sysui_demo_allowed 1
demo enter
demo clock -e hhmm 1000
demo battery -e level 100 -e plugged false
demo notifications -e visible false

status=0
for mode in light dark record; do
  python3 android-check/walk.py "$out/work" "$mode" || status=1
  {
    echo "== app warnings and errors, $mode"
    adb logcat -d ReactNativeJS:W ReactNative:W AndroidRuntime:E '*:S' | cut -c1-300 | tail -n 60
  } >>"$out/work/warnings.txt"
done

strip="Android emulator, not a phone · made-up stores and prices"
printf '%s' "$strip" >"$out/work/strip1.txt"
printf '%s' "$build" >"$out/work/strip2.txt"
# label <size of the text>: the screen, with a plain strip below it, never over it.
label() {
  local font=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
  echo "pad=iw:ih+4*$1:0:0:color=0x202020,drawtext=fontfile=$font:textfile=$out/work/strip1.txt:fontcolor=white:fontsize=$1:x=(w-tw)/2:y=h-3.3*$1,drawtext=fontfile=$font:textfile=$out/work/strip2.txt:fontcolor=white:fontsize=$1:x=(w-tw)/2:y=h-1.7*$1"
}
for png in "$out"/work/[0-9]*.png; do
  [[ -f $png ]] && ffmpeg -loglevel error -y -i "$png" -vf "$(label 30)" -frames:v 1 "$out/shots/$(basename "$png")"
done
: >"$out/work/parts.txt"
for raw in "$out"/work/raw*.mp4; do
  [[ -f $raw ]] && echo "file '$(basename "$raw")'" >>"$out/work/parts.txt"
done
ffmpeg -loglevel error -y -f concat -i "$out/work/parts.txt" -an -vf "fps=20,$(label 20)" \
  -c:v libx264 -preset slow -crf 30 -pix_fmt yuv420p -movflags +faststart "$out/android-today.mp4" || status=1

cp "$out"/work/screens-*.txt "$out/"
cp "$out"/work/probe-*.png "$out"/work/failed-*.png "$out/" 2>/dev/null
sed -E -f android-check/public-log.sed "$out/work/warnings.txt" >"$out/warnings.txt"
ls -l "$out" "$out/shots"
exit $status
