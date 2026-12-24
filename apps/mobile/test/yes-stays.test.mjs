import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { act } from "react-test-renderer";
import { ELSEWHERE, unpriced } from "../bridge.ts";
import { STORES } from "../capture.ts";
import { placeOf } from "../confirm-area.ts";
import { storeTimeout } from "../search.ts";
import { launch } from "./journey.mjs";
import { layout } from "./layout.ts";
import { hostOf, openStores, webOf } from "./store-pages.mjs";

/**
 * A yes to a store's header stands for as long as exactly that header is shown, over any number of starts, and
 * whatever the store asks, refuses or leaves unanswered in between. Until the header is read again nothing counts.
 * The names of the elements are the stores', the words around the areas are ours.
 */
const area = { pin: "122002", locality: "DLF Phase 1" };
const HERE = "DLF Phase 1, Sector 26, Gurugram, Haryana 122002, India";
const OURS = "Tower 7, Sample Greens, Gurugram, Haryana, India";
const OTHER_PIN = "DLF Phase 1, Sector 26, Gurugram, Haryana 122018, India";
const OTHER_AREA = "Karol Bagh, New Delhi, Delhi 110005, India";
const NOW = "https://www.amazon.in/tez/browse/home";
const account =
  '<a id="nav-link-accountList" box="300 0 90 20">Hello, Zorblax</a>';
const line = (place) => `<span box="10 28 300 20">${place}</span>`;
const heads = {
  zepto: (place) =>
    `<div class="x_location-eta" id="bar" box="0 0 400 56"><h2 data-testid="delivery-time" box="10 4 170 20">8 mins</h2><button type="button" box="10 28 300 20"><h3 data-testid="user-address">${place}</h3></button></div>`,
  blinkit: (place) =>
    `<div class="LocationBar__Container-sc-1" id="bar" box="0 0 400 56"><div class="LocationBar__Title-sc-2" box="10 4 170 20">Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" box="10 28 300 20">${place}</div></div>`,
  // Now's header has the city and the PIN and no more.
  "amazon-now": (place) =>
    `<div id="glow-ingress-block" box="0 24 400 32">Deliver to ${place.includes("Delhi") ? "New Delhi" : "Gurugram"} ${place.match(/\d{6}/g)?.at(-1) ?? ""}</div>`,
  "flipkart-minutes": (place) =>
    `<div id="bar" box="0 0 400 56"><div box="10 4 200 20">10 mins</div><div box="10 28 300 20">${place}</div></div>`,
  jiomart: (place) =>
    `<div class="DeliverySection__addressCntAndDropdown" id="bar" box="0 0 400 56">${line(`Delivery to: ${place}`)}</div>`,
  bigbasket: (place) =>
    `<div data-testid="addressDropdown" id="bar" box="0 0 400 56">${line(place)}</div>`,
};
const ALL = Object.keys(heads);
/** A place that is the user's, though the header proves nothing by itself. */
const mine = (provider) => (provider === "amazon-now" ? HERE : OURS);
const products = {
  zepto: [
    "https://www.zepto.com/pn/milk/pvid/00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000001",
  ],
  blinkit: ["https://blinkit.com/prn/milk/prid/1", "1"],
  "amazon-now": ["https://www.amazon.in/dp/B0ABCDEFGH", "B0ABCDEFGH"],
  "flipkart-minutes": [
    "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
    "SAMPLE1234567890",
  ],
  jiomart: ["https://www.jiomart.com/product/milk-abc123-999", "999"],
  bigbasket: ["https://www.bigbasket.com/pd/10000001/milk/", "10000001"],
};
const price = (provider) => ({
  productUrl: products[provider][0],
  productId: products[provider][1],
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
  ...(["jiomart", "bigbasket"].includes(provider) && { quickService: true }),
});

/** A store's page: its header names `at.place`, or none. */
function page(provider, place) {
  const at = {
    place,
    show(now) {
      at.place = now;
      at.document.querySelector("header").innerHTML =
        (provider === "amazon-now" ? account : "") +
        (now === null ? "" : heads[provider](now));
    },
    run(script, href) {
      const said = [];
      const window = {
        ReactNativeWebView: { postMessage: (text) => said.push(text) },
        dispatchEvent() {},
      };
      const { origin, pathname } = new URL(href);
      let looks = 0;
      runInNewContext(script, {
        ...made,
        window,
        top: window,
        location: { href, origin, pathname },
        Event: made.document.defaultView?.Event ?? Event,
        HTMLInputElement: made.document.createElement("input").constructor,
        // All its waits at once. The slow look after the user's pick has no end of its own.
        setTimeout: (fn) => {
          if (++looks < 400) fn();
        },
      });
      return said;
    },
  };
  const made = layout(
    '<header></header><main box="0 60 400 640"><p box="10 300 300 20">Milk ₹30</p></main>',
  );
  at.document = made.document;
  at.show(place);
  return at;
}

const saved = (ui) => JSON.parse(ui.saved.get("thriftto.storeAccess"));
const nameOf = (provider) => STORES[provider].name;
const has = (ui, label) => ui.labels().includes(label);
const yesOf = (ui, provider) =>
  ui
    .labels()
    .find(
      (label) =>
        /^Yes, .* is my area for /.test(label) &&
        label.endsWith(nameOf(provider)),
    );
const canEnd = (ui, provider) => {
  const label = `Done with ${nameOf(provider)}`;
  return has(ui, label) && !ui.label(label).disabled;
};
const isJob = (script) => /const context=/.test(script ?? "");
/** The helper files a script under the address the page opened with. */
const scriptOf = (ui, uri) =>
  [uri, NOW]
    .map((from) => ui.script(from))
    .find((text) => text?.includes(`"url":"${uri}"`));
/** The price page of another place says so, unless it was told of the yes to that place. */
function alarm(provider, place, script) {
  if (!place) return false;
  // Now's header has no more than the PIN.
  const text = provider === "amazon-now" ? place.match(/\d{6}/)[0] : place;
  const at = placeOf(provider, { text, label: "", parts: [text] }, area);
  const told = /"yes":"([^"]+)"/.exec(script)?.[1];
  return at.says === "other" && at.sure && at.shown !== told;
}
/**
 * Every page of the store that is open or opens now answers once. `stop`: how its search ends without a price;
 * "silent" says nothing, "http403" is refused by the server, "unreadable" shows no price, "elsewhere" another place. `look`: the same for the look at its place.
 */
async function live(ui, provider, made, { stop, look, rounds = 12 } = {}) {
  const seen = new Set();
  const hostname = new URL(STORES[provider].start).hostname;
  for (let i = 0; i < rounds; i++) {
    for (const web of ui.webs()) {
      const { uri } = web.source;
      if (!uri || !new URL(uri).hostname.endsWith(hostname.replace("www.", "")))
        continue;
      const loaded = (await ui.load(web)) ?? scriptOf(ui, uri);
      const script = isJob(web.injectedJavaScript)
        ? web.injectedJavaScript
        : loaded;
      const job = isJob(script);
      const id = job
        ? /const context=(.*?);/.exec(script)[1]
        : /"token":"([^"]+)"/.exec(script ?? "")?.[1];
      // Amazon goes on from Now's home to its own, in the same look.
      if (!id || seen.has(id + uri)) continue;
      seen.add(id + uri);
      const end = job ? stop : look;
      if (end === "silent") continue;
      if (end === "unloaded") {
        await act(async () => web.onError?.({ nativeEvent: { url: uri } }));
        continue;
      }
      if (end === "http403") {
        await act(async () =>
          web.onHttpError?.({ nativeEvent: { url: uri, statusCode: 403 } }),
        );
        continue;
      }
      if (!job) {
        const said = end
          ? [`thriftto-location:${id}:${end}`]
          : made.run(script, uri);
        for (const text of said) {
          const now = ui.webs().find((open) => open.source.uri === uri);
          if (now?.onMessage) await ui.send(now, text);
        }
        continue;
      }
      const data = JSON.stringify({
        type: "thriftto-capture",
        page: !end || end === "unreadable" || end === "elsewhere" ? "ok" : end,
        candidates: end && end !== "elsewhere" ? [] : [price(provider)],
        ...(end === "unreadable" && {
          diagnostic: { cards: 0, reason: "searchIncomplete" },
        }),
      });
      const away =
        end === "elsewhere" || (!end && alarm(provider, made.place, script));
      await ui.send(
        web,
        JSON.stringify({
          ...JSON.parse(id),
          data: away ? ELSEWHERE + unpriced(data) : data,
        }),
      );
    }
    await ui.tick(stop === "silent" || look === "silent" ? 30_000 : 1000);
  }
}
/** The user taps Done: the page that stands there is read as it is, and then whatever the app opens. */
async function done(ui, provider, made) {
  await ui.press(`Done with ${nameOf(provider)}`);
  const web = webOf(ui, provider);
  if (web) {
    const { uri } = web.source;
    const script = scriptOf(ui, uri);
    for (const text of script ? made.run(script, uri) : [])
      if (webOf(ui, provider)?.onMessage)
        await ui.send(webOf(ui, provider), text);
  }
  await ui.tick(0);
  if (webOf(ui, provider)) await live(ui, provider, made, { rounds: 4 });
}
/** The user opens the store's row, taps Done on each page it leads to, and all of them answer. */
async function visit(ui, provider, made) {
  if (!has(ui, "Close store list")) await openStores(ui);
  await ui.press(new RegExp(`^${nameOf(provider)}, (?!not connected)`));
  await live(ui, provider, made, { rounds: 3 });
  for (let i = 0; i < 4 && canEnd(ui, provider); i++)
    await done(ui, provider, made);
}
/** What the app says of the store now. */
async function state(ui, provider) {
  if (has(ui, `Close ${nameOf(provider)}`))
    await ui.press(`Close ${nameOf(provider)}`);
  if (!has(ui, "Close store list")) await openStores(ui);
  const { connected, unshown, elsewhere } = ui.list();
  const yes = saved(ui).byYou?.[provider];
  const row = ui
    .labels()
    .find((label) => label.startsWith(`${nameOf(provider)}, `));
  const now = {
    counts:
      connected.includes(provider) &&
      !unshown.includes(provider) &&
      !elsewhere.includes(provider),
    yes: yes ? (yes.held ? "held" : "stands") : "none",
    asks: !!yesOf(ui, provider),
    row,
  };
  await ui.press("Close store list");
  return now;
}
const counts = { counts: true, yes: "stands", asks: false };
const waits = { counts: false, yes: "held", asks: false };
async function expect(ui, provider, { row: _, ...want }, when) {
  const { row, ...now } = await state(ui, provider);
  assert.deepEqual(now, want, `${when ?? ""} ${row} ${JSON.stringify(now)}`);
}
/** The user set the store to this place and said yes to what it shows. */
async function given(t, provider, place) {
  const made = page(provider, null);
  const ui = await launch(t, false, [], undefined, { area });
  await openStores(ui);
  await ui.press(new RegExp(`^${nameOf(provider)}, `));
  await live(ui, provider, made, { rounds: 3 });
  made.show(place);
  for (let i = 0; i < 3 && canEnd(ui, provider); i++)
    await done(ui, provider, made);
  assert.ok(yesOf(ui, provider), `no question: ${ui.text()}`);
  await ui.press(yesOf(ui, provider));
  await ui.tick(0);
  await live(ui, provider, made, { rounds: 3 });
  await expect(ui, provider, counts, "after the yes");
  return { ui, made };
}
/** The same phone later, with the app closed in between. */
async function restart(t, ui) {
  await ui.quit();
  const { scope } = saved(ui);
  ui.saved.set("thriftto.confirmedPin", JSON.stringify({ scope, ...area }));
  return launch(t, false, undefined, undefined, { kept: ui.saved });
}
/** The stores before it run out of time. */
async function syncAll(ui, provider, made) {
  if (!has(ui, "Close store list")) await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  for (let i = 0; i < 40 && ui.webs().length; i++)
    if (webOf(ui, provider)) await live(ui, provider, made, { rounds: 2 });
    else await ui.tick(30_000);
}

/** The same page, whose look at its place ends so. */
const saying = (made, say) => ({
  ...made,
  run: (script) =>
    [...script.matchAll(/"token":"([^"]+)"/g)].map(
      ([, token]) => `thriftto-location:${token}:${say}`,
    ),
});
/** A set-up of all stores is going on: this one answers so, the others not at all. */
async function setUp(ui, provider, made, stop) {
  for (let i = 0; i < 60 && ui.webs().length; i++)
    if (webOf(ui, provider))
      await live(ui, provider, made, { rounds: 2, stop });
    else await ui.tick(30_000);
}

const WAYS = {
  "a search": async (ui, provider, made) => {
    await ui.search();
    await live(ui, provider, made);
  },
  '"Sync to stores"': syncAll,
  "a visit and Done": visit,
};
test("Minutes, open again after its closed hours, stays with a proven area though two checks for prices get no answer", async (t) => {
  const provider = "flipkart-minutes";
  const ui = await launch(t, false, [provider], undefined, { area });
  await ui.search();
  await ui.capture("flipkart", "closed:3:00 PM");
  for (let i = 0; i < 48 && !webOf(ui, provider); i++)
    await ui.tick(31 * 60_000);
  assert.ok(webOf(ui, provider), "its set-up never began");
  await setUp(ui, provider, saying(page(provider, HERE), "synced"), "silent");
  assert.equal((await state(ui, provider)).counts, true);
});
for (const provider of ALL) {
  const places = [mine(provider), OTHER_PIN, OTHER_AREA];
  for (const place of places)
    for (const [way, go] of Object.entries(WAYS))
      test(`${provider}: a yes to "${place}" is given once: three starts, each with ${way}`, async (t) => {
        let { ui, made } = await given(t, provider, place);
        for (const start of [1, 2, 3]) {
          ui = await restart(t, ui);
          assert.equal((await state(ui, provider)).counts, false, "unread");
          await go(ui, provider, made);
          await expect(ui, provider, counts, `start ${start}`);
        }
      });
  for (const stop of [
    "captcha",
    "blocked",
    "http403",
    "location",
    "silent",
    "login",
  ])
    test(`${provider}: "${stop}" in the searches of three starts: the yes only waits, and the same header brings it back`, async (t) => {
      let { ui, made } = await given(t, provider, mine(provider));
      const look = stop === "location" ? "manual" : stop;
      for (const start of [1, 2, 3]) {
        ui = await restart(t, ui);
        await ui.search();
        await live(ui, provider, made, { stop, look });
        await expect(ui, provider, waits, `start ${start}`);
        assert.equal(ui.hasPriceTile(), false);
      }
      ui = await restart(t, ui);
      await ui.search();
      await live(ui, provider, made);
      if (!(await state(ui, provider)).counts) await visit(ui, provider, made);
      await expect(ui, provider, counts, "at last");
    });
  for (const [way, go] of Object.entries(WAYS)) {
    test(`${provider}: another header ends the yes, and one that can't be read holds it, after ${way}`, async (t) => {
      const { ui, made } = await given(t, provider, mine(provider));
      made.show(null);
      const unread = await restart(t, ui);
      await go(unread, provider, made);
      const before = await state(unread, provider);
      assert.equal(before.counts, false, before.row);
      assert.notEqual(before.yes, "none", "kept");
      made.show(OTHER_AREA);
      const other = await restart(t, unread);
      await go(other, provider, made);
      // JioMart's own search doesn't open a store that waits for the user.
      if ((await state(other, provider)).yes !== "none")
        await visit(other, provider, made);
      const now = await state(other, provider);
      assert.deepEqual(
        [now.counts, now.yes],
        [false, "none"],
        `${JSON.stringify(now)}`,
      );
    });
  }
  test(`${provider}: closing the app in the middle of "Sync to stores" loses no yes`, async (t) => {
    const { ui, made } = await given(t, provider, mine(provider));
    const cut = await restart(t, ui);
    await openStores(cut);
    await cut.press("Sync location to all stores");
    for (let i = 0; i < 40 && !webOf(cut, provider); i++)
      await cut.tick(30_000);
    const now = await restart(t, cut);
    await now.search();
    await live(now, provider, made);
    await expect(now, provider, counts);
  });
  test(`${provider}: a page that never finishes loading takes no yes away and counts for nothing`, async (t) => {
    const { ui, made } = await given(t, provider, mine(provider));
    const now = await restart(t, ui);
    const was = saved(now).byYou[provider];
    await openStores(now);
    await now.press(new RegExp(`^${nameOf(provider)}, `));
    for (const tap of [1, 2]) {
      const web = webOf(now, provider);
      await act(async () =>
        web.onLoadStart?.({ nativeEvent: { url: web.source.uri } }),
      );
      await now.tick(3 * storeTimeout(provider));
      if (tap === 1) await now.press(`Retry ${nameOf(provider)}`);
    }
    assert.match(now.text(), /page is taking too long/);
    const { counts: some } = await state(now, provider);
    assert.equal(some, false);
    assert.deepEqual(saved(now).byYou[provider], was);
    await visit(now, provider, made);
    await expect(now, provider, counts);
  });
  for (const first of [true, false])
    for (const place of places.slice(first ? 0 : 1))
      test(`${provider}: ${first ? "connected" : "changed"} to "${place}" with a search on the screen: the question stays until the yes, and the yes counts`, async (t) => {
        let ui;
        let made;
        if (first) {
          made = page(provider, null);
          const other = provider === "zepto" ? "blinkit" : "zepto";
          ui = await launch(t, false, [other], undefined, { area });
          await ui.search();
        } else {
          ({ ui, made } = await given(t, provider, mine(provider)));
          await ui.search();
          await live(ui, provider, made);
        }
        await openStores(ui);
        await ui.press(new RegExp(`^${nameOf(provider)}, `));
        await live(ui, provider, made, { rounds: 3 });
        made.show(place);
        for (let i = 0; i < 3 && canEnd(ui, provider); i++)
          await done(ui, provider, made);
        await live(ui, provider, made);
        assert.ok(yesOf(ui, provider), "the question went away");
        assert.doesNotMatch(ui.text(), /Couldn’t read this store/);
        assert.equal(saved(ui).byYou?.[provider], undefined);
        await ui.press(yesOf(ui, provider));
        await live(ui, provider, made);
        await expect(ui, provider, counts);
      });

  /** How often the app opened a page of this store. */
  const opened = (ui) =>
    ui.loads.filter((uri) => new URL(uri).hostname === hostOf(provider)).length;
  const NO_PRICES = {
    silent: "without an answer",
    unreadable: "that can't be read",
  };
  for (const [stop, how] of Object.entries(NO_PRICES))
    for (const by of ["proven", "yes"])
      test(`${provider}: at the first search after a start, a check for prices ${how} takes no store out, ${by === "yes" ? "connected by a yes" : "its area proven"}, and the next search asks it again`, async (t) => {
        const yes = by === "yes" && (await given(t, provider, mine(provider)));
        const first =
          yes.ui || (await launch(t, false, [provider], undefined, { area }));
        const made = yes.made || saying(page(provider, HERE), "synced");
        const ui = await restart(t, first);
        await ui.search();
        await live(ui, provider, made, { stop });
        const loads = opened(ui);
        await ui.tick(10 * 60_000);
        assert.equal(opened(ui), loads, "loaded by itself");
        await openStores(ui);
        assert.ok(ui.list().connected.includes(provider), ui.text());
        await ui.press("Close store list");
        assert.equal(ui.hasPriceTile(), false);
        if (yes) assert.ok(saved(ui).byYou[provider], "the yes is kept");
        await ui.press("Compare prices");
        await live(ui, provider, made);
        assert.ok(opened(ui) > loads, "not asked again");
        assert.equal(ui.hasPriceTile(), true, ui.text());
      });
  for (const [stop, how] of Object.entries(NO_PRICES))
    for (const by of ["proven", "yes", "unproven"])
      test(`${provider}: "Sync to stores" with checks for prices ${how}, ${by}: ${by === "unproven" ? "not connected, as ever" : "the store stays"}`, async (t) => {
        const yes = by === "yes" && (await given(t, provider, mine(provider)));
        const ui =
          yes.ui ||
          (await launch(t, false, ["instamart"], undefined, { area }));
        const made = yes
          ? yes.made
          : saying(
              page(provider, HERE),
              by === "proven" ? "synced" : "unknown",
            );
        if (!has(ui, "Close store list")) await openStores(ui);
        await ui.press("Sync location to all stores");
        const before = opened(ui);
        await setUp(ui, provider, made, stop);
        const most = stop === "silent" ? 4 : provider === "amazon-now" ? 3 : 2;
        assert.ok(opened(ui) - before <= most, `${opened(ui) - before} loads`);
        const loads = opened(ui);
        await ui.tick(10 * 60_000);
        assert.equal(opened(ui), loads, "loaded by itself");
        const now = await state(ui, provider);
        if (by === "unproven") {
          assert.equal(now.counts, false);
          return;
        }
        assert.deepEqual(
          [now.counts, now.yes],
          [true, yes ? "stands" : "none"],
          JSON.stringify(now),
        );
        await ui.search();
        await live(ui, provider, made);
        assert.ok(opened(ui) > loads, "not asked again");
        assert.equal(ui.hasPriceTile(), true);
      });
  for (const [stop, how] of Object.entries(NO_PRICES))
    test(`${provider}: a new area with checks for prices ${how} keeps the store whose area it proved`, async (t) => {
      const ui = await launch(t, false, [provider], undefined, { area });
      await openStores(ui);
      await ui.press(/^Edit default delivery location/);
      await ui.send(
        ui.webs().find((w) => w.source.html),
        JSON.stringify({ lat: 12, lng: 77 }),
      );
      await ui.tick(401);
      await ui.press("Confirm location");
      await setUp(ui, provider, saying(page(provider, HERE), "synced"), stop);
      assert.equal((await state(ui, provider)).counts, true);
    });
  test(`${provider}: "Sync to stores" whose check for prices shows another place doesn't count`, async (t) => {
    const ui = await launch(t, false, ["instamart"], undefined, { area });
    await openStores(ui);
    await ui.press("Sync location to all stores");
    const made = saying(page(provider, HERE), "synced");
    await setUp(ui, provider, made, "elsewhere");
    assert.equal((await state(ui, provider)).counts, false);
  });
  for (const stop of ["captcha", "blocked", "login", "location"])
    test(`${provider}: "Sync to stores" that ends "${stop}" still takes the store out`, async (t) => {
      const ui = await launch(t, false, ["instamart"], undefined, { area });
      await openStores(ui);
      await ui.press("Sync location to all stores");
      const made = saying(page(provider, HERE), "synced");
      await setUp(ui, provider, made, stop);
      assert.equal((await state(ui, provider)).counts, false);
      await openStores(ui);
      assert.ok(!ui.list().connected.includes(provider));
    });
  /** The first store of all, while a search waits for one. */
  const firstStore = async (t, place) => {
    const made = page(provider, null);
    const ui = await launch(t, false, [], undefined, { area });
    await ui.search();
    if (!has(ui, "Close store list")) await openStores(ui);
    await ui.press(new RegExp(`^${nameOf(provider)}, (?!not connected)`));
    await live(ui, provider, made, { rounds: 3 });
    made.show(place);
    for (let i = 0; i < 3 && canEnd(ui, provider); i++)
      await done(ui, provider, made);
    await live(ui, provider, made);
    return { ui, made };
  };
  for (const place of [OTHER_PIN, OTHER_AREA]) {
    test(`${provider}: the first store of all at "${place}" while a search waits: the question stays until the yes, and the yes starts the search`, async (t) => {
      const { ui, made } = await firstStore(t, place);
      assert.ok(yesOf(ui, provider), "the question went away");
      assert.doesNotMatch(ui.text(), /Couldn’t read this store/);
      assert.equal(ui.hasPriceTile(), false);
      await ui.press(yesOf(ui, provider));
      await live(ui, provider, made);
      await expect(ui, provider, counts);
      assert.equal(ui.hasPriceTile(), true, "searched by the yes");
    });
    test(`${provider}: the first store of all at "${place}", the question closed without a yes: nothing counts, and a search still works`, async (t) => {
      const { ui, made } = await firstStore(t, place);
      assert.ok(yesOf(ui, provider), "the question went away");
      await ui.press("Close store list");
      await live(ui, provider, made);
      assert.equal(ui.hasPriceTile(), false);
      const now = await state(ui, provider);
      assert.deepEqual([now.counts, now.yes], [false, "none"]);
      // Set to the user's own area since, the store is searched as ever.
      made.show(mine(provider));
      await visit(ui, provider, made);
      if (yesOf(ui, provider)) await ui.press(yesOf(ui, provider));
      if (has(ui, "Close store list")) await ui.press("Close store list");
      await live(ui, provider, made);
      if (!ui.hasPriceTile()) await ui.search();
      await live(ui, provider, made);
      assert.equal(ui.hasPriceTile(), true);
    });
  }
  test(`${provider}: the first store of all in the user's own area starts the waiting search by itself`, async (t) => {
    const { ui, made } = await firstStore(t, HERE);
    if (yesOf(ui, provider)) await ui.press(yesOf(ui, provider));
    if (has(ui, "Close store list")) await ui.press("Close store list");
    await live(ui, provider, made);
    assert.equal(ui.hasPriceTile(), true, ui.text());
  });
  /** The user opens the row and taps Done, the place is read, and the check for prices ends so. `say`: what the page tells. */
  const priced = async (ui, made, stop, say) => {
    const reader = say && saying(made, say);
    if (!has(ui, "Close store list")) await openStores(ui);
    await ui.press(new RegExp(`^${nameOf(provider)}, (?!not connected)`));
    await live(ui, provider, reader || made, { rounds: 3, stop });
    if (canEnd(ui, provider)) {
      await ui.press(`Done with ${nameOf(provider)}`);
      const { uri } = webOf(ui, provider).source;
      for (const text of (reader || made).run(scriptOf(ui, uri), uri))
        if (webOf(ui, provider)?.onMessage)
          await ui.send(webOf(ui, provider), text);
      await live(ui, provider, reader || made, { rounds: 5, stop });
    }
  };
  for (const stop of ["silent", "unloaded"])
    for (const by of ["proven", "yes"])
      test(`${provider}: a check for prices that ends "${stop}" takes no area away that is ${by === "yes" ? "the user's by their yes" : "proven, without a yes"}, and the next search counts`, async (t) => {
        let ui;
        let made;
        if (by === "yes")
          ({ ui, made } = await given(t, provider, mine(provider)));
        else {
          made = page(provider, HERE);
          ui = await launch(t, false, [provider], undefined, { area });
        }
        // The sign-in check stays white and is closed.
        await openStores(ui);
        await ui.press(`Check sign-in on ${nameOf(provider)}`);
        await ui.tick(1000);
        await ui.press(`Close ${nameOf(provider)}`);
        assert.equal((await state(ui, provider)).counts, false, "in doubt");
        await priced(ui, made, stop, by === "proven" && "synced");
        const now = await state(ui, provider);
        assert.deepEqual(
          [now.counts, now.yes],
          [true, by === "yes" ? "stands" : "none"],
          JSON.stringify(now),
        );
        await ui.search();
        await live(ui, provider, made);
        assert.equal(ui.hasPriceTile(), true, "its prices are there");
        assert.equal((await state(ui, provider)).counts, true);
      });
  for (const by of ["proven", "yes"])
    test(`${provider}: with prices read before, a check for prices without an answer keeps the store and its prices, ${by === "yes" ? "and the yes" : "proven, without a yes"}`, async (t) => {
      const yes = by === "yes" && (await given(t, provider, mine(provider)));
      const { ui, made } = yes || {
        ui: await launch(t, false, [provider], undefined, { area }),
        made: page(provider, HERE),
      };
      if (has(ui, "Close store list")) await ui.press("Close store list");
      await ui.search();
      await live(ui, provider, made);
      assert.equal(ui.hasPriceTile(), true);
      await priced(ui, made, "silent", !yes && "synced");
      if (has(ui, `Close ${nameOf(provider)}`))
        await ui.press(`Close ${nameOf(provider)}`);
      if (!has(ui, "Close store list")) await openStores(ui);
      assert.ok(ui.list().connected.includes(provider), "dropped out");
      await ui.press("Close store list");
      // After a yes the others look up no price at Done: the search on the screen runs again instead.
      if (!yes || ["jiomart", "bigbasket"].includes(provider))
        assert.equal(ui.hasPriceTile(), true, "its prices are gone");
      await ui.press("Compare prices");
      await live(ui, provider, made);
      assert.equal(ui.hasPriceTile(), true, "not asked again");
      const now = await state(ui, provider);
      if (yes) assert.deepEqual([now.counts, now.yes], [true, "stands"]);
    });
  for (const stop of ["captcha", "blocked", "login", "location"])
    test(`${provider}: a check for prices that ends "${stop}" still takes the store out`, async (t) => {
      const ui = await launch(t, false, ["instamart"], undefined, { area });
      await priced(ui, page(provider, HERE), stop, "synced");
      const now = await state(ui, provider);
      assert.equal(now.counts, false, JSON.stringify(now));
      await openStores(ui);
      assert.ok(!ui.list().connected.includes(provider), now.row);
    });
  test(`${provider}: a check for prices that runs out of time connects no store whose area isn't proven`, async (t) => {
    const ui = await launch(t, false, ["instamart"], undefined, { area });
    await priced(ui, page(provider, OURS), "silent");
    const now = await state(ui, provider);
    assert.equal(now.counts, false, JSON.stringify(now));
    assert.equal(now.yes, "none");
    // The others ask about the area first, and look up no price before the answer.
    await openStores(ui);
    if (["jiomart", "bigbasket"].includes(provider))
      assert.ok(!ui.list().connected.includes(provider), now.row);
  });

  /** A search after the restart met a sign-in. */
  const asked = async (t) => {
    const { ui, made } = await given(t, provider, mine(provider));
    const now = await restart(t, ui);
    await now.search();
    await live(now, provider, made, { stop: "login", look: "login" });
    await expect(now, provider, waits);
    return { ui: now, made };
  };
  test(`${provider}: signed in at the same area, the yes counts again unasked`, async (t) => {
    const { ui, made } = await asked(t);
    await visit(ui, provider, made);
    await expect(ui, provider, counts);
  });
  test(`${provider}: a sign-in that brings another area is asked about, and nothing counts before the answer`, async (t) => {
    const { ui, made } = await asked(t);
    made.show(OTHER_AREA);
    await visit(ui, provider, made);
    if (!has(ui, "Close store list")) await openStores(ui);
    assert.ok(yesOf(ui, provider)?.includes("Delhi"), ui.text());
    const now = await state(ui, provider);
    assert.deepEqual([now.counts, now.yes], [false, "none"]);
  });
  test(`${provider}: signed in where no area can be read, the yes still waits and nothing counts`, async (t) => {
    const { ui, made } = await asked(t);
    made.show(null);
    await visit(ui, provider, made);
    await expect(ui, provider, waits);
  });
  test(`${provider}: without the sign-in nothing counts, and its row says so`, async (t) => {
    const { ui } = await asked(t);
    const { row, counts: some } = await state(ui, provider);
    assert.equal(some, false);
    assert.match(row, /sign.?in/i);
  });
}
