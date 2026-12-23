# State of this branch (delete before any pull request)

Goal: the app with made-up stores on iPhone simulators, on GitHub's free Macs. `.github/workflows/phones.yml` calls the scripts here in order; read it first. Step 0 is done and accepted by the lane: free, no setting to change.

## Done
- Scripts and workflow for one iPhone 17 (iOS 26.5, Xcode 26.6) and journey 1. Written, not yet seen working.
- Checked before the push: `node phones/report.mjs --test`, shell and YAML syntax, and `prepare.mjs` on a checkout. Nothing else.

## Running
https://github.com/itsmrad/thriftto/actions/runs/51265523296 (commit d193110; at 06:28Z in the step "Build", limit 45 min). The run before it, 51265333650, failed in `prepare.mjs`; fixed.
Write the log to a file and read only the failures: `gh run view 51265523296 --log-failed >log 2>&1`. Look for:
- Job `build`: the lines `== HH:MM:SS <part>` give the time of each part; "private address: not in the build"; size of `app.tar.gz`.
- Job `phone`: which step failed, if any. `network.txt`: four lines "before: ... REACHED", four "after: ... failed -1004", then one refused line per store address. `names-asked.txt`: names looked up during the journey; none may be the app's or Maestro's.
- `gh run download 51265523296 -n phone-17-light -D <empty folder>`: look at every picture; `numbers.md` has seconds and page loads per store and the most pages open; `result.txt` has PASS or FAIL.

## Next
1. Get journey 1 green. Repair only the test files; a fault of the app stays red and is named.
2. A run with nothing changed in the app, to measure what the cache saves (the build job's time against the first one).
3. Report step 1 to the SPEED lane, at most 10 lines, then stop. Step 2 waits for the lane.

## Not proven
- The build, that the app starts, the block, and journey 1.
- That the made-up stores work in a release build (`prepare.mjs` removes the development check, on the runner only).
- That Maestro sends nothing: its source needs `MAESTRO_CLI_NO_ANALYTICS` unset to send (Analytics.kt, cli-2.14.0), and the run checks the names looked up. There is no counter-test yet that this check would see it.
- Seconds per store come from what the app saves on the phone, and "pages open" from a half-second signal in the made-up pages: both ideas are untested.
- The code on main names no ride address, so the block is only tried with stores, maps and pictures. Ride addresses join by themselves once they are in the code (`hosts.sh`).

## Rules that bind here
- A store address gets through (`prove.sh` prints STOP): stop and tell the lane.
- Step 2: `max-parallel: 4`; app artifact 1 day, results 3 days at most, 500 MB in all; report the size of a run; iOS version in the results; say whether the iPhone 17e is really a smaller screen than the 17 (the step "Start the phone" prints the size and the small models); variants of journey 1 (a slow store, one that never answers, one that refuses).
- A push starts a run. For notes only, put `[skip ci]` in the commit message.
