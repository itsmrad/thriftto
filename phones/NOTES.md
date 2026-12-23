# State of this branch (delete before any pull request)

Goal: the app with made-up stores on iPhone simulators, on GitHub's free Macs. Read `.github/workflows/phones.yml` first; it calls the scripts here in order.

- Done: scripts and workflow for one iPhone 17 (iOS 26.5, Xcode 26.6) and journey 1.
- Running: https://github.com/itsmrad/thriftto/actions/runs/51265523296 (`gh run view 51265523296 --log-failed`). The run before it failed in `prepare.mjs`, fixed.
- Next: get that run green, look at every picture and text in the `phone-17-light` artifact, push once more unchanged to measure what the cache saves, report step 1, stop.
- Not proven yet: the build, the block, that Maestro sends nothing, journey 1.
- Rule: if a store address gets through (`prove.sh` prints STOP), stop and tell the lane.
- Step 2: `max-parallel: 4`; app artifact 1 day, results 3 days at most; report the size of a run; iOS version in the results; say whether the iPhone 17e is really a smaller screen than the 17; variants of journey 1 (a slow store, one that never answers, one that refuses).
- A push of notes only: put `[skip ci]` in the commit message.
