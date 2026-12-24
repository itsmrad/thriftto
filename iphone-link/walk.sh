#!/bin/bash
# walk.sh <results-dir> <name>...: each iphone-link/<name>.yaml, after opening the link anew.
# Every Maestro run has its own time limit and writes straight into <results-dir>: a hang ends, and a
# stopped step still leaves its log and pictures.
set -uo pipefail
out=$(cd "$1" && pwd); shift; status=0
export JAVA_HOME=$JAVA_HOME_21_arm64 MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000
maestro=$RUNNER_TEMP/maestro/bin/maestro

# within <seconds> <command>...: in a process group of its own, so a hang and what it started end together.
within() {
  perl -e '
    my $seconds = shift; my $pid = fork // die "fork";
    if (!$pid) { setpgrp; exec @ARGV; die "exec" }
    $SIG{ALRM} = sub { kill "KILL", -$pid; print "stopped after $seconds s\n"; exit 124 };
    $SIG{INT} = $SIG{TERM} = sub { kill "KILL", -$pid; exit 130 };
    alarm $seconds; waitpid $pid, 0; exit($? ? ($? >> 8 || 1) : 0)' "$@"
}
# flow <seconds> <label> <yaml>
flow() {
  within "$1" "$maestro" --device "$PHONE" test --test-output-dir "$out/maestro-$2" "$3" >"$out/$2.txt" 2>&1
  local code=$?; cat "$out/$2.txt"; return $code
}
keep_pictures() {
  find . -maxdepth 6 -name '*.png' -not -path './apps/*' -not -path './node_modules/*' -not -path './docs/*' \
    -newer "$RUNNER_TEMP/started" -exec cp {} "$out/" \; 2>/dev/null
}
# What the link in the browser leads to.
open_link() {
  xcrun simctl terminate "$PHONE" host.exp.Exponent 2>/dev/null || true
  xcrun simctl openurl "$PHONE" "$(curl -s -m 30 -o /dev/null -w '%{redirect_url}' 'http://127.0.0.1:8090/_expo/link?platform=ios')"
}

for name in "$@"; do
  began=$SECONDS
  # iOS asks before it opens the link. Maestro can stop on the very tap that answers, so the question
  # has its own run, tried twice; the walk after it says whether the app is there. The link is opened
  # once: after a second opening the app no longer counts as new and shows no first-run sheet.
  open_link
  flow 200 "$name-open1" iphone-link/open.yaml || flow 200 "$name-open2" iphone-link/open.yaml
  limit=900; [[ $name == madeup-again ]] && limit=360
  if flow "$limit" "$name" "iphone-link/$name.yaml"; then result=PASS; else
    code=$?; result=FAIL; status=1; [[ $code == 124 ]] && result="STOPPED at its time limit"
  fi
  within 60 xcrun simctl io "$PHONE" screenshot "$out/$name-end.png" >/dev/null 2>&1
  within 90 "$maestro" --device "$PHONE" hierarchy 2>/dev/null | grep -oE '"(accessibilityText|text|title|value)" ?: ?"[^"]+"' | sort -u | cut -c1-200 >"$out/$name-end-words.txt" || true
  keep_pictures
  echo "$name $result $((SECONDS - began)) s" | tee -a "$out/result.txt"
done
exit $status
