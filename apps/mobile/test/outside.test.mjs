import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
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

const hosts = {
  blinkit: "blinkit",
  zepto: "zepto",
  bigbasket: "bigbasket",
  "amazon-now": "amazon",
  "flipkart-minutes": "flipkart",
  jiomart: "jiomart",
};
const SIX = Object.keys(hosts);
/** The same milk at each store, a rupee dearer from one to the next. */
const milk = (store, label = "Amul Toned Milk") => {
  const [productUrl, productId] = {
    blinkit: ["https://blinkit.com/prn/milk/prid/123", "123"],
    zepto: [
      "https://www.zepto.com/pn/milk/pvid/12345678-abcd-4123-8abc-123456789abc",
      "12345678-abcd-4123-8abc-123456789abc",
    ],
    bigbasket: ["https://www.bigbasket.com/pd/123456/sample-milk", "123456"],
    jiomart: ["https://www.jiomart.com/product/sample-milk-abc123-999", "999"],
    "amazon-now": ["https://www.amazon.in/dp/SAMPLE1234", "SAMPLE1234"],
    "flipkart-minutes": [
      "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
      "SAMPLE1234567890",
    ],
  }[store];
  return {
    productUrl,
    productId,
    storeId: "web",
    label,
    variant: label,
    pack: "500 ml",
    priceInr: String(30 + SIX.indexOf(store)),
    available: true,
    ...(["bigbasket", "jiomart"].includes(store) && { quickService: true }),
  };
};
/** Every page that opens gets its place, or shows its milk, until none is left. */
async function answerAll(ui) {
  for (let i = 0; i < 60; i++) {
    const web = ui.webs().find((page) => page.source.uri);
    if (!web) await ui.tick(1000);
    else if (web.injectedJavaScript?.includes("location-ready")) {
      const { token } = JSON.parse(
        /const target=(.*?);/.exec(await ui.load(web))[1],
      );
      await ui.send(web, `thriftto-location:${token}:synced`);
    } else {
      await ui.load(web);
      const context = JSON.parse(
        /const context=(.*?);/.exec(web.injectedJavaScript)[1],
      );
      const store = SIX.find((name) =>
        new URL(web.source.uri).hostname.includes(hosts[name]),
      );
      await ui.send(
        web,
        JSON.stringify({
          ...context,
          data: JSON.stringify({
            type: "thriftto-capture",
            page: "ok",
            candidates: [milk(store)],
          }),
        }),
      );
    }
  }
  assert.deepEqual(ui.webs(), []);
}
/** All six have answered: the plain word, and nobody is left out or in trouble. */
function lowestOfAll(ui) {
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, lowest on Blinkit/);
  assert.ok(ui.text().split(" | ").includes("Lowest"));
  assert.doesNotMatch(
    ui.text(),
    /Instamart|Not compared|needs? attention|Searching/,
  );
  ui.label("Connect your stores. 6 of 6 connected");
  assert.deepEqual(instamart(ui), []);
}

test("a first set-up connects six stores and is over", async (t) => {
  const ui = await launch(t, true);
  await ui.send(
    ui.webs().find((web) => web.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  assert.match(ui.text(), /Syncing locations · 0 of 6/);
  await answerAll(ui);
  assert.match(ui.text(), /Location set on 6 of 6 connected stores/);
  assert.ok(!ui.labels().some((label) => label.startsWith("Connect next")));
  const loads = ui.loads.length;
  await runOut(ui);
  assert.equal(ui.loads.length, loads);
  assert.deepEqual(instamart(ui), []);
});

test("six answers make a plain lowest price, also after a restart", async (t) => {
  const ui = await launch(t, false, SIX);
  await ui.search();
  await answerAll(ui);
  lowestOfAll(ui);
  await ui.press(/^Add Amul/);
  assert.doesNotMatch(ui.text(), /Instamart|Not compared/);
  const { scope } = JSON.parse(ui.saved.get(ACCESS));
  await ui.quit();
  ui.saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
  const again = await launch(t, false, undefined, undefined, {
    kept: ui.saved,
  });
  again.label("Connect your stores. 6 of 6 connected");
  await again.search();
  await answerAll(again);
  lowestOfAll(again);
});

test("a cart of three stores is handed over one store after the other", async (t) => {
  const three = { blinkit: "Amul", zepto: "Nandini", bigbasket: "Heritage" };
  const ui = await launch(t, false, Object.keys(three));
  await ui.search();
  for (const [store, brand] of Object.entries(three))
    await ui.capture(store, [milk(store, `${brand} Toned Milk`)]);
  for (const brand of Object.values(three)) {
    await ui.press(new RegExp(`^Add ${brand}`));
    await ui.press(new RegExp(`^Add 1 ${brand}`));
  }
  await ui.press("View cart, 3 items");
  await ui.press("Review 3 orders one at a time");
  for (const [i, store] of Object.keys(three).entries()) {
    const { name } = STORES[store];
    assert.match(ui.text(), new RegExp(`Order ${i + 1} of 3: ${name}`));
    await ui.press(`Checkout on ${name}`);
    await ui.press(`Review on ${name}`);
    // Beside it the place of the store before may be read once more.
    const page = () =>
      ui.webs().find((web) => web.source.uri?.includes(hosts[store]));
    const job = page();
    const url = job.source.uri;
    await act(async () => job.onError({ nativeEvent: { url } }));
    await ui.press(`Continue to ${name}`);
    await ui.load(page());
    await ui.press(`I checked my cart on ${name}`);
    const { buttons } = ui.alerts.at(-1);
    await act(async () =>
      buttons.find(({ text }) => text === "Order completed").onPress(),
    );
    await ui.tick(1000);
  }
  assert.deepEqual(JSON.parse(ui.saved.get("thriftto.cart") ?? "[]"), []);
  assert.deepEqual(instamart(ui), []);
});
