#!/bin/bash
# Run the Android checks against any pushed commit, on GitHub's runner.
# Usage (on branch test/android-check): android-check/rerun.sh <sha> [groups]
# groups: 1b,events,2a,2b,late,after,1c,3,4. Default: 2a,2b,late.
set -euo pipefail
cd "$(dirname "$0")/.."
sha=$(git rev-parse --verify "${1:?commit to check}^{commit}")
groups=${2:-2a,2b,late}
[[ $(git branch --show-current) == test/android-check ]] || { echo "switch to test/android-check first"; exit 1; }
[[ -n $(git branch -r --contains "$sha") ]] || { echo "push $sha first: the runner can't see it"; exit 1; }
echo "$sha $groups" >android-check/target
git commit --quiet --allow-empty -m "test(android): check ${sha:0:7} ($groups)" android-check/target
git push --quiet origin test/android-check
sleep 8
gh run list --branch test/android-check --workflow android-check.yml --limit 1 --json url --jq '.[0].url'
