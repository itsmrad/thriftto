import assert from "node:assert/strict";
import test from "node:test";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch, withAutomaticSteps, withInstamart } from "./journey.mjs";
import {
  area,
  box,
  dialog,
  field,
  hostOf,
  look,
  NEW,
  OLD,
  openStores,
  ours,
  pages,
  putBack,
  ROW,
  storePage,
  turnOf,
  webOf,
} from "./store-pages.mjs";

// The automatic steps are switched off, not gone: this is how they work with the switch on.
withAutomaticSteps();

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

test("instamart: sharing the location is left to the user, and the old place stays till then", async (t) => {
  withInstamart(t);
  const { page, said } = await putBack(t, "instamart");
  assert.match(page.header(), /Karol Bagh/);
  assert.ok(!page.presses.includes("picker"), page.presses.join());
  assert.match(said.at(-1), /:tap-share$/);
});

test("amazon-now: a saved address is left to the user, and the app goes on to amazon.in for the PIN", async (t) => {
  const { ui, page, said } = await putBack(t, "amazon-now", {
    handler: "#bar",
  });
  assert.match(page.header(), /110005/);
  assert.ok(!page.presses.includes("picker"), page.presses.join());
  assert.match(said.at(-1), /:no-control$/);
  assert.equal(webOf(ui, "amazon-now").source.uri, "https://www.amazon.in/");
});

// Minutes' way, with a search and a map page, has its own test: minutes-place.test.mjs.
for (const provider of PROVIDERS.filter(
  (name) => !["instamart", "flipkart-minutes", "amazon-now"].includes(name),
))
  test(`${provider}: "Sync to stores" replaces another place in the store's header and confirms the new one`, async (t) => {
    const { ui, page, host, said } = await putBack(t, provider);
    assert.match(page.header(), new RegExp(`${ours.area}|${ours.pin}`));
    assert.doesNotMatch(page.header(), /Karol Bagh|110005|New Delhi/);
    assert.ok(!page.presses.includes("elsewhere"), page.presses.join());
    assert.match(said.at(-1), /:synced$/);
    // The app hears of a choice before the page can load again.
    assert.ok(said.some((text) => text.includes(":choosing")));
    // Only its prices are left, and they say nothing about the place.
    await ui.capture(host.split(".").at(-2), [], "login");
    assert.equal(
      ui.text().match(/Location synced · DLF Phase 5, Gurugram/g)?.length,
      1,
    );
  });

for (const provider of PROVIDERS)
  test(`${provider}: "Sync to stores" that can't open the picker names the next step`, async (t) => {
    if (provider === "instamart") withInstamart(t);
    const { ui, page } = await putBack(t, provider, { events: ["touchstart"] });
    assert.match(page.header(), /Karol Bagh|110005/);
    // Now's home goes on to amazon.in, where a guest can type the PIN.
    if (provider === "amazon-now")
      return assert.equal(
        webOf(ui, provider).source.uri,
        "https://www.amazon.in/",
      );
    const { name } = STORES[provider];
    ui.label(new RegExp(`^${name}, Set location`));
    assert.doesNotMatch(ui.text(), /Location synced/);
  });

/** The page is loaded `loads` times by the store itself, each time before the last look has ended. */
async function reloaded(t, provider, answers) {
  const ui = await launch(t, false, [provider], undefined, { area });
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await turnOf(ui, provider);
  const web = () => webOf(ui, provider);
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
    loads: ui.loads.filter((url) => url.includes(hostOf(provider))),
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
    `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" data-inner ${box(10, 28, 170, 20)}>${place}</div>${middle}</div>`;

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
  const ui = await launch(t, false, ["blinkit"], undefined, {
    area,
  });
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

for (const [name, words] of [
  ["a comma", "Accept, continue"],
  ["a comma and a price", "Rs 1,299"],
  ["a promise", "Get free delivery"],
  ["an invitation", "Join for free delivery"],
  ["the word location", "Allow location"],
  ["a place and an offer", "Offers, Delhi"],
])
  test(`a button with ${name} inside the place control is never pressed`, () => {
    const page = storePage("blinkit", {
      events: [],
      head: ({ place }) =>
        `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div ${box(10, 4, 170, 20)}>${place}</div><button data-other ${box(180, 0, 200, 56)}>${words}</button></div>`,
    });
    let pressed = 0;
    page.document
      .querySelector("[data-other]")
      .addEventListener("click", () => pressed++);
    look(page, "blinkit");
    assert.equal(pressed, 0);
    // A control that speaks of agreeing or allowing isn't pressed at all.
    if (!/accept|allow/i.test(words))
      assert.ok(page.presses.length, "the control itself is still tried");
  });

for (const [name, part] of [
  ["a picture of a basket", '<img data-other AT alt="Cart">'],
  ["a picture of an account", '<img data-other AT alt="Profile">'],
])
  test(`${name} at the middle of the place control is never pressed`, () => {
    const page = storePage("blinkit", {
      head: barWith(part.replace("AT", box(180, 0, 30, 56))),
    });
    let pressed = 0;
    page.document
      .querySelector("[data-other]")
      .addEventListener("click", () => pressed++);
    assert.equal(look(page, "blinkit"), "synced");
    assert.equal(pressed, 0);
  });

test("a place control that holds a text agreeing to something is not pressed at all", () => {
  const page = storePage("blinkit", {
    head: barWith(`<span ${box(180, 0, 30, 56)}>I agree</span>`),
  });
  assert.equal(look(page, "blinkit"), "manual");
  assert.deepEqual(page.presses, []);
});

for (const place of [
  OLD,
  "Sector 43, Gurugram, Haryana, India",
  "Karol Bagh 110005",
  "DLF Phase 5",
  "Change location",
  "Deliver to Home",
])
  test(`a button inside the place control that says "${place}" is pressed`, () => {
    const page = storePage("blinkit", {
      events: [],
      head: () =>
        `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><button data-other ${box(10, 0, 370, 56)}>${place}</button></div>`,
    });
    let pressed = 0;
    page.document
      .querySelector("[data-other]")
      .addEventListener("click", () => pressed++);
    look(page, "blinkit");
    assert.ok(pressed);
  });

for (const at of ["at its middle", "as its last line"])
  test(`of a place control known only by its words, a neighbour ${at} is never pressed`, () => {
    const spot =
      at === "at its middle" ? box(150, 0, 90, 56) : box(300, 28, 80, 20);
    const page = storePage("zepto", {
      handler: "#bar",
      head: ({ place }) =>
        `<div id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 4, 100, 20)}>Delivery in 8 mins</span><span ${box(10, 28, 100, 20)}>${place}</span><div data-other ${spot}>Cafe</div></div>`,
    });
    let pressed = 0;
    page.document
      .querySelector("[data-other]")
      .addEventListener("click", () => pressed++);
    look(page, "zepto");
    assert.equal(pressed, 0);
    // What listens around the words still hears of it.
    assert.ok(page.opened());
  });

for (const [name, tile] of [
  ["that names a state", "<div>Kerala</div><div>Nendran banana</div>"],
  [
    "whose last words are a state",
    "<div>Nendran banana</div><div>Kerala</div>",
  ],
  // Each on a line of its own: run together, "12 minsKerala" is no delivery time and the test would prove nothing.
  ["with a picture", "<img><div>Nendran banana, Kerala</div>"],
  ["with a price", "<div>Nendran banana, Kerala</div><div>₹40</div>"],
  ["with an Add button", "<div>Nendran banana, Kerala</div><button>+</button>"],
  [
    "advert that begins with a state",
    "<div>Goa, party packs in 10 minutes</div>",
  ],
])
  test(`Minutes: a product ${name} is no place control`, () => {
    const page = storePage("flipkart-minutes", {
      events: [],
      head: () =>
        `<a id="bar" ${box(0, 0, 390, 56)}><svg></svg><div data-inner ${box(0, 0, 390, 56)}><span ${box(10, 4, 170, 20)}>12 mins</span>${tile}</div></a>`,
    });
    look(page, "flipkart-minutes");
    assert.deepEqual(page.presses, []);
  });

test("a link without an address is a place control only at Minutes", () => {
  const page = storePage("zepto", {
    events: [],
    head: () =>
      `<a id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 4, 170, 20)}>Delivery in 8 mins</span><span ${box(10, 28, 170, 20)}>Banana chips</span></a>`,
  });
  look(page, "zepto");
  assert.deepEqual(page.presses, []);
});
