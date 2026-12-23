import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { locationScript } from "../capture.bundle.ts";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch } from "./journey.mjs";

/** The app's place, and the one a store was set to on its own page. Both are public areas. */
const area = {
  pin: "122009",
  locality: "DLF Phase 5, Gurugram",
  point: { latitude: 28.45, longitude: 77.1 },
};
const OLD = "Karol Bagh, New Delhi, Delhi, India";
const NEW = "DLF Phase 5, Gurugram, Haryana, India";
const old = {
  place: OLD,
  pin: "110005",
  area: "Karol Bagh",
  rest: "New Delhi",
};
const ours = {
  place: NEW,
  pin: area.pin,
  area: "DLF Phase 5",
  rest: "Gurugram",
};

const box = (left, top, width, height) =>
  `data-box="${left},${top},${width},${height}"`;
const dialog = (inside, more = "") =>
  `<section role="dialog" ${more} ${box(0, 100, 390, 700)}>${inside}</section>`;
const field = (hint) =>
  `<input placeholder="${hint}" ${box(10, 110, 370, 40)}>`;
const ROW = box(10, 200, 370, 60);

/** Each store's place control and picker, with only the marks the reader already knows. */
const pages = {
  blinkit: {
    head: ({ place }) =>
      `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><div ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div data-line ${box(10, 28, 170, 20)}>${place}</div></div></div>`,
    picker: dialog(
      `${field("search delivery location")}<div data-row class="LocationSearchList__LocationListItem-sc-2" ${ROW}>${NEW}</div>`,
    ),
  },
  zepto: {
    head: ({ place }) =>
      `<div class="x_location-eta" id="bar" ${box(0, 0, 390, 56)}><h2 data-testid="delivery-time" ${box(10, 4, 170, 20)}>8 mins</h2><button data-inner ${box(10, 28, 170, 20)}><h3 data-testid="user-address" data-line>${place}</h3></button></div>`,
    picker: dialog(
      `${field("Search a new address")}<div data-row data-testid="address-suggestion" ${ROW}>${NEW}</div>`,
    ),
  },
  instamart: {
    head: ({ area, rest }) =>
      `<div id="top" ${box(0, 0, 390, 56)}><div id="bar" ${box(0, 0, 340, 56)}><div data-inner ${box(0, 0, 340, 56)}><div data-line ${box(10, 4, 170, 20)}>${area}</div><div ${box(10, 28, 170, 20)}>${rest}</div></div></div><div ${box(345, 8, 40, 40)}><button data-testid="user-account-icon"></button></div></div>`,
    picker: dialog(
      `<button data-row ${ROW}><div data-testid="set-gps-button">Share location</div></button>`,
    ),
  },
  bigbasket: {
    head: ({ area, rest, pin }) =>
      `<div data-testid="addressDropdown" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><span data-line ${box(10, 28, 170, 20)}>${area}, ${rest} ${pin}</span></div></div>`,
    picker: dialog(
      `${field("Search for area or street name")}<div class="chakra-modal__body" ${box(0, 160, 390, 400)}><div data-row ${ROW}><p class="chakra-text">${area.pin}</p><p class="chakra-text">Gurugram, Haryana</p></div></div>`,
      'class="chakra-modal__content"',
    ),
  },
  jiomart: {
    head: ({ rest, pin }) =>
      `<div class="DeliverySection__addressCntAndDropdown" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><span data-line ${box(10, 28, 170, 20)}>Delivery to: ${rest} ${pin}</span></div></div>`,
    picker: dialog(
      `${field("Enter pincode")}<div class="AddressListModal__search-results" ${box(0, 160, 390, 400)}><button data-row class="AddressListModal__search-result-item" ${ROW}><span class="AddressListModal__search-result-title">${area.pin}</span> <span class="AddressListModal__search-result-description">Gurugram, Haryana</span></button></div>`,
    ),
  },
  "amazon-now": {
    head: ({ rest, pin }) =>
      `<div data-testid="delivery-address" id="bar" ${box(0, 0, 390, 56)}><div data-inner ${box(0, 0, 390, 56)}><span data-line ${box(10, 28, 170, 20)}>Deliver to ${rest} ${pin}</span></div></div>`,
    picker: dialog(
      `<div data-row data-testid="saved-address" ${ROW}>${NEW} ${area.pin}</div>`,
    ),
  },
  // Its control has no name of its own: a drawing, the delivery time and the place.
  "flipkart-minutes": {
    head: ({ area, rest }) =>
      `<a id="bar" ${box(0, 0, 390, 56)}><svg></svg><div data-inner ${box(0, 0, 390, 56)}><span ${box(10, 4, 170, 20)}>In 8 mins</span><div data-line ${box(10, 28, 170, 20)}>${area}, ${rest}</div></div></a>`,
    picker: dialog(
      `<div data-row data-testid="saved-address" ${ROW}>${NEW} ${area.pin}</div>`,
    ),
  },
};

const inside = (el, x, y) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return x >= left && x < left + width && y >= top && y < top + height;
};

/** A made-up store page that opens its picker only the way `opts` says, and logs every press. */
function storePage(provider, opts = {}) {
  const {
    handler = "[data-inner]",
    events = ["click"],
    shown = old,
    after = ours,
    head = pages[provider].head,
    picker = pages[provider].picker,
    extra = "",
  } = opts;
  const { document, window: dom } = parseHTML(
    `<html><body ${box(0, 0, 390, 844)}><div id="outer" ${box(0, 0, 390, 56)}>${head(shown)}</div><main ${box(0, 60, 390, 780)}><a href="/product" ${box(10, 80, 100, 100)}>Milk</a></main>${extra}</body></html>`,
  );
  Object.assign(dom.Element.prototype, {
    getBoundingClientRect() {
      const [left, top, width, height] = (
        this.closest("[data-box]")?.getAttribute("data-box") ?? "0,0,0,0"
      )
        .split(",")
        .map(Number);
      return { left, top, width, height };
    },
  });
  document.elementFromPoint = (x, y) =>
    [...document.body.querySelectorAll("*")]
      .filter((el) => inside(el, x, y))
      .at(-1) ?? document.body;
  const presses = [];
  let opened = 0;
  document.addEventListener("click", ({ target }) => {
    presses.push(
      target.closest("#bar")
        ? "control"
        : target.closest("[role=dialog]")
          ? "picker"
          : "elsewhere",
    );
  });
  const wire = () => {
    for (const el of document.querySelectorAll(handler))
      for (const event of events)
        el.addEventListener(event, () => {
          opened++;
          if (document.querySelector("[role=dialog],[data-sheet]")) return;
          document.body.insertAdjacentHTML("beforeend", picker);
          document
            .querySelector("[data-row]")
            ?.addEventListener("click", () => {
              document.querySelector("[role=dialog]").remove();
              document.querySelector("#outer").innerHTML = head(after);
              wire();
            });
        });
  };
  wire();
  return {
    document,
    presses,
    opened: () => opened,
    header: () => document.querySelector("#bar").textContent,
    /** Runs what the app injects, all its waits at once, and gives back what the page said. */
    run(script, href, extraGlobals = {}) {
      const said = [];
      const window = {
        ReactNativeWebView: { postMessage: (text) => said.push(text) },
        dispatchEvent() {},
      };
      runInNewContext(script, {
        window,
        top: window,
        document,
        location: { href, pathname: new URL(href).pathname },
        Event: dom.Event,
        HTMLInputElement: dom.HTMLInputElement,
        setTimeout: (fn) => fn(),
        ...extraGlobals,
      });
      return said;
    },
  };
}
/** One look of the app at a page, without the app around it. */
function look(page, provider, more = {}) {
  const target = {
    provider,
    pin: area.pin,
    locality: area.locality,
    url: STORES[provider].start,
    token: "t",
    check: false,
    ...more,
  };
  return page
    .run(locationScript, target.url, { target })
    .at(-1)
    .replace("thriftto-location:t:", "");
}

for (const [name, opts] of [
  ["(a) on a child of the control", { handler: "[data-inner]" }],
  ["(b) on the control itself", { handler: "#bar" }],
  ["(c) on a parent of the control", { handler: "#outer" }],
  // The bar is as wide as the page, but only its text on the left can be tapped.
  [
    "(a2) on the place's own line, beside the middle",
    { handler: "[data-line]" },
  ],
])
  test(`Blinkit's place is changed when the store listens ${name}`, () => {
    const page = storePage("blinkit", opts);
    assert.equal(look(page, "blinkit"), "synced");
    assert.match(page.header(), /DLF Phase 5, Gurugram/);
    assert.ok(page.presses.length <= 3, page.presses.join());
    assert.ok(!page.presses.includes("elsewhere"));
  });

test("(d) a control that only listens to touches isn't opened, and the store asks for its place", () => {
  const page = storePage("blinkit", {
    events: ["pointerdown", "touchstart", "touchend"],
  });
  assert.equal(look(page, "blinkit"), "manual");
  assert.equal(page.opened(), 0);
  assert.deepEqual(page.presses, ["control", "control"]);
});

for (const [name, top] of [
  ["over the whole page", 0],
  ["below the bar", 100],
])
  test(`(e) a picker without a known mark ${name} is left alone, and the store asks for its place`, () => {
    const page = storePage("blinkit", {
      picker: `<div data-sheet ${box(0, top, 390, 844 - top)}><div data-row ${ROW}>${NEW}</div></div>`,
    });
    assert.equal(look(page, "blinkit"), "manual");
    assert.ok(page.opened());
    assert.ok(page.presses.every((press) => press === "control"));
  });

const openStores = (ui) => ui.press(/^Connect your stores\./);
/** "Sync to stores" against one made-up page: the app, its own script and the page, until the store has answered. */
async function putBack(t, provider, opts) {
  const ui = await launch(t, false, [...PROVIDERS], undefined, undefined, area);
  await openStores(ui);
  const page = storePage(provider, opts);
  await ui.press("Sync location to all stores");
  const host = new URL(STORES[provider].start).hostname;
  const web = () =>
    ui
      .webs()
      .find(
        ({ source }) => source.uri && new URL(source.uri).hostname === host,
      );
  // The stores before it are of no interest here.
  for (let i = 0; i < 40 && !web(); i++) await ui.tick(30_000);
  assert.ok(web(), `${provider} never had its turn`);
  const { uri } = web().source;
  const script = await ui.load(web());
  const said = page.run(script, uri);
  for (const text of said) if (web()) await ui.send(web(), text);
  return { ui, page, host, said };
}

for (const provider of PROVIDERS)
  test(`${provider}: "Sync to stores" replaces another place in the store's header and confirms the new one`, async (t) => {
    const { ui, page, host, said } = await putBack(t, provider);
    assert.match(page.header(), new RegExp(`${ours.area}|${ours.pin}`));
    assert.doesNotMatch(page.header(), /Karol Bagh|110005|New Delhi/);
    assert.ok(!page.presses.includes("elsewhere"), page.presses.join());
    assert.match(said.at(-1), /:synced$/);
    // The app hears of a choice before the page can load again. Instamart says so in its own way.
    assert.ok(
      said.some((text) =>
        text.includes(provider === "instamart" ? ":shared:" : ":choosing"),
      ),
    );
    // Its price search has the same address as its place page, which this harness can't tell apart.
    if (provider === "amazon-now") return;
    // Only its prices are left, and they say nothing about the place.
    await ui.capture(host.split(".").at(-2), [], "login");
    assert.equal(
      ui.text().match(/Location synced · DLF Phase 5, Gurugram/g)?.length,
      1,
    );
  });

for (const provider of PROVIDERS)
  test(`${provider}: "Sync to stores" that can't open the picker names the next step`, async (t) => {
    const { ui, page } = await putBack(t, provider, { events: ["touchstart"] });
    assert.match(page.header(), /Karol Bagh|110005/);
    const { name } = STORES[provider];
    ui.label(new RegExp(`^${name}, Set location`));
    assert.doesNotMatch(ui.text(), /Location synced/);
  });

/** The page is loaded `loads` times by the store itself, each time before the last look has ended. */
async function reloaded(t, provider, answers) {
  const ui = await launch(t, false, [provider], undefined, undefined, area);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  const host = new URL(STORES[provider].start).hostname;
  const web = () =>
    ui
      .webs()
      .find(
        ({ source }) => source.uri && new URL(source.uri).hostname === host,
      );
  for (let i = 0; i < 40 && !web(); i++) await ui.tick(30_000);
  const checks = [];
  for (const said of answers) {
    const script = await ui.load(web());
    const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    checks.push(target.check);
    if (said) await ui.send(web(), `thriftto-location:${target.token}:${said}`);
  }
  return {
    ui,
    checks,
    web,
    loads: ui.loads.filter((url) => url.includes(host)),
  };
}

for (const provider of ["blinkit", "bigbasket", "jiomart"])
  test(`${provider}: a page that loads once more by itself still gets its place changed, but only once and never after a choice`, async (t) => {
    const cut = await reloaded(t, provider, ["", "", ""]);
    assert.deepEqual(cut.checks, [false, false, true]);
    // The app itself asked for the page once.
    assert.equal(cut.loads.length, 1);
  });

test("Blinkit: a page that loads again after a place was chosen is only read", async (t) => {
  const { checks } = await reloaded(t, "blinkit", ["choosing", ""]);
  assert.deepEqual(checks, [false, true]);
});

test("Blinkit: a page that loads again after a refusal or a check is left alone", async (t) => {
  for (const stop of ["blocked", "captcha"])
    await t.test(stop, async (t) => {
      const { web } = await reloaded(t, "blinkit", [stop]);
      assert.equal(web(), undefined);
    });
});

/** Blinkit's bar with something else at its middle. */
const barWith =
  (middle) =>
  ({ place }) =>
    `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div data-inner ${box(10, 28, 170, 20)}>${place}</div>${middle}</div>`;

for (const [name, middle] of [
  ["a sign-in button", "<button data-other>Login</button>"],
  ["a sign-in text", "<span data-other>Login</span>"],
  ["a button without words", "<button data-other></button>"],
  ["a link", '<a data-other href="/offers">Deliver to more places</a>'],
  ["a form", "<form data-other>Delivery</form>"],
])
  test(`${name} at the middle of the place control is never pressed`, () => {
    const page = storePage("blinkit", {
      head: barWith(
        middle.replace("data-other", `data-other ${box(180, 0, 30, 56)}`),
      ),
    });
    let pressed = false;
    page.document
      .querySelector("[data-other]")
      .addEventListener("click", () => {
        pressed = true;
      });
    // The second press goes to the line with the place.
    assert.equal(look(page, "blinkit"), "synced");
    assert.equal(pressed, false);
  });

test("a place control under a covering sheet is never pressed", () => {
  const page = storePage("blinkit", {
    extra: `<div data-cover ${box(0, 0, 390, 844)}>Get the app</div>`,
  });
  look(page, "blinkit");
  assert.deepEqual(page.presses, []);
});

test("only a place that is surely another one asks for a new one; an unproven one stays unconfirmed", () => {
  const end = (place, more) =>
    look(
      storePage("blinkit", { events: [], shown: { place } }),
      "blinkit",
      more,
    );
  assert.equal(end("Karol Bagh, New Delhi, Delhi, India"), "manual");
  assert.equal(end("Sector 43, Gurugram, Haryana, India"), "unknown");
  assert.equal(end("Old Delhi Road, Gurugram"), "unknown");
  assert.equal(end("Sector 43, Haryana, India"), "unknown");
  assert.equal(end("Golf Course Road, Gurugram, Delhi, India"), "unknown");
  assert.equal(end("Select Location"), "unknown");
  // "Done" on the store's page is the user's word, as before.
  assert.equal(end(OLD, { check: true, done: true }), "unknown");
  assert.equal(end(OLD, { check: true }), "manual");
  // A look after a visit to the store only reads, as before.
  assert.equal(end(OLD, { check: true, waits: true }), "unknown");
});

test("a header that never comes back after a choice is unconfirmed, not another place", () => {
  const { head } = pages.blinkit;
  const page = storePage("blinkit", {
    head: (shown) => (shown === ours ? "" : head(shown)),
  });
  assert.equal(look(page, "blinkit"), "unknown");
});

test("Zepto: an open list whose rows can't be read asks for the place when the header shows another", () => {
  const page = storePage("zepto", {
    picker: dialog(`${field("Search a new address")}<p ${ROW}>${NEW}</p>`),
  });
  assert.equal(look(page, "zepto"), "manual");
});

test("a drawing at the middle of the place control is pressed through what holds it", () => {
  const page = storePage("blinkit", {
    handler: "[data-holder]",
    head: ({ place }) =>
      `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div data-line ${box(10, 28, 170, 20)}>${place}</div><div data-holder ${box(180, 0, 30, 56)}><svg><path></path></svg></div></div>`,
  });
  // A real drawing has no click().
  for (const el of page.document.querySelectorAll("svg,path"))
    el.click = undefined;
  assert.equal(look(page, "blinkit"), "synced");
});

/** A place control known only by its words, so the reader takes the box around them. */
const unnamed =
  (more = "") =>
  ({ place }) =>
    `<div id="bar" ${more} ${box(0, 0, 390, 56)}><span ${box(10, 4, 100, 20)}>Delivery in 8 mins</span><span data-inner ${box(10, 28, 100, 20)}>${place}</span></div>`;

test("a place control whose middle is covered or that is switched off is never pressed", () => {
  const covered = storePage("zepto", {
    head: unnamed(),
    extra: `<div ${box(150, 0, 240, 844)}>Get the app</div>`,
  });
  look(covered, "zepto");
  assert.deepEqual(covered.presses, []);
  const off = storePage("zepto", { head: unnamed('aria-disabled="true"') });
  look(off, "zepto");
  assert.deepEqual(off.presses, []);
  // The same one is pressed when nothing speaks against it.
  const free = storePage("zepto", { head: unnamed() });
  look(free, "zepto");
  assert.ok(free.presses.length);
});

test("Blinkit's open page isn't opened again after a load, and Done is passed on as the user's word", async (t) => {
  const ui = await launch(t, false, ["blinkit"], undefined, undefined, area);
  await openStores(ui);
  await ui.press(/^Blinkit, Connected/);
  const web = () => ui.webs().find(({ source }) => source.uri);
  const target = async (script) =>
    JSON.parse(/const target=(.*?);/.exec(await script)[1]);
  assert.equal((await target(ui.load(web()))).check, false);
  const second = await target(ui.load(web()));
  assert.equal(second.check, true);
  assert.equal(second.done, undefined);
  await ui.send(web(), `thriftto-location:${second.token}:manual`);
  await ui.press("Done with Blinkit");
  const said = await target(ui.script(web().source.uri));
  assert.equal(said.check, true);
  assert.equal(said.done, true);
});

/** A list without a mark we know, inside the store's own place control. It lies over the page. */
function openInside(page, rows) {
  const bar = page.document.querySelector("#bar");
  const chosen = [];
  bar.addEventListener("click", ({ target }) => {
    if (target.closest("[data-place]")) return chosen.push(target.textContent);
    if (bar.querySelector("[data-place]")) return;
    page.document.querySelector("main").remove();
    rows.forEach((row, i) => {
      bar.insertAdjacentHTML(
        "beforeend",
        `<div data-place ${box(0, 56 + 40 * i, 390, 40)}>${row}</div>`,
      );
    });
  });
  return chosen;
}
for (const [provider, place] of [
  ["blinkit", "Kolkata"],
  ["zepto", "Kolkata"],
  ["bigbasket", "Office, Mumbai"],
])
  test(`${provider}: a list that opens inside the place control doesn't move the store to ${place}`, () => {
    const page = storePage(provider, {
      events: [],
      ...(provider === "zepto" && {
        head: ({ place }) =>
          `<div data-testid="user-address" id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 28, 170, 20)}>${place}</span></div>`,
      }),
    });
    const chosen = openInside(page, ["Home", place]);
    assert.equal(look(page, provider), "manual");
    assert.deepEqual(chosen, []);
    assert.equal(page.presses.length, 1, "the press that opened it");
  });

test("a control built anew with the same words gets no second press", () => {
  const page = storePage("blinkit", { events: [] });
  const bar = page.document.querySelector("#bar");
  bar.addEventListener("click", () => {
    const { innerHTML } = bar;
    bar.innerHTML = innerHTML;
  });
  look(page, "blinkit");
  assert.equal(page.presses.length, 1);
});

test("a place control whose list opened is Set location, also when its header names no other place", () => {
  const page = storePage("blinkit", {
    events: [],
    shown: { place: "Sector 43, Gurugram" },
  });
  const chosen = openInside(page, ["Home"]);
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(chosen, []);
});

test("a delivery time that changes doesn't stop the second press", () => {
  const page = storePage("blinkit", { handler: "[data-line]" });
  const bar = page.document.querySelector("#bar");
  bar.addEventListener("click", () => {
    const time = [...bar.querySelectorAll("div")].find(
      (el) => el.textContent === "Delivery in 8 minutes",
    );
    if (time) time.textContent = "Delivery in 12 minutes";
  });
  assert.equal(look(page, "blinkit"), "synced");
});
