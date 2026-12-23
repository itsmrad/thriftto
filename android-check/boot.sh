#!/bin/bash
# GitHub runner only: create the AVD and start the emulator, failing as soon as the reason is known.
# Usage: android-check/boot.sh <system-image> <emulator-log>
set -uo pipefail
image=${1:?system image}
log=${2:?emulator log file}
export ANDROID_SERIAL=emulator-5554
# Set for both tools: avdmanager can otherwise write the AVD where the emulator does not look.
export ANDROID_USER_HOME="$HOME/.android"
export ANDROID_EMULATOR_HOME="$HOME/.android"
export ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME"

fail() {
  echo "BOOT FAILED: $1"
  if [[ -f "$log" ]]; then
    echo "--- last 50 lines of the emulator log"
    tail -n 50 "$log" | sed -E -f android-check/public-log.sed
  fi
  exit 1
}

echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' |
  sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm
sudo udevadm settle --timeout=30
ls -l /dev/kvm || fail "no /dev/kvm"
[[ -r /dev/kvm && -w /dev/kvm ]] || fail "/dev/kvm is not readable and writable by the runner user"
timeout 60 emulator -accel-check || fail "emulator -accel-check"
df -h / "$HOME"
free -h
nproc
timeout 60 emulator -version | head -n 2

echo no | timeout 120 avdmanager create avd -n thriftto -k "$image" -d pixel_6 --force ||
  fail "avdmanager could not create the AVD"
echo "AVDs: $(timeout 60 emulator -list-avds | tr '\n' ' ')"
timeout 60 emulator -list-avds | grep -x thriftto >/dev/null || fail "the emulator does not list the AVD"

timeout 60 adb start-server
nohup emulator -avd thriftto -port 5554 -no-window -accel on -gpu swiftshader_indirect \
  -noaudio -no-boot-anim -no-snapshot -camera-back none -no-metrics >"$log" 2>&1 &
pid=$!

start=$SECONDS
online=""
while :; do
  elapsed=$((SECONDS - start))
  kill -0 "$pid" 2>/dev/null || fail "the emulator process ended after ${elapsed}s"
  state=$(timeout 10 adb get-state 2>/dev/null)
  booted=""
  if [[ "$state" == "device" ]]; then
    online=1
    booted=$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')
  fi
  echo "waiting ${elapsed}s: device=${state:-offline} boot_completed=${booted:-0}"
  [[ "$booted" == "1" ]] && break
  [[ -z "$online" ]] && ((elapsed >= 180)) && fail "the device was not online after 3 minutes"
  ((elapsed >= 360)) && fail "Android had not booted after 6 minutes"
  sleep 5
done

echo "booted after ${elapsed}s"
echo "API $(timeout 30 adb shell getprop ro.build.version.sdk), Android $(timeout 30 adb shell getprop ro.build.version.release)"
timeout 30 adb shell dumpsys webviewupdate | grep -i "current webview package" || true
