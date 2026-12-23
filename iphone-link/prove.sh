#!/bin/bash
# GitHub runner only: what the simulator can reach, asked from inside it. $PHONE is its id.
# before: the neutral address must answer. after: it must not; only then each address in the code
# is tried, once, and none may answer. Usage: prove.sh before|after|again <results-dir>
set -euo pipefail
when=${1:?}; out=${2:?}/network.txt
neutral="page=https://example.com/ app=https://example.com/ page=http://example.com/ app=http://example.com/"
probe() { SIMCTL_CHILD_TARGETS="$1" xcrun simctl launch --console-pty "$PHONE" test.probe | tr -d '\r' | grep '^PROBE'; }
got=$(probe "$neutral"); sed "s/^/$when: /" <<<"$got" | tee -a "$out"
grep -qx "PROBE end" <<<"$got"
if [[ $when == before ]]; then
  [[ $(grep -c REACHED <<<"$got") == 4 ]] || { echo "::error::the neutral address didn't answer before the block: nothing is proven"; exit 1; }
  exit 0
fi
grep -q REACHED <<<"$got" && { echo "::error::the block is open; no store was tried"; exit 1; }
[[ $when == after ]] || exit 0
targets=$(git grep -hoE '\b([a-z0-9-]+\.)+(com|in|io|org|net|co|app|dev)\b' -- \
  'apps/mobile/*.ts' 'apps/mobile/*.tsx' packages/capture/src packages/core/src ':!apps/mobile/test' |
  sort -u | grep -vxE 'schema\.org|github\.com|sign\.in' | sed 's#^#page=https://#; s#$#/#' | paste -sd' ' -)
got=$(probe "$targets"); sed "s/^/after: /" <<<"$got" | tee -a "$out"
grep -qx "PROBE end" <<<"$got"
grep -q REACHED <<<"$got" && { echo "::error::STOP: an outside address answered"; exit 1; }
echo "after the block: none of $(wc -w <<<"$targets" | tr -d ' ') addresses answered" | tee -a "$out"
