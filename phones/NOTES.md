# State of this branch (delete before any pull request)

Goal: the app with made-up stores on iPhone simulators, on GitHub's free Macs. `.github/workflows/phones.yml` calls the scripts here in order; read it first. Step 0 is done and accepted by the lane: free, no setting to change.

## Done
- Scripts and workflow for one iPhone 17 (iOS 26.5, Xcode 26.6) and journey 1. Written, not yet seen working.
- Checked before the push: `node phones/report.mjs --test`, shell and YAML syntax, and `prepare.mjs` on a checkout. Nothing else.

## Paused
23 Dec about 06:35Z, main's order: until the MVP is on the user's iPhone only its list counts (ORCH/MVP.md). The phone runs start again after it.

Last run: https://github.com/itsmrad/thriftto/actions/runs/51265523296 (commit d193110): **failed at the block proof**, journey not walked.
- Build job passed, 06:24:57Z to 06:31:15Z (6 min 18 s), no cache yet. Its part times and size were not read.
- Phone job: the neutral address answered before the block. After it: the web page on `https://example.com/` ended `UNCLEAR timeout` (20 s); the app's `https` request and both `http` ones `failed -1004`. So the block is not proven, **no store address was tried**, and nothing got through as far as seen. The same again in "Still blocked after the journeys". The names-looked-up check never ran (that step stops at the failed proof first).
- Cause unknown. First to look at: why the web view waits on `https` where `http` is refused at once (in `phones/probe/Probe.swift` or the pf rule; a longer timeout, or `refused.txt` to see what was turned away). A timeout must not count as blocked without that.
When back: `gh run view <id> --log-failed >log 2>&1` and read only the failures; `gh run download <id> -n phone-17-light -D <empty folder>` (kept 3 days) for `network.txt`, `names-asked.txt`, `numbers.md`, `result.txt` and the pictures.

In run d193110 BigBasket and JioMart would be expected to end "Retry" once the journey runs: the name swap put capitals into product links, and the app accepts only small letters there (`apps/mobile/capture.ts:366`, `packages/capture/src/parsers/jiomart.ts:265`). Repaired in bf9cdd5 (`phones/stores.mjs`), not yet seen working. No run has been started for it.

## Next
1. Settle the `https` timeout above, then start a run with bf9cdd5 (`workflow_dispatch`, or a push without `[skip ci]`). Get journey 1 green. Repair only the test files; a fault of the app stays red and is named.
2. A run with nothing changed in the app, to measure what the cache saves (the build job's time against the first one).
3. Report step 1 to the SPEED lane, at most 10 lines, then stop. Step 2 waits for the lane.

## Not proven
- That the app starts, the block (only the three refusals above), journey 1, and the repair bf9cdd5.
- That the made-up stores work in a release build (`prepare.mjs` removes the development check, on the runner only).
- That Maestro sends nothing: its source needs `MAESTRO_CLI_NO_ANALYTICS` unset to send (Analytics.kt, cli-2.14.0), and the run checks the names looked up. There is no counter-test yet that this check would see it.
- Seconds per store come from what the app saves on the phone, and "pages open" from a half-second signal in the made-up pages: both ideas are untested.
- The code on main names no ride address, so the block is only tried with stores, maps and pictures. Ride addresses join by themselves once they are in the code (`hosts.sh`).

## Rules that bind here
- A store address gets through (`prove.sh` prints STOP): stop and tell the lane.
- Step 2: `max-parallel: 4`; app artifact 1 day, results 3 days at most, 500 MB in all; report the size of a run; iOS version in the results; say whether the iPhone 17e is really a smaller screen than the 17 (the step "Start the phone" prints the size and the small models); variants of journey 1 (a slow store, one that never answers, one that refuses).
- A push starts a run. For notes only, put `[skip ci]` in the commit message.
