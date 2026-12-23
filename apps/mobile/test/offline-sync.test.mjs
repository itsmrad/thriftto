import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { PROVIDERS } from "../capture.ts";
import { launch } from "./journey.mjs";

const openStores = (ui) => ui.press(/^Connect your stores\./);
const ticked = (ui) =>
  PROVIDERS.filter(
    (p) =>
      JSON.parse(ui.saved.get("thriftto.storeAccess") ?? "{}")[p] ===
      "connected",
  );
/** The phone has no network: every store page fails at once, as a web view says it, until none is left. */
async function noNetwork(ui) {
  for (let i = 0; i < 60; i++) {
    for (const web of ui.webs().filter((w) => w.source.uri)) {
      const event = { nativeEvent: { url: web.source.uri, code: -1009 } };
      await act(async () => {
        web.onLoadStart?.(event);
        web.onError?.(event);
      });
    }
    await ui.tick(1000);
  }
  assert.deepEqual(
    ui.webs().filter((w) => w.source.uri),
    [],
  );
}

test("no network during Sync to stores: the connected stores keep their tick", async (t) => {
  const ui = await launch(t, false, PROVIDERS);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await noNetwork(ui);
  assert.deepEqual(ticked(ui), [...PROVIDERS]);
});
