#!/bin/bash
# Run the Android checks against any pushed commit, on GitHub's runner.
# Usage (on branch test/android-check): android-check/rerun.sh <sha> [groups] [base]
# groups: 1b,events,2a,2b,late,repair,after,1c,3,4. Default: 2a,2b,late.
# base: also run 1b and the repair cases on this commit, to compare.
# A commit that exists only here reaches the runner by being merged, tree unchanged:
#   git merge -s ours --no-ff <sha>
set -euo pipefail
cd "$(dirname "$0")/.."
sha=$(git rev-parse --verify "${1:?commit to check}^{commit}")
groups=${2:-2a,2b,late}
[[ $(git branch --show-current) == test/android-check ]] || { echo "switch to test/android-check first"; exit 1; }
[[ -n $(git branch -r --contains "$sha") ]] || git merge-base --is-ancestor "$sha" HEAD ||
  { echo "the runner can't see $sha: push it, or git merge -s ours --no-ff $sha"; exit 1; }
echo "$sha $groups ${3:-}" >android-check/target
git commit --quiet --allow-empty -m "test(android): check ${sha:0:7} ($groups)" android-check/target
git push --quiet origin test/android-check
# The run takes a while to be listed; ask for this commit's, never just the latest.
for _ in $(seq 1 12); do
  sleep 5
  url=$(gh run list --branch test/android-check --commit "$(git rev-parse HEAD)" --limit 1 --json url --jq '.[0].url // empty')
  [[ -n $url ]] && break
done
echo "${url:-no run listed yet: gh run list --branch test/android-check}"
