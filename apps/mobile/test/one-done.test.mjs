import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { STORES } from "../capture.ts";
import { launch } from "./journey.mjs";
import { layout } from "./layout.ts";
import { openStores, webOf } from "./store-pages.mjs";

/**
 * "Didn't load. Open to check" opens the store's search. The user's Done there leads to the store's home, whose header
 * is the one they said yes to: then that Done is enough. The people and places are made up.
 */
const area = { pin: "122002", locality: "DLF Phase 1" };
const HERE = "Tower 7, Sample Greens, Gurugram, Haryana 122002, India";
/** At a store that takes a header with our PIN as proof, only such a one leads to a question. */
const NO_PIN = "Tower 7, Sample Greens, Gurugram, Haryana, India";
const OTHER_BLOCK = "Tower 9, Sample Greens, Gurugram, Haryana 122002, India";
const OTHER_PIN = "Tower 7, Sample Greens, Gurugram, Haryana 122018, India";
const NOW = "https://www.amazon.in/tez/browse/home";
const heads = {
  zepto: (place) =>
    `<div id="bar" box="0 0 400 56"><h2 data-testid="delivery-time" box="10 4 170 20">8 mins</h2><button type="button" box="10 28 300 20"><h3 data-testid="user-address">${place}</h3></button></div>`,
  blinkit: (place) =>
    `<div class="LocationBar__Container-sc-1" id="bar" box="0 0 400 56"><div class="LocationBar__Title-sc-2" box="10 4 170 20">Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" box="10 28 300 20">${place}</div></div>`,
  // Now's header names the person, the city and the PIN.
  "amazon-now": (place) =>
    `<div id="glow-ingress-block" box="0 24 400 32">Deliver to ${place === OTHER_BLOCK ? "Quibble" : "Zorblax"} - Gurugram ${place.match(/\d{6}/)[0]}</div>`,
  jiomart: (place) =>
    `<div class="DeliverySection__addressCntAndDropdown" id="bar" box="0 0 400 56"><span box="10 28 300 20">Delivery to: ${place}</span></div>`,
  bigbasket: (place) =>
    `<div data-testid="addressDropdown" id="bar" box="0 0 400 56"><span box="10 28 300 20">${place}</span></div>`,
};
const nameOf = (provider) => STORES[provider].name;
const saved = (ui) => JSON.parse(ui.saved.get("thriftto.storeAccess"));
const isYes = (label) => /^Yes, .* is my area for /.test(label);
const isJob = (script) => /const context=/.test(script ?? "");

/** The store's home as it stands there now. A press on it would be seen. `later`: its header changes `at` ms after the load. */
function home(provider, place, { at = Infinity, later } = {}) {
  const made = layout(
    `<header>${provider === "amazon-now" ? '<a id="nav-link-accountList" box="300 0 90 20">Hello, Zorblax</a>' : ""}${place === null ? "" : heads[provider](place)}</header><main box="0 60 400 640"><p box="10 300 300 20">Milk ₹30</p></main>`,
  );
  const presses = [];
  made.document.addEventListener("click", ({ target }) =>
    presses.push(target.id || target.textContent),
  );
  let now = 0;
  const pass = (ms) => {
    const before = now;
    now += ms;
    if (before < at && now >= at)
      made.document.querySelector("header").innerHTML =
        `${provider === "amazon-now" ? '<a id="nav-link-accountList" box="300 0 90 20">Hello, Zorblax</a>' : ""}${heads[provider](later)}`;
  };
  return {
    presses,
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
        setTimeout: (fn, ms = 0) => {
          pass(ms);
          if (++looks < 400) fn();
        },
      });
      return said;
    },
  };
}
/** The page that stands there now runs the app's last script for it. */
async function read(ui, provider, page) {
  const { uri } = webOf(ui, provider).source;
  const script = [uri, NOW]
    .map((from) => ui.script(from))
    .find((text) => text?.includes(`"url":"${uri}"`));
  for (const text of script ? page.run(script, uri) : [])
    if (webOf(ui, provider)?.source.uri === uri)
      await ui.send(webOf(ui, provider), text);
  await ui.tick(0);
}
/** Each page that the app opens for the place loads and is read, without a tap. */
async function follow(ui, provider, page) {
  const seen = [];
  while (
    webOf(ui, provider) &&
    !isJob(webOf(ui, provider).injectedJavaScript)
  ) {
    const { uri } = webOf(ui, provider).source;
    if (seen.at(-1) === uri) break;
    seen.push(uri);
    await ui.load(webOf(ui, provider));
    await read(ui, provider, page);
  }
  return seen;
}
const products = {
  jiomart: ["https://www.jiomart.com/product/milk-abc123-999", "999"],
  bigbasket: ["https://www.bigbasket.com/pd/10000001/milk/", "10000001"],
};
/** These stores look for prices before their question. */
async function prices(ui, provider) {
  const [productUrl, productId] = products[provider] ?? [];
  if (productUrl && /milk/i.test(webOf(ui, provider)?.source.uri))
    await ui.capture(provider, [
      {
        productUrl,
        productId,
        storeId: "web",
        label: "Amul Toned Milk",
        variant: "Amul Toned Milk",
        pack: "500 ml",
        priceInr: "29",
        available: true,
        quickService: true,
      },
    ]);
  await ui.tick(0);
}
const tapDone = (ui, provider) => ui.press(`Done with ${nameOf(provider)}`);

/** The user said yes to this header, and a search later the store doesn't load: its search page is open to check. */
async function unloaded(t, provider, own = HERE) {
  const ui = await launch(t, false, [], undefined, { area });
  await openStores(ui);
  await ui.press(new RegExp(`^${nameOf(provider)}, `));
  const page = home(provider, own);
  await follow(ui, provider, page);
  for (let i = 0; i < 3 && !ui.labels().some(isYes); i++) {
    await tapDone(ui, provider);
    await read(ui, provider, page);
    await follow(ui, provider, page);
    await prices(ui, provider);
  }
  await ui.press(ui.labels().find(isYes));
  await ui.tick(0);
  assert.ok(saved(ui).byYou[provider], "the yes stands");
  await ui.press("Close store list");
  await ui.search();
  for (let i = 0; i < 12 && ui.webs().length; i++) await ui.tick(20_000);
  await ui.press(
    new RegExp(`^${nameOf(provider)} didn’t load\\. Open to check`),
  );
  await ui.load(webOf(ui, provider));
  return ui;
}

for (const provider of ["zepto", "blinkit", "amazon-now"]) {
  test(`${provider}: one Done goes on to the prices where the header is still the one of the yes`, async (t) => {
    const logs = [];
    t.mock.method(console, "log", (...line) => logs.push(line.join(" ")));
    const ui = await unloaded(t, provider);
    const page = home(provider, HERE);
    await tapDone(ui, provider);
    const pages = await follow(ui, provider, page);
    assert.equal(pages.length, 1, "no page but the home, as before");
    assert.ok(!ui.labels().includes(`Done with ${nameOf(provider)}`));
    assert.ok(!ui.labels().includes("Close store list"), "nothing to ask");
    assert.ok(!ui.labels().some(isYes));
    assert.equal(saved(ui).byYou[provider].held, false);
    assert.ok(webOf(ui, provider), "its prices are read again");
    assert.deepEqual(page.presses, []);
    // Of a header only a salted digest is kept.
    const kept = [...ui.saved.values(), ...logs].join("\n");
    assert.doesNotMatch(kept, /zorblax|sample greens/i);
  });

  for (const [what, place] of [
    ["another block", OTHER_BLOCK],
    ["another PIN", OTHER_PIN],
    ["no place at all", null],
  ])
    test(`${provider}: with ${what} in the header the user still has to say Done there`, async (t) => {
      const ui = await unloaded(t, provider);
      const page = home(provider, place);
      await tapDone(ui, provider);
      await follow(ui, provider, page);
      const label = ui.label(`Done with ${nameOf(provider)}`);
      assert.ok(!label.disabled);
      assert.match(ui.text(), /tap Done/);
      assert.deepEqual(page.presses, []);
      await tapDone(ui, provider);
      await read(ui, provider, page);
      if (place) assert.ok(ui.labels().some(isYes), "asked again");
      else ui.label(`Done with ${nameOf(provider)}`);
    });
}

for (const provider of ["zepto", "blinkit", "amazon-now"])
  for (const at of [1000, 2000])
    test(`${provider}: a home that first draws the old block and the new one after ${at} ms still wants a Done there`, async (t) => {
      const ui = await unloaded(t, provider);
      const page = home(provider, HERE, { at, later: OTHER_BLOCK });
      await tapDone(ui, provider);
      await follow(ui, provider, page);
      assert.ok(!ui.label(`Done with ${nameOf(provider)}`).disabled);
      assert.match(ui.text(), /tap Done/);
      assert.deepEqual(page.presses, []);
      await tapDone(ui, provider);
      await read(ui, provider, page);
      assert.ok(ui.labels().some(isYes), "asked about the new block");
    });

test("a Done is used up by the first look: a later load doesn't close the page under the user", async (t) => {
  const ui = await unloaded(t, "zepto");
  await tapDone(ui, "zepto");
  // The first look finds no header.
  await ui.load(webOf(ui, "zepto"));
  await read(ui, "zepto", home("zepto", null));
  await ui.tick(60_000);
  assert.ok(!ui.label("Done with Zepto").disabled);
  // Minutes later the page loads once more, now with the header of the yes.
  await ui.load(webOf(ui, "zepto"));
  await read(ui, "zepto", home("zepto", HERE));
  await ui.tick(5000);
  assert.ok(!ui.label("Done with Zepto").disabled, "the page stays open");
  assert.ok(!ui.labels().some(isYes));
});

for (const provider of ["jiomart", "bigbasket"])
  test(`${provider}: one Done is enough there, too, where a yes was given`, async (t) => {
    const ui = await unloaded(t, provider, NO_PIN);
    await tapDone(ui, provider);
    await follow(ui, provider, home(provider, NO_PIN));
    await prices(ui, provider);
    assert.ok(!ui.labels().includes(`Done with ${nameOf(provider)}`));
    assert.ok(!ui.labels().includes("Close store list"), "nothing to ask");
    assert.equal(saved(ui).byYou[provider].held, false);
  });

test("a yes given for another place in thriftto is no yes here: the user is asked again", async (t) => {
  const before = await unloaded(t, "zepto");
  await before.quit();
  const { scope } = saved(before);
  before.saved.set(
    "thriftto.confirmedPin",
    JSON.stringify({ scope, pin: "122018", locality: "DLF Phase 1" }),
  );
  const ui = await launch(t, false, undefined, undefined, {
    kept: before.saved,
  });
  await ui.search();
  for (let i = 0; i < 12 && ui.webs().length; i++) await ui.tick(20_000);
  await ui.press(/^Zepto didn’t load\. Open to check/);
  const page = home("zepto", HERE);
  for (let i = 0; i < 3 && !ui.labels().some(isYes); i++) {
    await follow(ui, "zepto", page);
    assert.ok(!ui.labels().some(isYes));
    await tapDone(ui, "zepto");
    await read(ui, "zepto", page);
  }
  assert.ok(ui.labels().some(isYes), "asked again");
});
