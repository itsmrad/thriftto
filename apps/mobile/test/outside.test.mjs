import assert from "node:assert/strict";
import test from "node:test";
import { STORES } from "../capture.ts";
import { addToCart } from "../cart.ts";
import { launch } from "./journey.mjs";

/** Instamart refuses our page, so it only opens outside thriftto: see OUTSIDE in capture.ts. */
const ACCESS = "thriftto.storeAccess";
const instamart = (ui) =>
  ui.loads.filter((url) => /swiggy|instamart/i.test(url));
const area = { pin: "560001", locality: "Test City" };
/** No page answers, until none is left. */
async function runOut(ui) {
  for (let i = 0; i < 60; i++) await ui.tick(30_000);
}
const line = {
  id: "instamart:SAMPLE1234",
  provider: "instamart",
  productId: "SAMPLE1234",
  productUrl: "https://www.swiggy.com/instamart/item/SAMPLE1234",
  storeId: "web",
  label: "Sample Curd",
  variant: "Sample Curd",
  pack: "400 g",
  priceInr: "45",
  available: true,
  sku: "sample-curd",
  needsSkuMapping: true,
  pin: area.pin,
};

test("a sync of all stores opens six, and the list ends with a way to Instamart outside thriftto", async (t) => {
  const ui = await launch(t);
  await ui.press("Connect your stores. 2 of 6 connected");
  await ui.press("Sync location to all stores");
  assert.match(ui.text(), /Syncing locations · 0 of 6/);
  await runOut(ui);
  assert.deepEqual(instamart(ui), []);
  for (const { name, host } of Object.values(STORES))
    if (name !== "Instamart")
      assert.ok(
        ui.loads.some((url) => url.includes(host.replace(/^www\./, ""))),
        name,
      );
  assert.deepEqual(
    ui.labels().filter((label) => label.includes("Instamart")),
    ["Open Instamart outside thriftto"],
  );
  const rows = ui.labels();
  assert.ok(
    rows.indexOf("Open Instamart outside thriftto") >
      rows.findIndex((label) => label.startsWith("JioMart, ")),
  );
  await ui.press("Open Instamart outside thriftto");
  assert.equal(ui.alerts.at(-1).title, "Leave thriftto?");
  assert.deepEqual(instamart(ui), []);
});

test("an Instamart that was connected, waiting or in the cart before is not loaded, counted or lost", async (t) => {
  const first = await launch(t);
  const access = JSON.parse(first.saved.get(ACCESS));
  await first.quit();
  // The phone keeps the area in a safe of its own, which is the same box here.
  first.saved.set(
    "thriftto.confirmedPin",
    JSON.stringify({ ...area, scope: access.scope }),
  );
  first.saved.set(
    ACCESS,
    JSON.stringify({ ...access, instamart: "connected" }),
  );
  first.saved.set(
    "thriftto.setup",
    JSON.stringify({
      scope: access.scope,
      waiting: ["instamart"],
      cut: [],
      retried: [],
    }),
  );
  first.saved.set(
    "thriftto.cart",
    JSON.stringify(
      addToCart([], { ...line, observedAt: new Date().toISOString() }),
    ),
  );
  const ui = await launch(t, false, undefined, undefined, {
    kept: first.saved,
  });
  ui.label("Connect your stores. 2 of 6 connected");
  await ui.search();
  await runOut(ui);
  assert.ok(ui.loads.length);
  assert.doesNotMatch(ui.text(), /Instamart/);
  await ui.press("View cart, 1 items");
  assert.match(ui.text(), /Sample Curd/);
  assert.match(ui.text(), /Instamart only opens outside thriftto/);
  assert.match(ui.text(), /Without Instamart: 1 item not counted/);
  assert.ok(!ui.labels().some((label) => /(Checkout|cart) on/.test(label)));
  ui.label("Open Instamart outside thriftto");
  await ui.press(/^Remove one Sample Curd/);
  assert.deepEqual(JSON.parse(ui.saved.get("thriftto.cart") ?? "[]"), []);
  assert.deepEqual(instamart(ui), []);
  // Known for the day it is back.
  assert.equal(JSON.parse(ui.saved.get(ACCESS)).instamart, "connected");
});
