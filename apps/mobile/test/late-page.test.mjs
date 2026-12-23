import assert from "node:assert/strict";
import test from "node:test";
import { searchIdentity } from "@thriftto/capture";
import { PROVIDERS } from "../capture.ts";
import { launch } from "./journey.mjs";

const milk = (store, priceInr) => {
  const identity = {
    blinkit: ["https://blinkit.com/prn/milk/prid/101", "101"],
    zepto: [
      "https://www.zepto.com/pn/milk/pvid/2a231315-2b07-4de0-af4a-3a4f9c48a101",
      "2a231315-2b07-4de0-af4a-3a4f9c48a101",
    ],
  }[store];
  return {
    ...(identity
      ? { productUrl: identity[0], productId: identity[1] }
      : {
          ...searchIdentity("instamart", "Amul Toned Milk", "500 ml"),
          searchOnly: true,
        }),
    storeId: "web",
    label: "Amul Toned Milk",
    variant: "Amul Toned Milk",
    pack: "500 ml",
    priceInr: String(priceInr),
    available: true,
  };
};
/** What the reader says when nothing came yet: it goes on looking. */
const nothingYet = `loading:${JSON.stringify({
  type: "thriftto-capture",
  page: "ok",
  candidates: [],
  diagnostic: { cards: 0, reason: "searchIncomplete" },
})}`;
const pages = (ui, host) =>
  ui.webs().filter((web) => web.source.uri?.includes(host));
const loads = (ui, host) => ui.loads.filter((uri) => uri.includes(host)).length;

/** Blinkit and Zepto have answered; Instamart's page lives, but is slow. */
async function lateInstamart(t) {
  const ui = await launch(t, false, ["blinkit", "zepto", "instamart"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 31)]);
  await ui.capture("zepto", [milk("zepto", 30)]);
  await ui.capture("swiggy", nothingYet);
  await ui.tick(20_000);
  ui.label("Instamart: Loading prices");
  assert.match(ui.text(), /Still loading: Instamart/);
  return ui;
}

test("Instamart's prices are added when they come after a minute", async (t) => {
  const ui = await lateInstamart(t);
  assert.ok(ui.hasPriceTile(), "the other stores' prices are there meanwhile");
  await ui.tick(70_000);
  await ui.capture("swiggy", [milk("instamart", 25)]);
  ui.label("Instamart: 1 found");
  ui.label(/^Amul Toned Milk, 500 ml, ₹25, .*Instamart/);
  assert.doesNotMatch(ui.text(), /Still loading/);
  assert.equal(loads(ui, "swiggy"), 1);
});

for (const alive of [true, false])
  test(`a page that ${alive ? "has only begun is slow" : "never began didn't load"}`, async (t) => {
    const ui = await launch(t, false, ["instamart"]);
    await ui.search();
    const [web] = pages(ui, "swiggy");
    assert.match(
      web.injectedJavaScriptBeforeContentLoaded,
      /postMessage\("thriftto-alive"\)/,
    );
    await ui.load(web);
    if (alive) await ui.send(web, "thriftto-alive");
    await ui.tick(20_000);
    assert.equal(pages(ui, "swiggy").length, alive ? 1 : 0);
    ui.label(alive ? "Instamart: Loading prices" : /^Instamart didn’t load/);
  });

test("a late page ends after two minutes, and nothing loads it again", async (t) => {
  const ui = await lateInstamart(t);
  await ui.tick(100_000);
  ui.label(/^Instamart didn’t load/);
  assert.doesNotMatch(ui.text(), /Still loading/);
  await ui.tick(200_000);
  assert.equal(pages(ui, "swiggy").length, 0);
  assert.equal(loads(ui, "swiggy"), 1);
});

for (const [what, end, shown] of [
  [
    "a refusal",
    (ui) => ui.capture("swiggy", [], "blocked"),
    /^Instamart is busy/,
  ],
  [
    "a sign-in",
    (ui) => ui.capture("swiggy", [], "login"),
    /^Sign in to Instamart$/,
  ],
  ["a check", (ui) => ui.capture("swiggy", [], "captcha"), /^Retry Instamart$/],
  [
    "the background",
    (ui) => ui.appState("background"),
    /^Instamart didn’t|^Instamart: The store page didn’t load/,
  ],
  [
    "a page whose process the system ended",
    (ui) => {
      pages(ui, "swiggy")[0].onContentProcessDidTerminate();
      return ui.tick(0);
    },
    /^Instamart: The store page didn’t load/,
  ],
])
  test(`${what} closes a late page at once`, async (t) => {
    const ui = await lateInstamart(t);
    await end(ui);
    ui.label(shown);
    assert.equal(pages(ui, "swiggy").length, 0);
    assert.doesNotMatch(ui.text(), /Still loading/);
    await ui.tick(200_000);
    assert.equal(loads(ui, "swiggy"), 1);
  });

test("a new search and the store's own page replace a late page", async (t) => {
  const ui = await lateInstamart(t);
  await ui.change("Search groceries", "curd");
  assert.equal(pages(ui, "swiggy").length, 0);
  await ui.press("Compare prices");
  await ui.capture("blinkit", []);
  await ui.capture("zepto", []);
  assert.equal(pages(ui, "swiggy").length, 1);
  await ui.capture("swiggy", nothingYet);
  await ui.tick(20_000);
  await ui.press(/^Connect your stores\./);
  await ui.press(/^Instamart, Connected/);
  await ui.tick(0);
  assert.equal(pages(ui, "swiggy").length, 1, "only its own page");
  assert.doesNotMatch(pages(ui, "swiggy")[0].source.uri, /query=curd/);
});

test("the price check on Instamart's own page waits as long", async (t) => {
  const ui = await launch(t, false, ["instamart"]);
  await ui.press(/^Connect your stores\./);
  await ui.press(/^Instamart, Connected/);
  await ui.tick(0);
  const script = await ui.load(pages(ui, "swiggy")[0]);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(pages(ui, "swiggy")[0], `thriftto-location:${token}:synced`);
  await ui.capture("swiggy", nothingYet);
  await ui.tick(60_000);
  assert.match(ui.text(), /Checking for prices/);
  await ui.capture("swiggy", [milk("instamart", 25)]);
  assert.doesNotMatch(ui.text(), /Couldn’t verify|Checking for prices/);
  ui.label(/^Instamart, Connected/);
});

test("Instamart's kept page makes room for another store's late page", async (t) => {
  const ui = await launch(t, false, ["blinkit", "zepto", "instamart"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 31)]);
  await ui.capture("swiggy", [milk("instamart", 25)]);
  assert.equal(pages(ui, "swiggy").length, 1, "kept for the basket");
  await ui.capture("zepto", nothingYet);
  await ui.tick(20_000);
  ui.label("Zepto: Loading prices");
  assert.equal(pages(ui, "swiggy").length, 0);
  assert.equal(pages(ui, "zepto").length, 1);
  await ui.capture("zepto", [milk("zepto", 30)]);
  ui.label("Zepto: 1 found");
  ui.label("Instamart: 1 found");
});

test("the setup of other stores goes on beside a late page", async (t) => {
  const ui = await launch(t, true);
  await ui.send(
    ui.webs().find((web) => web.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  await ui.press("Close store list");
  await ui.search();
  const settingUp = () =>
    ui
      .webs()
      .filter((web) => web.injectedJavaScript?.includes("location-ready"))
      .map((web) => new URL(web.source.uri).hostname);
  const [blinkit] = pages(ui, "blinkit");
  const script = await ui.load(blinkit);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(blinkit, `thriftto-location:${token}:synced`);
  await ui.capture("blinkit", [milk("blinkit", 31)]);
  assert.deepEqual(settingUp(), [], "it waits for the search");
  await ui.capture("blinkit", nothingYet);
  await ui.tick(15_000);
  ui.label("Blinkit: Loading prices");
  assert.ok(settingUp().includes("www.zepto.com"));
  assert.ok(!settingUp().includes("blinkit.com"));
  assert.ok(PROVIDERS.length > settingUp().length);
});
