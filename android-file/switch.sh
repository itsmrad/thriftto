#!/bin/bash
# The test file only: put the store switch in and prove it on this source, first as written
# (development mode), then as the file has it (release mode). Usage: switch.sh <store>
set -euo pipefail
git apply --exclude=apps/mobile/test/flows.test.ts android-file/only-stores.patch
(cd apps/mobile && node --test test/only-stores.test.mjs)
# A second patch for this test file only, if there is one, with the tests it brings. They expect
# the switch as written, so they run here; the patch is taken off again until the switch is proven.
extra=android-file/extra.patch
if [[ -f $extra ]]; then
  git apply "$extra"
  for t in $(git apply --numstat "$extra" | cut -f3 | grep '/test/.*\.test\.'); do
    (cd apps/mobile && node --test "${t#apps/mobile/}")
  done
  git apply -R "$extra"
fi
python3 android-file/prepare.py test "$1"
tests=apps/mobile/test/only-stores.test.mjs
sed -i 's/dev = true) {$/dev = false) {/' "$tests"
grep -q 'dev = false) {$' "$tests"
# The cart tests first fill a cart with every store allowed; the fixed name must not stop that.
sed -i 's/const ui = await start(t);$/const ui = await start(t, PROVIDERS.join(","));/' "$tests"
grep -q 'start(t, PROVIDERS.join(","));$' "$tests"
(cd apps/mobile && node --test \
  --test-name-pattern='loads no page|^Amazon Now alone|^two stores|^a wrong name|^a set-up with the switch' \
  test/only-stores.test.mjs)
rm "$tests"
git checkout -q -- apps/mobile/test
if [[ -f $extra ]]; then
  git apply --exclude='apps/mobile/test/*' "$extra"
  # It may change what goes into the stores' pages, so those scripts are made again.
  corepack pnpm --filter @thriftto/mobile bundle:capture
fi
