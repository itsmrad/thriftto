#!/bin/bash
# The app as the link serves it: Expo's own server, production code, this machine only.
# serve.sh user: the code untouched. serve.sh madeup: the same code, its made-up stores switched on.
set -euo pipefail
if [[ $1 == madeup ]]; then
  export EXPO_PUBLIC_STORE_MOCK_ORIGIN=http://127.0.0.1:9089
  node -e '
    const fs = require("node:fs"), file = "apps/mobile/mock-origin.ts", text = fs.readFileSync(file, "utf8");
    const changed = text.replace("  if (typeof __DEV__ === \"undefined\" || !__DEV__) return;\n", "");
    if (changed === text) throw Error("nothing to change");
    fs.writeFileSync(file, changed);'
  node scripts/mock-stores.mjs &
fi
# Outside addresses are blocked, so Expo's server would wait up to 30 s for its own servers at every opening.
export EXPO_OFFLINE=1
export CI=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 EXPO_UNSTABLE_BONJOUR=0 EXPO_NO_DEPENDENCY_VALIDATION=1
export EXPO_PUBLIC_BUILD_PROFILE=production EXPO_PACKAGER_PROXY_URL=http://127.0.0.1:8090
cd apps/mobile
exec node node_modules/expo/bin/cli start --go --localhost --port 8090 --no-dev --minify --max-workers 3
