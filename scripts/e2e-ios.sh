#!/bin/bash
set -euo pipefail
if [[ -z "${JAVA_HOME:-}" && -d "$HOME/.maestro/jre/Contents/Home" ]]; then
  export JAVA_HOME="$HOME/.maestro/jre/Contents/Home"
fi
export PATH="$HOME/.maestro/bin:${JAVA_HOME:-}/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=240000
command -v maestro >/dev/null || { echo "Install Maestro first (docs/TESTING.md)"; exit 1; }
java -version
expo="${EXPO_GO_APP:-$(find "$HOME/.expo/ios-simulator-app-cache" -maxdepth 1 -name 'Expo-Go-58*.app' | sort | tail -1)}"
[[ -d "$expo" ]] || { echo "Set EXPO_GO_APP to an Expo Go SDK 58 simulator .app"; exit 1; }
for port in 9089 9090; do
  if lsof -nPiTCP:"$port" -sTCP:LISTEN >/dev/null; then
    echo "Port $port in use"
    exit 1
  fi
done
corepack pnpm --filter @thriftto/capture... build
corepack pnpm --filter @thriftto/mobile bundle:capture
devices=$(xcrun simctl list devices available -j)
owned="$HOME/Library/Caches/thriftto-ci"
id=$(node -e 'const devices=Object.values(JSON.parse(process.argv[1]).devices).flat().filter(d=>d.name==="thriftto-ci");if(devices.length>1||devices.some(d=>d.state!=="Shutdown"))throw Error("Expected a single stopped thriftto-ci");console.log(devices[0]?.udid??"")' "$devices")
if [[ -z "$id" ]]; then
  model=$(node -e 'console.log(Object.values(JSON.parse(process.argv[1]).devices).flat().find(d=>d.deviceTypeIdentifier?.includes("iPhone")).deviceTypeIdentifier)' "$devices")
  id=$(xcrun simctl create thriftto-ci "$model")
  mkdir -p "$owned"
  touch "$owned/$id"
fi
[[ -f "$owned/$id" ]] || { echo "Rename the existing thriftto-ci simulator; refusing to reset an unowned device"; exit 1; }
cleanup() {
  if [[ -n "${metro:-}" ]]; then kill "$metro" 2>/dev/null || true; fi
  if [[ -n "${server:-}" ]]; then kill "$server" 2>/dev/null || true; fi
  xcrun simctl shutdown "$id" >/dev/null || true
}
xcrun simctl boot "$id"
trap cleanup EXIT
node scripts/mock-stores.mjs &
server=$!
export CI=1 EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 EXPO_PUBLIC_STORE_MOCK_ORIGIN=http://127.0.0.1:9089
unset EXPO_PUBLIC_INGEST_ENDPOINT EXPO_PUBLIC_PRICES_ENDPOINT EXPO_PUBLIC_AMAZON_NOW_URL
(
  cd apps/mobile
  exec node node_modules/expo/bin/cli start --localhost --port 9090 --max-workers 2
) >/dev/null 2>&1 &
metro=$!
xcrun simctl bootstatus "$id" >/dev/null
xcrun simctl uninstall "$id" host.exp.Exponent 2>/dev/null || true
xcrun simctl keychain "$id" reset
xcrun simctl install "$id" "$expo"
xcrun simctl ui "$id" appearance light
curl -fsS --retry 30 --retry-connrefused --retry-delay 1 http://127.0.0.1:9090/status >/dev/null
kill -0 "$server" "$metro"
xcrun simctl openurl "$id" exp://127.0.0.1:9090
maestro --device "$id" test --test-output-dir "$HOME/.maestro/tests/thriftto" .maestro/ios.yaml
xcrun simctl ui "$id" appearance dark
xcrun simctl terminate "$id" host.exp.Exponent
xcrun simctl openurl "$id" exp://127.0.0.1:9090
maestro --device "$id" test --test-output-dir "$HOME/.maestro/tests/thriftto" .maestro/dark.yaml
