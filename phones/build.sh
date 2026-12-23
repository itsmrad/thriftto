#!/bin/bash
# GitHub runner only: the simulator app, release type, JavaScript inside, made-up stores on.
# Usage: phones/build.sh <output.tar> <file for the private address>
set -euo pipefail
out=${1:?output}
private=${2:?private address file}
export CI=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 COCOAPODS_DISABLE_STATS=true
export EXPO_PUBLIC_STORE_MOCK_ORIGIN=http://127.0.0.1:9089
work=$(mktemp -d)
part() { echo "== $(date -u +%T) $*"; }

part "install"
node phones/prepare.mjs "$private"
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @thriftto/capture... build
corepack pnpm --filter @thriftto/mobile bundle:capture
cd apps/mobile
node_modules/.bin/esbuild ../../phones/mock.mjs --bundle --platform=node --format=esm \
  --define:import.meta.main=false --outfile="$work/mock.bundle.mjs"

part "native project"
node_modules/.bin/expo prebuild --platform ios --no-install
# Plain http to this machine only, for the made-up stores.
plist=$(ls ios/*/Info.plist)
/usr/libexec/PlistBuddy -c "Delete :NSAppTransportSecurity:NSAllowsLocalNetworking" "$plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$plist"
(cd ios && pod install)

part "xcodebuild"
xcodebuild -version
xcodebuild -workspace ios/thriftto.xcworkspace -scheme thriftto -configuration Release \
  -sdk iphonesimulator -destination "generic/platform=iOS Simulator" \
  -derivedDataPath "$work/dd" ARCHS=arm64 COMPILER_INDEX_STORE_ENABLE=NO \
  build >"$work/xcodebuild.log" 2>&1 || {
  grep -E "error:|\*\* BUILD" "$work/xcodebuild.log" | head -40
  tail -n 60 "$work/xcodebuild.log"
  exit 1
}

part "pack"
mv "$work"/dd/Build/Products/Release-iphonesimulator/thriftto.app "$work/thriftto.app"
test -s "$work/thriftto.app/main.jsbundle"
if grep -rqaF -f "$private" "$work/thriftto.app" "$work/mock.bundle.mjs"; then
  echo "private address found in the build"
  exit 1
fi
echo "private address: not in the build"
du -sh "$work/thriftto.app"
# tar keeps the executable bits, which an artifact upload drops.
tar -czf "$out" -C "$work" thriftto.app mock.bundle.mjs
ls -l "$out"
part "done"
