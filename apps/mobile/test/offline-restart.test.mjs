import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { PROVIDERS } from "../capture.ts";
import { launch } from "./journey.mjs";

const home = { pin: "560001", locality: "Test City" };
const milk = {
  productUrl: "https://blinkit.com/prn/milk/prid/101",
  productId: "101",
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
const domains = {
  blinkit: "blinkit.com",
  zepto: "zepto.com",
  instamart: "swiggy.com",
  bigbasket: "bigbasket.com",
  jiomart: "jiomart.com",
  "amazon-now": "amazon.in",
  "flipkart-minutes": "flipkart.com",
};
const storeOf = (url) =>
  PROVIDERS.find((p) => new URL(url).hostname.endsWith(domains[p]));
const times = (ui, store) =>
  ui.loads.filter((url) => storeOf(url) === store).length;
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

test("no network at the first search after a start: JioMart is asked again once the network is back", async (t) => {
  const ui = await launch(t, false, ["jiomart"], undefined, undefined, {
    area: home,
    restarted: true,
  });
  await ui.search();
  await ui.tick(1000);
  await noNetwork(ui);
  const before = times(ui, "jiomart");
  // The network is back.
  await ui.change("Search groceries", "bread");
  await ui.press("Compare prices");
  await ui.tick(1000);
  assert.ok(times(ui, "jiomart") > before, "no page of JioMart is opened");
});

test("no network at the first search after a start: a place that is still there counts once the network is back", async (t) => {
  const ui = await launch(t, false, ["blinkit"], undefined, undefined, {
    area: home,
    restarted: true,
  });
  await ui.search();
  await noNetwork(ui);
  // The network is back.
  await ui.change("Search groceries", "milk");
  await ui.press("Compare prices");
  await ui.capture("blinkit", [milk]);
  await ui.tick(1000);
  assert.ok(
    ui.webs().some((w) => w.injectedJavaScript?.includes("location-ready")) ||
      !/Location not confirmed/.test(ui.text()),
    "its place isn't read again, and its price doesn't count",
  );
});
