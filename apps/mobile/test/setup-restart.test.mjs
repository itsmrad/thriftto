import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch } from "./journey.mjs";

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
  return launch(t, false, undefined, undefined, undefined, ui.saved);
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
  const again = await launch(
    t,
    false,
    undefined,
    undefined,
    undefined,
    ui.saved,
  );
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
  const ui = await launch(
    t,
    false,
    undefined,
    undefined,
    undefined,
    first.saved,
  );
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

for (const [rule, row] of [
  [1, /^Blinkit, Connected.*Location not confirmed/],
  [2, /^Blinkit, Connected(?!.*Location not confirmed)/],
])
  test(`closed: under place rule ${rule} a saved place ${rule === 2 ? "still" : "no longer"} counts, and a disconnected store stays off`, async (t) => {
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
    assert.equal(record.placeRule, 2);
    assert.deepEqual(record.off, ["zepto"]);
    first.saved.set(ACCESS, JSON.stringify({ ...record, placeRule: rule }));
    const ui = await reopen(t, first);
    await openStores(ui);
    ui.label(row);
    await ui.press("Sync location to all stores");
    await runOut(ui);
    assert.equal(times(ui, "zepto"), 0);
    assert.ok(times(ui, "blinkit"));
  });

test("only store names and the place's code are saved, and nothing once the set-up is over", async (t) => {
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
