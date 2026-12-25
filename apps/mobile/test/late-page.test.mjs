import assert from "node:assert/strict";
import test from "node:test";
import { searchIdentity } from "@thriftto/capture";
import { act } from "react-test-renderer";
import { PROVIDERS } from "../capture.ts";
import { launch, withInstamart } from "./journey.mjs";

const milk = (store, priceInr) => {
  const identity = {
    blinkit: ["https://blinkit.com/prn/milk/prid/101", "101"],
    "amazon-now": ["https://www.amazon.in/dp/SAMPLE1234", "SAMPLE1234"],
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
  withInstamart(t);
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
  test(`a page that ${alive ? "has only begun is slow" : "never began ends after twice its limit"}`, async (t) => {
    withInstamart(t);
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
    assert.equal(pages(ui, "swiggy").length, 1);
    ui.label("Instamart: Loading prices");
    await ui.tick(20_000);
    assert.equal(pages(ui, "swiggy").length, alive ? 1 : 0);
    ui.label(alive ? "Instamart: Loading prices" : /^Instamart didn’t load/);
  });

test("two late stores' prices both come onto the screen, from one load each", async (t) => {
  const ui = await launch(t, false, ["blinkit", "zepto", "amazon-now"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 31)]);
  // Zepto's page hasn't begun at its 20 s. Amazon Now's has, but its reader has waited in vain.
  await ui.tick(20_000);
  await ui.capture("amazon", nothingYet);
  await ui.tick(10_000);
  ui.label("Zepto: Loading prices");
  ui.label(/^Amazon Now: /);
  assert.equal(ui.webs().length, 2);
  // Amazon Now's page has the script already: a second load would be another page.
  const [amazon] = pages(ui, "amazon");
  const context = JSON.parse(
    /const context=(.*?);/.exec(amazon.injectedJavaScript)[1],
  );
  const data = JSON.stringify({
    type: "thriftto-capture",
    page: "ok",
    candidates: [milk("amazon-now", 27)],
  });
  await ui.send(amazon, JSON.stringify({ ...context, data }));
  await ui.capture("zepto", [milk("zepto", 25)]);
  for (const name of ["Blinkit", "Zepto", "Amazon Now"])
    ui.label(`${name}: 1 found`);
  for (const host of ["zepto", "amazon"]) assert.equal(loads(ui, host), 1);
});

test("a late page ends after two minutes, and nothing loads it again", async (t) => {
  withInstamart(t);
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
    /^Instamart doesn’t open/,
  ],
  [
    "a sign-in",
    (ui) => ui.capture("swiggy", [], "login"),
    /^Instamart: Sign in on the store$/,
  ],
  [
    "a check",
    (ui) => ui.capture("swiggy", [], "captcha"),
    /^Retry Instamart\. The store wants you to complete a check$/,
  ],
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
    withInstamart(t);
    const ui = await lateInstamart(t);
    await end(ui);
    ui.label(shown);
    assert.equal(pages(ui, "swiggy").length, 0);
    assert.doesNotMatch(ui.text(), /Still loading/);
    await ui.tick(200_000);
    assert.equal(loads(ui, "swiggy"), 1);
  });

test("a new search and the store's own page replace a late page", async (t) => {
  withInstamart(t);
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

test("another store's late page leaves its place to Instamart's", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit", "zepto", "instamart"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 31)]);
  await ui.capture("zepto", nothingYet);
  await ui.tick(1_000);
  ui.label("Zepto: Loading prices");
  await ui.capture("swiggy", nothingYet);
  await ui.tick(20_000);
  ui.label("Instamart: Loading prices");
  // Zepto's page goes on in Instamart's old place, up to twice its limit.
  assert.equal(pages(ui, "zepto").length, 1);
  assert.equal(pages(ui, "swiggy").length, 1);
  await ui.tick(20_000);
  ui.label(/^Zepto didn’t load/);
  assert.equal(pages(ui, "zepto").length, 0);
  await ui.tick(20_000);
  await ui.capture("swiggy", [milk("instamart", 25)]);
  ui.label("Instamart: 1 found");
  await ui.tick(200_000);
  assert.equal(loads(ui, "zepto"), 1);
  assert.equal(loads(ui, "swiggy"), 1);
});

test("the price check on Instamart's own page waits as long", async (t) => {
  withInstamart(t);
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

test("the price check on Amazon Now's own page waits 28 s for prices, with one load beside that page", async (t) => {
  const ui = await launch(t, false, ["amazon-now"]);
  await ui.press(/^Connect your stores\./);
  await ui.press(/^Amazon Now, Connected/);
  await ui.tick(0);
  const script = await ui.load(pages(ui, "amazon")[0]);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(pages(ui, "amazon")[0], `thriftto-location:${token}:synced`);
  await ui.tick(28_000);
  assert.match(ui.text(), /Checking for prices/);
  await ui.capture("amazon", [milk("amazon-now", 25)]);
  assert.doesNotMatch(ui.text(), /Couldn’t verify|Checking for prices/);
  ui.label(/^Amazon Now, Connected/);
  await ui.tick(200_000);
  assert.equal(loads(ui, "amazon"), 2);
});

test("Instamart's kept page makes room for another store's late page", async (t) => {
  withInstamart(t);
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

test("JioMart's look, held back by a late page, cuts no other store's look off when that page ends", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, [
    "blinkit",
    "zepto",
    "instamart",
    "jiomart",
  ]);
  await ui.press(/^Connect your stores/);
  for (const name of ["Blinkit", "Zepto", "JioMart"]) {
    await ui.press(`Check sign-in on ${name}`);
    await ui.press(`Close ${name}`);
  }
  await ui.press("Close store list");
  await ui.search();
  ui.loads.length = 0;
  await ui.capture("blinkit", [], "error");
  await ui.capture("zepto", [], "error");
  await ui.capture("jiomart");
  await ui.capture("swiggy", nothingYet);
  await ui.tick(20_000);
  ui.label("Instamart: Loading prices");
  const looks = () => [pages(ui, "blinkit").length, pages(ui, "zepto").length];
  assert.deepEqual(looks(), [1, 1]);
  await ui.capture("swiggy", [milk("instamart", 25)]);
  assert.deepEqual(looks(), [1, 1]);
  for (const host of ["blinkit", "zepto"]) {
    const [page] = pages(ui, host);
    const script = await ui.load(page);
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(page, `thriftto-location:${token}:synced`);
  }
  assert.deepEqual([loads(ui, "blinkit"), loads(ui, "zepto")], [1, 1]);
  assert.equal(pages(ui, "jiomart").length, 1, "its place is read after them");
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

const hosts = {
  blinkit: "blinkit",
  zepto: "zepto",
  bigbasket: "bigbasket",
  "amazon-now": "amazon",
  "flipkart-minutes": "flipkart",
  jiomart: "jiomart",
};
/** A place answer from the page of the running setup. */
async function place(ui, host, answer) {
  await ui.tick(0);
  const script = await ui.load(pages(ui, host)[0]);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(pages(ui, host)[0], `thriftto-location:${token}:${answer}`);
}
/** A fresh install has its first area; Blinkit connects, the next five ask for their place, then Instamart. */
async function firstSetup(t) {
  const ui = await launch(t, true);
  await ui.send(
    ui.webs().find((web) => web.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  for (const host of Object.values(hosts)) {
    assert.equal(loads(ui, "swiggy"), 0, "the others go first");
    await place(ui, host, host === "blinkit" ? "synced" : "address");
    if (host === "blinkit") await ui.capture(host, [milk("blinkit", 31)]);
  }
  await ui.tick(0);
  assert.equal(pages(ui, "swiggy").length, 1);
  return ui;
}
/** The setup is over, Instamart's row stands, and nothing loads it again. */
async function staysAt(ui, row, times) {
  ui.label(row);
  ui.label(/^Blinkit, Connected/);
  assert.doesNotMatch(ui.text(), /Syncing/);
  await ui.tick(10 * 60_000);
  assert.equal(loads(ui, "swiggy"), times);
  assert.deepEqual(ui.webs(), []);
}

test("the first setup connects a slow Instamart by itself, last in line", async (t) => {
  withInstamart(t);
  const ui = await firstSetup(t);
  await place(ui, "swiggy", "synced");
  await ui.capture("swiggy", nothingYet);
  await ui.tick(90_000);
  await ui.capture("swiggy", [milk("instamart", 25)]);
  await staysAt(ui, /^Instamart, Connected/, 2);
});

for (const [what, end, row, times] of [
  [
    "refuses",
    (ui) =>
      act(async () =>
        pages(ui, "swiggy")[0].onHttpError({
          nativeEvent: {
            url: "https://www.swiggy.com/instamart",
            statusCode: 403,
          },
        }),
      ),
    /^Instamart, Didn’t load/,
    1,
  ],
  [
    "shows a check",
    (ui) => place(ui, "swiggy", "captcha"),
    /^Instamart, The store wants you to complete a check/,
    1,
  ],
  [
    "wants a sign-in",
    (ui) => place(ui, "swiggy", "login"),
    /^Instamart, Sign in/,
    1,
  ],
  [
    "refuses its price check",
    async (ui) => {
      await place(ui, "swiggy", "synced");
      await ui.capture("swiggy", [], "blocked");
    },
    /^Instamart, Didn’t load/,
    2,
  ],
  [
    "shows no price in two minutes",
    async (ui) => {
      await place(ui, "swiggy", "synced");
      await ui.capture("swiggy", nothingYet);
      await ui.tick(120_000);
    },
    // Its area is proven, so it stays. Only its prices are missing.
    /^Instamart, Didn’t load\. Open to check/,
    2,
  ],
])
  test(`an Instamart that ${what} in the first setup isn't loaded again`, async (t) => {
    withInstamart(t);
    const ui = await firstSetup(t);
    await end(ui);
    await staysAt(ui, row, times);
  });

test("a setup page keeps its whole time when the only other store waits for the late page", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit"]);
  await ui.press(/^Connect your stores\./);
  await ui.press("Sync location to all stores");
  for (const host of ["blinkit", "zepto", "bigbasket", "amazon", "flipkart"]) {
    await place(ui, host, host === "blinkit" ? "synced" : "address");
    if (host === "blinkit") await ui.capture(host, [milk("blinkit", 31)]);
  }
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", nothingYet);
  await ui.tick(15_000);
  ui.label("Blinkit: Loading prices");
  await ui.tick(0);
  // JioMart's setup goes alone, so it waits for the late page and Instamart hurries for nobody.
  assert.equal(pages(ui, "jiomart").length, 0);
  assert.equal(pages(ui, "swiggy").length, 1);
  // 15 s and these make 55: in a hurry it would have ended after 20, else after 60.
  await ui.tick(40_000);
  assert.equal(pages(ui, "swiggy").length, 1);
  assert.equal(loads(ui, "swiggy"), 1);
});
