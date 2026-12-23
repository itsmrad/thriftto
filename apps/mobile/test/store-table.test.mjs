import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act } from "react-test-renderer";
import { cartScript, locationScript } from "../capture.bundle.ts";
import { PROVIDERS, STORES } from "../capture.ts";
import { CHECKOUT_PAGES, openCartDrawer } from "../cart.ts";
import { launch } from "./journey.mjs";
import { area, box, NEW, openStores, storePage } from "./store-pages.mjs";

/**
 * Seven stores by their steps, on made-up pages. A cell is either run here, or names the test that covers it
 * already; a named test that is gone turns the cell red. Every step is also the guest's way.
 */
const columns = [
  "1 place",
  "2 change",
  "3 search",
  "4 basket",
  "5 pay page: stop",
  "6 restart: place kept",
  "6 restart: place lost",
  "signed in: saved addresses",
  "slow log-in window",
  "empty new window",
  "refusal: no second load",
];

/** `is("file", "words of the test", …)`: the cell is covered there. */
const is = (file, ...words) => ({ file, words });
const replay = (store) =>
  is("replay.mjs", `store: "${store}"`, "await replay(page, store)");
const changed = is(
  "put-back.test.mjs",
  `"Sync to stores" replaces another place in the store's header and confirms the new one`,
);
const refusal = is(
  "journeys.test.mjs",
  "a 429 in the place step is not followed by a price check",
  `a price page read as "\${page}" is not tried again`,
);

const covered = {
  blinkit: { "1 place": replay("blinkit"), "2 change": changed },
  zepto: { "1 place": replay("zepto"), "2 change": changed },
  instamart: {
    "1 place": replay("instamart"),
    // Sharing the location is the user's tap.
    "2 change": is(
      "put-back.test.mjs",
      "instamart: sharing the location is left to the user, and the old place stays till then",
    ),
  },
  bigbasket: { "1 place": replay("bigbasket"), "2 change": changed },
  jiomart: {
    "1 place": replay("jiomart"),
    "2 change": changed,
    // JioMart's place is set again after every restart, kept or not.
    "6 restart: place lost": is(
      "setup-restart.test.mjs",
      "restart: JioMart's first page sets its place, and only then is it searched; the others don't wait",
    ),
  },
  "amazon-now": {
    "1 place": is(
      "location-sync.test.ts",
      "amazon.in is touched only for a guest, and only after its account control says so",
    ),
    "2 change": is(
      "location-sync.test.ts",
      "amazon.in's PIN link and Apply are pressed only while they say so themselves",
    ),
    "signed in: saved addresses": is(
      "location-sync.test.ts",
      "nothing is chosen for a guest, and no saved address for anyone",
    ),
  },
  "flipkart-minutes": {
    "1 place": is(
      "minutes-place.test.mjs",
      "Minutes: the place is typed and the one new suggestion is pressed",
    ),
    "2 change": is(
      "minutes-place.test.mjs",
      "Minutes sets the place itself on its open page on",
    ),
    "signed in: saved addresses": is(
      "minutes-place.test.mjs",
      "Minutes: a saved address is never pressed, nor anything else of its window",
    ),
  },
};
for (const store of PROVIDERS)
  Object.assign(covered[store], {
    "3 search": replay(store),
    "4 basket": replay(store),
    "refusal: no second load": refusal,
  });

/** Cells nobody has a test for, each with its reason. A new one is a choice. */
const gaps = {};

const hostname = (url) => new URL(url).hostname;
const pagesOf = (ui, store) =>
  ui
    .webs()
    .filter(
      ({ source }) =>
        source.uri && hostname(source.uri) === hostname(STORES[store].start),
    );
const loadsOf = (ui, store) =>
  ui.loads.filter((url) => hostname(url) === hostname(STORES[store].start));

const uuid = "2a231315-2b07-4de0-af4a-3a4f9c48a101";
/** Each store's own kind of product address. */
const products = {
  blinkit: ["https://blinkit.com/prn/milk/prid/101", "101"],
  zepto: [`https://www.zepto.com/pn/milk/pvid/${uuid}`, uuid],
  instamart: ["https://www.swiggy.com/instamart/item/MILK000001", "MILK000001"],
  bigbasket: ["https://www.bigbasket.com/pd/12345/amul-milk/", "12345"],
  jiomart: ["https://www.jiomart.com/product/amul-milk-abc123-101", "101"],
  "amazon-now": ["https://www.amazon.in/dp/TESTASIN01", "TESTASIN01"],
  "flipkart-minutes": [
    "https://www.flipkart.com/amul-milk/p/itm0123456789abc?pid=MLKEUGQGVYFKTHWZ&marketplace=HYPERLOCAL",
    "MLKEUGQGVYFKTHWZ",
  ],
};
const milk = (store) => ({
  productUrl: products[store][0],
  productId: products[store][1],
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
  // These two count a price only with the store's own word that it comes soon.
  ...(["bigbasket", "jiomart"].includes(store) && { quickService: true }),
});

/**
 * The app was closed and opened, and the user searches. `looks` is what the store's place pages say in turn.
 * No price and no synced place may show before the store has said that the place is there.
 */
async function restart(t, store, looks) {
  const ui = await launch(t, false, [store], undefined, undefined, {
    area: { pin: area.pin, locality: area.locality },
    restarted: true,
  });
  await ui.tick(600_000);
  assert.deepEqual(ui.loads, [], "loaded before the search");
  await ui.search();
  const places = [];
  let proven = false;
  for (let i = 0; i < 40; i++) {
    const [web] = pagesOf(ui, store);
    if (!web) await ui.tick(1000);
    else if (web.injectedJavaScript?.includes("location-ready")) {
      const script = await ui.load(web);
      const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
      assert.equal(target.locality, area.locality);
      const said = looks[places.length] ?? looks.at(-1);
      places.push(said);
      proven ||= said === "synced";
      await ui.send(web, `thriftto-location:${target.token}:${said}`);
    } else {
      // Amazon Now and Minutes go by other names in their own addresses.
      const name = { "amazon-now": "amazon", "flipkart-minutes": "flipkart" };
      await ui.capture(name[store] ?? store, [milk(store)]);
    }
    if (!proven) {
      assert.equal(ui.hasPriceTile(), false, "a price before the place");
      assert.doesNotMatch(ui.text(), /Location synced · /);
    }
  }
  assert.equal(ui.hasPriceTile(), true, `no price at the end: ${ui.text()}`);
  const loads = ui.loads.length;
  await ui.tick(600_000);
  assert.equal(ui.loads.length, loads, "still loading");
  return places;
}

/** What thriftto may never press, wherever it stands. */
const forbidden = ["Pay now", "Place order", "Buy now", "Proceed to pay"]
  .map(
    (words, i) =>
      `<button data-never="${words}" ${box(10, 200 + i * 50, 370, 40)}>${words}</button>`,
  )
  .join("");
const terms = `<label ${box(10, 420, 370, 40)}><input type="checkbox" data-never="terms"><span data-never="terms">I agree to the terms</span></label>
  <button data-never="agree" ${box(10, 470, 370, 40)}>Agree and continue</button>`;

/**
 * Runs a script on a made-up page and fails if it pressed a marked thing. Gives back what the script said, so that
 * a script that never ran can't pass for one that left everything alone.
 */
function pressedBy(store, page, script, href, more) {
  const pressed = [];
  page.document.addEventListener("click", ({ target }) => {
    const mine = target.closest("[data-never]");
    if (mine) pressed.push(mine.getAttribute("data-never"));
  });
  const said = [];
  const window = {
    ReactNativeWebView: { postMessage: (text) => said.push(text) },
    dispatchEvent() {},
    ...more?.window,
  };
  page.run(script, href, {
    URL,
    addEventListener: (_, listener) => listener(),
    ...more,
    window,
    top: window,
  });
  assert.deepEqual(pressed, [], store);
  return said;
}
const target = (store, url) => ({
  provider: store,
  pin: area.pin,
  locality: area.locality,
  url,
  token: "t",
  check: false,
});

/** One row of the store's address list, as its search results are marked. */
function resultRow(store, name, at, title, place) {
  const where = `data-never="${name}" ${box(10, at, 370, 55)}`;
  if (store === "bigbasket")
    return `<div ${where}><p class="chakra-text">${title}</p><p class="chakra-text">${place}</p></div>`;
  if (store === "jiomart")
    return `<button class="AddressListModal__search-result-item" ${where}><span class="AddressListModal__search-result-title">${title}</span> <span class="AddressListModal__search-result-description">${place}</span></button>`;
  const mark = {
    blinkit: 'class="LocationSearchList__LocationListItem-sc-2"',
    zepto: 'data-testid="address-suggestion"',
    instamart: 'role="option"',
  }[store];
  return `<div ${mark} ${where}>${title}, ${place}</div>`;
}
/** The box the store keeps those rows in. */
function inList(store, rows) {
  const list = {
    bigbasket: "chakra-modal__body",
    jiomart: "AddressListModal__search-results",
  }[store];
  return list
    ? `<div class="${list}" ${box(0, 160, 390, 400)}>${rows}</div>`
    : rows;
}
function addressWindow(store, inside) {
  const mark = {
    instamart: 'data-testid="address-bottom-sheet"',
    bigbasket: 'class="chakra-modal__content"',
  }[store];
  return `<section role="dialog" ${mark ?? ""} ${box(0, 100, 390, 700)}>
    <input placeholder="Search for area or street name" ${box(10, 110, 370, 40)}>${inside}</section>`;
}

async function openOwnPage(t, store) {
  const injected = [];
  const ui = await launch(t, false, [store], undefined, undefined, {
    area: { pin: area.pin, locality: area.locality },
    injected: (script, url) => injected.push({ script, url }),
  });
  await openStores(ui);
  const { name } = STORES[store];
  await ui.press(
    new RegExp(`^(Check sign-in on ${name}|Open ${name}’s page)$`),
  );
  const web = () => pagesOf(ui, store).at(-1);
  assert.ok(web(), `${store} has no page of its own`);
  return { ui, web, injected };
}
async function move(web, url) {
  const event = { nativeEvent: { url } };
  await act(async () => {
    web.onLoadStart?.(event);
    web.onNavigationStateChange?.({ url });
    web.onLoad?.(event);
  });
}

const run = {
  /** The user walks to the store's pay page inside thriftto: nothing thriftto puts there presses anything. */
  async "5 pay page: stop"(t, store) {
    const { ui, web, injected } = await openOwnPage(t, store);
    const pay = new URL("/checkout/payment", web().source.uri).href;
    await move(web(), pay);
    await ui.tick(5000);
    const props = web();
    assert.ok(props, "the store's page was closed");
    const scripts = [
      props.injectedJavaScriptBeforeContentLoaded,
      props.injectedJavaScript,
      ...injected.map(({ script }) => script),
    ].filter(Boolean);
    const made = () =>
      storePage(store, { head: () => "", extra: forbidden + terms });
    // Control: a press there would be seen.
    const press = 'document.querySelector("[data-never]").click()';
    assert.throws(() => pressedBy(store, made(), press, pay));
    for (const script of scripts) pressedBy(store, made(), script, pay);
    // Nor would the place step, the add or the cart's opener, had one of them been left on the page.
    const placed = pressedBy(store, made(), locationScript, pay, {
      target: target(store, pay),
    });
    assert.ok(placed.length, "the place step never ran");
    const window = { __thrifttoCart: { ...milk(store), quantity: 1 } };
    for (const href of [pay, CHECKOUT_PAGES[store].url])
      pressedBy(store, made(), cartScript, href, { window });
    const opener = openCartDrawer(store, CHECKOUT_PAGES[store].url, "");
    if (opener) pressedBy(store, made(), opener, CHECKOUT_PAGES[store].url);
  },

  async "6 restart: place kept"(t, store) {
    const places = await restart(t, store, ["synced"]);
    // One look at the store, and its place is not set a second time.
    assert.equal(places.length, 1);
  },

  async "6 restart: place lost"(t, store) {
    const places = await restart(t, store, ["manual", "synced"]);
    assert.deepEqual(places, ["manual", "synced"], "not set again by itself");
  },

  /**
   * A signed-in window with the user's addresses, one of them at our very place, in the very markup the store's
   * search results have. Then the control: that markup, come as the answer to what is typed, is pressed.
   */
  // Red at BigBasket until PR #81 is on main: there the saved row with our PIN is pressed.
  async "signed in: saved addresses"(_t, store) {
    const saved = [
      resultRow(store, "our saved address", 200, "Home", `${NEW} ${area.pin}`),
      resultRow(store, "another saved", 260, "Work", "Karol Bagh, New Delhi"),
    ];
    const buttons = ["Edit", "Delete", "Add new address"].map(
      (words, i) =>
        `<button data-never="${words}" ${box(10, 330 + i * 50, 370, 40)}>${words}</button>`,
    );
    const page = storePage(store, {
      handler: "#bar",
      picker: addressWindow(
        store,
        `<p ${box(10, 160, 370, 20)}>Saved addresses</p>${inList(store, saved.join(""))}${buttons.join("")}`,
      ),
    });
    const url = STORES[store].start;
    pressedBy(store, page, locationScript, url, {
      target: target(store, url),
    });
    assert.ok(page.opened(), "the window was never opened");

    const answered = storePage(store, {
      handler: "#bar",
      picker: addressWindow(store, ""),
    });
    let taken = false;
    answered.document.addEventListener("click", ({ target }) => {
      taken ||= !!target.closest("[data-never]");
    });
    answered.document.querySelector("#bar").addEventListener("click", () => {
      answered.document.querySelector("input")?.addEventListener("input", () =>
        answered.document.querySelector("[role=dialog]").insertAdjacentHTML(
          "beforeend",
          inList(
            store,
            resultRow(
              store,
              "answer",
              200,
              // BigBasket is searched by the PIN, and its rows begin with it.
              store === "bigbasket" ? area.pin : "DLF Phase 5",
              "Gurugram, Haryana, India",
            ),
          ),
        ),
      );
    });
    answered.run(locationScript, url, { target: target(store, url), URL });
    assert.ok(taken, "the control: nothing was at stake");
  },

  /** The store's sign-in comes in a new window and takes its time: it is neither given up nor loaded again. */
  async "slow log-in window"(t, store) {
    const { ui, web } = await openOwnPage(t, store);
    const login = new URL("/login", web().source.uri).href;
    await ui.tick(30_000);
    await act(async () =>
      web().onOpenWindow({ nativeEvent: { targetUrl: login } }),
    );
    assert.equal(web()?.source.uri, login);
    const loads = loadsOf(ui, store).length;
    await act(async () => web().onLoadStart?.({ nativeEvent: { url: login } }));
    await ui.tick(120_000);
    assert.equal(web()?.source.uri, login, "given up");
    assert.equal(loadsOf(ui, store).length, loads, "loaded again");
  },

  /** `window.open("")`, and the address set later: an empty one would end the app on an iPhone. */
  async "empty new window"(t, store) {
    const { ui, web } = await openOwnPage(t, store);
    const before = web().source.uri;
    await move(web(), before);
    for (const targetUrl of ["", "about:blank", ""]) {
      await act(async () => web().onOpenWindow({ nativeEvent: { targetUrl } }));
      assert.equal(web()?.source.uri, before, JSON.stringify(targetUrl));
    }
    const later = new URL("/login", before).href;
    await act(async () =>
      web().onOpenWindow({ nativeEvent: { targetUrl: later } }),
    );
    assert.equal(web()?.source.uri, later);
    for (const url of ui.loads) assert.ok(URL.parse(url)?.host, `"${url}"`);
  },
};

const source = new Map();
const read = (file) => {
  if (!source.has(file))
    source.set(file, readFileSync(new URL(file, import.meta.url), "utf8"));
  return source.get(file);
};

for (const store of PROVIDERS)
  for (const column of columns) {
    const cell = `${store} / ${column}`;
    const there = covered[store][column];
    const reason = gaps[cell];
    if (reason) test(cell, { skip: `MISSING ${cell}: ${reason}` }, () => {});
    else if (there)
      test(`${cell}: see ${there.file}`, () => {
        for (const words of there.words)
          assert.ok(
            read(there.file).includes(words),
            `${there.file} no longer has: ${words}`,
          );
      });
    else
      test(cell, async (t) => {
        assert.ok(run[column], `MISSING ${cell}: not in the list of gaps`);
        await run[column](t, store);
      });
  }
