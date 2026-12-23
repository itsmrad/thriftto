#!/bin/bash
# Cut the emulator off from every outside address, and prove it with example.com.
set -euo pipefail
export ANDROID_SERIAL=${ANDROID_SERIAL:-emulator-5554}
ip=$(getent ahostsv4 example.com | awk '{print $1; exit}')

# 0 when the emulator gets an HTTP reply from $1.
reach() {
  timeout 40 adb shell "(printf 'HEAD / HTTP/1.0\r\nHost: example.com\r\n\r\n'; sleep 3) | timeout 15 toybox nc -w 8 $1 80" 2>/dev/null |
    grep "^HTTP/" >/dev/null
}

# Without this control a missing tool would look like a working block.
for try in $(seq 1 6); do
  reach example.com && reach "$ip" && break
  if ((try == 6)); then
    echo "control failed: the emulator could not reach example.com before the block"
    exit 1
  fi
  sleep 5
done
echo "before the block: example.com and $ip answered"

timeout 60 adb root >/dev/null
sleep 3
timeout 60 adb wait-for-device
for tables in iptables ip6tables; do
  timeout 30 adb shell "$tables -w -I OUTPUT 1 -o lo -j ACCEPT && $tables -w -I OUTPUT 2 -j DROP"
done

if reach example.com || reach "$ip"; then
  echo "outside address was still reachable"
  exit 1
fi
echo "after the block: example.com and $ip failed, as required"
