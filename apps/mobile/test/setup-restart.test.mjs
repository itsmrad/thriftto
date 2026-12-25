import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch, withAutomaticSteps, withInstamart } from "./journey.mjs";

const SETUP = "thriftto.setup";
const ACCESS = "thriftto.storeAccess";
const PIN = "thriftto.confirmedPin";
const home = { pin: "560001", locality: "Test City" };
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
const opened = (ui) => ui.loads.map(storeOf);
const times = (ui, store) => opened(ui).filter((p) => p === store).length;
const setUps = (ui) =>
  ui.webs().filter((web) => web.injectedJavaScript?.includes("location-ready"));
const pageOf = (ui, store) =>
  ui.webs().find((web) => web.source.uri && storeOf(web.source.uri) === store);
const setup = (ui) => JSON.parse(ui.saved.get(SETUP) ?? "null");
const openStores = (ui) => ui.press(/^Connect your stores\./);

async function begin(t, stores = PROVIDERS) {
  const ui = await launch(t, false, stores);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  return ui;
}
/** The app ends and is opened again. */
async function reopen(t, ui, area = home) {
  await ui.quit();
  // The phone keeps the area in a safe of its own, which is the same box here.
  const { scope } = JSON.parse(ui.saved.get(ACCESS));
  ui.saved.set(PIN, JSON.stringify({ scope, ...area }));
  return launch(t, false, undefined, undefined, { kept: ui.saved });
}
/** The user switches to another app for this long, and comes back. */
async function leave(ui, ms = 60_000) {
  await ui.appState("background");
  await ui.tick(ms);
  await ui.appState("active");
}
async function say(ui, store, state) {
  const web = pageOf(ui, store);
  const script = await ui.load(web);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(web, `thriftto-location:${token}:${state}`);
}
/** The store's place is set and it shows a price there. */
async function finish(ui, store) {
  await say(ui, store, "synced");
  await ui.capture(store, [
    {
      productUrl:
        store === "blinkit"
          ? "https://blinkit.com/prn/milk/prid/101"
          : "https://www.zepto.com/pn/milk/pvid/2a231315-2b07-4de0-af4a-3a4f9c48a101",
      productId:
        store === "blinkit" ? "101" : "2a231315-2b07-4de0-af4a-3a4f9c48a101",
      storeId: "web",
      label: "Amul Toned Milk",
      variant: "Amul Toned Milk",
      pack: "500 ml",
      priceInr: "29",
      available: true,
    },
  ]);
}
/** The user picks another place, which starts a new set-up. */
async function newPlace(ui) {
  await ui.press(/^Edit default delivery location/);
  await ui.send(
    ui.webs().find((web) => web.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
}
/** No store answers any more, until no page is left. */
async function runOut(ui) {
  for (let i = 0; i < 60; i++) await ui.tick(30_000);
  assert.deepEqual(setUps(ui), []);
}
const comeBack = {
  closed: reopen,
  left: async (_t, ui) => {
    ui.loads.length = 0;
    await leave(ui);
    return ui;
  },
};

for (const [name, back] of Object.entries(comeBack)) {
  test(`${name}: the set-up goes on by itself, only for the stores still waiting`, async (t) => {
    withInstamart(t);
    const first = await begin(t);
    await finish(first, "blinkit");
    const ui = await back(t, first);
    await runOut(ui);
    for (const store of PROVIDERS)
      assert.equal(times(ui, store) > 0, store !== "blinkit", store);
    assert.equal(setup(ui), null);
  });

  test(`${name}: a store cut off halfway gets one new try, not two`, async (t) => {
    const first = await begin(t);
    const [cut] = setUps(first).map((web) => storeOf(web.source.uri));
    const ui = await back(t, first);
    assert.equal(times(ui, cut), 1);
    await runOut(ui);
    // Without an answer a store is tried twice. This one had its first try before.
    assert.equal(times(ui, cut), 1);
    assert.equal(times(ui, "bigbasket"), 2);
  });

  test(`${name} twice in the same store's try: the store is left alone, the others go on`, async (t) => {
    const first = await begin(t);
    const cut = setUps(first).map((web) => storeOf(web.source.uri));
    const ui = await back(t, await back(t, first));
    await runOut(ui);
    for (const store of cut) assert.equal(times(ui, store), 0, store);
    assert.ok(times(ui, "bigbasket"));
  });

  for (const [what, state] of [
    ["a refusal", "blocked"],
    ["a check", "captcha"],
    ["a sign-in", "login"],
    ["no place to choose", "manual"],
  ])
    test(`${name}: a store that ended in ${what} is not started again`, async (t) => {
      const first = await begin(t);
      await say(first, "blinkit", state);
      const ui = await back(t, first);
      await runOut(ui);
      assert.equal(times(ui, "blinkit"), 0);
      assert.ok(times(ui, "bigbasket"));
    });

  test(`${name}: a store whose page proved no place is not started again`, async (t) => {
    const first = await begin(t);
    await say(first, "blinkit", "unknown");
    const ui = await back(t, first);
    await runOut(ui);
    assert.equal(times(ui, "blinkit"), 0);
    assert.ok(times(ui, "bigbasket"));
  });

  test(`${name} in a store's second round: one more round, its place page and its price page`, async (t) => {
    const first = await begin(t);
    for (let i = 0; i < 60 && times(first, "blinkit") < 2; i++)
      await first.tick(5_000);
    assert.equal(times(first, "blinkit"), 2);
    const ui = await back(t, first);
    for (let i = 0; i < 60 && !pageOf(ui, "blinkit"); i++) await ui.tick(5_000);
    await say(ui, "blinkit", "synced");
    // The price page doesn't answer either.
    await runOut(ui);
    assert.equal(times(ui, "blinkit"), 2);
  });

  test(`${name}: a disconnected store is not started again`, async (t) => {
    const first = await begin(t);
    await first.press("Disconnect Zepto");
    await act(async () =>
      first.alerts
        .at(-1)
        .buttons.find((b) => b.text === "Disconnect")
        .onPress(),
    );
    const ui = await back(t, first);
    await runOut(ui);
    assert.equal(times(ui, "zepto"), 0);
  });

  test(`${name}: no more pages at once than in a set-up that wasn't interrupted`, async (t) => {
    const first = await begin(t);
    const most = async (ui) => {
      let count = 0;
      for (let i = 0; i < 60; i++) {
        const stores = setUps(ui).map((web) => storeOf(web.source.uri));
        assert.equal(new Set(stores).size, stores.length);
        count = Math.max(count, stores.length);
        await ui.tick(30_000);
      }
      return count;
    };
    const ui = await back(t, first);
    const after = await most(ui);
    if (!ui.labels().includes("Sync location to all stores"))
      await openStores(ui);
    await ui.press("Sync location to all stores");
    assert.equal(after, await most(ui));
  });
}

test("left for a moment: the page that is open just goes on", async (t) => {
  const ui = await begin(t);
  const before = [...ui.loads];
  await leave(ui, 5_000);
  assert.deepEqual(ui.loads, before);
  await finish(ui, "blinkit");
  ui.label(/^Blinkit, Connected/);
});

test("left: a store that answers meanwhile is finished and gets no second load", async (t) => {
  const ui = await begin(t);
  await ui.appState("background");
  await ui.tick(12_000);
  await finish(ui, "blinkit");
  ui.loads.length = 0;
  await ui.appState("active");
  await runOut(ui);
  assert.equal(times(ui, "blinkit"), 0);
  ui.label(/^Blinkit, Connected/);
});

test("left: a check seen meanwhile still ends the store's set-up", async (t) => {
  const ui = await begin(t);
  await ui.appState("background");
  await ui.tick(12_000);
  await say(ui, "blinkit", "captcha");
  ui.loads.length = 0;
  await ui.appState("active");
  await runOut(ui);
  assert.equal(times(ui, "blinkit"), 0);
});

test("left: a store whose second try ran out meanwhile gets its new try, too", async (t) => {
  const ui = await begin(t);
  for (let i = 0; i < 60 && times(ui, "bigbasket") < 2; i++)
    await ui.tick(5_000);
  assert.ok(pageOf(ui, "bigbasket"));
  ui.loads.length = 0;
  await leave(ui, 300_000);
  await runOut(ui);
  assert.equal(times(ui, "bigbasket"), 1);
});

test("left: a store that used its new try gets one again in the set-up of a new place", async (t) => {
  const ui = await begin(t);
  await leave(ui);
  await newPlace(ui);
  ui.loads.length = 0;
  await leave(ui);
  assert.equal(times(ui, "blinkit"), 1);
});

test("left: Minutes that used its new try and was closed gets one again once it opens", async (t) => {
  const ui = await begin(t);
  const reach = async (step) => {
    for (let i = 0; i < 100 && !pageOf(ui, "flipkart-minutes"); i++)
      await ui.tick(step);
    assert.ok(pageOf(ui, "flipkart-minutes"));
  };
  await reach(5_000);
  await leave(ui);
  const opens = new Date(Date.now() + 2 * 3_600_000).toLocaleTimeString(
    "en-US",
    { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" },
  );
  await say(ui, "flipkart-minutes", `closed:${opens.replace(/\s/, " ")}`);
  assert.equal(pageOf(ui, "flipkart-minutes"), undefined);
  await reach(300_000);
  ui.loads.length = 0;
  await leave(ui);
  assert.equal(times(ui, "flipkart-minutes"), 1);
});

test("closed: an old set-up for another place isn't continued, only the newest", async (t) => {
  const first = await begin(t);
  const old = first.saved.get(SETUP);
  await newPlace(first);
  assert.notEqual(setup(first).scope, JSON.parse(old).scope);
  const next = { pin: "560002", locality: "Test City" };
  const ui = await reopen(t, first, next);
  const [web] = setUps(ui);
  const script = await ui.load(web);
  assert.equal(JSON.parse(/const target=(.*?);/.exec(script)[1]).pin, "560002");
  // The record of the old place, as if the newer one had never been written.
  ui.saved.set(SETUP, old);
  await ui.quit();
  ui.saved.set(
    PIN,
    JSON.stringify({ ...next, scope: JSON.parse(ui.saved.get(ACCESS)).scope }),
  );
  const again = await launch(t, false, undefined, undefined, {
    kept: ui.saved,
  });
  await again.tick(60_000);
  assert.deepEqual(again.loads, []);
  assert.equal(setup(again), null);
});

for (const [name, change] of Object.entries({
  "without a place": ({ scope, ...rest }) => rest,
  "with something else than a list": (saved) => ({
    ...saved,
    waiting: "zepto",
  }),
  "with unknown names": (saved) => ({ ...saved, waiting: ["shop", 1, null] }),
  "that is broken": () => "{",
  "that is empty": () => null,
}))
  test(`closed: a saved set-up ${name} starts nothing`, async (t) => {
    const first = await begin(t);
    const saved = change(setup(first));
    first.saved.set(
      SETUP,
      typeof saved === "string" ? saved : JSON.stringify(saved),
    );
    const ui = await reopen(t, first);
    await ui.tick(60_000);
    assert.deepEqual(ui.loads, []);
  });

test("closed: a place without a name starts nothing", async (t) => {
  const first = await begin(t);
  const ui = await reopen(t, first, { pin: home.pin });
  await ui.tick(60_000);
  assert.deepEqual(ui.loads, []);
  // Nor does the list say that it still works on them.
  assert.equal(setup(ui), null);
});

test("closed: a set-up the user starts before the old one is read is not mixed with it", async (t) => {
  const first = await begin(t);
  await first.quit();
  const { scope } = JSON.parse(first.saved.get(ACCESS));
  first.saved.set(PIN, JSON.stringify({ scope, ...home }));
  // The phone gives the old record out late.
  const old = first.saved.get(SETUP);
  let give;
  const late = new Promise((resolve) => {
    give = () => resolve(old);
  });
  const get = first.saved.get.bind(first.saved);
  let held = true;
  first.saved.get = (key) => (key === SETUP && held ? late : get(key));
  const ui = await launch(t, false, undefined, undefined, {
    kept: first.saved,
  });
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await finish(ui, "blinkit");
  held = false;
  // Its address page and its price page.
  assert.equal(times(ui, "blinkit"), 2);
  await act(async () => give());
  await runOut(ui);
  assert.equal(times(ui, "blinkit"), 2);
});

for (const [rule, unshown] of [
  [1, ["blinkit"]],
  // There the PIN alone could prove Blinkit, which now takes the user's yes.
  [2, ["blinkit"]],
  [3, []],
])
  test(`closed: under place rule ${rule} a saved place ${rule === 3 ? "still" : "no longer"} counts, and a disconnected store stays off`, async (t) => {
    const first = await launch(t, false, ["blinkit", "zepto"]);
    await openStores(first);
    await first.press("Disconnect Zepto");
    await act(async () =>
      first.alerts
        .at(-1)
        .buttons.find((b) => b.text === "Disconnect")
        .onPress(),
    );
    const record = JSON.parse(first.saved.get(ACCESS));
    assert.equal(record.placeRule, 3);
    assert.deepEqual(record.off, ["zepto"]);
    first.saved.set(ACCESS, JSON.stringify({ ...record, placeRule: rule }));
    const ui = await reopen(t, first);
    await openStores(ui);
    ui.label(
      rule < 3
        ? /^Blinkit, Check your area.*Location not confirmed$/
        : /^Blinkit, Connected$/,
    );
    assert.deepEqual(JSON.parse(ui.saved.get(ACCESS)).unshown, unshown);
    await ui.press("Sync location to all stores");
    await runOut(ui);
    assert.equal(times(ui, "zepto"), 0);
    assert.ok(times(ui, "blinkit"));
  });

test("only store names and the place's code are saved, and nothing once the set-up is over", async (t) => {
  withInstamart(t);
  const ui = await begin(t);
  const { scope, waiting, ...rest } = setup(ui);
  assert.equal(scope, JSON.parse(ui.saved.get(ACCESS)).scope);
  assert.deepEqual(waiting.toSorted(), PROVIDERS.toSorted());
  for (const list of Object.values(rest))
    assert.ok(list.every((store) => STORES[store]));
  assert.doesNotMatch(ui.saved.get(SETUP), /Test City|560001/);
  await runOut(ui);
  assert.ok(!ui.saved.has(SETUP));
});

test("forgetting the place ends the saved set-up too", async (t) => {
  const ui = await begin(t);
  await ui.press("Close store list");
  await ui.press(/^Delivery PIN/);
  await ui.press("Enter address manually");
  await ui.press("Forget saved location");
  await act(async () =>
    ui.alerts
      .at(-1)
      .buttons.find((b) => b.text === "Forget")
      .onPress(),
  );
  assert.ok(!ui.saved.has(SETUP));
});

const milk = (id, store = "jiomart") => ({
  productUrl:
    store === "blinkit"
      ? `https://blinkit.com/prn/milk/prid/${id}`
      : `https://www.jiomart.com/product/sample-milk-abc123-${id}`,
  productId: String(id),
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
  ...(store === "jiomart" && { quickService: true }),
});
const all = (ui) => [times(ui, "blinkit"), times(ui, "jiomart")];
const jio = (ui) => times(ui, "jiomart");
/** These stores were connected, and the app was closed and opened since. */
const restarted = (t, stores) =>
  launch(t, false, stores, undefined, {
    area: home,
    restarted: true,
  });
const next = async (ui, text) => {
  await ui.change("Search groceries", text);
  await ui.press("Compare prices");
};
const alarm =
  /not confirmed|needs? attention|Sign in|Set location|Finish location|Couldn’t|another place/;
/** Nothing is said against this store. The others were never set up. */
const calm = (ui, { name }) => {
  assert.doesNotMatch(ui.text(), /not confirmed/);
  for (const label of ui.labels())
    if (label.includes(name))
      assert.doesNotMatch(
        label,
        /not confirmed|attention|address|Set location|Couldn’t|Retry/,
      );
};

test("restart: no store has a tick, nothing is alarming, and nothing is loaded without a search", async (t) => {
  withInstamart(t);
  const ui = await restarted(t, PROVIDERS);
  await ui.tick(600_000);
  assert.deepEqual(ui.loads, []);
  for (const store of PROVIDERS) ui.label(STORES[store].name);
  assert.ok(ui.label(/^Delivery PIN 560001/).accessibilityValue.text);
  assert.doesNotMatch(ui.text() + ui.labels().join(), alarm);
  await openStores(ui);
  for (const store of PROVIDERS)
    ui.label(new RegExp(`^${STORES[store].name}, Connected$`));
  assert.doesNotMatch(ui.text(), alarm);
  assert.doesNotMatch(ui.text(), /Location synced · /);
});

test("restart: a place that is still there is read once, and then the prices of the first search count", async (t) => {
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.equal(ui.hasPriceTile(), false);
  ui.label("Blinkit: Checking your area…");
  calm(ui, STORES.blinkit);
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 2);
  assert.match(await ui.load(pageOf(ui, "blinkit")), /"waits":true/);
  await say(ui, "blinkit", "synced");
  assert.equal(ui.hasPriceTile(), true);
  await ui.tick(600_000);
  assert.equal(times(ui, "blinkit"), 2);
  await next(ui, "bread");
  await ui.capture("blinkit");
  await ui.tick(600_000);
  assert.equal(times(ui, "blinkit"), 3);
  await ui.change("Search groceries", "");
});

test("restart: a lost place is set again once, and then that store alone is searched again", async (t) => {
  withAutomaticSteps(t);
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  await say(ui, "blinkit", "manual");
  assert.equal(ui.hasPriceTile(), false);
  calm(ui, STORES.blinkit);
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 3);
  assert.doesNotMatch(await ui.load(pageOf(ui, "blinkit")), /"waits":true/);
  await say(ui, "blinkit", "synced");
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  // Search, look, place, the set-up's own check, and the search again.
  assert.equal(times(ui, "blinkit"), 5);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.equal(ui.hasPriceTile(), true);
  await ui.tick(600_000);
  assert.equal(times(ui, "blinkit"), 5);
});

test("restart: a lost place at Amazon Now may be the user's own choice, so its set-up says so", async (t) => {
  const ui = await restarted(t, ["amazon-now"]);
  await ui.search();
  await ui.capture("amazon", [milk(1, "amazon-now")]);
  await ui.tick(1000);
  await say(ui, "amazon-now", "manual");
  await ui.tick(1000);
  const { uri: home } = pageOf(ui, "amazon-now").source;
  await say(ui, "amazon-now", "no-control");
  const page = pageOf(ui, "amazon-now");
  assert.equal(page.source.uri, "https://www.amazon.in/");
  await ui.load(page);
  // The helper files a page's scripts under the address it opened with.
  assert.match(await ui.load({ source: { uri: home } }), /"own":true/);
});

test("restart: a lost place at Amazon Now that is set again stays, though its check can't read a price", async (t) => {
  const unreadable = JSON.stringify({
    type: "thriftto-capture",
    page: "ok",
    candidates: [],
    diagnostic: { cards: 0, reason: "searchIncomplete" },
  });
  const ui = await restarted(t, ["amazon-now"]);
  await ui.search();
  await ui.capture("amazon", unreadable);
  await ui.tick(1000);
  await say(ui, "amazon-now", "manual");
  await ui.tick(1000);
  await say(ui, "amazon-now", "synced");
  await ui.capture("amazon", unreadable);
  const loads = times(ui, "amazon-now");
  await ui.tick(600_000);
  assert.equal(times(ui, "amazon-now"), loads, "loaded by itself");
  await openStores(ui);
  assert.ok(ui.list().connected.includes("amazon-now"));
  assert.ok(!ui.list().unshown.includes("amazon-now"));
});

test("restart: a search page that asks for the place needs no look before the place is set", async (t) => {
  withAutomaticSteps(t);
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [], "location");
  calm(ui, STORES.blinkit);
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 2);
  assert.doesNotMatch(await ui.load(pageOf(ui, "blinkit")), /"waits":true/);
  await say(ui, "blinkit", "synced");
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 4);
});

for (const [what, fail] of [
  ["no place to choose", (ui, store) => say(ui, store, "manual")],
  ["silence", (ui) => ui.tick(600_000)],
])
  for (const store of ["blinkit", "jiomart"])
    test(`restart: ${what} at ${store}'s set-up ends in "Finish location", with no second try`, async (t) => {
      withAutomaticSteps(t);
      const ui = await restarted(t, [store]);
      await ui.search();
      if (store === "blinkit") {
        await ui.capture(store, [milk(1, store)]);
        await ui.tick(1000);
        await say(ui, store, "manual");
      }
      await ui.tick(1000);
      await fail(ui, store);
      const before = times(ui, store);
      assert.equal(before, store === "blinkit" ? 3 : 1);
      await ui.tick(600_000);
      await next(ui, "bread");
      await ui.tick(600_000);
      assert.equal(times(ui, store), before);
      assert.equal(ui.hasPriceTile(), false);
      await openStores(ui);
      assert.match(
        ui.text(),
        new RegExp(`Finish location on ${STORES[store].name}`),
      );
    });

test("restart: a store that was in doubt before is read once more, too, and JioMart's place is set again", async (t) => {
  const first = await launch(t, false, ["blinkit", "jiomart"]);
  const list = JSON.parse(first.saved.get(ACCESS));
  first.saved.set(
    ACCESS,
    JSON.stringify({ ...list, unshown: ["blinkit", "jiomart"] }),
  );
  const ui = await reopen(t, first);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  await say(ui, "blinkit", "synced");
  assert.equal(ui.hasPriceTile(), true);
  await ui.tick(1000);
  assert.deepEqual(all(ui), [2, 1]);
  assert.doesNotMatch(await ui.load(pageOf(ui, "jiomart")), /"waits":true/);
});

test("restart: the stores that answered the first search have their places read before the silent ones, with no more loads", async (t) => {
  withInstamart(t);
  const stores = ["blinkit", "zepto", "instamart", "bigbasket", "amazon-now"];
  const quick = ["bigbasket", "amazon-now"];
  const item = {
    ...milk("SAMPLE1234"),
    productUrl: "https://www.amazon.in/dp/SAMPLE1234",
  };
  const ui = await restarted(t, stores);
  await ui.search();
  let shown;
  for (let second = 1; second <= 600; second++) {
    await ui.tick(1000);
    assert.ok(ui.webs().length <= 3, "two that work, and the late one");
    for (const store of quick) {
      if (!pageOf(ui, store)) continue;
      if (setUps(ui).includes(pageOf(ui, store))) {
        assert.equal(ui.hasPriceTile(), !!shown, "a price before its place");
        await say(ui, store, "synced");
      } else if (store === "bigbasket") await ui.capture(store);
      else await ui.capture("amazon", [item]);
    }
    if (!shown && ui.hasPriceTile()) shown = second;
  }
  // One search and one look each.
  assert.deepEqual(
    stores.map((store) => times(ui, store)),
    [2, 2, 2, 2, 2],
  );
  // The search ends with its slowest store after 40 s. A silent look alone takes 60 to 90 s.
  assert.ok(shown <= 45, `the first price came after ${shown} s`);
});

test("restart: a store's price shows after its own look, while another store is still searching", async (t) => {
  const ui = await restarted(t, ["blinkit", "zepto"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.equal(ui.hasPriceTile(), false);
  assert.deepEqual(waitingFor(ui), ["blinkit"]);
  assert.equal(ui.webs().length, 2);
  await say(ui, "blinkit", "synced");
  assert.equal(ui.hasPriceTile(), true);
  ui.label("Zepto: Searching…");
  // Zepto hasn't answered, so its place waits.
  assert.deepEqual(waitingFor(ui), []);
  await ui.capture("zepto");
  assert.deepEqual(waitingFor(ui), ["zepto"]);
  await say(ui, "zepto", "synced");
  await ui.tick(600_000);
  assert.deepEqual([times(ui, "blinkit"), times(ui, "zepto")], [2, 2]);
  // The next search asks both at once, and nobody's place.
  await next(ui, "bread");
  assert.equal(ui.webs().length, 2);
  assert.deepEqual(waitingFor(ui), []);
});

test("restart: a price shows at once, marked, and nothing can be done with it until its place is read", async (t) => {
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  const [tile, ...others] = ui.markedTiles();
  assert.deepEqual(others, []);
  assert.ok(tile.includes("₹29"));
  assert.doesNotMatch(tile.flat().join(" | "), /lowest|not confirmed/i);
  // A screen reader hears it with the price, and at ADD.
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit.*, Checking your area…$/);
  for (const button of [/^Add Amul.*, Checking your area…$/, /^Amul Toned/]) {
    ui.alerts.length = 0;
    await ui.press(button);
    assert.equal(ui.alerts.length, 1);
    assert.equal(ui.alerts[0].title, "Checking your area…");
    assert.ok(!ui.labels().some((l) => /^(Close product|Close)$/.test(l)));
  }
  assert.ok(!ui.labels().some((l) => l.startsWith("View cart")));
  const loads = [...ui.loads];
  await say(ui, "blinkit", "synced");
  assert.deepEqual(ui.markedTiles(), []);
  assert.equal(ui.hasPriceTile(), true);
  // The same answer counts now, with no load more.
  assert.deepEqual(ui.loads, loads);
  ui.label("Blinkit: 1 found");
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  ui.label("View cart, 1 items");
});

test("restart: a marked price is gone once the place is another one", async (t) => {
  const ui = await reopen(t, await launch(t, false, ["blinkit"]), {
    pin: "560001",
    locality: "MG Road, Bengaluru",
  });
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.equal(ui.markedTiles().length, 1);
  await shows(ui, "blinkit", ["Connaught Place, New Delhi"]);
  assert.deepEqual(ui.markedTiles(), []);
  assert.equal(ui.hasPriceTile(), false);
  assert.doesNotMatch(ui.text(), /₹29/);
});

test("restart: a marked price whose place can't be proven says so, as it did without the mark", async (t) => {
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.equal(ui.markedTiles().length, 1);
  await say(ui, "blinkit", "manual");
  assert.deepEqual(ui.markedTiles(), []);
  assert.match(ui.text(), /₹29/);
  assert.match(ui.text(), /Location not confirmed/);
  assert.doesNotMatch(ui.text(), /lowest/i);
});

test("restart: a marked price changes nothing in the cart, also not with its tile's plus", async (t) => {
  const ui = await cartRestarted(t, "blinkit");
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.equal(ui.markedTiles().length, 1);
  assert.equal(ui.label(/^Add one more Amul/).disabled, true);
  await ui.press(/^View cart/);
  assert.equal(total(ui), undefined);
  assert.match(ui.text(), /Some prices need refreshing/);
  await ui.press("Close cart");
  await say(ui, "blinkit", "synced");
  assert.equal(ui.label(/^Add one more Amul/).disabled, false);
});

test("restart: a mark ends with a look that gets no answer", async (t) => {
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.equal(ui.markedTiles().length, 1);
  await ui.tick(600_000);
  assert.deepEqual(ui.markedTiles(), []);
  assert.match(ui.text(), /Location not confirmed/);
});

test("restart: a confirmed price stands without the marked one of the same product, whose store still says so", async (t) => {
  const ui = await restarted(t, ["blinkit", "zepto"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await say(ui, "blinkit", "synced");
  await ui.capture("zepto", [
    {
      ...milk(2, "blinkit"),
      productUrl:
        "https://www.zepto.com/pn/milk/pvid/2a231315-2b07-4de0-af4a-3a4f9c48a101",
      productId: "2a231315-2b07-4de0-af4a-3a4f9c48a101",
      priceInr: "19",
    },
  ]);
  assert.deepEqual(ui.markedTiles(), []);
  ui.label("Zepto: Checking your area…");
  assert.doesNotMatch(ui.text(), /₹19/);
  assert.match(ui.text(), /₹29/);
  await say(ui, "zepto", "synced");
  assert.match(ui.text(), /₹19/);
});

test("restart: another store's sold-out offer doesn't hide a marked price of the same product", async (t) => {
  const ui = await restarted(t, ["blinkit", "zepto"]);
  await ui.search();
  await ui.capture("blinkit", [{ ...milk(1, "blinkit"), available: false }]);
  await say(ui, "blinkit", "synced");
  assert.match(ui.text(), /Out of stock/);
  await ui.capture("zepto", [
    {
      ...milk(2, "blinkit"),
      productUrl:
        "https://www.zepto.com/pn/milk/pvid/2a231315-2b07-4de0-af4a-3a4f9c48a101",
      productId: "2a231315-2b07-4de0-af4a-3a4f9c48a101",
      priceInr: "19",
    },
  ]);
  const [tile, ...others] = ui.markedTiles();
  assert.deepEqual(others, []);
  assert.ok(tile.includes("₹19"));
  assert.equal(ui.hasPriceTile(), false);
  assert.doesNotMatch(ui.text(), /Out of stock|lowest/i);
  await say(ui, "zepto", "synced");
  assert.deepEqual(ui.markedTiles(), []);
  assert.equal(ui.hasPriceTile(), true);
  assert.match(ui.text(), /₹19/);
});

for (const [what, change] of [
  ["in doubt", { unshown: ["blinkit"] }],
  ["at another place", { elsewhere: ["blinkit"], unshown: ["blinkit"] }],
])
  test(`restart: a store that was ${what} before shows no marked price`, async (t) => {
    const first = await launch(t, false, ["blinkit"]);
    const list = JSON.parse(first.saved.get(ACCESS));
    first.saved.set(ACCESS, JSON.stringify({ ...list, ...change }));
    const ui = await reopen(t, first);
    await ui.search();
    await ui.capture("blinkit", [milk(1, "blinkit")]);
    await ui.tick(1000);
    assert.equal(times(ui, "blinkit"), 2);
    assert.deepEqual(ui.markedTiles(), []);
    assert.equal(ui.hasPriceTile(), false);
    ui.label(/^Blinkit: Searching….*Location not confirmed/);
  });

test("restart: a look takes no page from a store that still waits for its search", async (t) => {
  const stores = ["blinkit", "zepto", "bigbasket", "amazon-now"];
  const ui = await restarted(t, stores);
  await ui.search();
  const open = () =>
    ui
      .webs()
      .map((web) => storeOf(web.source.uri))
      .toSorted();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.capture("zepto");
  assert.deepEqual(open(), ["amazon-now", "bigbasket"]);
  assert.deepEqual(waitingFor(ui), []);
  await ui.capture("amazon", []);
  // The first page that no search needs.
  assert.deepEqual(open(), ["bigbasket", "blinkit"]);
  assert.deepEqual(waitingFor(ui), ["blinkit"]);
  assert.equal(ui.hasPriceTile(), false);
  await say(ui, "blinkit", "synced");
  assert.equal(ui.hasPriceTile(), true);
  assert.deepEqual(open(), ["bigbasket", "zepto"]);
  // The search ends, and the look that goes on is not cut off.
  await ui.capture("bigbasket");
  assert.equal(ui.webs().length, 2);
  assert.ok(waitingFor(ui).includes("zepto"));
  for (let i = 0; i < stores.length && waitingFor(ui).length; i++)
    await say(ui, waitingFor(ui)[0], "synced");
  await ui.tick(600_000);
  assert.deepEqual(
    stores.map((store) => times(ui, store)),
    [2, 2, 2, 2],
  );
});

test("restart: a look that fails beside a search shows no price, and the place is set only after the search", async (t) => {
  withAutomaticSteps(t);
  const ui = await restarted(t, ["blinkit", "zepto"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await say(ui, "blinkit", "manual");
  await ui.tick(1000);
  assert.equal(ui.hasPriceTile(), false);
  calm(ui, STORES.blinkit);
  assert.deepEqual(waitingFor(ui), []);
  assert.equal(times(ui, "blinkit"), 2);
  await ui.capture("zepto");
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 3);
  assert.equal(ui.hasPriceTile(), false);
});

test("restart: a new search during a look repeats that look once, not more", async (t) => {
  const ui = await restarted(t, ["blinkit", "zepto"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.deepEqual(waitingFor(ui), ["blinkit"]);
  await next(ui, "bread");
  assert.equal(ui.webs().length, 2);
  assert.deepEqual(waitingFor(ui), []);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.deepEqual(waitingFor(ui), ["blinkit"]);
  await ui.capture("zepto");
  await say(ui, "blinkit", "synced");
  await say(ui, "zepto", "synced");
  await ui.tick(600_000);
  // Two searches, the look and its repetition.
  assert.equal(times(ui, "blinkit"), 4);
  assert.ok(times(ui, "zepto") <= 4);
});

test("restart: a look that gets no answer is not repeated, and only then the store says so", async (t) => {
  const ui = await restarted(t, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(600_000);
  assert.equal(times(ui, "blinkit"), 2);
  await openStores(ui);
  assert.match(ui.text(), /Location not confirmed/);
});

test("restart: the cart's total says nothing against a store before its place could not be read", async (t) => {
  const first = await launch(t, false, ["blinkit"]);
  await first.search();
  await first.capture("blinkit", [milk(1, "blinkit")]);
  await first.press(/^Add Amul/);
  await first.press(/^Add 1 Amul/);
  const ui = await reopen(t, first);
  await ui.press(/^View cart/);
  assert.match(ui.text(), /Amul Toned Milk/);
  assert.doesNotMatch(ui.text() + ui.labels().join(), alarm);
  assert.deepEqual(ui.loads, []);
  await ui.press("Close cart");
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(600_000);
  await ui.press(/^View cart/);
  assert.match(
    ui.text(),
    /No total yet \| Location not confirmed on Blinkit\./,
  );
});

test("restart: JioMart's first page sets its place, and only then is it searched; the others don't wait", async (t) => {
  const ui = await restarted(t, ["blinkit", "jiomart"]);
  await ui.search();
  assert.deepEqual(all(ui), [1, 0]);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  await say(ui, "blinkit", "synced");
  assert.equal(ui.hasPriceTile(), true);
  await ui.tick(1000);
  assert.deepEqual(all(ui), [2, 1]);
  calm(ui, STORES.jiomart);
  await say(ui, "jiomart", "synced");
  await ui.capture("jiomart", [milk(2)]);
  await ui.tick(1000);
  assert.deepEqual(all(ui), [2, 3]);
  await ui.capture("jiomart", [milk(2)]);
  assert.match(ui.text(), /2 stores|both stores/i);
  await next(ui, "bread");
  await ui.tick(1000);
  assert.deepEqual(all(ui), [3, 4]);
});

test("restart: two lost places are set side by side, and neither costs the other a load", async (t) => {
  withAutomaticSteps(t);
  const ui = await restarted(t, ["blinkit", "zepto"]);
  await ui.search();
  for (const store of ["blinkit", "zepto"])
    await ui.capture(store, [], "location");
  await ui.tick(1000);
  assert.deepEqual([times(ui, "blinkit"), times(ui, "zepto")], [2, 2]);
  await finish(ui, "blinkit");
  await ui.tick(1000);
  assert.deepEqual([times(ui, "blinkit"), times(ui, "zepto")], [3, 2]);
  await finish(ui, "zepto");
  await ui.tick(1000);
  // Place, the set-up's own check, and the search on screen for both together.
  assert.deepEqual([times(ui, "blinkit"), times(ui, "zepto")], [4, 4]);
});

test("restart: closed while JioMart's place is set, nothing goes on before the next search", async (t) => {
  const first = await restarted(t, ["jiomart"]);
  await first.search();
  await first.tick(1000);
  assert.equal(jio(first), 1);
  const ui = await reopen(t, first);
  await ui.tick(600_000);
  assert.equal(jio(ui), 0);
  ui.label("JioMart");
  await ui.search();
  await ui.tick(1000);
  assert.equal(jio(ui), 1);
});

test("a JioMart that loses its place later gives no price and loses its tick, though products stand behind the question", async (t) => {
  withInstamart(t);
  const ui = await restarted(t, ["jiomart"]);
  await ui.search();
  await ui.tick(1000);
  await say(ui, "jiomart", "synced");
  await ui.capture("jiomart", [milk(2)]);
  await ui.tick(1000);
  await ui.capture("jiomart", [milk(2)]);
  assert.equal(ui.hasPriceTile(), true);
  await next(ui, "milk 1 l");
  // What the reader says of such a page.
  await ui.capture("jiomart", [], "location");
  await ui.tick(1000);
  assert.equal(ui.hasPriceTile(), false);
  await openStores(ui);
  ui.label(/^JioMart, (?!Connected)/);
  ui.label("Connect your stores. 0 of 7 connected");
});

/** The page shows this header, and says so much about it. */
async function shows(ui, store, parts, state = "unknown") {
  const web = pageOf(ui, store);
  const { token } = JSON.parse(
    /const target=(.*?);/.exec(await ui.load(web))[1],
  );
  const header = { text: parts.join("\n"), label: "", parts };
  await ui.send(
    web,
    `thriftto-location:${token}:place:${JSON.stringify(header)}`,
  );
  await ui.send(web, `thriftto-location:${token}:${state}`);
  await ui.tick(1000);
}
const looks = async (ui, store) =>
  /"waits":true/.test(await ui.load(pageOf(ui, store)));
const total = (ui) => /Incomplete total \| From (.*?) \|/.exec(ui.text())?.[1];
/** A cart with this store's milk, and the app opened anew. */
async function cartRestarted(t, store, stores = [store]) {
  const first = await launch(t, false, stores);
  await first.search();
  for (const one of stores)
    await first.capture(one, one === store ? [milk(1, store)] : []);
  await first.press(/^Add Amul/);
  await first.press(/^Add 1 Amul/);
  return reopen(t, first);
}
async function refreshCart(ui) {
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
}

for (const saved of [false, true])
  test(`restart: a default city without a PIN is a lost place, ${saved ? "also when the last version had marked it" : "and is set again once"}`, async (t) => {
    withAutomaticSteps(t);
    const first = await launch(t, false, ["blinkit"]);
    if (saved) {
      const list = JSON.parse(first.saved.get(ACCESS));
      first.saved.set(
        ACCESS,
        JSON.stringify({
          ...list,
          unshown: ["blinkit"],
          elsewhere: ["blinkit"],
        }),
      );
    }
    const ui = await reopen(t, first, {
      pin: "560001",
      locality: "MG Road, Bengaluru",
    });
    assert.doesNotMatch(ui.text() + ui.labels().join(), alarm);
    await ui.search();
    await ui.capture("blinkit", [milk(1, "blinkit")]);
    await ui.tick(1000);
    assert.ok(await looks(ui, "blinkit"));
    await shows(ui, "blinkit", ["Connaught Place, New Delhi"]);
    assert.equal(ui.hasPriceTile(), false);
    calm(ui, STORES.blinkit);
    assert.doesNotMatch(ui.text(), /New Delhi/);
    assert.equal(times(ui, "blinkit"), 3);
    assert.ok(!(await looks(ui, "blinkit")));
    await say(ui, "blinkit", "synced");
    await ui.capture("blinkit", [milk(1, "blinkit")]);
    await ui.tick(1000);
    await ui.capture("blinkit", [milk(1, "blinkit")]);
    assert.equal(ui.hasPriceTile(), true);
    await ui.tick(600_000);
    assert.equal(times(ui, "blinkit"), 5);
  });

test("restart: a header that still isn't ours after the one set-up is named, and nothing more is loaded", async (t) => {
  withAutomaticSteps(t);
  const ui = await reopen(t, await launch(t, false, ["blinkit"]), {
    pin: "560001",
    locality: "MG Road, Bengaluru",
  });
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  await shows(ui, "blinkit", ["Connaught Place, New Delhi"]);
  await shows(ui, "blinkit", ["Connaught Place, New Delhi"]);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(600_000);
  assert.ok(times(ui, "blinkit") <= 5);
  assert.equal(ui.hasPriceTile(), false);
  await openStores(ui);
  assert.match(ui.text(), /Compare both places: .*New Delhi/);
});

test("restart: the cart waits for JioMart's place, set behind it, and no price without it counts", async (t) => {
  const ui = await cartRestarted(t, "jiomart");
  await ui.press(/^View cart/);
  assert.equal(total(ui), undefined);
  assert.match(ui.text(), /Some prices need refreshing/);
  assert.match(ui.text(), /Not confirmed/);
  assert.doesNotMatch(ui.text(), /₹29/);
  assert.equal(jio(ui), 0);
  await refreshCart(ui);
  await ui.tick(1000);
  assert.match(ui.text(), /Checking your area…/);
  assert.equal(jio(ui), 1);
  assert.equal(setUps(ui).length, 1);
  assert.ok(!(await looks(ui, "jiomart")));
  await say(ui, "jiomart", "synced");
  await ui.capture("jiomart", [milk(1)]);
  await ui.tick(1000);
  // Only now the cart's own search.
  assert.equal(jio(ui), 3);
  await ui.capture("jiomart", [{ ...milk(1), priceInr: "31" }]);
  await ui.tick(1000);
  assert.match(ui.text(), /₹31/);
  assert.doesNotMatch(ui.text(), /Not confirmed|need refreshing/);
  assert.ok(total(ui) && total(ui) !== "—");
  await ui.tick(600_000);
  assert.equal(jio(ui), 3);
});

test("restart: the cart asks a store for no price when its place could not be set", async (t) => {
  const ui = await cartRestarted(t, "jiomart");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  await ui.tick(1000);
  await say(ui, "jiomart", "manual");
  await ui.tick(600_000);
  assert.equal(jio(ui), 1);
  assert.doesNotMatch(ui.text(), /Checking your area/);
  assert.doesNotMatch(ui.text(), /₹29/);
});

test("restart: a place that is still there lets the saved prices of the cart count again", async (t) => {
  const ui = await cartRestarted(t, "blinkit");
  await ui.press(/^View cart/);
  assert.doesNotMatch(ui.text(), /₹29/);
  await refreshCart(ui);
  await ui.tick(1000);
  assert.ok(await looks(ui, "blinkit"));
  await say(ui, "blinkit", "synced");
  assert.match(ui.text(), /₹29/);
  await ui.tick(1000);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.ok(total(ui));
  assert.equal(times(ui, "blinkit"), 2);
});

test("restart: a cart refreshed during a sync of all stores gets its store's place, and doesn't wait for ever", async (t) => {
  const ui = await cartRestarted(t, "blinkit");
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  await ui.tick(1000);
  // The sync waits for the cart, until the cart itself waits for a store.
  assert.equal(ui.webs().length, 0);
  await refreshCart(ui);
  await ui.tick(1000);
  assert.match(ui.text(), /Checking your area…/);
  assert.equal(setUps(ui).length, 1);
  await finish(ui, "blinkit");
  await ui.tick(1000);
  assert.doesNotMatch(ui.text(), /Checking your area/);
  // Then its price. The stores the cart doesn't wait for stay behind it.
  assert.equal(setUps(ui).length, 0);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.ok(total(ui));
  assert.equal(ui.webs().length, 0);
});

const waitingFor = (ui) => setUps(ui).map((web) => storeOf(web.source.uri));
test("restart: a sync that the cart waits for goes on after a checkout in between", async (t) => {
  const ui = await cartRestarted(t, "blinkit", ["blinkit", "zepto"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.capture("zepto");
  await ui.tick(1000);
  await say(ui, "blinkit", "synced");
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  await ui.tick(1000);
  assert.deepEqual(waitingFor(ui), ["zepto"]);
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  assert.equal(pageOf(ui, "zepto"), undefined);
  const [job] = ui.webs();
  await act(async () => job.onError({ nativeEvent: { url: job.source.uri } }));
  await ui.press("Edit cart");
  await ui.tick(1000);
  assert.match(ui.text(), /Checking your area…/);
  assert.deepEqual(waitingFor(ui), ["zepto"]);
  await finish(ui, "zepto");
  await ui.tick(1000);
  assert.doesNotMatch(ui.text(), /Checking your area/);
});

test("restart: once the cart's refresh is stopped, the sync waits for the cart again", async (t) => {
  const ui = await cartRestarted(t, "blinkit");
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  await ui.tick(1000);
  assert.equal(setUps(ui).length, 1);
  await ui.press("Stop refreshing prices");
  await ui.tick(1000);
  assert.equal(ui.webs().length, 0);
});

/** The status alone stops the page that is open at this store. */
const refuse = (ui, store, statusCode) =>
  act(async () => {
    const web = pageOf(ui, store);
    web.onHttpError({ nativeEvent: { url: web.source.uri, statusCode } });
  });
for (const [status, words] of [
  [401, "Blinkit: The store blocked this search."],
  [403, "Blinkit: The store blocked this search."],
  [405, "Blinkit: The store wants you to complete a check."],
])
  for (const [what, ask] of [
    [
      "the cart",
      async (ui) => {
        await ui.press(/^View cart/);
        await refreshCart(ui);
      },
    ],
    [
      "a pasted list",
      async (ui) => {
        await ui.press(/^Paste a list|or paste a list/i);
        await ui.change("Shopping list", "milk 500 ml");
        await ui.press("Preview list");
        await ui.press(/^Search stores for/);
      },
    ],
  ])
    test(`restart: ${what} doesn't load a store whose place page answered ${status}, and says why`, async (t) => {
      const ui = await cartRestarted(t, "blinkit", ["blinkit", "zepto"]);
      await ask(ui);
      await ui.tick(1000);
      assert.match(ui.text(), /Checking your area…/);
      await refuse(ui, "blinkit", status);
      await say(ui, "zepto", "synced");
      await ui.tick(1000);
      await ui.capture("zepto");
      await ui.tick(1000);
      assert.deepEqual([times(ui, "blinkit"), times(ui, "zepto")], [1, 2]);
      assert.doesNotMatch(ui.text(), /Checking your area/);
      assert.ok(ui.text().includes(words), words);
      await ui.tick(600_000);
      assert.equal(times(ui, "blinkit"), 1);
    });

test("restart: stopping the cart while it waits loads no price", async (t) => {
  const ui = await cartRestarted(t, "blinkit");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  await ui.tick(1000);
  await ui.press("Stop refreshing prices");
  await say(ui, "blinkit", "synced");
  await ui.tick(600_000);
  assert.equal(times(ui, "blinkit"), 1);
});

test("restart: a pasted list waits for JioMart's place too, and shows no price before", async (t) => {
  const ui = await restarted(t, ["jiomart"]);
  await ui.press(/paste a list|^Paste a list/i);
  await ui.change("Shopping list", "milk 500 ml");
  await ui.press("Preview list");
  assert.doesNotMatch(ui.text() + ui.labels().join(), /not confirmed/i);
  await ui.press(/^Search stores for/);
  await ui.tick(1000);
  assert.match(ui.text(), /Checking your area…/);
  assert.equal(jio(ui), 1);
  assert.equal(setUps(ui).length, 1);
  assert.doesNotMatch(ui.text(), /₹|not confirmed/i);
  await say(ui, "jiomart", "synced");
  await ui.capture("jiomart", [milk(1)]);
  await ui.tick(1000);
  assert.equal(jio(ui), 3);
  await ui.capture("jiomart", [milk(1)]);
  assert.match(ui.text(), /₹29 each/);
  assert.doesNotMatch(ui.text(), /not confirmed/i);
});

test("restart: the search of a repaired store ends no other store's, nor the next search", async (t) => {
  withInstamart(t);
  withAutomaticSteps(t);
  const ui = await restarted(t, ["blinkit", "zepto", "instamart"]);
  await ui.search();
  await ui.capture("blinkit", [], "location");
  await ui.capture("zepto", []);
  const slow = () =>
    ui.webs().find((web) => /instamart\/search/.test(web.source.uri));
  await ui.load(slow());
  await ui.send(slow(), "thriftto-alive");
  await ui.tick(21_000);
  assert.ok(slow(), "Instamart's slow page stays open");
  await ui.tick(1000);
  for (let i = 0; i < 6 && times(ui, "blinkit") < 4; i++) {
    const web = pageOf(ui, "blinkit");
    if (web && setUps(ui).includes(web)) await finish(ui, "blinkit");
    else if (pageOf(ui, "zepto")) await say(ui, "zepto", "synced");
    await ui.tick(1000);
  }
  assert.equal(times(ui, "blinkit"), 4);
  assert.ok(slow(), "the repeated search leaves Instamart's page alone");
  assert.equal(times(ui, "instamart"), 1);
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.equal(ui.hasPriceTile(), true);
  assert.ok(slow());
  // Shortly before the first search would end by itself.
  await ui.tick(90_000);
  await next(ui, "bread");
  const open = () => ui.webs().map((web) => web.source.uri);
  const pages = open();
  assert.ok(pages.some((url) => /blinkit.*bread/.test(url)));
  await ui.tick(10_000);
  assert.deepEqual(open(), pages);
});

test("restart: a set-up of JioMart that something else cuts off begins again with the next search", async (t) => {
  const ui = await restarted(t, ["zepto", "jiomart"]);
  await ui.search();
  await ui.capture("zepto", []);
  await ui.tick(1000);
  await say(ui, "zepto", "synced");
  await ui.tick(1000);
  assert.equal(jio(ui), 1);
  await openStores(ui);
  await ui.press("Disconnect Zepto");
  await act(async () =>
    ui.alerts
      .at(-1)
      .buttons.find((b) => b.text === "Disconnect")
      .onPress(),
  );
  await ui.press("Close store list");
  await next(ui, "bread");
  await ui.tick(1000);
  assert.equal(jio(ui), 2);
  assert.equal(setUps(ui).length, 1);
  await say(ui, "jiomart", "synced");
  await ui.capture("jiomart", [milk(2)]);
  await ui.tick(1000);
  await ui.capture("jiomart", [milk(2)]);
  assert.doesNotMatch(ui.labels().join(), /JioMart: Searching/);
});

test("restart: leaving the app during the look or the set-up is no failed try", async (t) => {
  const ui = await restarted(t, ["blinkit", "jiomart"]);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 2);
  await leave(ui, 300_000);
  await ui.tick(1000);
  assert.equal(times(ui, "blinkit"), 3);
  calm(ui, STORES.blinkit);
  await say(ui, "blinkit", "synced");
  assert.equal(ui.hasPriceTile(), true);
  await ui.tick(1000);
  assert.equal(jio(ui), 1);
  await leave(ui, 300_000);
  await ui.tick(1000);
  assert.equal(jio(ui), 2);
  calm(ui, STORES.jiomart);
  await say(ui, "jiomart", "synced");
  await ui.capture("jiomart", [milk(2)]);
  await ui.tick(1000);
  await ui.capture("jiomart", [milk(2)]);
  assert.match(ui.text(), /2 stores|both stores/i);
});

test("restart: another store's set-up, left and gone on with, gives a silent look no second try", async (t) => {
  const first = await launch(t, false, ["blinkit"]);
  const { scope } = JSON.parse(first.saved.get(ACCESS));
  first.saved.set(
    SETUP,
    JSON.stringify({ scope, waiting: ["zepto"], cut: [], retried: [] }),
  );
  const ui = await reopen(t, first);
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  await ui.tick(1000);
  assert.ok(pageOf(ui, "zepto") && pageOf(ui, "blinkit"));
  await leave(ui, 60_000);
  await ui.tick(600_000);
  // The search, the look, and the look again after the user was away.
  assert.equal(times(ui, "blinkit"), 3);
});

for (const [what, parts, set] of [
  ["another place", ["Connaught Place, New Delhi"], true],
  ["nothing that names a place", ["Select Location"], false],
])
  test(`restart: a store with the user's yes that shows ${what} ${set ? "is set again by itself, once" : "asks for the yes again"}`, async (t) => {
    if (set) withAutomaticSteps(t);
    const first = await launch(t, false, ["blinkit"]);
    const list = JSON.parse(first.saved.get(ACCESS));
    first.saved.set(
      ACCESS,
      JSON.stringify({
        ...list,
        unshown: ["blinkit"],
        byYou: {
          blinkit: {
            digest: "0".repeat(64),
            salt: "00000000-0000-4000-8000-000000000000",
            pin: "560001",
            held: false,
          },
        },
      }),
    );
    const ui = await reopen(t, first);
    await ui.search();
    await ui.capture("blinkit", [milk(1, "blinkit")]);
    await ui.tick(1000);
    await shows(ui, "blinkit", parts);
    await ui.tick(1000);
    assert.equal(times(ui, "blinkit"), set ? 3 : 2);
    if (set) {
      assert.equal(ui.hasPriceTile(), false);
      return calm(ui, STORES.blinkit);
    }
    await ui.tick(600_000);
    assert.equal(times(ui, "blinkit"), 2);
    await openStores(ui);
    assert.match(ui.text(), /Location not confirmed|can’t read/);
  });

const nowMilk = {
  ...milk("SAMPLE1234"),
  productUrl: "https://www.amazon.in/dp/SAMPLE1234",
};
for (const who of ["guest", "signed-in", "unclear"])
  test(`restart: Amazon Now's header with our PIN is no lost place (${who}): the user is asked, and only their yes searches again`, async (t) => {
    const ui = await restarted(t, ["amazon-now"]);
    await ui.search();
    await ui.capture("amazon", [nowMilk]);
    await ui.tick(1000);
    assert.ok(await looks(ui, "amazon-now"));
    await say(ui, "amazon-now", `session:${who}`);
    await shows(ui, "amazon-now", ["Deliver to Asha", "Test City 560001"]);
    await ui.tick(600_000);
    // The search and the look: no set-up, no check of its own, no search after that.
    assert.equal(times(ui, "amazon-now"), 2);
    await openStores(ui);
    assert.ok(ui.list().connected.includes("amazon-now"));
    assert.ok(ui.list().unshown.includes("amazon-now"));
    await ui.press("Check Amazon Now’s place");
    await ui.press(/^Yes, .*560001 is my area for Amazon Now$/);
    await ui.tick(1000);
    assert.equal(times(ui, "amazon-now"), 3);
    await ui.capture("amazon", [nowMilk]);
    assert.ok(!ui.list().unshown.includes("amazon-now"));
    assert.equal(ui.hasPriceTile(), true);
    await ui.tick(600_000);
    assert.equal(times(ui, "amazon-now"), 3);
  });

for (const [what, parts] of [
  ["another PIN", ["Deliver to Asha", "Test City 560002"]],
  ["another PIN beside ours", ["Test City 560001", "Deliver to 560002"]],
  ["no PIN", ["Deliver to Asha", "Test City"]],
  ["nothing that can be read", undefined],
])
  test(`restart: Amazon Now's header with ${what} is still a lost place, and is set again once`, async (t) => {
    const ui = await restarted(t, ["amazon-now"]);
    await ui.search();
    await ui.capture("amazon", [nowMilk]);
    await ui.tick(1000);
    if (parts) await shows(ui, "amazon-now", parts);
    else await say(ui, "amazon-now", "unknown");
    await ui.tick(1000);
    assert.equal(times(ui, "amazon-now"), 3);
    assert.ok(!(await looks(ui, "amazon-now")));
    assert.equal(ui.hasPriceTile(), false);
  });

test("restart: a screen reader hears no count of prices while the places are being read", async (t) => {
  const ui = await restarted(t, ["blinkit"]);
  const before = ui.announced.length;
  await ui.search();
  await ui.capture("blinkit", [milk(1, "blinkit")]);
  assert.ok(!ui.announced.slice(before).some((text) => /^0 prices/.test(text)));
});

for (const [name, answer] of [
  ["a refusal", { statusCode: 403 }],
  ["too many requests", { statusCode: 429 }],
])
  test(`closed: Instamart's pause after ${name} outlasts the app, and nothing loads it within the minute`, async (t) => {
    withInstamart(t);
    const first = await launch(t, false, ["instamart"]);
    await next(first, "milk");
    await act(async () => {
      const web = pageOf(first, "instamart");
      web.onHttpError({ nativeEvent: { url: web.source.uri, ...answer } });
    });
    // While the app stays open, not even the user's own search loads it.
    first.loads.length = 0;
    await first.tick(5_000);
    await next(first, "bread");
    await first.tick(1_000);
    assert.equal(times(first, "instamart"), 0);
    const ui = await reopen(t, first);
    await next(ui, "bread");
    await ui.tick(5_000);
    assert.equal(times(ui, "instamart"), 0);
    assert.match(ui.text(), /Instamart doesn’t open inside thriftto right now/);
    await ui.tick(60_000);
    await next(ui, "milk");
    assert.ok(times(ui, "instamart"), "the pause ends");
  });

test("closed: a clock that was set back doesn't make Instamart's pause longer", async (t) => {
  withInstamart(t);
  const first = await launch(t, false, ["instamart"]);
  first.saved.set("thriftto.instamartPause", `${Date.now() + 3_600_000}`);
  const ui = await reopen(t, first);
  await next(ui, "milk");
  assert.ok(times(ui, "instamart"));
});
