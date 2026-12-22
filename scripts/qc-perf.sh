#!/bin/sh
# From the repo root with workspace dependencies and Playwright Chromium installed.
set -eu
corepack pnpm --filter @thriftto/capture... build
corepack pnpm --filter @thriftto/mobile bundle:capture
node --test --test-concurrency=1 apps/mobile/test/qc-stalls.mjs apps/mobile/test/qc-perf.mjs
