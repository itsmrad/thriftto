#!/bin/bash
# GitHub runner only: the debug APK. JavaScript comes from Metro, so one APK serves both builds.
# Usage: android-check/apk.sh <checkout> <output.apk>
set -euo pipefail
out=${2:?output}
cd "${1:?checkout}/apps/mobile"
EXPO_NO_DOTENV=1 CI=1 npx expo prebuild --platform android --non-interactive
# Cleartext to the loopback mock, in this generated debug project only.
python3 - <<'PY'
from pathlib import Path
for path in Path("android").rglob("AndroidManifest.xml"):
    text = path.read_text()
    text = text.replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"')
    if "android:usesCleartextTraffic" not in text and "<application" in text:
        text = text.replace("<application", '<application android:usesCleartextTraffic="true"', 1)
    path.write_text(text)
PY
cd android
./gradlew assembleDebug --no-daemon -PreactNativeArchitectures=x86_64
cp app/build/outputs/apk/debug/app-debug.apk "$out"
