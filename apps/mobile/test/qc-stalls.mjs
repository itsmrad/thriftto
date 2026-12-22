// Isolate the app's location queue and retry costs from any page or network latency.
import assert from "node:assert/strict";
import test from "node:test";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch } from "./journey.mjs";

async function stalled(t, phase) {
  const ui = await launch(t, true);
  await ui.send(ui.webs()[0], JSON.stringify({ lat: 12, lng: 77 }));
  await ui.tick(401);
  await ui.press("Confirm location");
  const starts = {};
  const seen = new Set();
  let peak = 0;
  for (let seconds = 0; seconds <= 600; seconds++) {
    const webs = ui.webs();
    if (!webs.length) {
      assert.equal(Object.keys(starts).length, 6);
      assert.doesNotMatch(ui.text(), /Syncing locations/);
      return { seconds, peak, starts };
    }
    peak = Math.max(peak, webs.length);
    for (const web of webs) {
      if (
        !web.injectedJavaScript?.includes("thriftto-location-ready") ||
        seen.has(web.ref)
      )
        continue;
      assert.ok(web.ref);
      seen.add(web.ref);
      const provider = PROVIDERS.find(
        (id) => STORES[id].host === new URL(web.source.uri).host,
      );
      assert.ok(provider);
      starts[provider] ??= [];
      starts[provider].push(seconds);
      if (phase === "document") continue;
      const script = await ui.load(web);
      if (phase === "location") continue;
      const token = JSON.parse(/const target=(.*?);/.exec(script)[1]).token;
      await ui.send(web, `thriftto-location:${token}:synced`);
    }
    await ui.tick(1000);
  }
  assert.fail("sync did not drain");
}

for (const phase of ["document", "location", "verification"])
  test(`first run without a ${phase} reply`, async (t) => {
    const runs = [];
    for (let n = 0; n < 3; n++)
      await t.test(`trial ${n + 1}`, async (trial) => {
        runs.push(await stalled(trial, phase));
      });
    assert.equal(runs.length, 3);
    for (const run of runs) assert.deepEqual(run, runs[0]);
    console.log(
      phase,
      "virtual seconds, identical across three trials",
      runs[0],
    );
  });
