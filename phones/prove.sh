#!/bin/bash
# GitHub runner only: what the simulator can reach, asked from inside it. $PHONE is its id.
# before: the neutral address must answer. after: it must fail; only then each store and ride
# address in the code is tried, once. again: the neutral address once more, after the journeys.
# Usage: phones/prove.sh before|after|again <results-dir>
set -euo pipefail
when=${1:?}
out=${2:?}/network.txt
neutral="page=https://example.com/ app=https://example.com/ page=http://example.com/ app=http://example.com/"

probe() { SIMCTL_CHILD_TARGETS="$1" xcrun simctl launch --console-pty "$PHONE" test.probe | tr -d '\r' | grep '^PROBE'; }
# Every line must say what is wanted, and there must be one line per target.
expect() {
  local got
  got=$(probe "$2")
  sed "s/^/$when: /" <<<"$got" | tee -a "$out"
  [[ $(grep -c "^PROBE [a-z]*=* *http.*$1" <<<"$got") == $(wc -w <<<"$2" | tr -d ' ') ]] &&
    grep -qx "PROBE end" <<<"$got"
}

if [[ $when == before ]]; then
  expect "REACHED$" "$neutral" || { echo "the neutral address didn't answer before the block: nothing is proven"; exit 1; }
  exit 0
fi
# -1003, name not found, would say nothing about the connection itself.
expect "failed -100[45]$" "$neutral" || { echo "::error::the block is not proven with the neutral address; no store was tried"; exit 1; }
[[ $when == after ]] || exit 0
targets=$(sed 's#^#page=https://#; s#$#/#' <(bash phones/hosts.sh) | paste -sd' ' -)
got=$(probe "$targets")
sed "s/^/after: /" <<<"$got" | tee -a "$out"
if grep -q "REACHED" <<<"$got"; then
  echo "::error::STOP: a store or ride address got through"
  exit 1
fi
grep -qx "PROBE end" <<<"$got"
if grep "^PROBE page" <<<"$got" | grep -v "failed -100[345]$"; then
  echo "::error::not proven for the addresses above"
  exit 1
fi
echo "after the block: $(grep -c 'failed -100[45]$' <<<"$got") addresses refused, $(grep -c 'failed -1003$' <<<"$got") have no server" | tee -a "$out"
