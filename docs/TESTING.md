# Testing thriftto

Use the Node version in `.node-version`, `corepack enable`, then `pnpm install --frozen-lockfile`. Start from the repository root. Keep fixtures synthetic: no account data, cookies, addresses, tokens, raw store responses or real checkout screenshots.

## Fast to slow

1. **Unit and component tests** — `pnpm check` runs Biome, builds the workspace, type-checks and runs the workspace test suites. On macOS use `TMPDIR=$(realpath "$TMPDIR") pnpm check`. Once built, use `node --test apps/mobile/test/cart.test.ts` or another individual test while iterating. Test a regression first at the lowest layer that can reproduce it.
2. **Integration** — after building, install browsers once with `pnpm exec playwright install chromium webkit`. `pnpm test:integration` runs the loopback server in WebKit, exercises all seven location and listing readers plus cart readback and gate handling, and checks live-smoke price rules. It also opens the built website in Chromium and checks that Back keeps the page after the skip link and after a link within the page. No accounts or upstream requests are needed.
3. **Replay** — `pnpm test:replay` rebuilds the capture bundle and exercises injected scripts against saved redacted pages in Chromium and WebKit. When changing a store reader, add a minimal failing example under `packages/capture/test/fixtures` and an assertion in `apps/mobile/test/replay.mjs`. Never replace an expected price with a loose existence check.
4. **iOS UI** — run `pnpm e2e:ios` locally for UI, bridge, or navigation changes. See below.
5. **Live smoke** — optional, manual only. Use it to detect upstream changes a fixture cannot predict. Do not put real-store probes in CI.

Linux CI has three jobs. `check` runs `pnpm check` and `pnpm test:coverage`. `browser` runs `test:replay` and then `test:integration` in the Playwright image that matches the lockfile. `database` runs the [price-sharing API tests](../apps/api/test/app.test.ts) against a throwaway Postgres. After `pnpm check`, `pnpm test:coverage` reports lines, branches, functions and uncovered lines and enforces independent line floors in `scripts/coverage.mjs`. Node normally misses anonymous VM scripts. The coverage preload names the exact release cart/location strings used in the VM tests, excluding debug variants. The capture report measures compiled library modules; basket uses the TypeScript sources. Empty reports fail. Review changes in coverage before raising floors; don't lower them to pass a PR.

## Empty store searches

For a page with zero product cards, expect **No matches** only when the store shows its own empty result message. No store's empty page says **No matches** for now: none has a known message, so expect **Couldn’t read results**. BigBasket’s `0 Items` line is not trusted, because it may be the basket’s counter and then also stands on a broken or slow page. It can return once a tester has seen BigBasket’s real empty page. A readable product still counts if it appears beside that line. A search that returns only confirmed products unrelated to the query also counts as answered.

A blank or broken page can load successfully. Expect **Couldn’t read results** and check that the store appears under **Not compared** in a list or refreshed cart. A page that never arrives still says **Didn’t load**. To simulate an unreadable page in a journey, send the raw capture with zero cards and no `empty` flag. Passing an empty array to `ui.capture` simulates a store that explicitly reported no results.

## Simulator run

On macOS install Xcode with an iOS runtime, Java 21 and the [Maestro CLI](https://docs.maestro.dev/getting-started/installing-maestro) (tested with 2.14.0). Use a compatible Expo Go SDK 58 simulator app in `~/.expo/ios-simulator-app-cache`, or set `EXPO_GO_APP` to the extracted `.app`. Set `JAVA_HOME` if needed. Leave ports 9089 and 9090 free.

The runner creates or boots only its stopped `thriftto-ci` simulator. It reinstalls Expo Go and resets **that simulator's keychain** for a fresh first run. Never use it for personal data. It refuses to reuse an unowned device with this name; rename it if the runner's ownership marker in `~/Library/Caches/thriftto-ci` is missing. It stops the simulator and its own servers on exit. The first boot may take longer while iOS initializes. Look under `~/.maestro/tests` for local diagnostics. If XCUITest disconnects, check its runner log and free memory before rerunning.

The suite uses Expo Go, not a replica screen. The development-only `EXPO_PUBLIC_STORE_MOCK_ORIGIN` accepts a numeric IPv4 loopback origin only. Local WebViews receive synthetic HTML and the original store URL as the scripts' location, leaving the parsers, bridge checks and app state transitions intact. Production ignores the override. The mock also supplies map tiles, address lookup and product photos. Maestro confirms delivery on the map, connects stores, checks milk results and details, adds automatic and pinned lines, applies savings, reviews two orders and stops at the mock store handoff. A cold dark-mode launch checks refusal, backoff and sign-in recovery. Inspect the product photo and dark screenshots for visual regressions.

## Manual nightly check

Use a separate booted test simulator with only one live Expo Go project connected to Metro. Leave the mock override unset. Start `pnpm --filter @thriftto/mobile dev --localhost --port 8081`, open `exp://127.0.0.1:8081`, and confirm a test delivery area manually. Close other debuggers and finish onboarding. Run:

```sh
node scripts/live-smoke.mjs <simulator-UDID>
```

The script obtains the ephemeral dev session from Metro's local debugger, opens only the driver's `search` links for milk, and pauses 20 seconds between completed searches. Accept an iOS Open prompt if shown. It never adds, orders, pays, signs in or retries a refusal. No raw results or session values are printed. `PASS` requires an available offer priced ₹1–2,000 and not above a reported MRP. `REVIEW` means a gate, missing result, or implausible price; `TIMEOUT` means no response within 45 seconds. Any non-pass exits nonzero; a busy driver or timeout stops further probes. Investigate manually rather than repeatedly probing a store.

## Release checklist

- Regression test and redacted replay updated; CI jobs `check`, `browser` and `database` green for the release commit.
- Local iOS suite passed for mobile changes; inspect photo, handoff and dark mode.
- Review the diff and any attached artifacts for privacy. Keep local logs private.
- If store behavior changed, record the manual smoke verdict and investigate failures before release. Never submit an order or payment as a test.
