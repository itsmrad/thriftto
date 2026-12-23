#!/bin/bash
# GitHub runner only: a checkout of one build with the test harness laid over it.
# Usage: android-check/prepare.sh <name> <sha>
set -euo pipefail
dir=.builds/${1:?name}
git worktree add --detach "$dir" "${2:?sha}"
cp apps/mobile/android-check.tsx "$dir/apps/mobile/android-check.tsx"
cp android-check/overlay-index.ts "$dir/apps/mobile/index.ts"
cd "$dir"
git log -1 --format="$1 %H"
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @thriftto/capture... build
corepack pnpm --filter @thriftto/mobile bundle:capture
