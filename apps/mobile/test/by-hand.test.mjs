import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { ELSEWHERE, unpriced } from "../bridge.ts";
import { locationScript } from "../capture.bundle.ts";
import { STORES } from "../capture.ts";
import { asksUser, BY_HAND } from "../confirm-area.ts";
import { launch } from "./journey.mjs";
import { layout } from "./layout.ts";
import { openStores, turnOf, webOf } from "./store-pages.mjs";

/**
 * At Zepto, Blinkit and Flipkart Minutes and as a signed-in user of Amazon Now the user sets the place on the store's page, once.
 * The names of the elements are the stores', the words around the areas are ours.
 */
const area = { pin: "122002", locality: "DLF Phase 1" };
const HERE = "DLF Phase 1, Sector 26, Gurugram, Haryana 122002, India";
const NO_PIN = "DLF Phase 1, Sector 26, Gurugram, Haryana, India";
const CUT = "DLF Phase 1, Sector 26, Gurugram, Hary...";
const OWN_PIN = "Tower 7, Sample Greens, Gurugram, Haryana 122002, India";
const CUT_PIN = "DLF Phase 1, Sector 26, Gurugram, Haryana 122002…";
const TWO_NUMBERS = "Gate 101202, DLF Phase 1, Gurugram 122002";
const OTHER_PIN = "DLF Phase 1, Sector 26, Gurugram, Haryana 122018, India";
const OTHER_AREA = "Karol Bagh, New Delhi, Delhi 110005, India";
const NOW = "https://www.amazon.in/tez/browse/home";
const account = (text) =>
  `<a id="nav-link-accountList" box="300 0 90 20">${text}</a>`;
const heads = {
  zepto: (place) =>
    `<div class="x_location-eta" id="bar" box="0 0 400 56"><h2 data-testid="delivery-time" box="10 4 170 20">8 mins</h2><button type="button" box="10 28 300 20"><h3 data-testid="user-address">${place}</h3></button></div>`,
  blinkit: (place) =>
    `<div class="LocationBar__Container-sc-1" id="bar" box="0 0 400 56"><div class="LocationBar__Title-sc-2" box="10 4 170 20">Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" box="10 28 300 20">${place}</div></div>`,
  // Now's header has the city and the PIN and no more.
  "amazon-now": (place) =>
    `${account("Hello, Zorblax")}<div id="glow-ingress-block" box="0 24 400 32">Deliver to ${place.includes("Delhi") ? "New Delhi" : "Gurugram"} ${place.match(/\d{6}/g)?.at(-1) ?? ""}</div>`,
  bigbasket: (place) =>
    `<div data-testid="addressDropdown" id="bar" box="0 0 400 56"><span box="10 28 300 20">${place}</span></div>`,
  jiomart: (place) =>
    `<div class="DeliverySection__addressCntAndDropdown" id="bar" box="0 0 400 56"><span box="10 28 300 20">Delivery to: ${place}</span></div>`,
};
const HANDS = ["zepto", "blinkit", "amazon-now"];
/** What a store asks with: a list of places that thriftto could type into and press. */
const PICKER =
  '<div role="dialog" id="picker" box="0 100 400 700" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)"><input placeholder="Search a new address" box="10 110 380 40"><button type="button" data-testid="address-suggestion" class="LocationSearchList__LocationListItem-sc-2" box="10 200 380 60">DLF Phase 1, Sector 26, Gurugram, Haryana 122002, India</button><button type="button" box="10 700 380 50">Confirm location</button></div>';
const bar =
  '<div id="promo" box="0 740 400 60" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">Free delivery on your first order</div>';
const dimmed =
  '<div id="promo" box="0 0 400 800" style="position:fixed;z-index:9;background-color:rgba(0, 0, 0, 0.5)"><div box="0 400 400 400" style="background-color:rgb(255, 255, 255)">Offer of the day</div></div>';
const robot =
  '<div id="captcha-box" box="0 100 400 300">Verify you are human</div>';
const signIn =
  '<div role="dialog" id="promo" box="0 200 400 600" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">Log in or sign up<input type="tel" placeholder="Enter mobile number" box="10 300 380 40"></div>';

/** A store's page of this test. It takes a press like any other, so that one would be seen. */
function page(provider, place, { over = "", head = heads[provider] } = {}) {
  // Amazon's page names its user whatever else it shows.
  const nobody = provider === "amazon-now" ? account("Hello, Zorblax") : "";
  const draw = (at) => (at === null ? nobody : head(at));
  const made = layout(
    `<header>${draw(place)}</header><main box="0 60 400 640"><p box="10 300 300 20">Milk ₹30</p></main>${over}`,
  );
  const { document } = made;
  const presses = [];
  const typed = [];
  let reads = 0;
  document.addEventListener("click", ({ target }) =>
    presses.push(target.id || target.textContent),
  );
  document.addEventListener("input", ({ target }) => typed.push(target.value));
  return {
    document,
    presses,
    typed,
    /** How often the app's script has read it. */
    reads: () => reads,
    show: (now) => {
      document.querySelector("header").innerHTML = draw(now);
    },
    /** Runs a script, all its waits at once, and gives back what the page said. */
    run(script, href, more = {}) {
      const said = [];
      const window = {
        ReactNativeWebView: { postMessage: (text) => said.push(text) },
        dispatchEvent() {},
      };
      let looks = 0;
      if (script) reads++;
      const { onLook, ...globals } = more;
      runInNewContext(script, {
        ...made,
        window,
        top: window,
        location: {
          href,
          origin: new URL(href).origin,
          pathname: new URL(href).pathname,
        },
        Event: document.defaultView?.Event ?? Event,
        HTMLInputElement: document.createElement("input").constructor,
        setTimeout: (fn) => {
          assert.ok(++looks < 400, "the look never ends");
          onLook?.(looks);
          fn();
        },
        ...globals,
      });
      return said;
    },
  };
}
/** One look by the page script alone, as the app starts it after the user's Done unless told. */
function look(provider, made, target = {}, more) {
  const url = provider === "amazon-now" ? NOW : STORES[provider].start;
  const said = made
    .run(
      locationScript,
      url,
      Object.assign(
        {
          target: {
            provider,
            ...area,
            url,
            token: "t",
            check: true,
            done: true,
            asks: true,
            ...(BY_HAND.includes(provider) && { byUser: true }),
            ...target,
          },
        },
        more,
      ),
    )
    .map((text) => text.replace("thriftto-location:t:", ""));
  const place = said.findLast((text) => text.startsWith("place:"));
  return { state: said.at(-1), place, said };
}
const spot = (place) => (place.includes("Delhi") ? "Delhi" : "Gurugram");

for (const provider of HANDS) {
  for (const [what, place] of [
    ["our place with our PIN", HERE],
    ["our PIN with words we don't know", OWN_PIN],
    // These two left the user before a dead end, with our own PIN in sight and nothing over it.
    ["our PIN at the end of a line that is cut", CUT_PIN],
    ["our PIN beside another number of six digits", TWO_NUMBERS],
    ["another PIN", OTHER_PIN],
    ["another area", OTHER_AREA],
    ...(provider === "amazon-now"
      ? []
      : [
          ["our place without a PIN", NO_PIN],
          ["our place cut short", CUT],
          ["a saved address by its label", "Home"],
        ]),
  ])
    for (const [over, name] of [
      ["", "nothing"],
      [bar, "a small bar"],
      [dimmed, "a dimmed sheet"],
      [PICKER, "its own list"],
      [signIn, "a sign-in window"],
    ])
      test(`${provider}: after Done ${what} with ${name} over it leads to the question, and nothing is pressed`, () => {
        const made = page(provider, place, { over });
        const { state, place: shown } = look(provider, made);
        assert.equal(state, "unknown");
        assert.ok(shown.includes(place === "Home" ? "Home" : spot(place)));
        assert.deepEqual([made.presses, made.typed], [[], []]);
      });
  test(`${provider}: after Done a page without a readable place says so, and what covers it is named`, () => {
    for (const [over, state] of [
      ["", "unread"],
      [dimmed, "covered"],
    ]) {
      const made = page(provider, null, { over });
      const { state: said, place } = look(provider, made);
      if (provider === "amazon-now")
        // Without its place control Now's page says no more than that.
        assert.match(said, /^(?:unread|covered|no-control)$/);
      else assert.equal(said, state);
      assert.equal(place, undefined);
      assert.deepEqual(made.presses, []);
    }
  });
  test(`${provider}: in no state of its page does thriftto press or type`, () => {
    for (const place of [HERE, OTHER_AREA, "Select Location", null])
      for (const over of ["", PICKER, dimmed, bar, signIn])
        for (const target of [
          { check: false, done: false, asks: false },
          { check: true, done: false, asks: false },
          { check: true, waits: true, done: false, asks: false },
          { check: true, waits: true, confirmed: true, done: false },
          { check: false, waits: true },
          {},
        ]) {
          const made = page(provider, place, { over });
          const { state } = look(provider, made, target);
          assert.deepEqual([made.presses, made.typed], [[], []]);
          assert.notEqual(state, "synced", `${place} ${over}`);
          assert.notEqual(state, "mapped");
        }
  });
}

test("a header that is never the same twice still ends with the question", () => {
  const made = page("zepto", HERE);
  const { state, place } = look(
    "zepto",
    made,
    {},
    {
      onLook: (n) => made.show(`${HERE}, Gate ${n}`),
    },
  );
  assert.equal(state, "unknown");
  assert.match(place, /DLF Phase 1/);
});
test("a header drawn late is waited for", () => {
  const made = page("blinkit", null);
  const { state, place } = look(
    "blinkit",
    made,
    {},
    {
      onLook: (n) => n === 5 && made.show(HERE),
    },
  );
  assert.equal(state, "unknown");
  assert.match(place, /DLF Phase 1/);
});
test("JioMart and BigBasket ask after Done too, and without it work by themselves as before", () => {
  for (const provider of ["jiomart", "bigbasket"]) {
    for (const over of ["", bar, dimmed]) {
      const made = page(provider, OTHER_AREA, { over });
      const { state, place } = look(provider, made);
      assert.equal(state, "unknown", `${provider} ${over}`);
      assert.match(place, /New Delhi/);
      assert.deepEqual(made.presses, []);
    }
    // The header that names our place needs no question there.
    const right = page(provider, HERE);
    const { state } = look(provider, right, {
      locality: "DLF Phase 1, Gurugram",
    });
    assert.equal(state, "synced", provider);
    const own = page(provider, OTHER_AREA);
    look(provider, own, { check: false, done: false, asks: false });
    assert.ok(own.presses.length, `${provider} opens its list itself`);
  }
});
test("only Instamart is told nothing of all this", () => {
  assert.deepEqual(
    Object.keys(STORES)
      .filter((provider) => !asksUser(provider))
      .sort(),
    ["instamart"],
  );
  assert.deepEqual([...BY_HAND], ["zepto", "blinkit", "flipkart-minutes"]);
});

/** amazon.in's window for a signed-in user, with the list's marks as the store writes them. */
const amazonList = `<div role="dialog" id="core" box="0 100 400 700" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)"><ul id="GLUXAddressList" box="0 120 400 400">
  <li class="a-spacing-base" id="card" box="10 130 380 60"><span class="a-button-text" role="button" tabindex="0" id="own">Zorblax, 1 Quibble Street, DLF Phase 1, Gurugram 122002</span></li>
  <li box="10 200 380 60"><span role="button" tabindex="0" id="second">Zorblax, 2 Quibble Street, New Delhi 110005</span></li>
  <li box="10 270 380 40"><a id="GLUXManageAddressLink" href="/a/addresses">Manage address book</a></li></ul>
  <p id="GLUXMobilePostalCodeLink" box="10 530 380 40"><a id="pin" href="javascript:void(0)">Enter an Indian pincode</a></p>
  <div id="GLUXZipUpdate" box="10 580 380 40"><input type="text" id="GLUXZipUpdateInput" box="10 580 200 40"><input type="submit" id="apply" value="Apply" box="220 580 100 40"></div></div>`;
test("amazon.in's own address list, its PIN link and its field are all left to a signed-in user", () => {
  for (const url of ["https://www.amazon.in/", NOW])
    for (const place of [HERE, OTHER_AREA])
      for (const target of [
        { check: false, done: false, asks: false, askAccount: true },
        { check: false, done: false, asks: false },
        { check: true, waits: true, done: false, asks: false },
        { check: true, done: true, askAccount: true },
      ]) {
        const made = page("amazon-now", place, { over: amazonList });
        const said = made
          .run(locationScript, url, {
            target: {
              provider: "amazon-now",
              ...area,
              url,
              token: "t",
              ...target,
            },
          })
          .at(-1);
        assert.deepEqual(
          [made.presses, made.typed],
          [[], []],
          `${url} ${said}`,
        );
        assert.doesNotMatch(said, /zorblax|quibble/i);
      }
});
test("our city and PIN on Now's home never connect a signed-in user without Done and a yes", () => {
  for (const target of [
    { check: false, done: false, asks: false },
    { check: true, waits: true, done: false, asks: false },
    {},
  ]) {
    const { state, place } = look("amazon-now", page("amazon-now", HERE), {
      ...target,
      locality: "Gurugram",
    });
    assert.equal(state, "unknown");
    assert.match(place, /Gurugram 122002/);
  }
});

/* The whole app from here on: its own script on the made-up page, and what it then tells the user. */
const ACCESS = "thriftto.storeAccess";
const PLACE = "thriftto.confirmedPin";
const saved = (ui) => JSON.parse(ui.saved.get(ACCESS));
const nameOf = (provider) => STORES[provider].name;
/** What the app put into the page that stands there now. The helper files it under the address the page opened with. */
function given(ui, provider) {
  const { uri } = webOf(ui, provider).source;
  return [uri, NOW]
    .map((from) => ui.script(from))
    .find((script) =>
      new RegExp(`"url":"${uri.replace(/[?.]/g, "\\$&")}["#]`).test(script),
    );
}
/** Runs it on the made-up page, and the app hears what that says. */
async function tell(ui, provider, made) {
  const { uri } = webOf(ui, provider).source;
  for (const text of made.run(given(ui, provider) ?? "", uri))
    if (webOf(ui, provider)) await ui.send(webOf(ui, provider), text);
  await ui.tick(0);
}
/** The page loads and answers, and so does each one the app goes on to by itself. */
async function answer(ui, provider, made) {
  let uri;
  while (webOf(ui, provider) && webOf(ui, provider).source.uri !== uri) {
    ({ uri } = webOf(ui, provider).source);
    await ui.load(webOf(ui, provider));
    await tell(ui, provider, made);
  }
}
/** The user is done on the store's page: the app reads it, and hears what it says. */
async function done(ui, provider, made) {
  await ui.press(`Done with ${nameOf(provider)}`);
  const { uri } = webOf(ui, provider).source;
  await tell(ui, provider, made);
  // From amazon.in the app goes back to Now's home by itself, and reads that.
  if (webOf(ui, provider) && webOf(ui, provider).source.uri !== uri)
    await answer(ui, provider, made);
}
/** The store's page is opened from the store list for the first time, and looks at itself. */
async function open(t, provider, made, own = area) {
  const other = provider === "jiomart" ? "blinkit" : "jiomart";
  const ui = await launch(t, false, [other], undefined, { area: own });
  await openStores(ui);
  if (BY_HAND.includes(provider))
    assert.ok(ui.text().includes(`Set your area on ${nameOf(provider)} once`));
  await ui.press(new RegExp(`^${nameOf(provider)}, Set location`));
  await answer(ui, provider, made);
  ui.label(`Done with ${nameOf(provider)}`);
  return ui;
}
const has = (ui, label) => ui.labels().includes(label);
const connected = (provider) => new RegExp(`^${nameOf(provider)}, Connected`);
const isYes = (label) => /^Yes, .* is my area for /.test(label);
const yesOf = (ui) => ui.labels().find(isYes);
/** The same phone later, with the app closed in between. */
async function restart(t, ui, own = area) {
  await ui.quit();
  const { scope } = saved(ui);
  ui.saved.set(PLACE, JSON.stringify({ scope, ...own }));
  return launch(t, false, undefined, undefined, { kept: ui.saved });
}
const price = (provider) => ({
  productUrl: {
    zepto:
      "https://www.zepto.com/pn/milk/pvid/00000000-0000-4000-8000-000000000001",
    "flipkart-minutes":
      "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
    blinkit: "https://blinkit.com/prn/milk/prid/1",
    jiomart: "https://www.jiomart.com/product/sample-milk-abc123-999",
    bigbasket: "https://www.bigbasket.com/pd/123456/sample-milk",
    "amazon-now": "https://www.amazon.in/dp/SAMPLE1234",
  }[provider],
  productId: {
    zepto: "00000000-0000-4000-8000-000000000001",
    "flipkart-minutes": "SAMPLE1234567890",
    blinkit: "1",
    jiomart: "999",
    bigbasket: "123456",
    "amazon-now": "SAMPLE1234",
  }[provider],
  ...(provider === "jiomart" && { quickService: true }),
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
});

for (const provider of HANDS) {
  for (const [what, place, compare] of [
    ["our place", HERE, false],
    ["another PIN", OTHER_PIN, true],
    ["another area", OTHER_AREA, true],
  ])
    for (const over of ["", dimmed])
      test(`${provider}: the user picks ${what}${over && " under a sheet"}, taps Done, is asked with the store's words, and the yes connects`, async (t) => {
        const made = page(provider, null, { over });
        const ui = await open(t, provider, made);
        assert.ok(!yesOf(ui), "nothing is asked before Done");
        made.show(place);
        await done(ui, provider, made);
        assert.ok(!webOf(ui, provider), "its page is closed");
        assert.match(ui.text(), /Is this your area\?/);
        const asked = yesOf(ui);
        assert.ok(asked?.includes(spot(place)), asked);
        if (compare) {
          assert.match(ui.text(), /Compare both/);
          assert.match(ui.text(), /Yours: DLF Phase 1, PIN 122002/);
          const pin = provider === "amazon-now" ? /\d{6}/ : /122018|110005/;
          assert.match(asked, pin);
        }
        // Until the yes nothing counts as our place.
        assert.ok(saved(ui).unshown.includes(provider));
        assert.equal(saved(ui).byYou?.[provider], undefined);
        await ui.press(asked);
        await ui.tick(0);
        ui.label(connected(provider));
        assert.equal(saved(ui).byYou[provider].held, false);
        assert.ok(!(saved(ui).elsewhere ?? []).includes(provider));
        if (what === "another PIN")
          assert.match(ui.text(), /Set by you, PIN 122018/);
        assert.deepEqual([made.presses, made.typed], [[], []]);
      });

  test(`${provider}: a page that shows no place keeps the user there with the way on, and Done works again`, async (t) => {
    const made = page(provider, null);
    const ui = await open(t, provider, made);
    await done(ui, provider, made);
    assert.ok(webOf(ui, provider), "its page stays open");
    assert.ok(!yesOf(ui));
    made.show(HERE);
    await done(ui, provider, made);
    assert.ok(yesOf(ui), ui.text());
  });

  test(`${provider}: hidden set-ups, a second try and a restart press nothing on its page`, async (t) => {
    for (const place of [OTHER_AREA, HERE, null]) {
      const made = page(provider, place, { over: place ? PICKER : "" });
      const ui = await launch(t, false, ["jiomart", provider], undefined, {
        area,
      });
      await openStores(ui);
      await ui.press("Sync location to all stores");
      for (let round = 0; round < 2; round++) {
        await turnOf(ui, provider);
        await answer(ui, provider, made);
        // Each of the others runs out of time.
        for (let i = 0; i < 20 && ui.webs().length; i++) await ui.tick(30_000);
        const again = `Retry ${nameOf(provider)}`;
        if (has(ui, again)) await ui.press(again);
        else if (has(ui, "Sync location to all stores"))
          await ui.press("Sync location to all stores");
        else break;
      }
      const before = made.reads();
      assert.ok(before, "the set-up has read its page");
      const again = await restart(t, ui);
      await again.search();
      for (let i = 0; i < 6; i++) {
        const web = webOf(again, provider);
        if (web && !web.source.uri.includes("?"))
          await answer(again, provider, made);
        await again.tick(1000);
      }
      // Amazon Now's place is read again with its search only.
      if (BY_HAND.includes(provider)) assert.ok(made.reads() > before);
      assert.deepEqual([made.presses, made.typed], [[], []], `${place}`);
      await again.quit();
      t.mock.timers.reset();
    }
  });
}

/** Set by the user at this store, with a yes to this header. */
async function set(t, provider, place, own) {
  const made = page(provider, place);
  const ui = await open(t, provider, made, own);
  await done(ui, provider, made);
  await ui.press(yesOf(ui));
  await ui.tick(0);
  return { ui, made };
}
/** After a restart and a search: the hidden look at the place. */
async function readAgain(t, ui, provider, made, own) {
  const again = await restart(t, ui, own);
  await again.search();
  await again.capture(provider, [price(provider)]);
  await again.tick(1000);
  await answer(again, provider, made);
  await again.tick(1000);
  return again;
}
for (const provider of ["zepto", "blinkit"]) {
  for (const place of [HERE, OTHER_PIN, OTHER_AREA])
    test(`${provider}: the yes to "${place}" stands after a restart, and its prices count`, async (t) => {
      const { ui, made } = await set(t, provider, place);
      const again = await readAgain(t, ui, provider, made);
      assert.equal(saved(again).byYou[provider].held, false);
      assert.equal(again.hasPriceTile(), true);
      assert.deepEqual(made.presses, []);
      await openStores(again);
      assert.ok(!yesOf(again), "not asked twice");
    });
  test(`${provider}: the yes ends when the store's header names another place, and the user is asked again`, async (t) => {
    const { ui, made } = await set(t, provider, OTHER_PIN);
    made.show(OTHER_AREA);
    const again = await readAgain(t, ui, provider, made);
    assert.equal(saved(again).byYou, undefined);
    assert.equal(again.hasPriceTile(), false);
    await openStores(again);
    assert.match(again.text(), /Compare both/);
    assert.ok(yesOf(again).includes("New Delhi"));
    assert.deepEqual(made.presses, []);
  });
  test(`${provider}: its price page is told the other PIN the user said yes to, and none without such a yes`, async (t) => {
    for (const [place, told] of [
      [OTHER_PIN, "122018"],
      [HERE, undefined],
    ]) {
      const { ui } = await set(t, provider, place);
      if (has(ui, "Close store list")) await ui.press("Close store list");
      await ui.search();
      const web = webOf(ui, provider);
      assert.ok(web?.source.uri.includes("?"), "its search is open");
      await ui.load(web);
      const script = `${web.injectedJavaScript ?? ""}${ui.script(web.source.uri)}`;
      assert.equal(/"yes":"(\d{6})"/.exec(script)?.[1], told);
      await ui.quit();
      t.mock.timers.reset();
    }
  });
  test(`${provider}: the yes ends when the user changes the place in thriftto`, async (t) => {
    const { ui } = await set(t, provider, HERE);
    await ui.press(/^Edit default delivery location/);
    await ui.press("Enter address manually");
    await ui.change("Area or locality", "Sushant Lok");
    await ui.press("Sync to stores");
    await ui.tick(0);
    assert.equal(saved(ui).byYou, undefined);
  });
}

/** The first search after a restart. As the real script does, its page raises the alarm at another PIN it wasn't told of. */
async function searchPage(ui, provider, place) {
  const web = webOf(ui, provider);
  const loaded = await ui.load(web);
  const script = /const context=/.test(web.injectedJavaScript)
    ? web.injectedJavaScript
    : loaded;
  const context = JSON.parse(/const context=(.*?);/.exec(script)[1]);
  const data = JSON.stringify({
    type: "thriftto-capture",
    page: "ok",
    candidates: [price(provider)],
  });
  const away = place !== HERE && !/"yes":"\d{6}"/.test(script);
  await ui.send(
    web,
    JSON.stringify({
      ...context,
      data: away ? ELSEWHERE + unpriced(data) : data,
    }),
  );
  await ui.tick(1000);
}
for (const provider of HANDS) {
  for (const place of [HERE, OTHER_PIN, OTHER_AREA])
    test(`${provider}: the first search after a restart takes no yes to "${place}" away`, async (t) => {
      const { ui, made } = await set(t, provider, place);
      const again = await restart(t, ui);
      await again.search();
      await searchPage(again, provider, place);
      await answer(again, provider, made);
      await again.tick(1000);
      assert.equal(saved(again).byYou?.[provider]?.held, false);
      assert.ok(!(saved(again).elsewhere ?? []).includes(provider));
    });
  for (const how of ["no header", "no answer", "a robot check", "a refusal"])
    test(`${provider}: after ${how} the yes waits, and counts again at the next start`, async (t) => {
      const { ui, made } = await set(t, provider, HERE);
      const again = await restart(t, ui);
      await again.search();
      await searchPage(again, provider, HERE);
      if (how === "no answer")
        for (let i = 0; i < 12; i++) await again.tick(20_000);
      else if (how === "a refusal") {
        const { onHttpError, source } = webOf(again, provider);
        await again.tick(0);
        onHttpError({ nativeEvent: { url: source.uri, statusCode: 403 } });
      } else
        await answer(
          again,
          provider,
          page(provider, how === "no header" ? null : HERE, {
            over: how === "no header" ? "" : robot,
          }),
        );
      await again.tick(1000);
      // Nothing counts meanwhile.
      assert.equal(saved(again).byYou?.[provider]?.held, true);
      const third = await restart(t, again);
      await third.search();
      await searchPage(third, provider, HERE);
      await answer(third, provider, made);
      await third.tick(1000);
      assert.equal(saved(third).byYou?.[provider]?.held, false);
    });
}

for (const provider of HANDS)
  test(`${provider}: a yes the look couldn't check counts for no other area with our PIN, and Done on its page settles it`, async (t) => {
    for (const [now, same] of [
      [HERE, true],
      // Now's header has the city and the PIN and no more, so there the two look the same.
      ...(provider === "amazon-now"
        ? []
        : [["Sample Heights, Sector 45, Gurugram, Haryana 122002", false]]),
    ]) {
      const { ui, made } = await set(t, provider, HERE);
      const again = await restart(t, ui);
      await again.search();
      // Our PIN stands in both, so its search page raises no alarm.
      await searchPage(again, provider, HERE);
      await answer(again, provider, page(provider, null));
      await again.tick(1000);
      await openStores(again);
      assert.ok(again.list().unshown.includes(provider), "nothing counts");
      made.show(now);
      await again.press(`Open ${nameOf(provider)} to check its place`);
      await answer(again, provider, made);
      await done(again, provider, made);
      await again.tick(0);
      assert.equal(again.list().unshown.includes(provider), !same);
      assert.equal(!!yesOf(again), !same);
      await again.quit();
      t.mock.timers.reset();
    }
  });

for (const provider of HANDS)
  test(`${provider}: after a robot check the user solves, the yes comes back with the next readable look, without a question`, async (t) => {
    const { ui, made } = await set(t, provider, HERE);
    const again = await restart(t, ui);
    await again.search();
    await searchPage(again, provider, HERE);
    await answer(again, provider, page(provider, HERE, { over: robot }));
    await again.tick(1000);
    assert.equal(saved(again).byYou[provider].held, true);
    await openStores(again);
    await again.press(new RegExp(`^${nameOf(provider)}, `));
    await answer(again, provider, page(provider, HERE, { over: robot }));
    // Solved there.
    await again.press(`Retry ${nameOf(provider)} sign-in check`);
    await answer(again, provider, made);
    await done(again, provider, made);
    assert.ok(!yesOf(again), again.text());
    assert.equal(saved(again).byYou[provider].held, false);
  });

const ROADS = [
  "Old Delhi Road, Gurugram, Haryana",
  "Gurgaon - Faridabad Road, Gurugram, Haryana",
  "Karol Bagh, New Delhi",
];
for (const provider of ["zepto", "blinkit"])
  for (const place of ROADS)
    for (const own of [area, { ...area, locality: "DLF Phase 1, Gurugram" }])
      test(`${provider}: after Done "${place}" is asked about, set to ${own.locality}, and the yes connects`, async (t) => {
        const { ui } = await set(t, provider, place, own);
        ui.label(connected(provider));
        assert.equal(saved(ui).byYou[provider].held, false);
      });

test("a yes to a road called after a city is no yes to that city on a price page", async (t) => {
  const { ui } = await set(t, "zepto", ROADS[0]);
  assert.equal(saved(ui).byYou.zepto.shown, undefined);
});

for (const provider of HANDS)
  test(`${provider}: a header too long to be handed over proves nothing by its PIN`, () => {
    const long = `${"Sample Greens ".repeat(30)}Gurugram, Haryana 122002`;
    const made = page(
      provider,
      "x",
      provider === "amazon-now"
        ? {
            head: () =>
              `${account("Hello, Zorblax")}<div id="glow-ingress-block" box="0 24 400 32">Deliver to ${long}</div>`,
          }
        : { head: () => heads[provider](long) },
    );
    for (const target of [{}, { done: false, asks: false, waits: true }]) {
      const { state, place } = look(provider, made, target);
      assert.notEqual(state, "synced");
      assert.equal(place, undefined);
    }
  });

for (const provider of HANDS)
  test(`${provider}: a store that the last version took as proven by its PIN is asked about once after the update`, async (t) => {
    const { ui, made } = await set(t, provider, HERE);
    const { byYou: _, ...list } = saved(ui);
    ui.saved.set(
      ACCESS,
      JSON.stringify({ ...list, unshown: [], placeRule: 2 }),
    );
    const { scope } = list;
    await ui.quit();
    ui.saved.set(PLACE, JSON.stringify({ scope, ...area }));
    const again = await launch(t, false, undefined, undefined, {
      kept: ui.saved,
    });
    await again.search();
    await searchPage(again, provider, HERE);
    // Amazon Now is read once more by itself, after the others.
    for (let i = 0; i < 8; i++) {
      if (webOf(again, provider)) await answer(again, provider, made);
      await again.tick(30_000);
    }
    await openStores(again);
    assert.ok(again.list().unshown.includes(provider));
    // Now's header names the city, so both places stand there at once.
    if (!yesOf(again)) await again.press(`Check ${nameOf(provider)}’s place`);
    await again.press(yesOf(again));
    await again.tick(0);
    assert.equal(saved(again).byYou[provider].held, false);
    // Only once.
    const third = await restart(t, again);
    await third.search();
    await searchPage(third, provider, HERE);
    await answer(third, provider, made);
    await third.tick(1000);
    assert.equal(saved(third).byYou[provider].held, false);
  });

for (const provider of HANDS)
  for (const how of ["a robot check", "a refusal", "no answer"])
    test(`${provider}: the yes isn't lost by ${how}: the next start asks nothing and its price counts`, async (t) => {
      const { ui, made } = await set(t, provider, HERE);
      const again = await restart(t, ui);
      await again.search();
      await searchPage(again, provider, HERE);
      if (how === "a robot check")
        await answer(again, provider, page(provider, HERE, { over: robot }));
      else if (how === "a refusal") {
        const { onHttpError, source } = webOf(again, provider);
        onHttpError({ nativeEvent: { url: source.uri, statusCode: 403 } });
      } else for (let i = 0; i < 12; i++) await again.tick(20_000);
      await again.tick(1000);
      const third = await restart(t, again);
      await third.search();
      await searchPage(third, provider, HERE);
      await answer(third, provider, made);
      await third.tick(1000);
      assert.equal(saved(third).byYou?.[provider]?.held, false);
    });

for (const provider of ["zepto", "blinkit"])
  test(`${provider}: until the yes the search says "Check your area" like the store list, never "Connected"`, async (t) => {
    const made = page(provider, null);
    // Set up while an answer is on the screen, so this store has none there.
    const other = provider === "zepto" ? "blinkit" : "zepto";
    const ui = await launch(t, false, [other], undefined, { area });
    await ui.search();
    await ui.capture(other, [price(other)]);
    await openStores(ui);
    await ui.press(new RegExp(`^${nameOf(provider)}, Set location`));
    await answer(ui, provider, made);
    made.show(HERE);
    await done(ui, provider, made);
    const said = () =>
      ui.labels().filter((l) => l.startsWith(nameOf(provider)));
    ui.label(new RegExp(`^${nameOf(provider)}, Check your area`));
    await ui.press("Close store list");
    assert.ok(
      said().some((l) => l.startsWith(`${nameOf(provider)}: Check your area.`)),
      `${ui.labels()}`,
    );
    assert.ok(!said().some((l) => /: Connected/.test(l)));
  });

for (const provider of ["zepto", "blinkit"])
  for (const how of ["no header", "a robot check", "no answer"])
    test(`${provider}: a yes to a header without a PIN doesn't count after ${how}, as the area may have changed since`, async (t) => {
      const { ui, made } = await set(t, provider, NO_PIN);
      made.show("Sample Heights, Sector 45, Gurugram, Haryana, India");
      const again = await restart(t, ui);
      await again.search();
      // A header without a PIN raises no alarm on the search page.
      await searchPage(again, provider, HERE);
      if (how === "no answer")
        for (let i = 0; i < 12; i++) await again.tick(20_000);
      else
        await answer(
          again,
          provider,
          page(provider, how === "no header" ? null : NO_PIN, {
            over: how === "no header" ? "" : robot,
          }),
        );
      await again.tick(1000);
      await openStores(again);
      assert.ok(again.list().unshown.includes(provider), "nothing counts");
      assert.ok(
        !again.labels().some((label) => /You confirmed this area/.test(label)),
      );
    });

/** The search page has no prices, but one of these. */
for (const provider of HANDS)
  for (const how of ["captcha", "blocked"])
    test(`${provider}: a search that ends in "${how}" doesn't lose the yes: Done on its page asks nothing`, async (t) => {
      const { ui, made } = await set(t, provider, HERE);
      const again = await restart(t, ui);
      await again.search();
      const web = webOf(again, provider);
      const loaded = await again.load(web);
      const script = /const context=/.test(web.injectedJavaScript)
        ? web.injectedJavaScript
        : loaded;
      await again.send(
        web,
        JSON.stringify({
          ...JSON.parse(/const context=(.*?);/.exec(script)[1]),
          data: JSON.stringify({
            type: "thriftto-capture",
            page: how,
            candidates: [],
          }),
        }),
      );
      for (let i = 0; i < 12; i++) await again.tick(20_000);
      await openStores(again);
      await again.press(new RegExp(`^${nameOf(provider)}, `));
      await answer(again, provider, made);
      await done(again, provider, made);
      // Once for the check: its page then opens anew for the place, and shows the header of the yes.
      await again.load(webOf(again, provider));
      await tell(again, provider, made);
      assert.ok(!has(again, `Done with ${nameOf(provider)}`));
      assert.ok(!yesOf(again), "asked again");
      assert.equal(saved(again).byYou?.[provider]?.held, false);
    });

for (const provider of HANDS)
  test(`${provider}: a robot check on the page the user opened doesn't lose the yes: no second question`, async (t) => {
    const { ui, made } = await set(t, provider, HERE);
    await ui.press(connected(provider));
    await answer(ui, provider, page(provider, HERE, { over: robot }));
    await ui.press(`Retry ${nameOf(provider)} sign-in check`);
    await answer(ui, provider, made);
    await done(ui, provider, made);
    assert.ok(!yesOf(ui), "asked again");
    assert.equal(saved(ui).byYou?.[provider]?.held, false);
  });

/*
 * Flipkart Minutes: its map's "Confirm" may prove the place. Where that wasn't seen, the user is asked after Done, too.
 * Its header is often nothing but boxes, the time over the place.
 */
const MINUTES = "flipkart-minutes";
const OURS = "Tower 7, Sample Greens, Gurugram, Haryana, India";
const boxes = (place, time = "10 mins") =>
  `<div id="bar" box="0 0 400 56"><div box="10 4 200 20">${time}</div><div box="10 28 200 20">${place}</div></div>`;
heads[MINUTES] = (place) => boxes(place);
const goodsAt = (text) =>
  `<div box="0 80 400 60" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)"><div box="20 100 300 20">${text}</div></div>`;

for (const place of [OURS, OTHER_PIN, OTHER_AREA])
  for (const over of ["", bar])
    test(`Minutes: "${place}" ${over && "with a bar below "}is asked about after Done, and only the yes connects`, async (t) => {
      const made = page(MINUTES, null, { over });
      const ui = await open(t, MINUTES, made);
      made.show(place);
      const before = made.presses.length;
      await done(ui, MINUTES, made);
      assert.ok(!webOf(ui, MINUTES), "its page is closed");
      const asked = yesOf(ui);
      assert.ok(asked?.includes(spot(place)), ui.text());
      assert.ok(saved(ui).unshown.includes(MINUTES), "nothing counts yet");
      assert.equal(saved(ui).byYou?.[MINUTES], undefined);
      await ui.press(asked);
      await ui.tick(0);
      assert.equal(saved(ui).byYou[MINUTES].held, false);
      assert.equal(made.presses.length, before, "nothing pressed after Done");
    });
test("Minutes: Done with a header that can't be read closes the page, and the store list says so each time", async (t) => {
  const made = page(MINUTES, null);
  const ui = await open(t, MINUTES, made);
  for (let i = 0; i < 2; i++) {
    await ui.press("Done with Flipkart Minutes");
    await tell(ui, MINUTES, made);
    await ui.tick(1000);
    assert.ok(!webOf(ui, MINUTES), "its page is closed");
    assert.ok(!yesOf(ui));
    assert.match(
      ui.text(),
      /We can’t read Flipkart Minutes’s place \| Its prices don’t count\. Open it and choose your area, or go on without it\./,
    );
    assert.ok(ui.list().unshown.includes(MINUTES), "nothing counts");
    await ui.press("Open Flipkart Minutes to check its place");
    await answer(ui, MINUTES, made);
  }
  made.show(OURS);
  await done(ui, MINUTES, made);
  assert.ok(yesOf(ui), "asked once it can be read");
});

/** What stands on Minutes' pages and is no header. */
const SAVED_ROW =
  '<div box="0 60 400 640" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)"><div box="10 100 380 40">Select delivery address</div><div box="10 160 380 20">Saved addresses</div><div box="10 190 380 50"><div box="10 190 380 20">Home</div><div box="10 212 380 20">9 Quibble Street, Sushant Lok, Gurugram, Haryana, India</div></div></div>';
for (const [what, body] of Object.entries({
  "only the delivery time": boxes(""),
  "two delivery times": boxes("Delivery in 10 mins, 20 mins"),
  "an empty header and a product": boxes("") + goodsAt("Amul Milk, Bread"),
  "an empty header and a hint with an area":
    boxes("") + goodsAt("Deliver to Karol Bagh, New Delhi, Delhi"),
  "a product right under the time": boxes("Amul Milk, Brown Bread"),
  "an offer right under the time": boxes("Milk, Bread 20% off"),
  "a price right under the time": boxes("Milk, Bread ₹40"),
  "an offer in words": boxes("Free delivery, today only"),
  "a saved address alone": SAVED_ROW,
  "a saved address over the page": boxes(OURS) + SAVED_ROW,
  "a saved address under an empty header": boxes("") + SAVED_ROW,
  "a refusal right under the time": boxes(
    "Sorry, we don't deliver here, Gurugram",
  ),
  "a refusal below a readable header":
    boxes(OURS) + goodsAt("We don’t deliver to this location yet"),
  "a refusal in other words":
    boxes(OURS) + goodsAt("This location is not serviceable"),
  "no header at all": goodsAt("Milk"),
}))
  test(`Minutes: ${what} is never taken for the user's area, and no yes is offered`, async (t) => {
    const made = page(MINUTES, "", { head: () => body });
    for (const target of [
      {},
      { waits: true },
      { done: false, asks: false, waits: true },
    ]) {
      const { state, place } = look(MINUTES, made, target);
      assert.equal(place, undefined, JSON.stringify(target));
      assert.doesNotMatch(state, /synced|mapped/);
    }
    assert.deepEqual(made.presses, []);
    // The same through the app.
    const ui = await open(t, MINUTES, page(MINUTES, null));
    await ui.press("Done with Flipkart Minutes");
    await tell(ui, MINUTES, made);
    await ui.tick(1000);
    assert.ok(!yesOf(ui), yesOf(ui));
    assert.equal(saved(ui).byYou, undefined);
  });
test("Minutes: a plain header by itself never connects: unless it names our area and PIN it is only asked about", () => {
  for (const place of [OURS, OTHER_PIN, OTHER_AREA])
    for (const target of [{}, { waits: true }, { done: false, waits: true }])
      assert.equal(
        look(MINUTES, page(MINUTES, place), target).state,
        "unknown",
      );
});
test("Minutes: the map page and a window over the store's page lead to no question", () => {
  const map = "https://www.flipkart.com/address-map/changeShippingAddress/add";
  const said = page(MINUTES, OURS).run(locationScript, map, {
    target: {
      provider: MINUTES,
      ...area,
      url: map,
      token: "t",
      check: true,
      done: true,
      asks: true,
    },
  });
  assert.deepEqual(said, ["thriftto-location:t:manual"]);
  const { state, place } = look(MINUTES, page(MINUTES, OURS, { over: dimmed }));
  assert.deepEqual([state, place], ["covered", undefined]);
});

/** Minutes' window as a signed-in user has it: its search field, a suggestion in our area, a saved address there. */
const WINDOW = `<div box="0 0 400 800" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)"><div box="10 20 380 20">Select delivery address</div><input id="field" type="text" placeholder="Search by area, street name, pin code" box="10 60 380 40"><div id="row" box="10 150 380 46"><div box="10 150 380 20">DLF Phase 1</div><div box="10 174 380 20">Gurugram, Haryana, India</div></div><div box="10 420 380 20">Saved addresses</div><div id="own" box="10 450 380 50"><div box="10 450 380 20">Home</div><div box="10 472 380 20">9 Quibble Street, DLF Phase 1, Gurugram 122002</div></div></div>`;
test("Minutes: thriftto types and presses nothing in its window, and asks for the area or a saved address in few words", async (t) => {
  const own = { ...area, locality: "DLF Phase 1, Gurugram" };
  const made = page(MINUTES, null, { over: WINDOW });
  const ui = await open(t, MINUTES, made, own);
  assert.deepEqual([made.presses, made.typed], [[], []]);
  assert.ok(
    ui
      .text()
      .includes(
        "Set your area or pick a saved address on Flipkart Minutes, then tap Done",
      ),
    ui.text(),
  );
  await ui.quit();
  t.mock.timers.reset();
  // The same in a hidden set-up.
  const hidden = await launch(t, false, ["jiomart", MINUTES], undefined, {
    area: own,
  });
  await openStores(hidden);
  await hidden.press("Sync location to all stores");
  await turnOf(hidden, MINUTES);
  const before = made.reads();
  await answer(hidden, MINUTES, made);
  assert.ok(made.reads() > before, "the set-up has read its page");
  assert.deepEqual([made.presses, made.typed], [[], []]);
});
/** The header as a picture of the real page shows it (22 Dec): tabs on top, then the place with the time beside it. */
const tabbed = (place, below = "") =>
  `<div box="0 0 400 180" style="z-index:1"><div box="0 6 400 50">${["Flipkart", "Minutes", "Travel", "Value 365"].map((tab, i) => `<div box="${16 + i * 95} 40 84 14">${tab}</div>`).join("")}</div><div box="16 70 370 42"><div box="16 80 280 22"><svg box="18 84 12 14"></svg><div box="38 82 250 18">${place}</div></div><div box="320 70 66 42"><span box="333 78 14 24">6</span><span box="352 82 24 16"> min</span></div></div>${below}</div>`;
test("Minutes: a place with the time beside it and tabs above is asked about after Done, and only so", async (t) => {
  for (const place of [OURS, OTHER_PIN, OTHER_AREA]) {
    const made = page(MINUTES, place, { head: tabbed });
    const { state, place: shown } = look(MINUTES, made);
    assert.equal(state, "unknown", place);
    assert.ok(shown?.includes(spot(place)), shown);
    assert.deepEqual(made.presses, []);
  }
  // A line further down isn't beside the time, and the place itself is still missing.
  const hint = `<div box="16 125 370 18">${OTHER_AREA}</div>`;
  const made = page(MINUTES, "", { head: () => tabbed("", hint) });
  assert.equal(look(MINUTES, made).place, undefined);
  const real = page(MINUTES, null, { head: tabbed });
  const ui = await open(t, MINUTES, real);
  real.show(OURS);
  await done(ui, MINUTES, real);
  await ui.press(yesOf(ui));
  await ui.tick(0);
  assert.equal(saved(ui).byYou[MINUTES].held, false);
});
test("Minutes: its closed hours are still told where only the user sets the place", () => {
  const night = `<div box="0 100 400 100"><p box="10 110 380 20">Closed for the day! We'll be back at 6 AM</p></div>`;
  const made = page(MINUTES, "", { head: () => night });
  for (const target of [{}, { check: false, done: false, asks: false }])
    assert.equal(look(MINUTES, made, target).state, "closed:6 AM");
});

for (const place of [OURS, OTHER_PIN, OTHER_AREA]) {
  test(`Minutes: the yes to "${place}" stands after a restart, and its prices count`, async (t) => {
    const { ui, made } = await set(t, MINUTES, place);
    const again = await restart(t, ui);
    await again.search();
    await searchPage(again, MINUTES, place === OURS ? HERE : place);
    await answer(again, MINUTES, made);
    await again.tick(1000);
    assert.equal(saved(again).byYou[MINUTES].held, false);
    assert.equal(again.hasPriceTile(), true);
    await openStores(again);
    assert.ok(!yesOf(again), "not asked twice");
  });
}
for (const how of [
  "no header",
  "no answer",
  "a robot check",
  "a refusal",
  "we don't deliver",
])
  test(`Minutes: after ${how} the yes waits and nothing counts, until the same header is read`, async (t) => {
    const { ui, made } = await set(t, MINUTES, OURS);
    const again = await restart(t, ui);
    await again.search();
    await searchPage(again, MINUTES, HERE);
    if (how === "no answer")
      for (let i = 0; i < 12; i++) await again.tick(20_000);
    else if (how === "a refusal") {
      const { onHttpError, source } = webOf(again, MINUTES);
      await again.tick(0);
      onHttpError({ nativeEvent: { url: source.uri, statusCode: 403 } });
    } else
      await answer(
        again,
        MINUTES,
        page(MINUTES, how === "no header" ? null : OURS, {
          over: {
            "a robot check": robot,
            "we don't deliver": goodsAt("We don't deliver here yet"),
          }[how],
        }),
      );
    await again.tick(1000);
    assert.equal(saved(again).byYou?.[MINUTES]?.held, true);
    await openStores(again);
    assert.ok(again.list().unshown.includes(MINUTES), "nothing counts");
    const third = await restart(t, again);
    await third.search();
    await searchPage(third, MINUTES, HERE);
    await answer(third, MINUTES, made);
    await third.tick(1000);
    assert.equal(saved(third).byYou?.[MINUTES]?.held, false);
    assert.equal(third.hasPriceTile(), true);
  });
test("Minutes: the yes ends when its header names another place", async (t) => {
  const { ui, made } = await set(t, MINUTES, OURS);
  made.show(OTHER_AREA);
  const again = await restart(t, ui);
  await again.search();
  await searchPage(again, MINUTES, HERE);
  await answer(again, MINUTES, made);
  await again.tick(1000);
  assert.equal(saved(again).byYou, undefined);
  assert.equal(again.hasPriceTile(), false);
});
test("Minutes: results that show another address after the yes give no price, and the user is asked again", async (t) => {
  const { ui, made } = await set(t, MINUTES, OURS);
  if (has(ui, "Close store list")) await ui.press("Close store list");
  await ui.search();
  // The page's own reader raises this alarm: search-place.test.ts.
  await searchPage(ui, MINUTES, OTHER_PIN);
  assert.equal(ui.hasPriceTile(), false);
  assert.equal(saved(ui).byYou, undefined, "the yes was to another place");
  assert.ok(saved(ui).elsewhere.includes(MINUTES));
  made.show(OTHER_PIN);
  await openStores(ui);
  await ui.press(new RegExp(`^${nameOf(MINUTES)}, `));
  await answer(ui, MINUTES, made);
  await done(ui, MINUTES, made);
  assert.ok(yesOf(ui), ui.text());
  assert.equal(ui.hasPriceTile(), false);
});
test("Minutes: connected by the last version, it is asked about once after the update, and its price is marked as not confirmed before", async (t) => {
  const { ui, made } = await set(t, MINUTES, OURS);
  const { byYou: _, ...list } = saved(ui);
  ui.saved.set(ACCESS, JSON.stringify({ ...list, unshown: [], placeRule: 3 }));
  await ui.quit();
  ui.saved.set(PLACE, JSON.stringify({ scope: list.scope, ...area }));
  const again = await launch(t, false, undefined, undefined, {
    kept: ui.saved,
  });
  await again.search();
  await searchPage(again, MINUTES, HERE);
  await answer(again, MINUTES, made);
  await again.tick(1000);
  // As at every store, the price is there but marked, and never the lowest.
  again.label(/^Flipkart Minutes: 1 found\. Location not confirmed/);
  await openStores(again);
  again.label(/^Flipkart Minutes, Check your area/);
  if (!yesOf(again)) await again.press("Check Flipkart Minutes’s place");
  await again.press(yesOf(again));
  await again.tick(0);
  assert.equal(saved(again).byYou[MINUTES].held, false);
  const third = await restart(t, again);
  await third.search();
  await searchPage(third, MINUTES, HERE);
  await answer(third, MINUTES, made);
  await third.tick(1000);
  assert.equal(saved(third).byYou[MINUTES].held, false, "only once");
});
test("Minutes: the yes ends when the user changes the area in thriftto", async (t) => {
  const { ui } = await set(t, MINUTES, OURS);
  await ui.press(/^Edit default delivery location/);
  await ui.press("Enter address manually");
  await ui.change("Area or locality", "Sushant Lok");
  await ui.press("Sync to stores");
  await ui.tick(0);
  assert.equal(saved(ui).byYou, undefined);
});

for (const provider of HANDS)
  test(`${provider}: an area that can't be read says why, what to do and the way out, and closing keeps the other stores' prices`, async (t) => {
    const made = page(provider, null);
    const ui = await launch(t, false, ["jiomart"], undefined, { area });
    await ui.search();
    await ui.capture("jiomart", [price("jiomart")]);
    assert.equal(ui.hasPriceTile(), true);
    await openStores(ui);
    await ui.press(new RegExp(`^${nameOf(provider)}, Set location`));
    await answer(ui, provider, made);
    for (let i = 0; i < 2; i++) await done(ui, provider, made);
    const name = nameOf(provider);
    assert.ok(
      ui
        .text()
        .includes(
          `We can’t read ${name}’s area, so its prices don’t count. Choose your area here and tap Done, or close this page and go on without ${name}.`,
        ),
      ui.text(),
    );
    await ui.press(`Close ${name}`);
    assert.ok(!webOf(ui, provider), "its page is closed");
    if (has(ui, "Close store list")) await ui.press("Close store list");
    assert.equal(ui.hasPriceTile(), true, "JioMart's price is still there");
  });

for (const provider of ["zepto", "blinkit", "jiomart", "bigbasket"])
  test(`${provider}: where the area can't be read, thriftto still offers the store's sign-in`, async (t) => {
    const made = page(provider, null);
    const ui = await launch(t, false, ["instamart"], undefined, { area });
    await openStores(ui);
    await ui.press(new RegExp(`^${nameOf(provider)}, Set location`));
    await answer(ui, provider, made);
    for (let i = 0; i < 2; i++) await done(ui, provider, made);
    assert.ok(ui.text().includes(`We can’t read ${nameOf(provider)}’s area`));
    const offer = `Sign in on ${nameOf(provider)} for saved addresses and faster checkout`;
    assert.ok(!ui.label(offer).disabled);
    await ui.press(offer);
    assert.match(ui.text(), /Sign in on .*’s page, then set your delivery/);
  });

test("flipkart-minutes: where the area can't be read, the store list offers the sign-in and the way back", async (t) => {
  const provider = "flipkart-minutes";
  const made = page(provider, null);
  const ui = await launch(t, false, ["instamart"], undefined, { area });
  await openStores(ui);
  await ui.press(/^Flipkart Minutes, Set location/);
  await answer(ui, provider, made);
  await done(ui, provider, made);
  assert.match(ui.text(), /We can’t read Flipkart Minutes’s place/);
  assert.ok(has(ui, "Open Flipkart Minutes to check its place"));
  await ui.press("Check sign-in on Flipkart Minutes");
  assert.ok(webOf(ui, provider), "Flipkart's own page is open");
});
