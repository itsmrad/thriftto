#!/bin/bash
# GitHub runner only (a Mac that is thrown away): cut this machine, and with it the simulator,
# off from every address except itself, its name servers and the runner's own GitHub servers.
# Usage: iphone-link/block.sh on|off
set -euo pipefail
rules=${RUNNER_TEMP:?runner only}/pf
if [[ ${1:-} == off ]]; then
  sudo pfctl -d 2>&1 | tail -n 1
  exit 0
fi
[[ ${1:-} == on ]]
mkdir -p "$rules"
# Where the runner's own programs are connected now, and where they may connect again.
{
  sudo lsof -nP -iTCP -sTCP:ESTABLISHED -F cn |
    awk '/^c/{own = /^c(Runner|provj|hosted)/} /^n/ && own {sub(/.*->/, ""); sub(/:[0-9]+$/, ""); print}'
  for name in github.com api.github.com {broker,pipelines,run,launch,results-receiver,vstoken}.actions.githubusercontent.com; do
    dig +short A "$name"
  done
} | grep -E '^[0-9.]+$' | grep -v '^127\.' | sort -u >"$rules/github"
servers=$(scutil --dns | awk '/nameserver\[/{print $3}' | grep -E '^[0-9.]+$' | sort -u | paste -sd, -)
cat >"$rules/rules" <<RULES
set block-policy return
set skip on lo0
table <github> persist file "$rules/github"
block return log all
pass quick proto { tcp, udp } from any to { $servers } port 53 no state
pass quick proto { tcp, udp } from { $servers } port 53 to any no state
pass quick proto udp from any port { 67, 68 } to any port { 67, 68 } no state
pass out quick proto tcp from any to <github> port 443 no state
pass in quick proto tcp from <github> port 443 to any no state
RULES
sudo pfctl -f "$rules/rules" 2>&1 | grep -iE "error|syntax" && exit 1
sudo pfctl -F states -e 2>&1 | tail -n 1
echo "closed; open: this machine, name servers, $(wc -l <"$rules/github" | tr -d ' ') GitHub servers"
