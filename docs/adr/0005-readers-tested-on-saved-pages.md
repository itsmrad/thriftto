# 0005 Test page readers against saved pages

**State:** in use.

**Problem.** Stores change their pages without notice. Tests that open real stores fail for reasons that aren't ours, and every CI run would send them traffic.

**Choice.** Readers run against [saved pages](../../packages/capture/test/fixtures), cut down and with personal data removed, and against made-up ones for states we can't save. [`replay.mjs`](../../apps/mobile/test/replay.mjs) runs the same scripts the app injects, in Chromium and WebKit, on every pull request. A store change starts with a small page that fails. Expected prices are exact.

**Turned down**

- *Real stores in CI.* Not repeatable, and unfair to the stores. A manual check exists for one search per store ([Testing](../TESTING.md#manual-nightly-check)).
- *Only checking that some price was found.* A reader that picks the crossed-out price would pass.

**Cost.** A saved page proves yesterday's layout. The tests stay green when a store changes, until somebody saves the new page.

**We would change it if** users could report a broken reader from the app. That tells us sooner; the saved page stays the test.
