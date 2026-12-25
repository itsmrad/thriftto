import assert from "node:assert/strict";
import test from "node:test";
import { locationScript } from "../capture.bundle.ts";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch, withInstamart } from "./journey.mjs";
import {
  area,
  box,
  dialog,
  look,
  openStores,
  storePage,
  turnOf,
  webOf,
} from "./store-pages.mjs";

/**
 * 24 December 2026: a user chose their area by hand on Zepto's page and tapped Done, and the bar only ever said
 * "Area not confirmed". What the page shows is theirs to judge: after their Done they are asked.
 */
const PLACE = "Sample Heights, Gurugram, Haryana";
const shown = { place: PLACE };
const done = { check: true, done: true, asks: true, byUser: true };
const START = STORES.zepto.start;
const bar = `<div role="dialog" ${box(0, 760, 390, 84)}><p>Get the app for faster delivery</p><button ${box(300, 780, 80, 40)}>Open app</button></div>`;
const dimmed = `<div aria-modal="true" ${box(0, 0, 390, 844)}><p>Welcome offer: enter your code</p><input placeholder="Code" ${box(10, 300, 370, 40)}></div>`;
const signIn = dialog(
  `<p>Login or sign up</p><input type="tel" placeholder="Mobile number" ${box(10, 300, 370, 40)}>`,
);
const covers = {
  "a small bar": bar,
  "a dimmed layer": dimmed,
  "a sign-in sheet": signIn,
};
/** Its name for the area, our PIN behind it. */
const withPin = (pin) => ({ place: `Sample Heights ${pin}` });

for (const [name, extra] of Object.entries(covers))
  test(`after Done ${name} over Zepto's page doesn't keep the question back`, () => {
    const page = storePage("zepto", { shown, extra });
    assert.equal(look(page, "zepto", done), "unknown");
    assert.deepEqual(page.presses, []);
  });
for (const [name, place] of [
  ["our PIN in a line we don't recognise", withPin(area.pin)],
  ["our PIN and no name", { place: `Home ${area.pin}` }],
  ["our PIN alone", { place: area.pin }],
  ["our PIN cut off", withPin("1220…")],
  ["our PIN beside another phase", { place: "DLF Phase 1, Gurugram 122009" }],
  [
    "our PIN beside a road called after a city",
    { place: "Old Delhi Road 122009" },
  ],
  ["our own area", { place: "DLF Phase 5, Gurugram, Haryana, India" }],
])
  test(`after Done the user is asked about ${name}`, () => {
    const page = storePage("zepto", { shown: place });
    assert.equal(look(page, "zepto", done), "unknown");
  });
for (const [name, extra] of [["", ""], ...Object.entries(covers)])
  test(`after Done another PIN is asked about, too${name && `, also under ${name}`}`, () => {
    const page = storePage("zepto", { shown: withPin("110005"), extra });
    assert.equal(look(page, "zepto", done), "unknown");
  });
test("after Done a page without a place is not asked about", () => {
  const page = storePage("zepto", { shown: { place: "Select Location" } });
  assert.notEqual(look(page, "zepto", done), "synced");
});
test("after Done a check still ends everything", () => {
  const page = storePage("zepto", {
    shown,
    extra: `<iframe src="https://zepto.com/captcha" ${box(0, 100, 390, 300)}></iframe>`,
  });
  assert.equal(look(page, "zepto", done), "captcha");
});

/** Read on the store's own page on 24 December 2026: no PIN, and only the last part of our area's name. */
const real = {
  place:
    "<span>U Block</span><span>-</span><span>U Block, Gurugram, Haryana</span>",
};
for (const [name, extra] of [
  ["", ""],
  [
    " with its map window still open",
    `<div data-testid="address-modal" ${box(0, 100, 390, 744)}><h3 data-testid="user-address" ${box(10, 120, 370, 40)}>Karol Bagh, New Delhi 110005</h3><button ${box(10, 700, 370, 40)}>Confirm & Continue</button></div>`,
  ],
])
  test(`Zepto's real header is asked about${name}`, () => {
    const page = storePage("zepto", { shown: real, extra });
    const said = page.run(locationScript, START, {
      target: {
        provider: "zepto",
        pin: "122002",
        locality: "DLF Phase 3-U Block, Gurgaon",
        url: START,
        token: "t",
        ...done,
      },
    });
    assert.equal(said.at(-1), "thriftto-location:t:unknown");
    assert.match(
      said.findLast((text) => text.includes(":place:")),
      /"parts":\["U Block","-","U Block, Gurugram, Haryana"\]/,
    );
    assert.deepEqual(page.presses, []);
  });

const target = (script) => JSON.parse(/const target=(.*?);/.exec(script)[1]);
const isSearch = ({ source }) => source.uri?.includes("search");
/** The user opens Zepto's page to choose the area. Zepto was never connected. */
async function choosing(t) {
  const ui = await launch(t, false, [], undefined, { area });
  await openStores(ui);
  await ui.press(/^Zepto, Set location/);
  await ui.load(webOf(ui, "zepto"));
  // Our own first look ends without an answer.
  await ui.tick(30_000);
  return ui;
}
/** The user's Done, and what the page answers at `href`. `until`: how much of it is heard before the time runs out. */
async function tapDone(ui, page, { href = START, until } = {}) {
  await ui.press("Done with Zepto");
  const script = ui.script(START);
  assert.equal(target(script).done, true);
  const said = page.run(script, href, { URL });
  // iOS names the address the page is at now.
  for (const text of until ? said.filter(until) : said)
    if (webOf(ui, "zepto"))
      await ui.send({ ...webOf(ui, "zepto"), source: { uri: href } }, text);
  await ui.tick(0);
}
const yes = `Yes, ${PLACE} is my area for Zepto`;
const milk = {
  productUrl:
    "https://www.zepto.com/pn/milk/pvid/2a231315-2b07-4de0-af4a-3a4f9c48a101",
  productId: "2a231315-2b07-4de0-af4a-3a4f9c48a101",
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
/** The store list's own line about all stores. */
const headline = (ui) => /Location set on [^|]*(?= \|)/.exec(ui.text())?.[0];
const SET = "Location set on 1 of 1 connected stores";
const NOT_SET = "Location set on 0 of 1 stores. Not set: Zepto";
const asked = (ui) => {
  assert.equal(webOf(ui, "zepto"), undefined, "Zepto's page is closed");
  assert.match(ui.text(), /Is this your area\?/);
  assert.ok(ui.text().includes(PLACE));
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  assert.ok(!ui.labels().some((label) => /^Zepto, Connected/.test(label)));
};

test("Done, the question, yes, prices, a restart under a sheet: Zepto stays connected", async (t) => {
  const ui = await choosing(t);
  // The user chose on the page, which changed its address without a load.
  await tapDone(ui, storePage("zepto", { shown, extra: bar }), {
    href: `${START}?from=address`,
  });
  asked(ui);
  assert.equal(headline(ui), NOT_SET);
  await ui.press(yes);
  await ui.tick(0);
  ui.label(/^Zepto, Connected.*You confirmed this area$/);
  // Set by the user, and still not said to be proven by the store.
  assert.equal(headline(ui), SET);
  assert.doesNotMatch(ui.text(), /Location synced/);
  await ui.press("Close store list");
  await ui.search();
  assert.equal(ui.webs().filter(isSearch).length, 1);
  await ui.capture("zepto", [milk]);
  assert.ok(ui.hasPriceTile());

  await ui.quit();
  const { scope } = JSON.parse(ui.saved.get("thriftto.storeAccess"));
  ui.saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
  for (const extra of [bar, dimmed, "", null]) {
    const again = await launch(t, false, undefined, undefined, {
      kept: new Map(ui.saved),
    });
    await again.search();
    await again.capture("zepto", [milk]);
    await turnOf(again, "zepto");
    const web = again.webs().find(({ source }) => source.uri === START);
    const script = await again.load(web);
    assert.equal(target(script).check, true);
    // `null`: under this sheet nothing of the header can be read.
    const page = storePage("zepto", {
      shown,
      extra: extra ?? bar,
      ...(extra === null && { head: () => "" }),
    });
    for (const text of page.run(script, START))
      await again.send(web, text).catch(() => {});
    await again.tick(0);
    await openStores(again);
    // With nothing to read the yes waits, and its price counts nowhere, until the same header is read again.
    assert.equal(
      JSON.parse(again.saved.get("thriftto.storeAccess")).byYou.zepto.held,
      extra === null,
    );
    again.label(
      extra === null
        ? /^Zepto, Check your area.*Location not confirmed$/
        : /^Zepto, Connected.*You confirmed this area$/,
    );
    assert.equal(
      /₹29, on Zepto, Location not confirmed/.test(again.labels().join("\n")),
      extra === null,
    );
    assert.equal(headline(again), extra === null ? NOT_SET : SET);
    await again.quit();
  }
});
for (const [name, later, stays] of [
  ["the same header keeps the yes", withPin(area.pin), true],
  [
    "another header with the same PIN ends the yes",
    { place: `Other Heights ${area.pin}` },
    false,
  ],
])
  test(`after a restart ${name}`, async (t) => {
    const ui = await choosing(t);
    await tapDone(ui, storePage("zepto", { shown: withPin(area.pin) }));
    await ui.press(/^Yes, .* is my area for Zepto$/);
    await ui.tick(0);
    await ui.quit();
    const { scope } = JSON.parse(ui.saved.get("thriftto.storeAccess"));
    ui.saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
    const again = await launch(t, false, undefined, undefined, {
      kept: new Map(ui.saved),
    });
    await again.search();
    await again.capture("zepto", [milk]);
    await turnOf(again, "zepto");
    const web = again.webs().find(({ source }) => source.uri === START);
    const script = await again.load(web);
    for (const text of storePage("zepto", { shown: later }).run(script, START))
      await again.send(web, text).catch(() => {});
    await again.tick(0);
    await openStores(again);
    const { byYou } = JSON.parse(again.saved.get("thriftto.storeAccess"));
    assert.equal(!!byYou?.zepto, stays);
    if (stays) again.label(/^Zepto, Connected.*You confirmed this area$/);
    else {
      again.label(/^Zepto, Check your area.*Location not confirmed$/);
      again.label("Zepto shows a different place now. Please check again.");
      await again.press("Check Zepto’s place");
      again.label(`Yes, ${later.place} is my area for Zepto`);
    }
  });
for (const [name, shown] of [
  ["", { place: PLACE }],
  [" with our PIN", withPin(area.pin)],
])
  test(`a question without an answer is still there after a restart${name}`, async (t) => {
    const ui = await choosing(t);
    await tapDone(ui, storePage("zepto", { shown }));
    await ui.quit();
    const { scope } = JSON.parse(ui.saved.get("thriftto.storeAccess"));
    ui.saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
    const again = await launch(t, false, undefined, undefined, {
      kept: new Map(ui.saved),
    });
    const waits = () =>
      again.label(/^Zepto, Check your area.*Location not confirmed$/);
    await openStores(again);
    waits();
    await again.press("Close store list");
    await again.search();
    await again.capture("zepto", [milk]);
    await turnOf(again, "zepto");
    const web = again.webs().find(({ source }) => source.uri === START);
    const script = await again.load(web);
    for (const text of storePage("zepto", { shown }).run(script, START))
      await again.send(web, text).catch(() => {});
    await again.tick(0);
    again.label(/₹29, on Zepto, Location not confirmed/);
    await openStores(again);
    waits();
    await again.press("Check Zepto’s place");
    await again.press(`Yes, ${shown.place} is my area for Zepto`);
    await again.tick(0);
    again.label(/^Zepto, Connected.*You confirmed this area$/);
  });
/** A page of results that thriftto can't read. */
const unreadable = JSON.stringify({
  type: "thriftto-capture",
  page: "ok",
  candidates: [],
  diagnostic: { cards: 0, reason: "notProduct" },
});
test("a store without an area opens from “Couldn’t read results” where one Done asks about the area", async (t) => {
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown }));
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("zepto", unreadable);
  assert.match(ui.text(), /Zepto: Couldn’t read results/);
  await ui.press(/^Zepto: couldn’t read this store’s results\./);
  assert.equal(webOf(ui, "zepto").source.uri, START);
  await ui.load(webOf(ui, "zepto"));
  await ui.tick(30_000);
  await tapDone(ui, storePage("zepto", { shown }));
  assert.ok(!ui.labels().includes("Done with Zepto"), "Zepto's page is closed");
  assert.match(ui.text(), /Is this your area\?/);
  ui.label(yes);
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
});
test("a store with its area is only checked from “Couldn’t read results”", async (t) => {
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown }));
  await ui.press(yes);
  await ui.tick(0);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("zepto", unreadable);
  await ui.press("Zepto: couldn’t read this store’s results. Opens Zepto.");
  assert.ok(isSearch(webOf(ui, "zepto")));
  assert.match(ui.text(), /Finish the check, then tap Done/);
  assert.doesNotMatch(ui.text(), /Is this your area\?/);
});
/** The number of connected stores: in the open list, on the button and at home. */
async function counts(ui) {
  await ui.tick(0);
  await openStores(ui);
  const list = /\| (\d of 7) connected \|/.exec(ui.text())?.[1];
  await ui.press("Close store list");
  return {
    list,
    button: /\d of 7/.exec(
      ui.label(/^Connect your stores\./).accessibilityLabel,
    )[0],
    home: /(\d of 7) connected/.exec(ui.text())[1],
    more: ui.labels().includes("Connect more stores"),
  };
}
test("right after the start a store counts as connected unless its area wasn't confirmed before either", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, PROVIDERS);
  const all = "7 of 7";
  assert.deepEqual(await counts(ui), {
    list: all,
    button: all,
    home: all,
    more: false,
  });
  await ui.quit();
  const saved = JSON.parse(ui.saved.get("thriftto.storeAccess"));
  const { scope } = saved;
  const unshown = ["bigbasket", "jiomart"];
  ui.saved.set("thriftto.storeAccess", JSON.stringify({ ...saved, unshown }));
  ui.saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
  const again = await launch(t, false, undefined, undefined, {
    kept: new Map(ui.saved),
  });
  const some = "5 of 7";
  assert.deepEqual(await counts(again), {
    list: some,
    button: some,
    home: some,
    more: true,
  });
});
test("a store is counted as connected from the user's yes on, not before, and still after a restart", async (t) => {
  withInstamart(t);
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown }));
  await ui.press("Close store list");
  const before = await counts(ui);
  assert.deepEqual([before.button, before.home], ["0 of 7", "0 of 7"]);
  await openStores(ui);
  await ui.press("Check Zepto’s place");
  await ui.press(yes);
  await ui.tick(0);
  await ui.press("Close store list");
  const after = await counts(ui);
  assert.deepEqual([after.button, after.home], ["1 of 7", "1 of 7"]);
  await ui.quit();
  const { scope } = JSON.parse(ui.saved.get("thriftto.storeAccess"));
  ui.saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
  const again = await launch(t, false, undefined, undefined, {
    kept: new Map(ui.saved),
  });
  assert.deepEqual(await counts(again), {
    button: "1 of 7",
    home: "1 of 7",
    list: "1 of 7",
    more: true,
  });
});
test("without a yes Zepto isn't connected and its price counts nowhere", async (t) => {
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown }));
  asked(ui);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("zepto", [milk]);
  // The price may be another area's, and is said to be.
  ui.label(/₹29, on Zepto, Location not confirmed/);
  assert.match(ui.text(), /Location not confirmed on any store/);
  assert.equal(
    JSON.parse(ui.saved.get("thriftto.storeAccess")).byYou,
    undefined,
  );
});
test("the time runs out after Done, but the header was read: the user is asked", async (t) => {
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown }), {
    until: (text) => text.includes(":place:"),
  });
  await ui.tick(30_000);
  asked(ui);
});
test("after Done with another PIN both places stand there, and nothing is connected without a yes", async (t) => {
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown: withPin("110005") }));
  assert.match(ui.text(), /Zepto shows another PIN\. Compare both:/);
  assert.match(ui.text(), /Yours: .*PIN 122009 \| Zepto: .*110005/);
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  const { unshown, byYou } = JSON.parse(ui.saved.get("thriftto.storeAccess"));
  assert.deepEqual([unshown, byYou], [["zepto"], undefined]);
});
test("a yes ends when a later look reads another place", async (t) => {
  const ui = await choosing(t);
  await tapDone(ui, storePage("zepto", { shown }));
  await ui.press(yes);
  await ui.tick(0);
  await ui.press(/^Zepto, Connected/);
  await ui.load(webOf(ui, "zepto"));
  await ui.tick(30_000);
  await tapDone(ui, storePage("zepto", { shown: { place: "Other Heights" } }));
  await ui.tick(0);
  assert.match(ui.text(), /Is this your area\?/);
  assert.equal(headline(ui), NOT_SET);
  assert.ok(!ui.labels().some((label) => /^Zepto, Connected/.test(label)));
});

for (const [name, extra] of Object.entries(covers))
  test(`a hidden look under ${name} tells another place, and proves nothing`, () => {
    const at = (place) => {
      const page = storePage("zepto", { shown: { place }, extra });
      const said = page.run(locationScript, START, {
        target: {
          provider: "zepto",
          ...area,
          url: START,
          token: "t",
          check: true,
          waits: true,
          byUser: true,
        },
      });
      assert.deepEqual(page.presses, []);
      const header = said.find((text) => text.includes(":place:"));
      return [
        header && JSON.parse(header.slice(header.indexOf("{"))).text,
        said.at(-1).split(":").at(-1),
      ];
    };
    for (const place of [PLACE, "Sample Heights 110005", "Select Location"]) {
      const [text, state] = at(place);
      const none = place === "Select Location";
      assert.equal(text, none ? undefined : place);
      assert.match(state, none ? /^(?:manual|login)$/ : /^unknown$/);
    }
  });
