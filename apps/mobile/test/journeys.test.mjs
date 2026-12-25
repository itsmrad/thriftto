import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { searchIdentity } from "@thriftto/capture";
import { parseHTML } from "linkedom";
import { act } from "react-test-renderer";
import { PROVIDERS, STORES } from "../capture.ts";
import { doneReads, setupPage } from "../search.ts";
import { observeSession } from "../session.ts";
import { anotherPlace, notInTotal } from "../shopping.ts";
import {
  launch,
  platform,
  withAutomaticSteps,
  withInstamart,
} from "./journey.mjs";

test("onboarding picks a map location and begins store sync", async (t) => {
  const ui = await launch(t, true);
  await ui.send(ui.webs()[0], JSON.stringify({ lat: 12, lng: 77 }));
  await ui.tick(401);
  await ui.press("Confirm location");
  assert.match(ui.text(), /Syncing locations/);
  const web = ui.webs().find((w) => w.source.uri.includes("blinkit"));
  const script = await ui.load(web);
  const token = JSON.parse(/const target=(.*?);/.exec(script)[1]).token;
  await ui.send(web, `thriftto-location:${token}:session:signed-in`);
  await ui.send(web, `thriftto-location:${token}:synced`);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Blinkit, Connected. Signed in/);
  assert.match(ui.text(), /Location synced · Test City/);
  const zepto = ui.webs().find((w) => w.source.uri.includes("zepto"));
  const next = await ui.load(zepto);
  const second = JSON.parse(/const target=(.*?);/.exec(next)[1]).token;
  await ui.send(zepto, `thriftto-location:${second}:synced`);
  await ui.capture("zepto", [], "login");
  ui.label(/^Zepto, .*Sign in required for prices/);
  assert.equal(ui.text().match(/Location synced · Test City/g)?.length, 2);
});
test("explicit account checks verify sign-in without changing price access or sending the delivery area", async (t) => {
  const ui = await launch(t);
  await ui.press(/^Connect your stores/);
  await ui.press("Check sign-in on Blinkit");
  const web = ui
    .webs()
    .find((w) => w.source.uri === "https://blinkit.com/account");
  const script = await ui.load(web);
  const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  assert.equal(target.accountOnly, true);
  assert.equal(target.pin, undefined);
  assert.equal(target.locality, undefined);
  await ui.send(web, `thriftto-location:${target.token}:synced`);
  await ui.send(web, `thriftto-location:${target.token}:session:signed-in`);
  await ui.press("Close Blinkit");
  ui.label(/^Blinkit, Check your area. Signed in/);
  ui.label(/^Zepto, Connected/);
});

const all = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "jiomart",
  "amazon-now",
  "flipkart-minutes",
];
const count = (ui) => ui.label(/^Connect your stores\./).accessibilityLabel;
const openStores = (ui) => ui.press(/^Connect your stores\./);
const uris = (ui) => ui.webs().map((w) => w.source.uri);
const has = (ui, label) => ui.labels().includes(label);
/** Press a button of the newest dialog. */
const answer = (ui, text, dialog = ui.alerts.at(-1)) =>
  act(async () => dialog.buttons.find((b) => b.text === text).onPress?.());

test("Disconnect asks first: Cancel changes nothing, Disconnect takes the store and its prices out", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 1, 31)]);
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Cancel");
  assert.equal(count(ui), "Connect your stores. 2 of 7 connected");
  assert.match(ui.text(), /₹29/);
  await ui.press("Disconnect Blinkit");
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect", ui.alerts.at(-1));
  await answer(ui, "Disconnect", ui.alerts.at(-2));
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
  assert.doesNotMatch(ui.text(), /₹29/);
  assert.ok(!has(ui, "Disconnect Blinkit"));
  assert.ok(has(ui, "Check sign-in on Blinkit"));
  assert.deepEqual(uris(ui), []);
});

test("Disconnect and open: the store is off before its page opens, and nothing on the page connects it again", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect and open Blinkit");
  await answer(ui, "Disconnect and open Blinkit");
  assert.equal(count(ui), "Connect your stores. 0 of 7 connected");
  assert.deepEqual(uris(ui), ["https://blinkit.com/account"]);
  assert.ok(!has(ui, "Done with Blinkit"));
  const web = ui.webs()[0];
  const script = await ui.load(web);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(web, `thriftto-location:${token}:session:signed-in`);
  await ui.send(web, `thriftto-location:${token}:synced`);
  await ui.press("Close Blinkit");
  await ui.tick(120_000);
  assert.equal(count(ui), "Connect your stores. 0 of 7 connected");
  assert.deepEqual(uris(ui), []);
});

test("Disconnect during a location check stops it and the store stays off", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  assert.match(ui.text(), /Syncing locations/);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Cancel");
  assert.match(ui.text(), /Syncing locations/);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  await ui.tick(120_000);
  assert.doesNotMatch(ui.text(), /Syncing locations/);
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
  assert.deepEqual(uris(ui), []);
});

test("Instamart's own page opens without Done, sync or search, and not during its pause", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await openStores(ui);
  await ui.press("Open Instamart’s page");
  assert.deepEqual(uris(ui), ["https://www.swiggy.com/instamart"]);
  assert.ok(!has(ui, "Done with Instamart"));
  assert.doesNotMatch(ui.text(), /own page/, "the store's page says it all");
  const web = ui.webs()[0];
  assert.equal(web.onMessage, undefined);
  await ui.load(web);
  await ui.tick(120_000);
  assert.deepEqual(uris(ui), ["https://www.swiggy.com/instamart"]);
  await act(async () =>
    web.onHttpError({
      nativeEvent: { statusCode: 429, url: web.source.uri },
    }),
  );
  assert.deepEqual(uris(ui), []);
  await ui.press("Close Instamart");
  // Until the store answers again, its row leads out of thriftto.
  assert.ok(!has(ui, "Open Instamart’s page"));
  await ui.tick(61_000);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("swiggy", [instamartMilk]);
  await openStores(ui);
  // A load error on its own page, after the pause, must not disconnect it.
  await ui.press("Open Instamart’s page");
  const again = ui.webs()[0];
  await act(async () =>
    again.onError({ nativeEvent: { url: again.source.uri } }),
  );
  await ui.press("Close Instamart");
  ui.label("Disconnect Instamart");
  await ui.press("Open Instamart’s page");
  const refused = ui.webs()[0];
  await act(async () =>
    refused.onHttpError({
      nativeEvent: { statusCode: 429, url: refused.source.uri },
    }),
  );
  await ui.press("Close Instamart");
  await ui.press("Disconnect Instamart");
  await answer(ui, "Disconnect and open Instamart");
  assert.equal(count(ui), "Connect your stores. 0 of 7 connected");
  assert.ok(has(ui, "Retry Instamart"));
  assert.deepEqual(uris(ui), []);
});

test("Disconnect names the account it leaves behind and never says signed out", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, all);
  await openStores(ui);
  const names = {};
  for (const label of ui.labels().filter((l) => l.startsWith("Disconnect "))) {
    await ui.press(label);
    const { title, note, buttons } = ui.alerts.at(-1);
    const said = [title, note, ...buttons.map((b) => b.text)].join(" ");
    assert.doesNotMatch(said, /signed out/i);
    // iPhone can bring a sign-out back, so the dialog says it may not last.
    assert.match(note, /On iPhone that sign-out may not last/);
    assert.equal(buttons.length, 3);
    names[label.slice(11)] = [
      /signed in to (.*?) on this phone/.exec(note)[1],
      buttons[2].text.slice(20),
    ];
  }
  assert.deepEqual(names, {
    Blinkit: ["Blinkit", "Blinkit"],
    Zepto: ["Zepto", "Zepto"],
    Instamart: ["Instamart", "Instamart"],
    BigBasket: ["BigBasket", "BigBasket"],
    JioMart: ["JioMart", "JioMart"],
    "Amazon Now": ["your Amazon account", "your Amazon account"],
    "Flipkart Minutes": ["your Flipkart account", "your Flipkart account"],
  });
});

test("Forget says what stays, and each button does only its own job", async (t) => {
  for (const choice of ["Cancel", "Forget", "Forget and show stores"]) {
    await t.test(choice, async (t) => {
      withInstamart(t);
      const ui = await launch(t);
      await ui.press(/^Delivery PIN/);
      await ui.press("Enter address manually");
      await ui.press("Forget saved location");
      const { note, buttons } = ui.alerts.at(-1);
      assert.match(note, /You may still be signed in/);
      assert.doesNotMatch(note, /signed out/i);
      assert.deepEqual(
        buttons.map((b) => b.text),
        ["Cancel", "Forget", "Forget and show stores"],
      );
      await answer(ui, choice);
      const kept = choice === "Cancel";
      assert.equal(
        count(ui),
        `Connect your stores. ${kept ? 2 : 0} of 7 connected`,
      );
      assert.equal(has(ui, "Forget saved location"), kept);
      const list = await ui.storage.getItem("thriftto.storeAccess");
      assert.equal(list.includes('"connected"'), kept);
      assert.equal(
        has(ui, "Close store list"),
        choice === "Forget and show stores",
      );
      if (choice !== "Forget and show stores") return;
      // A store's page opens straight from the list: no new location, so no sync that reconnects.
      await ui.press("Check sign-in on Blinkit");
      assert.deepEqual(uris(ui), ["https://blinkit.com/account"]);
      await ui.press("Close Blinkit");
      await ui.tick(120_000);
      assert.equal(count(ui), "Connect your stores. 0 of 7 connected");
      assert.deepEqual(uris(ui), []);
    });
  }
});

test("Forget opens nothing when the saved details can't be deleted", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  ui.storage.removeItem = async () => {
    throw Error("locked");
  };
  await ui.press(/^Delivery PIN/);
  await ui.press("Enter address manually");
  await ui.press("Forget saved location");
  await answer(ui, "Forget and show stores");
  assert.equal(ui.alerts.at(-1).title, "Couldn’t delete saved location");
  assert.equal(count(ui), "Connect your stores. 2 of 7 connected");
  assert.ok(has(ui, "Forget saved location"));
  // The address screen hides the store list, so look behind it.
  await ui.press("Close PIN picker");
  assert.ok(!has(ui, "Close store list"));
});

/** The store's own page goes to an address, with or without loading it. */
async function visit(ui, url, loads = true) {
  const event = { nativeEvent: { url } };
  await act(async () => {
    const web = ui.webs()[0];
    if (loads) web.onLoadStart(event);
    web.onNavigationStateChange?.({ url });
    if (loads) ui.webs()[0].onLoad(event);
  });
}
const saysSignedIn = (ui) => ui.text().includes("Signed in");

test("a Signed in read on Blinkit's page is dropped when the page loads or moves again", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  const account = "https://blinkit.com/account";
  await openStores(ui);
  await ui.press("Check sign-in on Blinkit");
  const signIn = async () => {
    const script = await ui.load(ui.webs()[0]);
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(ui.webs()[0], `thriftto-location:${token}:session:signed-in`);
    assert.ok(saysSignedIn(ui));
  };
  for (const loads of [true, false]) {
    await visit(ui, account);
    await signIn();
    // The same address again is not a change.
    await visit(ui, account, false);
    assert.ok(saysSignedIn(ui), `loads: ${loads}`);
    await visit(ui, "https://blinkit.com/", loads);
    assert.ok(!saysSignedIn(ui), `loads: ${loads}`);
  }
  // The account page loading again, now asking for a phone number, drops it too.
  await visit(ui, account);
  await signIn();
  await ui.load(ui.webs()[0]);
  assert.ok(!saysSignedIn(ui));
  await ui.press("Close Blinkit");
  assert.doesNotMatch(ui.label(/^Blinkit,/).accessibilityLabel, /Signed/);
});

test("opening Instamart's page drops an earlier Signed in", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await ui.search();
  await ui.capture("instamart", [], "ok", "signed-in");
  await openStores(ui);
  assert.match(ui.label(/^Instamart,/).accessibilityLabel, /Signed in/);
  await ui.press("Open Instamart’s page");
  await ui.load(ui.webs()[0]);
  await ui.press("Close Instamart");
  assert.doesNotMatch(ui.label(/^Instamart,/).accessibilityLabel, /Signed/);
});

/** The reader's answer for a page without products that offers a sign-in twice. */
const unproven = JSON.stringify({
  type: "thriftto-capture",
  page: "ok",
  candidates: [],
  diagnostic: { cards: 0, reason: "searchIncomplete", facts: "offers" },
});

test("a possible sign-in wall is unreadable and the store can be opened from there", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", unproven);
  assert.doesNotMatch(ui.text(), /No match/);
  // Zepto and the five that were never set up.
  assert.match(ui.text(), /Not compared: 6 stores/);
  assert.deepEqual(claims(ui), []);
  // From the results.
  await ui.press(/^Zepto: couldn’t read this store’s results/);
  assert.ok(uris(ui).some((uri) => uri.startsWith("https://www.zepto.com/")));
  ui.label("Done with Zepto");
  await ui.press("Close Zepto");
  // From the store list, for the check again and as the store's own page.
  await openStores(ui);
  await ui.press(/^Zepto, Couldn’t read this store’s results/);
  ui.label("Done with Zepto");
  await ui.press("Close Zepto");
  if (!has(ui, "Close store list")) await openStores(ui);
  ui.label("Check sign-in on Zepto");
});

test("a page behind a sheet did load: its prices are unverified and the store stays", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", unproven.replace("offers", "covered sheet"));
  assert.doesNotMatch(ui.text(), /No match|didn’t load/);
  assert.match(count(ui), /2 of 7 connected/);
  await ui.press(/^Zepto: Prices unverified/);
  assert.ok(uris(ui).some((uri) => uri.startsWith("https://www.zepto.com/")));
});

test("search reports a store refusal and login gate", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [], "blocked");
  await ui.capture("zepto", [], "login");
  assert.match(ui.text(), /blocked/);
  await ui.press(/^Connect your stores/);
  ui.label(/^Zepto, .*Sign in required for prices/);
  ui.label("Check sign-in on Zepto");
});

const names = [
  "Amul Toned Milk",
  "Nandini Full Cream Milk",
  "Mother Dairy Milk",
];
function milk(store, index, price, available = true) {
  const id = String(101 + index);
  const productId =
    store === "blinkit" ? id : `2a231315-2b07-4de0-af4a-3a4f9c48a${id}`;
  const productUrl =
    store === "blinkit"
      ? `https://blinkit.com/prn/milk/prid/${id}`
      : `https://www.zepto.com/pn/milk/pvid/${productId}`;
  return {
    productUrl,
    productId,
    storeId: "web",
    label: names[index],
    variant: names[index],
    pack: "500 ml",
    priceInr: String(price),
    available,
  };
}
const instamartMilk = {
  ...searchIdentity("instamart", "Amul Toned Milk", "500 ml"),
  searchOnly: true,
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
async function results(t, amulAtZepto = 30) {
  const ui = await launch(t);
  await ui.search();
  await ui.capture(
    "blinkit",
    [milk("blinkit", 0, 29), milk("blinkit", 1, 45), milk("blinkit", 2, 55)],
    "ok",
    "signed-in",
  );
  await ui.capture(
    "zepto",
    [
      milk("zepto", 0, amulAtZepto),
      milk("zepto", 1, 32),
      milk("zepto", 2, 10, false),
    ],
    "ok",
    "guest",
  );
  return ui;
}
/** Its cart holds Amul at Blinkit, free to move, and Nandini pinned at Zepto, where Amul costs less: ₹60, not ₹61. */
async function offered(t) {
  const ui = await results(t, 28);
  await ui.press(/^Add Amul/);
  await ui.press(/^Blinkit, ₹29/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Zepto, ₹32/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
  await ui.press(/^Amul .*Switch to auto-adjust/);
  return ui;
}
const inCart = (ui) =>
  JSON.parse(ui.saved.get("thriftto.cart") ?? "[]").map(
    ({ provider, quantity }) => [provider, quantity],
  );
test("the product page's first tap adds one, and its amount is the cart's", async (t) => {
  const ui = await results(t);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  await ui.press("Add Amul Toned Milk from Blinkit");
  assert.deepEqual(inCart(ui), [["blinkit", 1]]);
  ui.label("Quantity 1");
  assert.ok(ui.label("1 item · ₹29 · In cart from Blinkit").disabled);
  await ui.press("Increase quantity");
  assert.deepEqual(inCart(ui), [["blinkit", 2]]);
  ui.label("2 items · ₹58 · In cart from Blinkit");
  await ui.press("Decrease quantity");
  await ui.press("Decrease quantity");
  assert.deepEqual(inCart(ui), []);
  await ui.press("Add Amul Toned Milk from Blinkit");
  await ui.press("Close product");
  assert.deepEqual(inCart(ui), [["blinkit", 1]]);
  ui.label("View cart, 1 items");
});
test("a fast double tap on the product page adds one", async (t) => {
  const ui = await results(t);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  const { onPress } = ui.label("Add Amul Toned Milk from Blinkit");
  await act(async () => {
    onPress();
    onPress();
  });
  assert.deepEqual(inCart(ui), [["blinkit", 1]]);
});
test("the product page of something in the cart shows that amount, up to the cart limit", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press("Increase quantity");
  await ui.press(/^Add 2 Amul/);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  ui.label("Quantity 2");
  // Another store's is not in the cart yet.
  await ui.press(/^Zepto, ₹30/);
  ui.label("Add Amul Toned Milk from Zepto");
  await ui.press(/^Blinkit, ₹29/);
  for (let i = 2; i < 10; i++) await ui.press("Increase quantity");
  assert.deepEqual(inCart(ui), [["blinkit", 10]]);
  ui.label("Quantity 10");
  assert.ok(ui.label("Increase quantity").disabled);
});
test("the plus on the product page leaves an auto-adjusted line on auto, as the list's does", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul.*auto-adjust/);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  await ui.press("Increase quantity");
  const [line] = JSON.parse(ui.saved.get("thriftto.cart"));
  assert.equal(line.quantity, 2);
  assert.equal(line.pinned, undefined);
});
test("the product page stays on the chosen store when the stores are read again", async (t) => {
  const ui = await results(t);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  await ui.press(/^Zepto, ₹30/);
  await ui.press("Add Amul Toned Milk from Zepto");
  await ui.tick(1000);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 31)]);
  assert.equal(ui.label(/^Zepto, ₹31/).accessibilityState.checked, true);
  ui.label("Quantity 1");
  assert.deepEqual(inCart(ui), [["zepto", 1]]);
});
/** What the product page says of the chosen offer while it has no price. */
const waits = (ui, store, word) => {
  assert.ok(ui.label(`Amul Toned Milk from ${store}, ${word}`).disabled);
  ui.label(`Buy Amul Toned Milk on ${store}`);
  assert.ok(!ui.labels().includes(`Add Amul Toned Milk from ${store}`));
};
const saved = (ui) =>
  JSON.parse(ui.saved.get("thriftto.cart") ?? "[]").map(
    ({ provider, pack, priceInr, quantity, pinned }) => [
      provider,
      pack,
      priceInr,
      quantity,
      pinned,
    ],
  );
for (const [chosen, other, tap] of [
  ["zepto", "blinkit", true],
  ["blinkit", "zepto", false],
])
  test(`the product page stays on the ${tap ? "chosen" : "preselected"} store while another one answers first`, async (t) => {
    const { name } = STORES[chosen];
    const ui = await results(t);
    await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
    if (tap) await ui.press(/^Zepto, ₹30/);
    await ui.tick(1000);
    await ui.search();
    waits(ui, name, "Checking price");
    await ui.capture(other, [milk(other, 0, 20)]);
    waits(ui, name, "Checking price");
    assert.match(ui.text(), tap ? /₹30/ : /₹29/, "its last price");
    ui.label(new RegExp(`^${STORES[other].name}, ₹20`));
    await ui.capture(chosen, [milk(chosen, 0, 31)]);
    await ui.press(`Add Amul Toned Milk from ${name}`);
    assert.deepEqual(saved(ui), [[chosen, "500 ml", "31", 1, true]]);
  });
for (const [how, page] of [
  ["answers without the product", "ok"],
  ["fails", "blocked"],
])
  for (const others of [true, false])
    test(`the chosen store ${how}: the product page says there is no price now${others ? "" : ", also when no store has the product"}`, async (t) => {
      const ui = await results(t);
      await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
      await ui.press(/^Zepto, ₹30/);
      await ui.search();
      await ui.capture("blinkit", others ? [milk("blinkit", 0, 29)] : []);
      await ui.capture("zepto", [], page);
      waits(ui, "Zepto", "No price now");
      assert.doesNotMatch(ui.text(), /Checking price|₹30/);
      if (!others) return;
      await ui.press(/^Blinkit, ₹29/);
      await ui.press("Add Amul Toned Milk from Blinkit");
      assert.deepEqual(saved(ui), [["blinkit", "500 ml", "29", 1, true]]);
    });
test("the product page stays on the chosen pack when only another one is there", async (t) => {
  const ui = await results(t);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  await ui.press(/^Zepto, ₹30/);
  await ui.search();
  // Also under the same product number.
  await ui.capture("zepto", [{ ...milk("zepto", 0, 16), pack: "200 ml" }]);
  waits(ui, "Zepto", "No price now");
  const packs = () =>
    ui
      .labels()
      .filter((label) => /^\d+ ml, /.test(label))
      .sort();
  assert.deepEqual(packs(), ["200 ml, ₹16", "500 ml, No fresh price"]);
  assert.ok(ui.label("500 ml, No fresh price").accessibilityState.checked);
  await ui.press("200 ml, ₹16");
  await ui.press("Add Amul Toned Milk from Zepto");
  assert.deepEqual(saved(ui), [["zepto", "200 ml", "16", 1, true]]);
});
test("a tap on the product page while its price is checked adds nothing, from any store", async (t) => {
  const ui = await results(t);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  await ui.press(/^Zepto, ₹30/);
  await ui.search();
  const tap = () =>
    act(async () => ui.label(/^(Add )?Amul Toned Milk from /).onPress());
  await tap();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await tap();
  assert.deepEqual(saved(ui), []);
});
test("the product page of something in the cart keeps its amount while its price is checked", async (t) => {
  const ui = await results(t);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  await ui.press(/^Zepto, ₹30/);
  await ui.press("Add Amul Toned Milk from Zepto");
  await ui.press("Increase quantity");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label("Quantity 2");
  assert.ok(ui.label("2 items · ₹60 · In cart from Zepto").disabled);
  assert.match(ui.text(), /Checking price/);
  await ui.press("Increase quantity");
  await ui.press("Decrease quantity");
  await ui.capture("zepto", []);
  ui.label("Quantity 2");
  ui.label("2 items · No price now · In cart from Zepto");
  assert.deepEqual(saved(ui), [["zepto", "500 ml", "30", 2, true]]);
});
/** The add sheet of the first milk, with this store chosen by hand if one is named. */
const addSheet = async (t, choose) => {
  const ui = await results(t);
  await ui.press("Add Amul Toned Milk, 500 ml");
  if (choose) await ui.press(choose);
  return ui;
};
/** What the add sheet's button says, and that a tap on it adds nothing while it waits. */
const holds = async (ui, words) => {
  const button = ui.label(`Add 1 Amul Toned Milk, 500 ml, ${words}`);
  assert.ok(button.disabled);
  await act(async () => button.onPress());
  assert.deepEqual(saved(ui), []);
};
test("the add sheet stays on the chosen store while another one answers first", async (t) => {
  const ui = await addSheet(t, /^Zepto, ₹30/);
  await ui.tick(1000);
  await ui.search();
  await holds(ui, "Zepto, Checking price");
  await ui.capture("blinkit", [milk("blinkit", 0, 28)]);
  await holds(ui, "Zepto, Checking price");
  await ui.capture("zepto", [milk("zepto", 0, 31)]);
  await ui.press("Add 1 Amul Toned Milk, 500 ml, Zepto, ₹31");
  assert.deepEqual(saved(ui), [["zepto", "500 ml", "31", 1, true]]);
});
for (const [how, page] of [
  ["answers without the product", "ok"],
  ["fails", "blocked"],
])
  for (const others of [true, false])
    test(`the chosen store ${how}: the add sheet says there is no price now${others ? "" : ", also when no store has the product"}`, async (t) => {
      const ui = await addSheet(t, /^Zepto, ₹30/);
      await ui.search();
      await ui.capture("blinkit", others ? [milk("blinkit", 0, 28)] : []);
      await ui.capture("zepto", [], page);
      await holds(ui, "Zepto, No price now");
      if (!others) return;
      await ui.press(/^Blinkit, ₹28/);
      await ui.press("Add 1 Amul Toned Milk, 500 ml, Blinkit, ₹28");
      assert.deepEqual(saved(ui), [["blinkit", "500 ml", "28", 1, true]]);
    });
for (const [who, choose, where] of [
  ["chosen store", /^Zepto, ₹30/, "Zepto"],
  ["preselected pack", undefined, "auto-adjust"],
])
  test(`the add sheet stays on its pack when only another one is there (${who})`, async (t) => {
    const ui = await addSheet(t, choose);
    await ui.search();
    // Also under the same product number.
    await ui.capture("zepto", [{ ...milk("zepto", 0, 16), pack: "200 ml" }]);
    if (!choose) await holds(ui, `${where}, Checking price`);
    await ui.capture("blinkit", []);
    await holds(ui, `${where}, No price now`);
    assert.ok(ui.label("500 ml").accessibilityState.checked);
    await ui.press("200 ml");
    await ui.press("Add 1 Amul Toned Milk, 200 ml, Zepto, ₹16");
    assert.deepEqual(saved(ui), [["zepto", "200 ml", "16", 1, undefined]]);
  });
test("auto-adjust in the add sheet moves to the cheapest store of the same pack, unpinned", async (t) => {
  const ui = await addSheet(t);
  await ui.search();
  await holds(ui, "auto-adjust, Checking price");
  await ui.capture("blinkit", [
    milk("blinkit", 0, 31),
    {
      ...milk("blinkit", 3, 10),
      label: names[0],
      variant: names[0],
      pack: "200 ml",
    },
  ]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.press("Add 1 Amul Toned Milk, 500 ml, auto-adjust, ₹30");
  assert.deepEqual(saved(ui), [["zepto", "500 ml", "30", 1, undefined]]);
});
test("the add sheet takes the one store there is when none was chosen, unpinned", async (t) => {
  const ui = await addSheet(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 28)]);
  await ui.press("Add 1 Amul Toned Milk, 500 ml, Blinkit, ₹28");
  assert.deepEqual(saved(ui), [["blinkit", "500 ml", "28", 1, undefined]]);
});
test("the add sheet keeps the amount and the pin of a chosen store that is the only one left", async (t) => {
  const ui = await addSheet(t, /^Zepto, ₹30/);
  await ui.press("Increase quantity");
  await ui.search();
  ui.label("Add 2 Amul Toned Milk, 500 ml, Zepto, Checking price");
  await ui.capture("blinkit", []);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.press("Add 2 Amul Toned Milk, 500 ml, Zepto, ₹60");
  assert.deepEqual(saved(ui), [["zepto", "500 ml", "30", 2, true]]);
});
/** The same milk in another pack, with its own product number. */
const litre = (store, price, available) => ({
  ...milk(store, 5, price, available),
  label: names[0],
  variant: names[0],
  pack: "1 l",
});
/** What the one card says, up to its store. */
const card = (ui) =>
  ui
    .labels()
    .filter((l) => /^Amul Toned Milk, .*₹\d+, .*on (Blinkit|Zepto)/.test(l))
    .map((l) => l.replace(/( on \w+).*/, "$1"));
/** The card shows Blinkit's litre, then Zepto answers with a cheaper half litre. */
const latePack = async (t, ...more) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [litre("blinkit", 60)]);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 1 l, ₹60, on Blinkit"]);
  await ui.capture("zepto", [milk("zepto", 0, 32), ...more]);
  return ui;
};
test("a shown card and its add sheet keep their pack when a store answers late", async (t) => {
  const ui = await latePack(t);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 1 l, ₹60, on Blinkit"]);
  await ui.press("Add Amul Toned Milk, 1 l, 2 options");
  assert.ok(ui.label("1 l").accessibilityState.checked);
  await ui.press("Add 1 Amul Toned Milk, 1 l, Blinkit, ₹60");
  assert.deepEqual(saved(ui), [["blinkit", "1 l", "60", 1, undefined]]);
});
test("the page of a shown card opens on its pack after a store answered late", async (t) => {
  const ui = await latePack(t);
  await ui.press(/^Amul Toned Milk, 1 l, ₹60/);
  await ui.press("Add Amul Toned Milk from Blinkit");
  assert.deepEqual(
    saved(ui).map(([store, pack]) => [store, pack]),
    [["blinkit", "1 l"]],
  );
});
test("a late price for the shown pack still fills in, and its lowest is that pack's", async (t) => {
  const ui = await latePack(t, litre("zepto", 58));
  assert.deepEqual(card(ui), [
    "Amul Toned Milk, 1 l, ₹58, lowest of the 2 stores checked on Zepto",
  ]);
});
test("a late pack that is in the cart doesn't turn the shown card into its stepper", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 32)]);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.search();
  await ui.capture("blinkit", [litre("blinkit", 60)]);
  await ui.capture("zepto", [milk("zepto", 0, 32)]);
  assert.ok(!ui.labels().some((l) => /^(Add one more|Remove one)/.test(l)));
  await ui.press("Add Amul Toned Milk, 1 l, 2 options, 500 ml in cart");
  await ui.press(/^Add 1 Amul Toned Milk, 1 l/);
  await ui.press("Add one more Amul Toned Milk, 1 l, auto-adjust");
  assert.deepEqual(
    saved(ui).map(([, pack, , quantity]) => [pack, quantity]),
    [
      ["500 ml", 1],
      ["1 l", 2],
    ],
  );
});
test("a card says that another pack of it is in the cart, and still adds only its own", async (t) => {
  const ui = await launch(t);
  await ui.search();
  const small = { ...milk("zepto", 6, 16), label: names[0], variant: names[0] };
  await ui.capture("blinkit", []);
  await ui.capture("zepto", [
    milk("zepto", 0, 32),
    litre("zepto", 60),
    { ...small, pack: "200 ml" },
  ]);
  const add = async (pack) => {
    await ui.press(/^Add Amul Toned Milk, 200 ml, 3 options/);
    await ui.press(pack);
    await ui.press(/^Add 1 Amul/);
  };
  assert.doesNotMatch(ui.text(), /in cart/);
  await add("1 l");
  assert.match(ui.text(), /1 l in cart/);
  ui.label(/^Amul Toned Milk, 200 ml, ₹16, .*, 1 l in cart$/);
  ui.label("Add Amul Toned Milk, 200 ml, 3 options, 1 l in cart");
  await add("500 ml");
  assert.match(ui.text(), /2 in cart/);
  ui.label("Add Amul Toned Milk, 200 ml, 3 options, 2 in cart");
  await add("200 ml");
  await ui.press("Add one more Amul Toned Milk, 200 ml, auto-adjust");
  ui.label(
    /^Amul Toned Milk, 200 ml, ₹16, on Zepto, ₹8.00\/100 ml, 2 in cart$/,
  );
  assert.deepEqual(
    saved(ui).map(([, pack, , quantity]) => [pack, quantity]),
    [
      ["1 l", 1],
      ["500 ml", 1],
      ["200 ml", 2],
    ],
  );
});
test("the pack size named in the search takes over a shown card once, and then stays", async (t) => {
  const ui = await launch(t);
  await ui.search("Amul Toned Milk 1 l");
  await ui.capture("blinkit", [milk("blinkit", 0, 32)]);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 500 ml, ₹32, on Blinkit"]);
  await ui.press("Add Amul Toned Milk, 500 ml");
  await ui.capture("zepto", [litre("zepto", 58), milk("zepto", 0, 20)]);
  // The sheet that is open keeps the pack it was opened on.
  assert.ok(ui.label("500 ml").accessibilityState.checked);
  await ui.press("Close");
  assert.deepEqual(card(ui), ["Amul Toned Milk, 1 l, ₹58, on Zepto"]);
});
/** With these packs in the cart, a search for the litre shows Blinkit's half litre, then Zepto brings the litre. */
const lateSearchedPack = async (t, ...packs) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", []);
  await ui.capture("zepto", [milk("zepto", 0, 32), litre("zepto", 58)]);
  for (const pack of packs) {
    await ui.press(/^Add Amul Toned Milk, 500 ml, 2 options/);
    await ui.press(pack);
    await ui.press(/^Add 1 Amul/);
  }
  await ui.search("Amul Toned Milk 1 l");
  await ui.capture("blinkit", [milk("blinkit", 0, 32)]);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 500 ml, ₹32, on Blinkit"]);
  await ui.capture("zepto", [litre("zepto", 58)]);
  return ui;
};
const quantities = (ui) =>
  saved(ui).map(([, pack, , quantity]) => [pack, quantity]);
test("ADD doesn't turn into the searched pack's stepper when that pack is in the cart", async (t) => {
  const ui = await lateSearchedPack(t, "1 l");
  assert.ok(!ui.labels().some((l) => /^(Add one more|Remove one)/.test(l)));
  await ui.press("Add Amul Toned Milk, 500 ml, 2 options, 1 l in cart");
  assert.ok(ui.label("500 ml").accessibilityState.checked);
  assert.deepEqual(quantities(ui), [["1 l", 1]]);
});
test("a pack's + doesn't turn into the searched pack's + when both are in the cart", async (t) => {
  const ui = await lateSearchedPack(t, "1 l", "500 ml");
  await ui.press(/^Add one more Amul/);
  assert.deepEqual(quantities(ui), [
    ["1 l", 1],
    ["500 ml", 2],
  ]);
});
test("a searched pack size that is out of stock doesn't replace a shown card's pack", async (t) => {
  const ui = await launch(t);
  await ui.search("Amul Toned Milk 1 l");
  await ui.capture("blinkit", [milk("blinkit", 0, 32)]);
  await ui.capture("zepto", [litre("zepto", 58, false)]);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 500 ml, ₹32, on Blinkit"]);
});
test("a new sort or search picks a card's pack again", async (t) => {
  const ui = await latePack(t);
  const half = ["Amul Toned Milk, 500 ml, ₹32, on Zepto"];
  await ui.press("Sort by price");
  assert.deepEqual(card(ui), half);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 32)]);
  await ui.capture("blinkit", [litre("blinkit", 20)]);
  assert.deepEqual(card(ui), half);
  await ui.press("Sort by price");
  assert.deepEqual(card(ui), ["Amul Toned Milk, 1 l, ₹20, on Blinkit"]);
});
test("a card whose pack no store has in stock gives way to one that can be bought", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [litre("blinkit", 60, false)]);
  ui.label("Amul Toned Milk, 1 l, out of stock");
  await ui.capture("zepto", [milk("zepto", 0, 32)]);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 500 ml, ₹32, on Zepto"]);
});
test("grid ranks fresh offers", async (t) => {
  const ui = await results(t);
  await ui.press("Sort by price");
  assert.deepEqual(
    ui
      .labels()
      .filter((l) => /, ₹\d+, .*on (Blinkit|Zepto)/.test(l))
      .map((l) => l.split(",")[0]),
    [names[0], names[1], names[2]],
  );
  ui.label(/^Mother Dairy Milk, 500 ml, ₹55, on Blinkit/);
  await ui.press("Filter by brand");
  await ui.press("Amul, 1");
  assert.ok(!ui.labels().some((l) => l.startsWith("Nandini")));
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  ui.label("Choose a store");
  await ui.press("Close product");
  await ui.tick(31 * 60000);
  ui.label("Check prices for Amul Toned Milk");
});
test("Ask requires consent and falls back to manual editing at the budget cap", async (t) => {
  const ui = await launch(t);
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "something for breakfast");
  await ui.press("Preview list");
  await ui.press(/^Ask thriftto to read/);
  assert.match(ui.text(), /Use AI for this session\?/);
  assert.equal(ui.requests.length, 0);
  await ui.press("Not now");
  assert.equal(ui.requests.length, 0);
  await ui.press(/^Ask thriftto to read/);
  await ui.press("Allow AI for this session");
  assert.equal(ui.requests.length, 1);
  ui.label("Paste a list");
  assert.match(ui.text(), /Couldn’t read that line/);
});
test("auto-adjust and pinned choice reach cart", async (t) => {
  const ui = await offered(t);
  ui.label(/^Amul .*auto-adjust. Pin to Blinkit/);
  ui.label(/^Nandini .*pinned to Zepto/);
  await ui.press(/^Apply suggestion. Move Amul/);
  ui.label(/^Amul .*auto-adjust. Pin to Zepto/);
  ui.label(/^Nandini .*pinned to Zepto/);
  await ui.press("Close cart");
  await ui.press(/^Add Mother Dairy/);
  await ui.press(/^Add 1 Mother Dairy/);
  await ui.press(/^View cart/);
  // Added with the choice left as it stood.
  ui.label(/^Mother Dairy .*auto-adjust. Pin to Blinkit/);
  await ui.press("Review 2 orders one at a time");
  assert.match(ui.text(), /You pay on each store/);
  await ui.press(/^Checkout on/);
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  await act(async () => job.onError({ nativeEvent: { url: job.source.uri } }));
  await ui.press(/^Continue to/);
  ui.label("I checked my cart on Blinkit");
  assert.match(ui.text(), /Order 1 of 2: Blinkit/);
  assert.deepEqual(
    ui.webs().map((web) => web.source.uri),
    ["https://blinkit.com/"],
  );
});
test("no screen claims a lowest cart without its limit, and no plan speaks of a saving", async (t) => {
  const ui = await results(t);
  const said = [];
  const look = () => said.push(...ui.text().split(" | "), ...ui.labels());
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  look();
  await ui.press("Close product");
  for (const [name, store] of [
    ["Amul", "Zepto"],
    ["Nandini", "Blinkit"],
  ]) {
    await ui.press(new RegExp(`^Add ${name}`));
    look();
    await ui.press(new RegExp(`^${store}, `));
    look();
    await ui.press(new RegExp(`^Add 1 ${name}`));
  }
  await ui.press(/^View cart/);
  look();
  for (const name of ["Amul", "Nandini"]) {
    await ui.press(new RegExp(`^${name} .*Switch to auto-adjust`));
    look();
  }
  await ui.press("Close cart");
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)], "ok", "signed-in");
  await ui.capture("zepto", [milk("zepto", 0, 30)], "ok", "guest");
  await ui.press(/^Amul Toned Milk · .*Zepto/);
  look();
  assert.match(said.join("|"), /All from Blinkit: ₹29 for the items/);
  const limit =
    /Lowest item prices for everything from one store, \d stores checked\. Delivery and fees not included\.$/;
  const claims = [
    ...new Set(
      said.filter((text) =>
        /cheap|recommend|sav(?:e|es|ing|ings) ₹|less than|more than|^lowest \w/i.test(
          text,
        ),
      ),
    ),
  ];
  assert.ok(
    claims.some((text) =>
      /^Lowest item prices for everything from one store, 2/.test(text),
    ),
  );
  assert.doesNotMatch(
    said.join("|"),
    /stimated|less than your|to pay|orders ·/,
  );
  assert.deepEqual(
    claims.filter((text) => !limit.test(text)),
    // These are about one item's price at the stores, not about a basket.
    [
      "Lowest of 2",
      "Lowest of the 2 stores checked",
      "Save ₹1 vs the most expensive store",
      "Zepto, ₹30, +₹1 more than Blinkit, in stock, Seen just now",
      "Blinkit, ₹45, +₹13 more than Zepto, in stock, Seen just now",
    ],
  );
});
test("the cart counts the stores it compared and gives the reason for each other one", async (t) => {
  withInstamart(t);
  const five = ["blinkit", "zepto", "bigbasket", "flipkart-minutes", "jiomart"];
  const ui = await launch(t, false, five);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.capture("bigbasket", []);
  await ui.capture("flipkart", [], "blocked");
  await ui.capture("jiomart", [sampleMilk("jiomart", "30")]);
  await ui.press(/^Add Amul/);
  await ui.press(/^JioMart, ₹30/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  await ui.press(/^Amul .*Switch to auto-adjust/);
  const reasons =
    /Left out: BigBasket \(0 of 1 item\)\. Not compared: Instamart, Amazon Now, Flipkart Minutes\./;
  assert.match(ui.text(), reasons);
  assert.match(
    ui.text(),
    /Lowest item prices for everything from one store, 3 stores checked\./,
  );
});
test("a store that timed out on one item's search is not compared, whatever it said about another", async (t) => {
  withInstamart(t);
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Blinkit, ₹29/);
  await ui.press(/^Add 1 Amul/);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 1, 45)]);
  await ui.tick(120_000);
  // A page in the late place gets its longer time only once the clock stands at its limit.
  await ui.tick(40_000);
  assert.match(ui.text(), /Didn’t load in time/);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
  assert.match(ui.text(), /Not compared: Zepto, Instamart, BigBasket/);
  assert.doesNotMatch(ui.text(), /Zepto \(\d of 2 items\)/);
  // A refresh asks again. Now Zepto answers for both, and has only one.
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  for (let web = ui.webs()[0]; web; web = ui.webs()[0]) {
    const index = /Nandini/.test(decodeURIComponent(web.source.uri)) ? 1 : 0;
    const store = web.source.uri.includes("zepto") ? "zepto" : "blinkit";
    const found = store === "zepto" && index ? [] : [milk(store, index, 40)];
    await ui.capture(store, found);
  }
  assert.match(ui.text(), /Left out: Zepto \(1 of 2 items\)\. Not compared/);
});
test("with the real settings the cart suggests one store by item prices, and shows no total to pay", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Blinkit, ₹45/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
  let text = ui.text();
  assert.match(
    text,
    /Incomplete total \| From ₹45 \| ₹45 items · fees not known/,
  );
  assert.match(text, /Store total \| From ₹45 · fees not known/);
  assert.match(text, /Delivery \| Unknown, shown at store/);
  // It is pinned to Blinkit, as its store was chosen by hand.
  assert.match(text, /All from Zepto: ₹32 for the items\./);
  assert.match(text, /Pinned items stay at their store\./);
  assert.ok(!ui.labels().some((label) => /^Apply suggestion/.test(label)));
  await ui.press(/^Nandini .*Switch to auto-adjust/);
  ui.label(
    /^Apply suggestion\. Move Nandini.* from Blinkit to Zepto\. All from Zepto: ₹32 for the items\. Your cart now: ₹45 for the items\. Lowest item prices for everything from one store, 2 stores checked\. Delivery and fees not included\.$/,
  );
  text = ui.text();
  assert.doesNotMatch(text, /[Ss]ave |cheaper|stimated|2026|₹0|less than/);
  await ui.press(/^Apply suggestion/);
  ui.label(/^Nandini .*auto-adjust. Pin to Zepto/);
  assert.ok(!ui.labels().some((label) => /^Apply suggestion/.test(label)));
});
test("location change invalidates results and session evidence before resync", async (t) => {
  withInstamart(t);
  const ui = await results(t);
  await ui.press(/^Connect your stores/);
  ui.label(/^Blinkit, Connected. Signed in/);
  ui.label(/^Zepto, Connected. Guest/);
  await ui.press(/^Edit default delivery location/);
  await ui.send(
    ui.webs().find((w) => w.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  ui.label(/^Delivery PIN 560002/);
  ui.label(/^Connect your stores. 0 of 7 connected/);
  assert.match(ui.text(), /Syncing locations/);
  assert.ok(!ui.labels().some((l) => /lowest on|Signed in|Guest/.test(l)));
});
const claims = (ui) =>
  [...ui.labels(), ...ui.text().split(" | ")].filter((text) =>
    /lowest|cheapest|only on|not found for/i.test(text),
  );
for (const [name, opener] of [
  ["add", /^Add Amul/],
  ["product", /^Amul Toned Milk, 500 ml/],
])
  test(`an open ${name} sheet takes in a store that answers late`, async (t) => {
    withInstamart(t);
    const ui = await launch(t);
    await ui.search();
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    await ui.press(opener);
    assert.match(ui.text(), /Not compared: Blinkit, Instamart, /);
    assert.deepEqual(claims(ui), []);
    if (name === "product") {
      await ui.press(/^Add Amul.* from Zepto/);
      await ui.press("Increase quantity");
    }
    await ui.capture("blinkit", [milk("blinkit", 0, 28)]);
    assert.match(ui.text(), /Not compared: Instamart, BigBasket, /);
    assert.doesNotMatch(ui.text(), /Not compared: Blinkit/);
    ui.label(
      name === "add"
        ? /^Blinkit, ₹28, lowest of the 2 stores checked, /
        : /^Blinkit, ₹28.*, lowest of the 2 stores checked/,
    );
    ui.label(name === "add" ? /^Zepto, ₹30, \+₹2/ : /^Zepto, ₹30/);
    // The tile behind the sheet and one row in it.
    assert.match(ui.text(), /Lowest of 2/);
    assert.match(ui.text(), /Lowest of the 2 stores checked/);
    // What the user had open stays chosen.
    if (name === "product") {
      assert.equal(ui.label(/^Zepto, ₹30/).accessibilityState.checked, true);
      ui.label(/^2 items · ₹60 .* from Zepto/);
    }
  });
test("a late store turns the lowest of two into the lowest of three", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, [
    "blinkit",
    "zepto",
    "instamart",
    "jiomart",
  ]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 31)]);
  assert.doesNotMatch(ui.text(), /Lowest/);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  assert.match(ui.text(), /Lowest of 2/);
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Lowest of the 2 stores checked/);
  ui.label(/^Zepto, ₹30, lowest of the 2 stores checked/);
  await ui.capture("swiggy", [instamartMilk]);
  assert.match(ui.text(), /Lowest of 3/);
  assert.match(ui.text(), /Not compared: BigBasket, [^|]*JioMart\./);
  ui.label(/^Instamart, ₹29, lowest of the 3 stores checked/);
  ui.label(/^Zepto, ₹30, \+₹1 more than Instamart/);
});
test("Minutes stays a known store after it opens again", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 30)]);
  await ui.capture("flipkart", "closed:3:00 PM");
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Blinkit/);
  await ui.tick(31 * 60_000);
  // Its setup is waiting; a search now goes first and doesn't ask Minutes.
  await ui.press("Compare prices");
  await ui.capture("blinkit", [milk("blinkit", 0, 30)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Blinkit/);
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Not compared: [^|]*Flipkart Minutes[^|]*\./);
  assert.deepEqual(claims(ui), []);
});
test("Minutes' sign-in answer keeps it connected in a search, and not in the setup, whose row opens its sign-in", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 30)]);
  await ui.capture("flipkart", [], "login");
  await openStores(ui);
  assert.equal(count(ui), "Connect your stores. 2 of 7 connected");
  ui.label(/^Flipkart Minutes, Sign in on the store/);
  await ui.press("Sync location to all stores");
  // The stores before it don't load.
  for (let i = 0; !pageOf(ui, "flipkart") && i < 40; i++) {
    const [web] = ui.webs();
    if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
    else await ui.tick(0);
  }
  await answerSync(ui, () => pageOf(ui, "flipkart"), "login");
  ui.label(/^Flipkart Minutes, Sign in\./);
  await ui.press(/^Flipkart Minutes, Sign in\./);
  ui.label("Done with Flipkart Minutes");
  // The address page has no way to sign in: Flipkart's sign-in form does.
  assert.equal(
    pageOf(ui, "flipkart").source.uri,
    "https://www.flipkart.com/account/login",
  );
  assert.match(
    ui.text(),
    /Sign in to Flipkart Minutes to see prices. Tap Done to choose your delivery location./,
  );
});

test("a search during the setup for a new area names the stores that aren't set up yet", async (t) => {
  const ui = await results(t);
  await ui.press(/^Connect your stores/);
  await ui.press(/^Edit default delivery location/);
  await ui.send(
    ui.webs().find((w) => w.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  const web = ui.webs().find((w) => w.source.uri.includes("blinkit"));
  const script = await ui.load(web);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(web, `thriftto-location:${token}:synced`);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Not compared: Zepto, /);
  assert.deepEqual(claims(ui), []);
});
const hostOf = (web) => web.source.uri && new URL(web.source.uri).hostname;
/** The pages that set a store's location, by host. No store may have two pages of any kind. */
function syncing(ui) {
  const pages = ui.webs().filter(hostOf);
  const stores = pages.map(hostOf);
  assert.deepEqual(stores, [...new Set(stores)], "two pages for one store");
  return pages
    .filter((web) => web.injectedJavaScript?.includes("location-ready"))
    .map(hostOf);
}
const pageOf = (ui, store) =>
  ui.webs().find((web) => hostOf(web)?.includes(store));
async function pickArea(ui, lat = 12) {
  await ui.send(
    ui.webs().find((web) => web.source.html),
    JSON.stringify({ lat, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
}
/** One store confirms its place and shows a price there. */
async function syncOne(ui, store, items) {
  const script = await ui.load(pageOf(ui, store));
  const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(pageOf(ui, store), `thriftto-location:${target.token}:synced`);
  syncing(ui);
  await ui.capture(store, items ?? [milk(store, 0, 29)]);
  return target;
}
/** The stores between Zepto and Instamart, which comes last, each ask the user to set the place. */
async function reachInstamart(ui) {
  for (const store of ["bigbasket", "amazon", "flipkart", "jiomart"]) {
    await ui.tick(0);
    await answerSync(ui, () => pageOf(ui, store), "address");
  }
  await ui.tick(0);
}
/** The page that reads a store's place again. It is told to change nothing there. */
async function reread(ui, store, answer = "synced") {
  const script = await ui.load(pageOf(ui, store));
  const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  assert.equal(target.check, true);
  await ui.send(
    pageOf(ui, store),
    `thriftto-location:${target.token}:${answer}`,
  );
}

test("a first search doesn't end the setup of the other stores", async (t) => {
  const ui = await launch(t, true);
  await pickArea(ui);
  await syncOne(ui, "blinkit");
  assert.deepEqual(syncing(ui), ["www.zepto.com", "www.bigbasket.com"]);
  await ui.load(pageOf(ui, "zepto"));
  await ui.press("Close store list");
  await ui.change("Search groceries", "milk");
  assert.ok(syncing(ui).includes("www.zepto.com"), "typing leaves it alone");
  await ui.press("Compare prices");
  // The search has the phone to itself.
  assert.deepEqual(syncing(ui), []);
  const waiting = () => {
    for (const name of ["Zepto", "JioMart", "Amazon Now"])
      assert.ok(has(ui, `${name}: Syncing…`), name);
    assert.doesNotMatch(
      ui.labels().join(" | "),
      /Sign in to Amazon Now|Set your delivery address on JioMart/,
    );
  };
  waiting();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
  waiting();
  // The store that was cut short starts again.
  assert.equal(syncing(ui)[0], "www.zepto.com");
  const target = await syncOne(ui, "zepto");
  assert.equal(target.pin, "560002");
  await openStores(ui);
  ui.label(/^Zepto, Connected/);
  assert.match(ui.text(), /Syncing locations/);
  assert.ok(syncing(ui).length);
});

test("the setup waits while the cart is open and goes on after it", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  assert.equal(syncing(ui)[0], "blinkit.com");
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close cart");
  assert.equal(syncing(ui)[0], "blinkit.com");
});

test("leaving a search stops it, and the setup goes on", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  assert.deepEqual(syncing(ui), []);
  assert.match(pageOf(ui, "blinkit").source.uri, /[?]q=/);
  await ui.change("Search groceries", "mil");
  assert.ok(!ui.webs().some((web) => /[?]q(uery)?=/.test(web.source.uri)));
  assert.equal(syncing(ui)[0], "blinkit.com");
});

test("a new area or a disconnected store still ends the setup that was waiting", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  assert.deepEqual(syncing(ui), []);
  assert.doesNotMatch(ui.text(), /Syncing/);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
  await openStores(ui);
  await ui.press(/^Edit default delivery location/);
  await pickArea(ui);
  // The old area's price is gone, and only the new area is set.
  await ui.press("Close store list");
  assert.ok(!ui.hasPriceTile());
  // Blinkit was disconnected, so the new area's setup begins with Zepto.
  const target = await syncOne(ui, "zepto");
  assert.equal(target.pin, "560002");
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
});

test("Instamart's kept search page closes before its setup goes on", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["instamart"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
  await reachInstamart(ui);
  await ui.press("Close store list");
  await ui.search();
  for (const store of ["blinkit", "zepto"]) await ui.capture(store);
  await ui.capture("swiggy", [instamartMilk]);
  ui.label("Instamart: 1 found");
  await ui.tick(0);
  assert.deepEqual(syncing(ui), ["www.swiggy.com"]);
});

/**
 * Sets the first place. The first try of each store that has a location question of its own ends as `end`
 * says, and `next` follows each other page; it returns which of their tries were told that the place was just set.
 */
async function placedTries(t, end, next) {
  const ui = await launch(t, true);
  await pickArea(ui);
  const tries = { bigbasket: [], swiggy: [] };
  for (let i = 0; i < 80; i++) {
    const web = ui
      .webs()
      .find((web) => web.injectedJavaScript?.includes("location-ready"));
    if (!web) {
      await ui.tick(0);
      continue;
    }
    const script = await ui.load(web);
    const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    const store = Object.keys(tries).find((name) => hostOf(web).includes(name));
    if (store) tries[store].push(!!target.placed);
    if (store && tries[store].length === 1) await end(ui, web, target.token);
    else {
      await ui.send(web, `thriftto-location:${target.token}:address`);
      await next?.(ui);
    }
  }
  return tries;
}
const pageError = (_, web) =>
  act(async () => web.onError({ nativeEvent: { url: web.source.uri } }));
for (const [name, end] of [
  ["failed to load", pageError],
  ["stayed silent", (ui) => ui.tick(61_000)],
])
  test(`after a page that ${name}, the setup's second try may still answer the location question`, async (t) => {
    withInstamart(t);
    assert.deepEqual(await placedTries(t, end), {
      bigbasket: [true, true],
      swiggy: [true, true],
    });
  });
test("a location question that was answered once is not answered again by the setup's second try", async (t) => {
  withInstamart(t);
  const tries = await placedTries(t, async (ui, web, token) => {
    await ui.send(web, `thriftto-location:${token}:shared:0`);
    await pageError(ui, web);
  });
  assert.deepEqual(tries, { bigbasket: [true, false], swiggy: [true, false] });
});
/** The user opens Blinkit's own page, which holds the set-up, and is back from it `ms` later. */
async function hold(ui, ms) {
  await openStores(ui);
  await ui.press(/^Blinkit, Set location/);
  await ui.appState("background");
  await ui.tick(ms);
  await ui.appState("active");
  await ui.press("Close Blinkit");
}
for (const [when, ms, may] of [
  ["just under five minutes", 299_999, true],
  ["five minutes", 300_000, false],
  ["ten hours", 36_000_000, false],
]) {
  const does = may ? "may still answer" : "doesn't answer";
  test(`a store's first try ${when} after the place was chosen ${does} the location question`, async (t) => {
    withInstamart(t);
    let first = true;
    const tries = await placedTries(
      t,
      (ui, web, token) => ui.send(web, `thriftto-location:${token}:address`),
      async (ui) => {
        if (first) await hold(ui, ms);
        first = false;
      },
    );
    assert.deepEqual(tries, { bigbasket: [may], swiggy: [may] });
  });
  test(`a store's second try ${when} after the place was chosen ${does} the location question`, async (t) => {
    withInstamart(t);
    let failed = 0;
    const tries = await placedTries(t, async (ui, web) => {
      await pageError(ui, web);
      if (++failed === 2) await hold(ui, ms);
    });
    assert.deepEqual(tries, { bigbasket: [true, may], swiggy: [true, may] });
  });
}
test("a store whose try was cut off by leaving the app for hours doesn't answer the location question in the new try", async (t) => {
  const { bigbasket } = await placedTries(t, async (ui, web, token) => {
    if (!hostOf(web).includes("bigbasket"))
      return ui.send(web, `thriftto-location:${token}:address`);
    await ui.appState("background");
    // The phone stops the timers meanwhile.
    t.mock.timers.setTime(Date.now() + 36_000_000);
    await ui.appState("active");
  });
  assert.deepEqual(bigbasket, [true, false]);
});
test("a store that refuses gets no second try at its location question", async (t) => {
  withInstamart(t);
  const tries = await placedTries(t, (_, web) =>
    act(async () =>
      web.onHttpError({
        nativeEvent: { url: web.source.uri, statusCode: 403 },
      }),
    ),
  );
  assert.deepEqual(tries, { bigbasket: [true], swiggy: [true] });
});

test("an Instamart setup cut short after its place was accepted only checks prices again", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
  await reachInstamart(ui);
  await answerSync(ui, () => pageOf(ui, "swiggy"), "synced");
  await ui.press("Close store list");
  await ui.search();
  assert.ok(!pageOf(ui, "swiggy"));
  for (const store of ["blinkit", "zepto"]) await ui.capture(store);
  // Its header doesn't change a second time, so the place can't be proven twice.
  assert.match(pageOf(ui, "swiggy").source.uri, /search[?]query=milk/);
  await ui.capture("swiggy", [instamartMilk]);
  await openStores(ui);
  ui.label(/^Instamart, Connected/);
});

test("an accepted Instamart place is not taken over once its own page was open", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["instamart"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
  await reachInstamart(ui);
  await answerSync(ui, () => pageOf(ui, "swiggy"), "synced");
  await ui.press("Close store list");
  await ui.search();
  for (const store of ["blinkit", "zepto"]) await ui.capture(store);
  await ui.capture("swiggy", [instamartMilk]);
  await ui.press(/^Amul Toned Milk, 500 ml/);
  await ui.press(/^Buy Amul/);
  await ui.press("Close Instamart");
  await ui.tick(0);
  assert.equal(pageOf(ui, "swiggy").source.uri, instamart);
});

test("the setup waits while a product is open on its store's page", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto");
  assert.equal(syncing(ui)[0], "blinkit.com");
  await ui.press(/^Amul Toned Milk, 500 ml/);
  await ui.press(/^Buy Amul/);
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close Blinkit");
  assert.equal(syncing(ui)[0], "blinkit.com");
});

test("the setup waits for a shopping list's search too", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "500 ml milk");
  await ui.press("Preview list");
  assert.equal(syncing(ui)[0], "blinkit.com");
  await ui.press(/^Search stores for/);
  assert.deepEqual(syncing(ui), []);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.press("Close shopping list");
  assert.equal(syncing(ui)[0], "blinkit.com");
});

/** A setup in which Blinkit has asked for a sign-in and the other stores still wait. */
async function signInAsked(t) {
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await answerSync(ui, () => pageOf(ui, "blinkit"), "login");
  ui.label(/^Blinkit, Sign in/);
  return ui;
}
const unreadable = JSON.stringify({
  type: "thriftto-capture",
  page: "ok",
  candidates: [],
  diagnostic: { cards: 0, reason: "parserError" },
});
const othersGoOn = async (ui) => {
  assert.equal(syncing(ui)[0], "www.zepto.com");
  await syncOne(ui, "zepto");
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
};
test("signing in to a store from its chip lets the setup of the others go on", async (t) => {
  withInstamart(t);
  const ui = await signInAsked(t);
  await ui.press("Close store list");
  await ui.search();
  await ui.press("Sign in to Blinkit");
  ui.label("Done with Blinkit");
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close Blinkit");
  await othersGoOn(ui);
});

test("signing in to a store from the list lets the setup of the others go on", async (t) => {
  withInstamart(t);
  const ui = await signInAsked(t);
  await ui.press(/^Blinkit, Sign in/);
  ui.label("Done with Blinkit");
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close Blinkit");
  assert.match(ui.text(), /Syncing locations/);
  ui.label(/^Blinkit, Sign in/);
  await othersGoOn(ui);
});

test("a store tapped while it waits for the setup leaves it and never has two pages", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", unreadable);
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.zepto.com"]);
  await ui.press("Zepto: couldn’t read this store’s results. Opens Zepto.");
  assert.ok(pageOf(ui, "zepto"));
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close Zepto");
  // What is left for it is a look at its place, and then it is done.
  await reread(ui, "zepto");
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.bigbasket.com"]);
});

test("an address page left open holds the setup, which goes on as soon as it closes", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await answerSync(ui, () => pageOf(ui, "blinkit"), "address");
  await ui.press(/^Blinkit, Set location/);
  assert.deepEqual(syncing(ui), []);
  await ui.tick(30 * 60_000);
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close Blinkit");
  // Nobody is left waiting without a word.
  for (const name of ["Zepto", "Instamart", "BigBasket", "JioMart"])
    ui.label(new RegExp(`^${name}, Syncing…`));
  await othersGoOn(ui);
});

test("Done on a store's page during the setup keeps the search on the screen", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", unreadable);
  await ui.press("Zepto: couldn’t read this store’s results. Opens Zepto.");
  await ui.load(pageOf(ui, "zepto"));
  await ui.press("Done with Zepto");
  await answerSync(ui, () => pageOf(ui, "zepto"), "synced");
  await ui.capture("zepto", [milk("zepto", 0, 27)]);
  // Only Zepto is searched once more, and the setup waits for it.
  assert.deepEqual(syncing(ui), []);
  assert.ok(!pageOf(ui, "blinkit"));
  await ui.capture("zepto", [milk("zepto", 0, 27)]);
  assert.match(ui.text(), /₹27/);
  assert.match(ui.text(), /Lowest of 2/);
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.bigbasket.com"]);
});

test("a store that connects after a search counts as not compared until the next one", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await shows(ui, "blinkit", ["Sample Heights"]);
  await ui.capture("blinkit", [milk("blinkit", 0, 25)]);
  ui.label(/^Blinkit, Check your area.*Location not confirmed/);
  // Ends this setup, so that a second one can start.
  for (let i = 0; i < 20 && ui.webs().length; i++) await ui.tick(60_000);
  await ui.press("Sync location to all stores");
  await syncOne(ui, "zepto");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 25)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label("Blinkit: 1 found. Location not confirmed. Check Blinkit’s place");
  await syncOne(ui, "blinkit");
  // Its price from before went, so nothing may say that it was checked.
  assert.ok(!has(ui, "Blinkit: 1 found"));
  assert.match(ui.text(), /Not compared: 6 stores/);
  await ui.press("Add Amul Toned Milk, 500 ml");
  assert.match(ui.text(), /Not compared: Blinkit, /);
  assert.doesNotMatch(ui.labels().join(" | "), /Blinkit, Not found/);
});

test("a failed search is forgotten once the setup has connected the store again", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", unreadable);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await openStores(ui);
  await syncOne(ui, "blinkit");
  ui.label(/^Blinkit, Connected/);
  ui.label(/^Zepto, Syncing…/);
  await ui.press("Close store list");
  ui.label("Zepto: 1 found");
});

test("declining another area leaves the setup running", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press(/^Edit default delivery location/);
  await pickArea(ui);
  await ui.press("Keep 560001");
  assert.match(ui.text(), /Syncing locations/);
  assert.equal((await syncOne(ui, "blinkit")).pin, "560001");
});

/** A first setup with no store ready yet, and a search for milk. */
async function searchTooEarly(t) {
  const ui = await launch(t, true);
  await pickArea(ui);
  await ui.press("Close store list");
  await ui.search();
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.zepto.com"]);
  return ui;
}
const searching = (ui) =>
  uris(ui).filter((uri) => uri && /[?]q(uery)?=/.test(uri)).length;
test("a search before any store is ready runs once the first one connects", async (t) => {
  const ui = await searchTooEarly(t);
  await syncOne(ui, "blinkit");
  assert.deepEqual(syncing(ui), []);
  assert.equal(searching(ui), 1);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
  // Once: the next store only joins the setup.
  await syncOne(ui, "zepto");
  assert.equal(searching(ui), 0);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
});

async function focusBox(ui) {
  await act(async () => ui.label("Search groceries").onFocus());
}
/** A tap that took the focus away has been handled by the end of this. */
async function leaveBox(ui) {
  await act(async () => ui.label("Search groceries").onBlur());
  await ui.tick(500);
}
test("an early search waits while the search box is in use and runs once it is left", async (t) => {
  const ui = await searchTooEarly(t);
  await focusBox(ui);
  await syncOne(ui, "blinkit");
  assert.equal(searching(ui), 0);
  await syncOne(ui, "zepto");
  await leaveBox(ui);
  assert.equal(searching(ui), 2, "one page for each store");
  for (const store of ["blinkit", "zepto"])
    await ui.capture(store, [milk(store, 0, 29)]);
  await focusBox(ui);
  await leaveBox(ui);
  assert.equal(searching(ui), 0, "only once");
});

test("an early search runs although the search box was used before the first store connects", async (t) => {
  const ui = await searchTooEarly(t);
  await focusBox(ui);
  await leaveBox(ui);
  await syncOne(ui, "blinkit");
  assert.equal(searching(ui), 1);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
  await syncOne(ui, "zepto");
  assert.equal(searching(ui), 0, "only once");
});

/** What can come between an early search and the first store. */
const meanwhile = {
  "30 seconds in the background": async (ui) => {
    await ui.appState("background");
    await ui.tick(30_000);
    await ui.appState("active");
  },
};
for (const [name, happens] of Object.entries(meanwhile))
  for (const focus of [false, true])
    test(`an early search survives ${name}${focus ? ", with the focus given back to the search box" : ""}`, async (t) => {
      const ui = await searchTooEarly(t);
      if (focus) await focusBox(ui);
      await happens(ui);
      if (focus) {
        await focusBox(ui);
        await leaveBox(ui);
      }
      await syncOne(ui, "blinkit");
      assert.equal(searching(ui), 1);
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
      await syncOne(ui, "zepto");
      assert.equal(searching(ui), 0, "only once");
    });

/** Places that work with a store themselves. One tap leads there right after the box is left. */
const elsewhere = {
  "a store's page": [
    async (t) => {
      const ui = await searchTooEarly(t);
      await openStores(ui);
      return ui;
    },
    /^Blinkit, Connected/,
    "Close Blinkit",
  ],
  "the cart": [
    async (t) => {
      const ui = await launch(t, false, ["blinkit"]);
      await ui.search();
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.press(/^Add Amul/);
      await ui.press(/^Add 1 Amul/);
      await openStores(ui);
      await ui.press("Disconnect Blinkit");
      await answer(ui, "Disconnect");
      await ui.press("Sync location to all stores");
      await ui.press("Close store list");
      await ui.search();
      return ui;
    },
    /^View cart/,
    "Close cart",
    // Blinkit was disconnected, so the setup begins with Zepto.
    "zepto",
  ],
};
for (const [name, [start, open, close, first = "blinkit"]] of Object.entries(
  elsewhere,
))
  test(`an early search waits behind ${name} and runs once it is closed`, async (t) => {
    const ui = await start(t);
    await focusBox(ui);
    await syncOne(ui, first);
    await act(async () => ui.label("Search groceries").onBlur());
    await ui.press(open);
    await ui.tick(500);
    assert.equal(searching(ui), 0);
    await ui.press(close);
    assert.equal(searching(ui), 1);
    await ui.capture(first, [milk(first, 0, 29)]);
    await ui.tick(500);
    assert.equal(searching(ui), 0, "only once");
  });

test("a suggestion tapped while an early search waits is the only search", async (t) => {
  const ui = await searchTooEarly(t);
  await focusBox(ui);
  await syncOne(ui, "blinkit");
  await act(async () => ui.label("Search groceries").onBlur());
  assert.equal(searching(ui), 0, "the tap comes first");
  await ui.press(/^Search for Milk, recent search/i);
  await ui.tick(500);
  assert.equal(searching(ui), 1);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  assert.equal(searching(ui), 0);
});

for (const [name, leave] of [
  ["changed", (ui) => ui.change("Search groceries", "mil")],
  [
    "changed and typed again",
    async (ui) => {
      await focusBox(ui);
      await ui.change("Search groceries", "mil");
      await ui.change("Search groceries", "milk");
      await leaveBox(ui);
    },
  ],
  [
    "emptied in the box",
    async (ui) => {
      await focusBox(ui);
      await ui.change("Search groceries", "");
      await leaveBox(ui);
    },
  ],
  ["cleared", (ui) => ui.press("Clear search")],
  [
    "left for another area",
    async (ui) => {
      await openStores(ui);
      await ui.press(/^Edit default delivery location/);
      await pickArea(ui, 13);
      await ui.press("Close store list");
    },
  ],
])
  test(`an early search that was ${name} doesn't run later`, async (t) => {
    const ui = await searchTooEarly(t);
    await leave(ui);
    await syncOne(ui, "blinkit");
    assert.equal(searching(ui), 0);
    assert.ok(syncing(ui).includes("www.zepto.com"));
  });

test("a search whose only answer goes when its store connects runs again", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", unreadable);
  await syncOne(ui, "blinkit");
  assert.equal(searching(ui), 1);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
});

const lowestOf2 = "Lowest of 2";
const asks = "Blinkit: 3 found. Location not confirmed. Check Blinkit’s place";
/** Ways to be on Blinkit's own page, where its address can be changed. */
const visits = {
  "a product's page": async (ui) => {
    await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
    await ui.press(/^Buy Amul/);
    await ui.press("Close Blinkit");
  },
  "its sign-in page": async (ui) => {
    await openStores(ui);
    await ui.press("Check sign-in on Blinkit");
    await ui.press("Close Blinkit");
    await ui.press("Close store list");
  },
  "its address page": async (ui) => {
    await openStores(ui);
    await ui.press(/^Blinkit, Connected/);
    await ui.press("Close Blinkit");
    await ui.press("Close store list");
  },
};
for (const [name, visit] of Object.entries(visits)) {
  test(`after ${name} a store's prices count again only once its place is read`, async (t) => {
    const ui = await results(t);
    assert.ok(ui.text().includes(lowestOf2));
    await visit(ui);
    // The old price stays visible but is no longer the lowest.
    ui.label(asks);
    ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
    assert.ok(!ui.text().includes(lowestOf2));
    // It was only looked at, so all is as before without a tap, a search or a setup.
    assert.deepEqual(syncing(ui), ["blinkit.com"]);
    await reread(ui, "blinkit");
    assert.deepEqual(uris(ui), []);
    ui.label("Blinkit: 3 found");
    ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest of .* on Blinkit/);
    assert.ok(ui.text().includes(lowestOf2));
  });

  test(`after ${name} a store that shows another place stays unconfirmed`, async (t) => {
    const ui = await results(t);
    await visit(ui);
    await reread(ui, "blinkit", "manual");
    await ui.tick(60_000);
    assert.deepEqual(uris(ui), [], "one look, no more");
    ui.label(asks);
    assert.ok(!ui.text().includes(lowestOf2));
    // Nor do the prices of a new search count.
    await ui.press("Compare prices");
    await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
    assert.ok(!ui.text().includes(lowestOf2));
    // The store's own check is still there, and sets the place.
    await ui.press(/^Blinkit: 1 found. Location not confirmed/);
    await ui.press("Open Blinkit to check its place");
    ui.label("Done with Blinkit");
  });
}

/** Blinkit's cart page, reached from the app's cart. */
async function atCheckout(t) {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  await toCheckout(ui);
  return ui;
}
async function toCheckout(ui) {
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  await act(async () => job.onError({ nativeEvent: { url: job.source.uri } }));
  await ui.press(/^Continue to/);
  assert.deepEqual(uris(ui), ["https://blinkit.com/"]);
}
test("after a store's checkout its place is read behind the open cart", async (t) => {
  const ui = await atCheckout(t);
  await ui.press("Close Blinkit");
  ui.label("Close cart");
  const doubt = /Location not confirmed/;
  assert.match(ui.text(), doubt);
  assert.deepEqual(syncing(ui), ["blinkit.com"]);
  await reread(ui, "blinkit");
  assert.doesNotMatch(ui.text(), doubt);
  assert.doesNotMatch(ui.text(), /just set up/);
});

test("a cart that works on a store's page holds the look at its place", async (t) => {
  const ui = await atCheckout(t);
  await ui.press("Close Blinkit");
  assert.deepEqual(syncing(ui), ["blinkit.com"]);
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close cart");
  assert.deepEqual(syncing(ui), ["blinkit.com"]);
});

test("a store's place is already in doubt while its page is open, also for the next start", async (t) => {
  const ui = await results(t);
  await openStores(ui);
  await ui.press("Check sign-in on Blinkit");
  const { unshown } = JSON.parse(
    await ui.storage.getItem("thriftto.storeAccess"),
  );
  assert.deepEqual(unshown, ["blinkit"]);
});

test("a look at a place that doesn't load gets one more try, and the store stays", async (t) => {
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  for (const left of [["blinkit.com"], []]) {
    const page = pageOf(ui, "blinkit");
    await act(async () => page.onError({ nativeEvent: { url: "" } }));
    assert.deepEqual(syncing(ui), left);
  }
  ui.label(asks);
});

test("a new area ends the look at the old one's place", async (t) => {
  withInstamart(t);
  withAutomaticSteps(t);
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  const old = pageOf(ui, "blinkit");
  const script = await ui.load(old);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await openStores(ui);
  await ui.press(/^Edit default delivery location/);
  await pickArea(ui);
  await ui.send(old, `thriftto-location:${token}:synced`);
  assert.equal(count(ui), "Connect your stores. 0 of 7 connected");
  const target = await syncOne(ui, "blinkit");
  assert.equal(target.check, false);
  assert.equal(target.pin, "560002");
  ui.label(/^Blinkit, Connected$/);
});

test("disconnecting a store ends the look at its place, not at another's", async (t) => {
  const ui = await results(t);
  await openStores(ui);
  for (const name of ["Blinkit", "Zepto"]) {
    await ui.press(`Check sign-in on ${name}`);
    await ui.press(`Close ${name}`);
  }
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.zepto.com"]);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  assert.deepEqual(syncing(ui), ["www.zepto.com"]);
  await reread(ui, "zepto");
  ui.label(/^Zepto, Connected$/);
});

test("prices read while the place was in doubt go when the store's page opens again", async (t) => {
  withInstamart(t);
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  await ui.press("Compare prices");
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  assert.match(ui.text(), /Location not confirmed/);
  // There the address can change back, and then the next look would confirm them.
  await visits["its sign-in page"](ui);
  await reread(ui, "blinkit");
  assert.match(ui.text(), /Not compared: 6 stores/);
  await ui.press("Add Amul Toned Milk, 500 ml");
  assert.doesNotMatch(ui.text(), /₹20/);
});

test("prices read after the visit count once the place turns out right", async (t) => {
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  await ui.press("Compare prices");
  assert.deepEqual(syncing(ui), []);
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await reread(ui, "blinkit");
  ui.label(/^Amul Toned Milk, 500 ml, ₹20, lowest of .* on Blinkit/);
  assert.ok(ui.text().includes(lowestOf2));
});

const minutesMilk = {
  ...milk("zepto", 0, 25),
  productId: "SAMPLE1234567890",
  productUrl:
    "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
};
/** What a store's own page can end with, other than a new price. */
const failedChecks = {
  "closing it halfway": async () => {},
  "a price check that fails": (ui, store) => ui.capture(store, unreadable),
  "a page that isn't ready in time": (ui) => ui.tick(60_000),
  "a sign-in": (ui, store) => ui.capture(store, [], "login"),
  "a refusal": (ui, store) => ui.capture(store, [], "blocked"),
  "a check page": (ui, store) => ui.capture(store, [], "captcha"),
};
const hosts = {
  instamart: "swiggy",
  "amazon-now": "amazon",
  "flipkart-minutes": "flipkart",
};
/** `store` and one other store have answered "milk", and the page of `store` has read its place. */
async function atOwnPage(t, store) {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const other = store === "zepto" ? "blinkit" : "zepto";
  const ui = await launch(t, false, [store, other]);
  const host = hosts[store] ?? store;
  const item = sampleMilk(store, "29");
  await ui.search();
  for (const name of PROVIDERS.filter((p) => p === store || p === other))
    if (name === store) await ui.capture(host, [item]);
    else await ui.capture(other, [milk(other, 0, 30)]);
  await openStores(ui);
  await ui.press(new RegExp(`^${STORES[store].name}, Connected`));
  await ui.tick(0);
  await answerSync(ui, () => pageOf(ui, host), "synced");
  return { ui, host, name: STORES[store].name, other };
}
const productPages = {
  bigbasket: ["https://www.bigbasket.com/pd/123456/sample-milk", "123456"],
  "amazon-now": ["https://www.amazon.in/dp/SAMPLE1234", "SAMPLE1234"],
  jiomart: ["https://www.jiomart.com/product/sample-milk-abc123-999", "999"],
};
function sampleMilk(store, priceInr) {
  if (store === "blinkit" || store === "zepto") return milk(store, 0, priceInr);
  if (store === "instamart") return { ...instamartMilk, priceInr };
  if (store === "flipkart-minutes") return { ...minutesMilk, priceInr };
  const [productUrl, productId] = productPages[store];
  return {
    ...milk("zepto", 0, priceInr),
    productId,
    productUrl,
    quickService: true,
  };
}
for (const store of PROVIDERS) {
  for (const [what, fail] of Object.entries(failedChecks))
    test(`${store}: ${what} on its own page keeps the prices already read`, async (t) => {
      if (store === "instamart") withInstamart(t);
      const { ui, host, name } = await atOwnPage(t, store);
      await fail(ui, host);
      await ui.press(`Close ${name}`);
      ui.label(new RegExp(`^${name}, `));
      ui.label(`Disconnect ${name}`);
      await ui.press("Close store list");
      ui.label(new RegExp(`^${name}: 1 found`));
      await ui.press("Add Amul Toned Milk, 500 ml");
      ui.label(new RegExp(`^${name}, ₹29`));
    });
  test(`${store}: new prices after a visit to its own page replace the old ones`, async (t) => {
    if (store === "instamart") withInstamart(t);
    const { ui, host, name, other } = await atOwnPage(t, store);
    // The set-up's own check, then the search on the screen, for this store alone.
    await ui.capture(host, [sampleMilk(store, "27")]);
    await ui.capture(host, [sampleMilk(store, "27")]);
    assert.ok(!pageOf(ui, other));
    if (has(ui, "Close store list")) await ui.press("Close store list");
    ui.label(new RegExp(`^${name}: 1 found`));
    await ui.press("Add Amul Toned Milk, 500 ml");
    ui.label(new RegExp(`^${name}, ₹27`));
    assert.doesNotMatch(ui.text(), /₹29/);
  });
}
/** Blinkit, Zepto and BigBasket answered a search, but for the stores in `open`. */
async function searchedThree(t, open = []) {
  const stores = ["blinkit", "zepto", "bigbasket"];
  const ui = await launch(t, false, stores);
  await ui.search();
  for (const [store, price] of [
    ["blinkit", "29"],
    ["zepto", "30"],
    ["bigbasket", "35"],
  ])
    if (!open.includes(store))
      await ui.capture(store, [sampleMilk(store, price)]);
  return ui;
}
/** The store's own page, its Done, and the price check of that set-up. */
async function setAgain(ui, store) {
  await openStores(ui);
  await ui.press(new RegExp(`^${STORES[store].name}, Connected`));
  await ui.tick(0);
  await answerSync(ui, () => pageOf(ui, store), "synced");
  await ui.capture(store, [sampleMilk(store, "27")]);
  if (has(ui, "Close store list")) await ui.press("Close store list");
}
/** The loads of each of the three stores since `before`. */
const since = (ui, before) => {
  const now = loadsByStore(ui);
  return ["blinkit", "zepto", "bigbasket"].map((p) => now[p] - before[p]);
};
test("Done at one store searches that store alone, however often, and the others' prices stay", async (t) => {
  const ui = await searchedThree(t);
  for (let times = 1; times < 4; times++) {
    const before = loadsByStore(ui);
    await setAgain(ui, "zepto");
    ui.label("Blinkit: 1 found");
    ui.label("BigBasket: 1 found");
    ui.label("Zepto: Searching…");
    assert.ok(ui.hasPriceTile());
    await ui.capture("zepto", [sampleMilk("zepto", `2${times}`)]);
    await ui.tick(600_000);
    // Its own page, the check for prices there, and the search on the screen.
    assert.deepEqual(since(ui, before), [0, 3, 0]);
    ui.label("Zepto: 1 found");
    assert.match(ui.text(), new RegExp(`₹2${times}`));
  }
});
test("a store that is still loading goes on while the user sets the place of another", async (t) => {
  const ui = await searchedThree(t, ["bigbasket"]);
  const before = loadsByStore(ui);
  assert.equal(before.bigbasket, 1);
  await setAgain(ui, "zepto");
  ui.label("BigBasket: Searching…");
  await ui.capture("bigbasket", [sampleMilk("bigbasket", "20")]);
  await ui.capture("zepto", [sampleMilk("zepto", "27")]);
  await ui.tick(600_000);
  assert.deepEqual(since(ui, before), [0, 3, 0]);
  ui.label(/₹20, lowest of the 3 stores checked on BigBasket/);
  for (const name of ["Blinkit", "Zepto", "BigBasket"])
    ui.label(`${name}: 1 found`);
});
test("Done at a second store while the first one's search goes on costs neither a load more", async (t) => {
  const ui = await searchedThree(t);
  const before = loadsByStore(ui);
  await setAgain(ui, "zepto");
  await setAgain(ui, "blinkit");
  ui.label("Zepto: Searching…");
  ui.label("Blinkit: Searching…");
  await ui.capture("zepto", [sampleMilk("zepto", "27")]);
  await ui.tick(0);
  await ui.capture("blinkit", [sampleMilk("blinkit", "26")]);
  await ui.tick(600_000);
  assert.deepEqual(since(ui, before), [3, 3, 0]);
  for (const name of ["Blinkit", "Zepto", "BigBasket"])
    ui.label(`${name}: 1 found`);
});
test("a yes to one store loads no other, and prices from before another header don't come back", async (t) => {
  const ui = await unsureZepto(t);
  const before = loadsByStore(ui);
  await sayYes(ui);
  await ui.press("Close store list");
  ui.label("Blinkit: 3 found");
  assert.match(ui.text(), /₹29/);
  assert.doesNotMatch(ui.text(), /₹30/);
  await zeptoAgain(ui);
  await ui.tick(600_000);
  assert.deepEqual(since(ui, before), [0, 1, 0]);
});
test("the cart counts an unconfirmed price from the yes on, with no load, when its header was read before the search", async (t) => {
  const ui = await launch(t);
  await visitZepto(ui);
  await shows(ui, "zepto", zeptoPlace);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 20)]);
  await ui.press(/^Add Amul/);
  await ui.press(/^Zepto, ₹20/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  assert.match(ui.text(), /No total yet \| Location not confirmed on Zepto\./);
  assert.doesNotMatch(ui.text(), /From ₹20|Item subtotal \| ₹/);
  ui.label("Checkout on Zepto");
  await ui.press("Close cart");
  await openStores(ui);
  const loads = ui.loads.length;
  await sayYes(ui);
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹20");
  assert.doesNotMatch(ui.text(), /No total yet|Location not confirmed/);
  assert.equal(ui.loads.length, loads);
});
test("a price put in the cart before the header was read doesn't count from the yes on, whatever the search says now", async (t) => {
  for (const now of [20, 25])
    await t.test(`₹20, then ₹${now}`, async (t) => {
      const ui = await launch(t);
      await ui.search();
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.capture("zepto", [milk("zepto", 0, 20)]);
      await ui.press(/^Add Amul/);
      await ui.press(/^Zepto, ₹20/);
      await ui.press(/^Add 1 Amul/);
      await ui.tick(1_000);
      await visitZepto(ui);
      await shows(ui, "zepto", zeptoPlace);
      await ui.press("Close store list");
      await ui.search();
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.capture("zepto", [milk("zepto", 0, now)]);
      await openStores(ui);
      await sayYes(ui);
      await ui.press("Close store list");
      await ui.press(/^View cart/);
      assert.equal(total(ui), undefined);
      assert.match(ui.text(), /Refresh stale prices \| —/);
      assert.match(cartText(ui), /500 ml · Not confirmed/);
    });
});
test("a yes while its search is still going on lets that answer count, with no second load", async (t) => {
  const ui = await launch(t);
  await visitZepto(ui);
  await shows(ui, "zepto", zeptoPlace);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  const before = loadsByStore(ui);
  await openStores(ui);
  await sayYes(ui);
  await ui.press("Close store list");
  await zeptoAgain(ui);
  ui.label(zeptoLowest);
  await ui.tick(600_000);
  assert.deepEqual(since(ui, before), [0, 0, 0]);
});
test("a store that asks for its place in the price check loses the prices from before", async (t) => {
  const { ui, host } = await atOwnPage(t, "blinkit");
  await ui.capture(host, [], "location");
  await ui.press("Close Blinkit");
  await ui.press("Close store list");
  assert.doesNotMatch(ui.text(), /₹29/);
  assert.ok(!has(ui, "Blinkit: 1 found"));
});

/** Minutes picks another saved address by itself while it answers a search. */
async function moveMinutes(ui, address = "flipkart") {
  const web = ui.webs().find((web) => web.source.uri?.includes(address));
  const search = new URL(web.source.uri);
  await ui.load(web);
  await act(async () =>
    web.onShouldStartLoadWithRequest({
      url: `https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL&autoSwitchAddress=true&originalUrl=${encodeURIComponent(search.pathname + search.search)}`,
    }),
  );
  const moving = ui
    .webs()
    .find((web) => web.source.uri?.includes("autoSwitchAddress"));
  await act(async () =>
    moving.onLoad({ nativeEvent: { url: moving.source.uri } }),
  );
}
test("Minutes' prices don't count after it changed the address by itself, until its place is read", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await moveMinutes(ui);
  await ui.capture("flipkart", [minutesMilk]);
  ui.label(/^Flipkart Minutes: 1 found. Location not confirmed/);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
  await reread(ui, "flipkart");
  ui.label(/^Amul Toned Milk, 500 ml, ₹25, lowest of .* on Flipkart Minutes/);
  assert.deepEqual(uris(ui), []);
});

test("a shopping list gives an unconfirmed store's prices, but no sum of them", async (t) => {
  const ui = await launch(t, false, ["blinkit", "zepto"]);
  await visitZepto(ui);
  await shows(ui, "zepto", zeptoPlace);
  await ui.press("Close store list");
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "500 ml milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 20)]);
  await ui.press(/Zepto · ₹20 each · Location not confirmed$/);
  assert.match(ui.text(), /Blinkit · 1\/1 available · ₹29 for the items/);
  assert.match(ui.text(), /Zepto · 1\/1 available/);
  assert.doesNotMatch(ui.text(), /₹20 for the items/);
});
test("Minutes that moved for a search that was then left is still in doubt", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.search();
  await moveMinutes(ui);
  await ui.change("Search groceries", "mil");
  await openStores(ui);
  ui.label(/^Flipkart Minutes, Check your area.*Location not confirmed/);
  assert.deepEqual(syncing(ui), ["www.flipkart.com"]);
});

test("a shopping list keeps what it found while Minutes' place is read again", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "500 ml milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  await moveMinutes(ui);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("flipkart", [minutesMilk]);
  ui.label(/Flipkart Minutes · ₹25 each · Location not confirmed$/);
  await reread(ui, "flipkart");
  ui.label(/Flipkart Minutes · ₹25 each$/);
  ui.label(/Blinkit · ₹29 each$/);
});

test("the cart's plan leaves a store out while its place is in doubt", async (t) => {
  const ui = await offered(t);
  const plan = ui.label(/^Apply suggestion/).accessibilityLabel;
  await ui.press("Close cart");
  await visits["its sign-in page"](ui);
  await ui.press(/^View cart/);
  assert.match(ui.text(), /Location not confirmed/);
  assert.ok(!has(ui, plan));
  await reread(ui, "blinkit");
  ui.label(plan);
});

test("the setup doesn't confirm Minutes either when it moved during the price check", async (t) => {
  const ui = await launch(t, false, ["flipkart-minutes"]);
  await openStores(ui);
  await ui.press(/^Flipkart Minutes, Connected/);
  await answerSync(ui, () => pageOf(ui, "flipkart"), "synced");
  await moveMinutes(ui, "flipkart.com/search");
  await ui.capture("flipkart.com/search", [minutesMilk]);
  ui.label(/^Flipkart Minutes, Check your area.*Location not confirmed/);
  await reread(ui, "flipkart", "manual");
  assert.deepEqual(uris(ui), [], "no loop");
  ui.label(/^Flipkart Minutes, Check your area.*Location not confirmed/);
});

for (const end of ["silent", "unreadable"])
  test(`Minutes that moved by itself during a set-up's price check that stays ${end} doesn't count as proven`, async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json(null, { status: 404 }),
    );
    const ui = await launch(t, false, ["flipkart-minutes"]);
    await openStores(ui);
    await ui.press("Sync location to all stores");
    let moves = 0;
    for (let i = 0; i < 40; i++) {
      const web = ui.webs().find(hostOf);
      const minutes = web && hostOf(web).includes("flipkart");
      if (web && syncing(ui).includes(hostOf(web)))
        await answerSync(ui, () => web, minutes ? "synced" : "address");
      await ui.tick(web ? 0 : 1000);
      if (minutes) {
        await moveMinutes(ui, "flipkart.com/search");
        moves++;
        if (end === "unreadable")
          await ui.capture("flipkart.com/search", unreadable);
        await ui.tick(70_000);
      }
    }
    assert.equal(moves, end === "silent" ? 2 : 1);
    assert.ok(!ui.list().connected.includes("flipkart-minutes"));
    await ui.press("Close store list");
    await ui.search();
    assert.equal(ui.hasPriceTile(), false);
  });

test("Minutes that moved in a setup which was then stopped is in doubt too", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await syncOne(ui, "blinkit");
  for (const store of ["zepto", "bigbasket"]) {
    await ui.tick(0);
    await answerSync(ui, () => pageOf(ui, store), "address");
  }
  await answerSync(ui, () => pageOf(ui, "flipkart"), "synced");
  await moveMinutes(ui, "flipkart.com/search");
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  ui.label(/^Flipkart Minutes, Check your area.*Location not confirmed/);
  await reread(ui, "flipkart");
  ui.label(/^Flipkart Minutes, Connected$/);
});

test("a cart refresh goes on when Minutes moves in it, and that price waits for the place", async (t) => {
  const ui = await launch(t, false, ["flipkart-minutes"]);
  await ui.search();
  await ui.capture("flipkart", [minutesMilk]);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  await ui.tick(1000);
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  await moveMinutes(ui);
  await ui.capture("flipkart", [{ ...minutesMilk, priceInr: "27" }]);
  assert.doesNotMatch(ui.text(), /just set up/);
  assert.match(ui.text(), /₹27/);
  assert.match(ui.text(), /Location not confirmed/);
  await reread(ui, "flipkart");
  assert.doesNotMatch(ui.text(), /Location not confirmed/);
});

test("a setup doesn't confirm a cart price read while the place was in doubt", async (t) => {
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  await ui.press("Compare prices");
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  // The setup may have chosen another address than the one this price was read at.
  await syncOne(ui, "blinkit");
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.match(ui.text(), /Some prices need refreshing/);
});

/** "Done" on Instamart's page: its place is accepted, and the price check beside it finds milk. */
async function finishInstamart(ui) {
  await answerSync(ui, () => pageOf(ui, "swiggy"), "synced");
  assert.equal(uris(ui).length, 2);
  await ui.capture("swiggy", [instamartMilk]);
}
for (const [name, finish] of [
  ["Done", finishInstamart],
  ["Close", (ui) => ui.press("Close Instamart")],
])
  test(`Instamart tapped before the first area was set holds the setup until ${name}`, async (t) => {
    withInstamart(t);
    t.mock.method(globalThis, "fetch", async () =>
      Response.json(null, { status: 404 }),
    );
    const ui = await launch(t, true);
    await ui.press("Close delivery map");
    await ui.press(/^Instamart, Set location/);
    await pickArea(ui);
    await ui.tick(0);
    ui.label("Done with Instamart");
    assert.deepEqual(syncing(ui), []);
    assert.deepEqual(uris(ui), [instamart]);
    await finish(ui);
    // It goes on once, and doesn't come back to Instamart.
    assert.deepEqual(syncing(ui), ["blinkit.com", "www.zepto.com"]);
    for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
    await reachInstamart(ui);
    assert.deepEqual(uris(ui), []);
  });

test("a search that had to ask for the very first area runs once a store connects", async (t) => {
  const ui = await launch(t, true);
  await ui.press("Close delivery map");
  await ui.press("Close store list");
  await ui.search();
  await pickArea(ui);
  assert.equal(searching(ui), 0);
  await syncOne(ui, "blinkit");
  assert.equal(searching(ui), 1);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, on Blinkit/);
});

test("an open sheet can't add a price of a store whose setup has just failed", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", []);
  await ui.press("Add Amul Toned Milk, 500 ml");
  ui.label("Add 1 Amul Toned Milk, 500 ml, Blinkit, ₹29");
  await answerSync(ui, () => pageOf(ui, "blinkit"), "address");
  const add = ui.labels().find((label) => /^Add \d/.test(label));
  if (add && !ui.label(add).disabled) await ui.press(add);
  assert.ok(!ui.labels().some((label) => /^View cart/.test(label)));
});

test("a shopping list lets go of a price read in doubt once the setup confirms the store", async (t) => {
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "500 ml milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label(/Blinkit · ₹20 each · Location not confirmed$/);
  // The setup may have chosen another address than the one this price was read at.
  await syncOne(ui, "blinkit");
  assert.ok(!ui.labels().some((label) => /₹20 each/.test(label)));
  ui.label(/^Search stores for/);
});

for (const [sheet, open] of [
  ["product", new RegExp(`^${names[2]}, .*₹55`)],
  ["add", `Add ${names[2]}, 500 ml`],
])
  test(`an open ${sheet} sheet ${sheet === "add" ? "still says that a price is" : "drops a price"} from before the setup`, async (t) => {
    const ui = await results(t);
    await visits["its sign-in page"](ui);
    await openStores(ui);
    await ui.press("Sync location to all stores");
    await ui.press("Close store list");
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 2, 55)]);
    await ui.capture("zepto", []);
    await ui.press(open);
    await syncOne(ui, "blinkit");
    if (sheet === "product") {
      assert.doesNotMatch(ui.text(), /₹55/);
      const button = `${names[2]} from Blinkit, No price now`;
      assert.ok(ui.label(button).disabled);
      return;
    }
    assert.match(ui.text(), /₹55/);
    assert.match(ui.text(), /Location not confirmed/);
    const [button] = ui.labels().filter((label) => /^Add \d/.test(label));
    assert.match(button, /, No price now$/);
    assert.ok(ui.label(button).disabled);
  });

test("the product page stays on the chosen store when its set-up drops the price and another store has one", async (t) => {
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.press(/^Amul Toned Milk, 500 ml, ₹/);
  await ui.press(/^Blinkit, ₹29/);
  await syncOne(ui, "blinkit");
  ui.label(/^Zepto, ₹30/);
  waits(ui, "Blinkit", "No price now");
  assert.doesNotMatch(ui.text(), /Checking price|₹29/);
});

test("a list leaves out only what Minutes said before it moved once more", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "500 ml milk\n2 milk");
  await ui.press("Preview list");
  for (const [line, price] of [
    [/^Search stores for 1 × milk 500/, "25"],
    [/^Search stores for 2 × milk/, "26"],
  ]) {
    await ui.press(line);
    await moveMinutes(ui);
    await ui.tick(1000);
    await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
    await ui.capture("flipkart", [{ ...minutesMilk, priceInr: price }]);
  }
  const found = (text) =>
    ui.labels().filter((label) => label.includes(text)).length;
  assert.equal(found("₹25 each"), 0);
  assert.equal(found("₹29 each"), 2);
  await reread(ui, "flipkart");
  assert.equal(found("₹25 each"), 0);
  ui.label(/Flipkart Minutes · ₹26 each$/);
});

/** What can end a setup that has just set our address again. The cart is open afterwards. */
const cutShort = {
  "disconnecting another store": async (ui) => {
    await ui.press("Disconnect Zepto");
    await answer(ui, "Disconnect");
    await reread(ui, "blinkit");
    await ui.press("Close store list");
    await ui.press(/^View cart/);
  },
  "a second sync": async (ui) => {
    await ui.press("Disconnect Zepto");
    await answer(ui, "Disconnect");
    await ui.press("Sync location to all stores");
    await syncOne(ui, "blinkit");
    await ui.press("Close store list");
    await ui.press(/^View cart/);
  },
  "the store's checkout": async (ui) => {
    await ui.press("Close store list");
    await ui.press(/^View cart/);
    await toCheckout(ui);
    await ui.press("Close Blinkit");
  },
};
for (const [name, cut] of Object.entries(cutShort))
  test(`a price read in doubt doesn't count after a setup that ${name} cut short`, async (t) => {
    const ui = await results(t);
    await visits["its sign-in page"](ui);
    await ui.press("Compare prices");
    await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
    await ui.capture("zepto", []);
    await ui.press(/^Add Amul/);
    await ui.press(/^Add 1 Amul/);
    await openStores(ui);
    await ui.press("Sync location to all stores");
    await answerSync(ui, () => pageOf(ui, "blinkit"), "synced");
    await cut(ui);
    assert.match(ui.text(), /Some prices need refreshing/);
  });

test("a store whose place can't be told stays in doubt", async (t) => {
  const ui = await results(t);
  await visits["its sign-in page"](ui);
  await reread(ui, "blinkit", "unknown");
  assert.deepEqual(uris(ui), [], "one look, no more");
  ui.label(asks);
  assert.ok(!ui.text().includes(lowestOf2));
});

test("a new price taken over at checkout in doubt goes when the store's page opens again", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await visits["its sign-in page"](ui);
  await ui.press(/^View cart/);
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  const script = await ui.load(job);
  const context = JSON.parse(/const context=(.*?);/.exec(script)[1]);
  const data = JSON.stringify({
    type: "thriftto-cart",
    status: "price_changed",
    added: 0,
    priceInr: "20",
  });
  await ui.send(job, JSON.stringify({ ...context, data }));
  await ui.press(/^Use the new price for/);
  assert.match(ui.text(), /₹20/);
  await ui.press("Close cart");
  // There the address can change back, and then the next look would confirm that price.
  await visits["its sign-in page"](ui);
  await reread(ui, "blinkit");
  await ui.press(/^View cart/);
  assert.doesNotMatch(ui.text(), /₹20/);
  assert.match(ui.text(), /Some prices need refreshing/);
});

const access = "thriftto.storeAccess";
/** The saved lines as this build reads them: an unlocked one is saved locked, for older builds. */
const savedLines = (ui) =>
  JSON.parse(ui.saved.get("thriftto.cart")).map((item) => {
    const { released, uncertain, ...line } = item;
    return released ? line : item;
  });
/** The saved line of Blinkit. */
const blinkitLine = (ui) =>
  savedLines(ui).find((item) => item.provider === "blinkit");
/** Checkout on Blinkit up to the page with the script in it. */
async function adding(ui) {
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  assert.ok(job, "the line is asked for");
  const script = await ui.load(job);
  const { priceInr, quantity } = JSON.parse(
    /__thrifttoCart=({.*?});/.exec(script)[1],
  );
  const context = JSON.parse(/const context=(.*?);/.exec(script)[1]);
  return {
    asked: [priceInr, quantity],
    /** `code`: what the script puts before an answer that it gives before any tap. */
    says: (
      message,
      code = message.status === "price_changed"
        ? /__thrifttoUntapped="(.*?)";/.exec(script)?.[1]
        : "",
    ) =>
      ui.send(
        job,
        JSON.stringify({
          ...context,
          data: code + JSON.stringify({ type: "thriftto-cart", ...message }),
        }),
      ),
  };
}
const nowCosts = (priceInr) => ({
  status: "price_changed",
  added: 0,
  priceInr,
});

test("a line whose price changed is added at the new price once the user takes it, and asks again at the next change", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const first = await adding(ui);
  assert.deepEqual(first.asked, ["20", 1]);
  assert.equal(blinkitLine(ui).uncertain, true, "locked while the page is on");
  await first.says(nowCosts("22"));
  assert.match(ui.text(), /Price changed from ₹20 to ₹22\./);
  assert.equal(blinkitLine(ui).uncertain, undefined);
  assert.equal(blinkitLine(ui).priceInr, "20", "only the user takes a price");
  await ui.press(/^Use the new price for/);
  const second = await adding(ui);
  assert.deepEqual(second.asked, ["22", 1]);
  await second.says(nowCosts("25"));
  assert.match(ui.text(), /Price changed from ₹22 to ₹25\./);
  assert.equal(blinkitLine(ui).priceInr, "22");
  // Not taken: the next checkout still asks for the price of the last yes.
  const third = await adding(ui);
  assert.deepEqual(third.asked, ["22", 1]);
  await third.says(nowCosts("25"));
  await ui.press(/^Use the new price for/);
  const fourth = await adding(ui);
  assert.deepEqual(fourth.asked, ["25", 1]);
  // The store may have it now, so nothing asks for it a second time.
  await fourth.says({ status: "added", added: 1, priceInr: "25" });
  assert.equal(blinkitLine(ui).uncertain, true);
  assert.ok(!has(ui, "Checkout on Blinkit"));
  ui.label("Check cart on Blinkit");
});

test("Stop frees the line while its page has no script yet, and keeps it locked after that", async (t) => {
  for (const loaded of [false, true]) {
    const ui = await mixedCart(t);
    await ui.press(/^View cart/);
    if (loaded) await adding(ui);
    else {
      await ui.press("Checkout on Blinkit");
      await ui.press(/^Review on/);
      assert.ok(ui.webs().length, "its page is open");
    }
    assert.equal(blinkitLine(ui).uncertain, true, "locked while it is open");
    await ui.press("Stop adding items");
    await ui.tick(0);
    assert.equal(ui.webs().length, 0);
    assert.equal(blinkitLine(ui).uncertain, loaded || undefined);
    assert.equal(blinkitLine(ui).added, 0);
    assert.equal(has(ui, "Checkout on Blinkit"), !loaded);
    t.mock.timers.reset();
  }
});

test("a restart between two checkouts of a line whose price changed adds it no more than once", async (t) => {
  let ui = await mixedCart(t);
  await ui.press(/^View cart/);
  await (await adding(ui)).says(nowCosts("22"));
  await ui.press(/^Use the new price for/);
  const again = () => {
    t.mock.timers.reset();
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:01:00Z"),
    });
    return later(t, ui, undefined, dlf);
  };
  ui = await again();
  await ui.press(/^View cart/);
  const { asked } = await adding(ui);
  assert.deepEqual(asked, ["22", 1]);
  // The app ends while the page may be pressing.
  ui = await again();
  assert.equal(blinkitLine(ui).uncertain, true);
  await ui.press(/^View cart/);
  assert.ok(!has(ui, "Checkout on Blinkit"));
  ui.label("Check cart on Blinkit");
});

test("a price that changed after a possible press keeps its line locked, also when the new price is taken", async (t) => {
  for (const answer of [
    [{ status: "added", added: 1, priceInr: "22" }],
    // The page itself can say this after a tap, but without our script's code.
    [nowCosts("22"), ""],
    [nowCosts("22"), "00000000-0000-4000-8000-000000000000"],
  ]) {
    const ui = await mixedCart(t);
    await ui.press(/^View cart/);
    const { says } = await adding(ui);
    await says(...answer);
    assert.equal(blinkitLine(ui).uncertain, true);
    if (has(ui, "Use the new price for Amul Toned Milk"))
      await ui.press("Use the new price for Amul Toned Milk");
    assert.equal(blinkitLine(ui).uncertain, true);
    assert.ok(!has(ui, "Checkout on Blinkit"));
    t.mock.timers.reset();
  }
});

const zeptoPlace = ["8 mins", "Home", "Sample Heights, Flat 1"];
/** A look at a store's page that doesn't prove the place, with the header it shows. */
async function shows(ui, store, parts, state = "unknown", get = ui.load) {
  const script = await get(pageOf(ui, store));
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  const answer = (text) =>
    ui.send(pageOf(ui, store), `thriftto-location:${token}:${text}`);
  if (parts)
    await answer(
      `place:${JSON.stringify({ text: parts.join("\n"), label: "", parts })}`,
    );
  await answer(state);
}
/** The last script a page got, without loading it again. */
const sameLoad = (ui) => (web) => ui.script(web.source.uri);
async function visitZepto(ui) {
  await openStores(ui);
  await ui.press("Check sign-in on Zepto");
  await ui.press("Close Zepto");
}
/** The store list is open, and Zepto's page has just shown this without proving the place. */
async function unsureZepto(t, parts = zeptoPlace, state = "unknown") {
  const ui = await results(t);
  await visitZepto(ui);
  await shows(ui, "zepto", parts, state);
  return ui;
}
const yes = "Yes, 8 mins Home Sample Heights, Flat 1 is my area for Zepto";
async function sayYes(ui, store = "zepto") {
  const { name } = STORES[store];
  await ui.press(`Check ${name}’s place`);
  await ui.press(yes.replace("Zepto", name));
  await ui.tick(0);
}
const byYou = /^Zepto, Connected.*You confirmed this area$/;
/** After its place was set or confirmed only that store is searched again: the others' answers stay. */
const zeptoAgain = async (ui) => {
  assert.deepEqual(uris(ui), ["https://www.zepto.com/search?query=milk"]);
  await ui.capture("zepto", [milk("zepto", 0, 20)]);
};
const cheapZepto = async (ui) => {
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 20)]);
};
const zeptoLowest = /^Amul Toned Milk, 500 ml, ₹20, lowest of .* on Zepto/;
/** The same phone, later. */
const restart = (
  t,
  ui,
  change = (list) => list,
  area = { pin: "560001", locality: "Test City" },
  restarted = true,
) => {
  const list = JSON.parse(ui.saved.get(access));
  ui.saved.set(access, JSON.stringify(change(list)));
  // The phone keeps the area in a safe of its own, which is the same box here.
  ui.saved.set(
    "thriftto.confirmedPin",
    JSON.stringify({ ...area, scope: list.scope }),
  );
  return launch(t, false, undefined, undefined, {
    kept: ui.saved,
    restarted,
  });
};
/** The app was opened again and has read each store's place since, so what is saved of them stands. */
const later = (t, ui, change, area) => restart(t, ui, change, area, false);

test("a user's yes to the shown place lets the store count, and says whose word it is", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const ui = await unsureZepto(t);
  assert.ok(!ui.text().includes(lowestOf2));
  await ui.press("Check Zepto’s place");
  ui.label(
    "Zepto shows this place:. 8 mins\nHome\nSample Heights, Flat 1. Your area: Test City, 560001. Is this your area?",
  );
  ui.label("Change it in Zepto");
  await ui.press(yes);
  await ui.tick(0);
  ui.label(byYou);
  ui.label("Not my area, take back for Zepto");
  // It is set, but the app never calls it synced, and the price from before may be from elsewhere.
  assert.match(ui.text(), /Location set on 2 of 2 connected stores/);
  assert.equal(ui.text().match(/Location synced · /g).length, 1);
  await ui.press("Close store list");
  assert.equal(searching(ui), 1);
  await zeptoAgain(ui);
  ui.label(zeptoLowest);
  assert.ok(ui.text().includes(lowestOf2));
  // The place itself is only on the screen.
  const all = JSON.stringify([[...ui.saved], log.mock.calls, ui.requests]);
  assert.doesNotMatch(all, /Heights|Flat 1/);
  const list = JSON.parse(ui.saved.get(access));
  assert.deepEqual(list.unshown, ["zepto"]);
  // The code made from it stays on the phone.
  const out = JSON.stringify([log.mock.calls, ui.requests]);
  const { digest, salt } = list.byYou.zepto;
  assert.ok(!out.includes(digest) && !out.includes(salt));
});

/** The stores' own rows, from the top. */
const listed = (ui) =>
  ui.labels().flatMap((label) => {
    const at = PROVIDERS.findIndex((store) =>
      label.startsWith(`${STORES[store].name}, `),
    );
    return at < 0 ? [] : [PROVIDERS[at]];
  });
test("a store that calls the user's place by another name is confirmed from the results, with no page opened", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, undefined, undefined, {
    area: { pin: "560038", locality: "Indiranagar, Bengaluru" },
  });
  await visitZepto(ui);
  const place = "Hoysala Nagar - Hoysala Nagar, Bangalore, Karnataka";
  await shows(ui, "zepto", [place]);
  await ui.press("Close store list");
  await ui.search();
  await cheapZepto(ui);
  const loads = ui.loads.length;
  await ui.press("Zepto: 1 found. Location not confirmed. Check Zepto’s place");
  assert.deepEqual(uris(ui), []);
  assert.deepEqual(listed(ui), [
    "zepto",
    ...PROVIDERS.filter((store) => store !== "zepto"),
  ]);
  ui.label(
    `Zepto shows this place:. ${place}. Your area: Indiranagar, Bengaluru, 560038. Is this your area?`,
  );
  assert.equal(ui.loads.length, loads, "its place was read already");
  await ui.tick(1000);
  await ui.press(`Yes, ${place} is my area for Zepto`);
  await ui.tick(0);
  ui.label(byYou);
  await ui.press("Close store list");
  // Searched after exactly this header was read, so its prices count at once.
  assert.deepEqual(uris(ui), []);
  assert.equal(ui.loads.length, loads);
  ui.label(zeptoLowest);
  // The next time the list is the plain one.
  await openStores(ui);
  assert.deepEqual(listed(ui), PROVIDERS);
});

/** Both places stand there, and neither answer is the main one. */
const compare = "Zepto shows another PIN. Compare both:";
const bothPlaces =
  /Compare both.* \| Yours: Test City, PIN 560001 \| Zepto: .* \| Is this your area\?/;
test("a store that shows another PIN asks about it from the results too, with the user's own beside it", async (t) => {
  const ui = await unsureZepto(t, [...zeptoPlace, "560002"], "manual");
  await ui.press("Close store list");
  await ui.search();
  for (const words of ["Searching…", "1 found"]) {
    if (words === "1 found") await cheapZepto(ui);
    await ui.press(
      `Zepto: ${words}. Location not confirmed. Check Zepto’s place`,
    );
    assert.ok(ui.text().includes(compare));
    assert.match(ui.text(), bothPlaces);
    ui.label("Change it in Zepto");
    ui.label(/^Yes, .*560002 is my area for Zepto$/);
    await ui.press("Close store list");
  }
});

test("a user's yes stands after a restart, without the place it was given for", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  // Twice, as the first start saves the list again.
  const again = await restart(t, await restart(t, ui));
  await openStores(again);
  // Until its page is read again the yes waits, and nothing is said against the store.
  again.label(/^Zepto, Connected$/);
  assert.doesNotMatch(again.text(), /Heights/);
  await again.press("Close store list");
  await again.search();
  await cheapZepto(again);
  assert.equal(again.hasPriceTile(), false);
  await shows(again, "blinkit", undefined, "synced");
  await shows(again, "zepto", zeptoPlace);
  await again.tick(0);
  again.label(zeptoLowest);
  await openStores(again);
  again.label(byYou);
});

const spoiled = {
  "no place rule": ({ placeRule, ...list }) => list,
  "the older place rule": (list) => ({ ...list, placeRule: 1 }),
  "another place rule": (list) => ({ ...list, placeRule: 4 }),
  "no list of unconfirmed stores": ({ unshown, ...list }) => list,
  "a broken list of unconfirmed stores": (list) => ({ ...list, unshown: 1 }),
  "a store that isn't in that list": (list) => ({
    ...list,
    unshown: ["blinkit"],
  }),
  "no answer": ({ byYou, ...list }) => list,
  "a broken answer": (list) => ({ ...list, byYou: { zepto: "yes" } }),
  ...Object.fromEntries(
    Object.entries({
      digest: "0",
      salt: "",
      pin: "560002",
      held: undefined,
    }).map(([key, value]) => [
      `another ${key}`,
      (list) => ({
        ...list,
        byYou: { zepto: { ...list.byYou.zepto, [key]: value } },
      }),
    ]),
  ),
};
for (const [name, spoil] of Object.entries(spoiled))
  test(`a saved yes with ${name} isn't trusted`, async (t) => {
    const ui = await unsureZepto(t);
    await sayYes(ui);
    const again = await restart(t, ui, spoil);
    await openStores(again);
    // What the list doesn't clear of doubt is asked about at once.
    again.label(
      name === "a store that isn't in that list"
        ? /^Zepto, Connected$/
        : /^Zepto, Check your area.*Location not confirmed$/,
    );
    assert.ok(!again.labels().some((label) => byYou.test(label)));
    // Without a word on it, an answer waits for the next look. The others are gone.
    const { zepto } = JSON.parse(again.saved.get(access)).byYou ?? {};
    assert.equal(zepto?.held, name === "another held" ? true : undefined);
  });

test("a yes waits while the store's page is open, also when the app ends there", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await ui.press("Check sign-in on Zepto");
  const again = await restart(t, ui);
  await again.search();
  await cheapZepto(again);
  assert.ok(!again.labels().some((label) => /₹20/.test(label)));
  // The same place as before is enough; the user needn't say it again.
  await shows(again, "zepto", ["12 mins", ...zeptoPlace.slice(1)]);
  await again.tick(0);
  await openStores(again);
  again.label(byYou);
});

test("a saved yes stands while the header is the same, also when this version of the app knows it as another city", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  const parts = ["Sample Heights, Pune"];
  const again = await restart(t, ui, (list) => {
    const { zepto } = list.byYou;
    zepto.digest = createHash("sha256")
      .update(`${zepto.salt}:${JSON.stringify([parts, ""])}`)
      .digest("hex");
    return list;
  });
  await again.search();
  await cheapZepto(again);
  await shows(again, "zepto", parts);
  await again.tick(1000);
  // The user has seen it and said yes to it.
  assert.ok(JSON.parse(again.saved.get(access)).byYou.zepto);
  assert.equal(JSON.parse(again.saved.get(access)).elsewhere, undefined);
  await openStores(again);
  again.label(byYou);
});

for (const [name, parts, state, now] of [
  ["one other letter", ["8 mins", "Home", "Sample Heights, Flat 2"]],
  [
    "another PIN",
    [...zeptoPlace, "560002"],
    "manual",
    "Zepto shows another PIN",
  ],
  ["another city", [...zeptoPlace, "Noida"], "unknown", "Compare both places"],
])
  test(`a yes ends when the page shows ${name}`, async (t) => {
    const ui = await unsureZepto(t);
    await sayYes(ui);
    await ui.press("Close store list");
    await zeptoAgain(ui);
    await visitZepto(ui);
    await shows(ui, "zepto", parts, state);
    await ui.tick(0);
    ui.label(/^Zepto, Check your area.*Location not confirmed$/);
    const says =
      now ?? "Zepto shows a different place now. Please check again.";
    assert.ok(ui.text().includes(says), says);
    assert.ok(!ui.text().includes(lowestOf2));
    // A page that shows no place has shown no other one: there the yes only waits.
    assert.equal(
      JSON.parse(ui.saved.get(access)).byYou?.zepto.held,
      parts ? undefined : true,
    );
  });

test("a yes stands after a visit when only the delivery time changed", async (t) => {
  const ui = await unsureZepto(t);
  await visitZepto(ui);
  await ui.press("Check Zepto’s place");
  await shows(ui, "zepto", zeptoPlace);
  await ui.press(yes);
  await ui.tick(0);
  await ui.press("Close store list");
  await zeptoAgain(ui);
  await visitZepto(ui);
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  await shows(ui, "zepto", ["25 mins", ...zeptoPlace.slice(1)]);
  await ui.tick(0);
  ui.label(byYou);
  ui.label(zeptoLowest);
});

/** The store list is open, and the user said yes to Minutes' place. */
async function yesToMinutes(t) {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await openStores(ui);
  await ui.press("Check sign-in on Flipkart Minutes");
  await ui.press("Close Flipkart Minutes");
  await shows(ui, "flipkart", zeptoPlace);
  await sayYes(ui, "flipkart-minutes");
  return ui;
}
test("a yes doesn't count when the store's page opens before it is worked out", async (t) => {
  const ui = await unsureZepto(t);
  const { confirmArea, open } = ui.list();
  confirmArea("zepto");
  act(() => open(setupPage("zepto", "address")));
  await ui.tick(0);
  assert.equal(JSON.parse(ui.saved.get(access)).byYou, undefined);
});
test("a yes waits when the store's page opens while its place is worked out", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await visitZepto(ui);
  const web = pageOf(ui, "zepto");
  const { token } = JSON.parse(
    /const target=(.*?);/.exec(await ui.load(web))[1],
  );
  const parts = zeptoPlace;
  const place = JSON.stringify({ text: parts.join("\n"), label: "", parts });
  await ui.send(web, `thriftto-location:${token}:place:${place}`);
  act(() => {
    pageOf(ui, "zepto").onMessage({
      nativeEvent: {
        url: web.source.uri,
        data: `thriftto-location:${token}:unknown`,
      },
    });
    ui.list().open(setupPage("zepto", "address"));
  });
  await ui.tick(0);
  assert.equal(JSON.parse(ui.saved.get(access)).byYou.zepto.held, true);
});
test("a yes waits when nothing on the store's page can be read after a visit", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await visitZepto(ui);
  await shows(ui, "zepto", undefined, "manual");
  await ui.tick(0);
  ui.label(/^We can’t read Zepto’s place\. Its prices don’t count\./);
  assert.ok(!ui.text().includes(lowestOf2));
  // It counts again once the same place is read.
  await visitZepto(ui);
  await ui.press("Check Zepto’s place");
  await shows(ui, "zepto", zeptoPlace);
  await ui.tick(0);
  ui.label(byYou);
});
test("a yes waits when the store's page doesn't answer after a visit", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await visitZepto(ui);
  // A slow page gets a second try.
  for (const _ of [1, 2]) {
    await ui.load(pageOf(ui, "zepto"));
    await ui.tick(60_000);
  }
  ui.label(/^We can’t read Zepto’s place\. Its prices don’t count\./);
  await visitZepto(ui);
  ui.label("Check Zepto’s place");
  assert.doesNotMatch(ui.text(), /shows a different place/);
  assert.equal(JSON.parse(ui.saved.get(access)).byYou.zepto.held, true);
});
test("a cart price read in doubt before a restart doesn't count once the place is proven after it", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Zepto, ₹32/);
  await ui.press(/^Add 1 Nandini/);
  await visitZepto(ui);
  await shows(ui, "zepto", zeptoPlace);
  const again = await restart(t, ui);
  const [line] = JSON.parse(again.saved.get("thriftto.cart"));
  assert.ok(line.observedAt);
  await searchBoth(again);
  await shows(again, "blinkit", undefined, "synced");
  await reread(again, "zepto");
  await openStores(again);
  again.label(/^Zepto, Connected[^,]*$/);
  assert.ok(!JSON.parse(again.saved.get("thriftto.cart"))[0].observedAt);
});
test("Done at Minutes with exactly the header of the yes closes its page at once and asks nothing", async (t) => {
  const ui = await yesToMinutes(t);
  await ui.press(/^Flipkart Minutes, Connected/);
  await shows(ui, "flipkart", zeptoPlace, "manual");
  await ui.press("Done with Flipkart Minutes");
  await shows(ui, "flipkart", zeptoPlace, "unknown", sameLoad(ui));
  await ui.tick(0);
  assert.ok(!ui.webs().some(({ source }) => /flipkart/.test(source.uri ?? "")));
  assert.equal(
    JSON.parse(ui.saved.get(access)).byYou["flipkart-minutes"].held,
    false,
  );
});
for (const [name, parts, stands] of [
  ["counts again after the closed hours, once the same", zeptoPlace, true],
  ["ends after the closed hours, once another", ["Other Heights"], false],
])
  test(`a yes for Minutes ${name} place is read`, async (t) => {
    const ui = await yesToMinutes(t);
    await ui.press("Close store list");
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 30)]);
    await ui.capture("flipkart", "closed:3:00 PM");
    await ui.tick(31 * 60_000);
    await openStores(ui);
    const label = /^Flipkart Minutes, Connected.*You confirmed this area$/;
    assert.ok(!ui.labels().some((text) => label.test(text)));
    await shows(ui, "flipkart", parts);
    await ui.capture("flipkart", [minutesMilk]);
    await ui.tick(0);
    ui.label(
      stands
        ? /^Flipkart Minutes, Connected/
        : /^Flipkart Minutes, Check your area.*Location not confirmed/,
    );
    assert.equal(
      ui.labels().some((text) => label.test(text)),
      stands,
    );
  });

for (const [name, parts, stands] of [
  ["comes back with the same place", zeptoPlace, true],
  ["ends with another place", ["Other Heights"], false],
])
  test(`a yes for Minutes that changed the address by itself in a search counts for nothing, and ${name}`, async (t) => {
    const ui = await yesToMinutes(t);
    const held = () =>
      JSON.parse(ui.saved.get(access)).byYou?.["flipkart-minutes"]?.held;
    assert.equal(held(), false);
    await ui.press("Close store list");
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
    await moveMinutes(ui);
    await ui.capture("flipkart", [minutesMilk]);
    ui.label(/^Flipkart Minutes: 1 found. Location not confirmed/);
    assert.equal(held(), true);
    await shows(ui, "flipkart", parts);
    await ui.tick(0);
    assert.equal(held(), stands ? false : undefined);
  });

test("the store's own proof replaces a yes", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await visitZepto(ui);
  await reread(ui, "zepto");
  assert.match(ui.text(), /Location set on 2 of 2 connected stores/);
  assert.equal(JSON.parse(ui.saved.get(access)).byYou, undefined);
});

test("a setup that finds another place ends a yes", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await ui.press("Sync location to all stores");
  await syncOne(ui, "blinkit");
  await shows(ui, "zepto", ["Other Heights"]);
  await ui.capture("zepto", [milk("zepto", 0, 20)]);
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  ui.label("Zepto shows a different place now. Please check again.");
});

for (const [name, parts, stands] of [
  ["stands when it is the same", zeptoPlace, true],
  ["ends when it is another", ["Other Heights"], false],
])
  test(`a yes ${name} after the user is done on the store's page`, async (t) => {
    const ui = await unsureZepto(t);
    await sayYes(ui);
    const held = () => JSON.parse(ui.saved.get(access)).byYou?.zepto.held;
    assert.equal(held(), false);
    await ui.press(/^Zepto, Connected/);
    await shows(ui, "zepto", parts, "manual");
    assert.equal(held(), true, "nothing counts until then");
    await ui.press("Done with Zepto");
    // The user is asked at once: no price is looked for first.
    await shows(ui, "zepto", parts, "unknown", sameLoad(ui));
    await ui.tick(0);
    assert.equal(held(), stands ? false : undefined);
  });

test("a yes waits when only an earlier look on the open page read the place", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await ui.press(/^Zepto, Connected/);
  await shows(ui, "zepto", zeptoPlace, "manual");
  await ui.press("Done with Zepto");
  await shows(ui, "zepto", undefined, "unread", sameLoad(ui));
  // The page stays open for the user, and nothing counts until a header is read.
  assert.match(
    ui.text(),
    /We can’t read Zepto’s area, so its prices don’t count/,
  );
  await ui.press("Close Zepto");
  await shows(ui, "zepto", null, "unknown");
  await ui.tick(0);
  assert.equal(JSON.parse(ui.saved.get(access)).byYou.zepto.held, true);
});

/** The store list is open, and Zepto's own map window proved the place: its header shows no more than the block. */
async function mappedZepto(t) {
  const ui = await results(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await syncOne(ui, "blinkit");
  await shows(ui, "zepto", ["Block B"], "mapped");
  await ui.capture("zepto", [milk("zepto", 0, 20)]);
  await ui.tick(0);
  return ui;
}
const byMap = /^Zepto, Connected.*Zepto’s map confirmed this area$/;
/** Counted on a yes: the user's, or here the one the map gave. */
const isByMap = (ui) => ui.labels().some((label) => byMap.test(label));
test("a place that Zepto's map window proved isn't called the user's own yes", async (t) => {
  const ui = await mappedZepto(t);
  ui.label(byMap);
  assert.match(ui.text(), /Zepto’s map confirmed this area/);
  assert.doesNotMatch(ui.text(), /You confirmed this area/);
});
for (const [header, stands] of [
  ["Block B", true],
  ["Block C", false],
  ["Home", false],
])
  test(`a place that Zepto's map window proved ${stands ? "counts" : "doesn't count"} after a restart when the header shows ${header}`, async (t) => {
    const ui = await mappedZepto(t);
    assert.ok(isByMap(ui));
    assert.doesNotMatch(JSON.stringify([...ui.saved]), /Block B/);
    const again = await restart(t, ui);
    await again.search();
    await cheapZepto(again);
    await shows(again, "blinkit", undefined, "synced");
    await shows(again, "zepto", [header]);
    await again.tick(0);
    assert.equal(
      again.labels().some((label) => zeptoLowest.test(label)),
      stands,
    );
    await openStores(again);
    assert.equal(isByMap(again), stands);
  });
test("Zepto's map window proves the place also in a sync right after a restart", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  const again = await restart(t, ui);
  await openStores(again);
  await again.press("Sync location to all stores");
  await syncOne(again, "blinkit");
  await shows(again, "zepto", ["Block B"], "mapped");
  await again.capture("zepto", [milk("zepto", 0, 20)]);
  await again.tick(0);
  assert.ok(isByMap(again));
});
test("a short header that Zepto's map window proved doesn't count any more once the user opened the page", async (t) => {
  const ui = await mappedZepto(t);
  await visitZepto(ui);
  await shows(ui, "zepto", ["Block B"]);
  await ui.tick(0);
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  assert.equal(JSON.parse(ui.saved.get(access)).byYou, undefined);
});

/** Minutes' whole header, as the card of its map said it. */
const minutesLine =
  "Sample Hill, 1st Main Road, Stage 1, Sample Nagar, Test City, Karnataka";
const minutesByMap =
  /^Flipkart Minutes, Connected.*Flipkart Minutes’s map confirmed this area$/;
const minutesCounts = (ui) =>
  ui.labels().some((label) => minutesByMap.test(label));
for (const [header, stands] of [
  [["In 12 mins", minutesLine], true],
  [["In 8 mins", minutesLine.replace("1st Main", "2nd Main")], false],
  [["In 8 mins"], false],
])
  for (const later of ["a restart", "the user opened its page"])
    test(`a place that Minutes' map proved ${stands ? "counts" : "doesn't count"} after ${later} when the header shows ${header}`, async (t) => {
      let ui = await launch(t, false, ["flipkart-minutes"]);
      await openStores(ui);
      await ui.press(/^Flipkart Minutes, Connected/);
      await shows(ui, "flipkart", ["In 8 mins", minutesLine], "mapped");
      await ui.capture("flipkart.com/search", [minutesMilk]);
      await ui.tick(0);
      assert.ok(minutesCounts(ui));
      // The line is part of an address, so it isn't saved.
      assert.doesNotMatch(JSON.stringify([...ui.saved]), /Sample Hill/i);
      if (later === "a restart") {
        ui = await restart(t, ui);
        await ui.search();
        await ui.capture("flipkart.com/search", [minutesMilk]);
      } else {
        await ui.press("Check sign-in on Flipkart Minutes");
        await ui.press("Close Flipkart Minutes");
        assert.ok(!minutesCounts(ui));
      }
      await shows(ui, "flipkart", header);
      await ui.tick(0);
      if (later === "a restart") await openStores(ui);
      assert.equal(minutesCounts(ui), stands);
    });

for (const [name, done] of [
  ["counts once the open page has closed as done", true],
  ["doesn't count when the user closes the open page before that", false],
])
  test(`Zepto's map window ${name}`, async (t) => {
    const ui = await results(t);
    await openStores(ui);
    await ui.press(/^Zepto, Connected/);
    await shows(ui, "zepto", ["Block B"], "mapped");
    await ui.tick(0);
    assert.equal(JSON.parse(ui.saved.get(access)).byYou, undefined);
    if (done) await ui.capture("zepto", [milk("zepto", 0, 20)]);
    else {
      await ui.capture("zepto", [], "blocked");
      await ui.press("Close Zepto");
    }
    await ui.tick(0);
    assert.equal(isByMap(ui), done);
    assert.equal(!!JSON.parse(ui.saved.get(access)).byYou, done);
  });

test("a yes that ended without a place in the text doesn't speak of another one", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await visitZepto(ui);
  await shows(ui, "zepto", ["Select Location"]);
  await ui.tick(0);
  ui.label(/^We can’t read Zepto’s place\. Its prices don’t count\./);
  await visitZepto(ui);
  ui.label("Check Zepto’s place");
  assert.doesNotMatch(ui.text(), /shows a different place/);
});

test("only one store's question is open at a time, and none while the store is set up", async (t) => {
  const ui = await unsureZepto(t);
  await ui.press("Check sign-in on Blinkit");
  await ui.press("Close Blinkit");
  await shows(ui, "blinkit", ["Sample Colony"]);
  await ui.press("Check Zepto’s place");
  ui.label(yes);
  await ui.press("Check Blinkit’s place");
  ui.label("Yes, Sample Colony is my area for Blinkit");
  assert.ok(!has(ui, yes));
  await ui.press("Check Zepto’s place");
  await ui.press("Sync location to all stores");
  ui.label(/^Zepto, Syncing/);
  assert.ok(!has(ui, yes));
  assert.ok(!has(ui, "Check Zepto’s place"));
});

test("Change it opens the store's page for the address", async (t) => {
  const ui = await unsureZepto(t);
  await ui.press("Check Zepto’s place");
  await ui.press("Change it in Zepto");
  ui.label("Close Zepto");
  assert.deepEqual(uris(ui), [setupPage("zepto", "address").uri]);
});

test("Not my area takes a yes back at once", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await ui.press("Close store list");
  await zeptoAgain(ui);
  await openStores(ui);
  await ui.press("Not my area, take back for Zepto");
  ui.label("Check Zepto’s place");
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  assert.ok(!ui.text().includes(lowestOf2));
  assert.equal(JSON.parse(ui.saved.get(access)).byYou, undefined);
});

for (const [name, end] of Object.entries({
  "a new area": async (ui) => {
    await ui.press(/^Edit default delivery location/);
    await pickArea(ui);
  },
  "disconnecting the store": async (ui) => {
    await ui.press("Disconnect Zepto");
    await answer(ui, "Disconnect");
  },
  Forget: async (ui) => {
    await ui.press("Close store list");
    await ui.press(/^Delivery PIN/);
    await ui.press("Enter address manually");
    await ui.press("Forget saved location");
    await answer(ui, "Forget and show stores");
  },
}))
  test(`a yes ends with ${name}`, async (t) => {
    const ui = await unsureZepto(t);
    await sayYes(ui);
    assert.ok(ui.list().places.zepto);
    await end(ui);
    assert.ok(!ui.labels().some((label) => byYou.test(label)));
    assert.equal(JSON.parse(ui.saved.get(access)).byYou, undefined);
    // The store's own words go with the area they were shown for.
    if (name === "a new area" || name === "Forget")
      assert.deepEqual(ui.list().places, {});
  });

test("a yes waits, and counts for nothing, when the store asks for a sign-in", async (t) => {
  const ui = await unsureZepto(t);
  await sayYes(ui);
  await ui.press("Close store list");
  await ui.capture("zepto", [], "login");
  await openStores(ui);
  // A sign-in names no other place. Only the same header, read again, makes it count.
  assert.ok(!ui.labels().some((label) => byYou.test(label)));
  assert.equal(JSON.parse(ui.saved.get(access)).byYou.zepto.held, true);
});

for (const [name, parts, state, says] of [
  ["Select Location", ["Select Location"], "unknown", "We can’t read"],
  ["nothing clear", null, "manual", "We can’t read"],
])
  test(`no yes is offered for ${name}`, async (t) => {
    const ui = await unsureZepto(t, parts, state);
    assert.ok(ui.text().includes(says));
    assert.ok(!has(ui, "Check Zepto’s place"));
    assert.ok(!ui.labels().some((label) => label.startsWith("Yes, ")));
  });

for (const [name, parts, says] of [
  ["another PIN", ["Sample Heights 560002"], "Zepto shows another PIN"],
  ["another city", ["Sample Heights, Pune"], "Compare both places"],
])
  test(`a yes to ${name} needs both places in sight, and no answer is suggested`, async (t) => {
    const ui = await unsureZepto(t, parts, "manual");
    assert.ok(ui.text().includes(says));
    assert.match(ui.text(), bothPlaces);
    ui.label("Change it in Zepto");
    await ui.press(`Yes, ${parts[0]} is my area for Zepto`);
    await ui.tick(0);
    ui.label(byYou);
    ui.label(
      name === "another PIN"
        ? /^Set by you, PIN 560002\. Sample Heights 560002$/
        : /^You confirmed this area\. Sample Heights, Pune$/,
    );
    assert.equal(JSON.parse(ui.saved.get(access)).elsewhere, undefined);
  });

for (const [reason, says] of [
  ["captcha", "The store wants you to complete a check"],
  ["blocked", "The store blocked this search"],
]) {
  test(`a yes waits when the next look meets a refusal (${reason}), and no new one is offered`, async (t) => {
    const ui = await unsureZepto(t);
    await sayYes(ui);
    await visitZepto(ui);
    await shows(ui, "zepto", undefined, reason);
    await ui.tick(0);
    assert.equal(JSON.parse(ui.saved.get(access)).byYou.zepto.held, true);
    ui.label(new RegExp(`^Zepto, ${says}`));
    assert.ok(!has(ui, "Check Zepto’s place"));
    assert.ok(!ui.labels().some((label) => label.startsWith("Yes, ")));
    assert.deepEqual(syncing(ui), []);
  });
  test(`a yes waits after a refused search (${reason}): the refusal is shown, not the question`, async (t) => {
    const ui = await unsureZepto(t);
    await sayYes(ui);
    await ui.press("Close store list");
    await ui.capture("zepto", [], reason);
    await openStores(ui);
    ui.label(new RegExp(`^Zepto, ${says}`));
    assert.ok(!has(ui, "Check Zepto’s place"));
    assert.ok(!ui.labels().some((label) => byYou.test(label)));
    assert.equal(JSON.parse(ui.saved.get(access)).byYou.zepto.held, true);
    assert.deepEqual(syncing(ui), []);
  });
}

test("no question about Instamart's place while it refuses", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit", "instamart"]);
  await openStores(ui);
  await ui.press("Open Instamart’s page");
  await ui.press("Close Instamart");
  await shows(ui, "swiggy", zeptoPlace);
  ui.label("Check Instamart’s place");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("swiggy", [], "blocked");
  await openStores(ui);
  ui.label(/^Instamart, Didn’t load/);
  assert.ok(!has(ui, "Check Instamart’s place"));
});

test("a yes for Instamart stays when it refuses a search, and the refusal is said first", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit", "instamart"]);
  await openStores(ui);
  await ui.press("Open Instamart’s page");
  await ui.press("Close Instamart");
  await shows(ui, "swiggy", zeptoPlace);
  await sayYes(ui, "instamart");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("swiggy", [], "blocked");
  await openStores(ui);
  ui.label(/^Instamart, Didn’t load\. .*You confirmed this area$/);
  assert.match(
    ui.text(),
    /Instamart doesn’t open inside thriftto right now \| You confirmed this area/,
  );
  assert.ok(!ui.labels().some((label) => label.startsWith("Yes, ")));
});

test("Check looks at the store first when nothing was read, and old prices don't count by it", async (t) => {
  const ui = await results(t);
  await visitZepto(ui);
  await shows(ui, "zepto", zeptoPlace);
  await ui.press("Close store list");
  await ui.press("Compare prices");
  await cheapZepto(ui);
  // A visit to a store that is in doubt anyway starts no look by itself.
  await visitZepto(ui);
  assert.deepEqual(syncing(ui), []);
  await ui.press("Check Zepto’s place");
  assert.match(ui.text(), /Checking Test City on Zepto…/);
  await reread(ui, "zepto");
  assert.ok(!ui.labels().some((label) => /₹20/.test(label)));
});

test("a yes also brings the store into the cart's plan", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Zepto, ₹32/);
  await ui.press(/^Add 1 Nandini/);
  await visitZepto(ui);
  await shows(ui, "zepto", zeptoPlace);
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.match(ui.text(), /Location not confirmed on Zepto/);
  await ui.press("Close cart");
  await openStores(ui);
  const [line] = JSON.parse(ui.saved.get("thriftto.cart"));
  assert.ok(line.observedAt);
  await sayYes(ui);
  // Its price was read before the yes, so maybe at another place.
  assert.ok(!JSON.parse(ui.saved.get("thriftto.cart"))[0].observedAt);
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.doesNotMatch(ui.text(), /Location not confirmed/);
});

/** Every store's search answers, in the order the pages open; `found` holds what some of them have. */
async function answerAll(ui, found = {}, stores = all) {
  const pages = {
    instamart: "swiggy",
    "amazon-now": "amazon",
    "flipkart-minutes": "flipkart",
  };
  for (const store of PROVIDERS.filter((store) => stores.includes(store)))
    await ui.capture(pages[store] ?? store, found[store]);
}
const both = () => ({
  blinkit: [milk("blinkit", 0, 29)],
  zepto: [milk("zepto", 0, 30)],
});

test("a store never set up is named as not compared, and no price is plainly lowest", async (t) => {
  withInstamart(t);
  // A fresh install: Instamart was never set up, the other six answer.
  const six = all.filter((store) => store !== "instamart");
  const ui = await launch(t, false, six);
  await ui.search();
  await answerAll(ui, both(), six);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest of the 2 stores checked on/);
  assert.match(ui.text(), /Lowest of 2 \| 1 not compared/);
  assert.match(ui.text(), /Not compared: Instamart(?!\.)/);
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Lowest of the 2 stores checked/);
  assert.match(ui.text(), /Not compared: Instamart\./);
  assert.ok(!ui.text().split(" | ").includes("Lowest"));
});

test("a price is plainly lowest once all seven stores have answered", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, all);
  await ui.search();
  await answerAll(ui, both());
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest on Blinkit/);
  assert.ok(ui.text().split(" | ").includes("Lowest"));
  assert.doesNotMatch(ui.text(), /Not compared/);
});

test("someone with two stores is told of both comparisons and the five left out", async (t) => {
  withInstamart(t);
  const ui = await launch(t);
  await ui.search();
  await answerAll(ui, both(), ["blinkit", "zepto"]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest of the 2 stores checked on/);
  assert.match(ui.text(), /Lowest of 2 \| 5 not compared/);
  assert.match(ui.text(), /Not compared: 5 stores/);
});

test("a store whose check finds no products isn't left out of a comparison silently", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.tick(90000);
  // A page in the late place gets its longer time only once the clock stands at its limit.
  await ui.tick(40_000);
  assert.deepEqual(claims(ui), []);
  await ui.press(/stores need attention$/);
  const page = () => ui.webs().find((w) => w.source.uri.includes("blinkit"));
  await ui.load(page());
  // Done first asks for the location, then checks prices there.
  await ui.press("Done with Blinkit");
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(page(), `thriftto-location:${token}:synced`);
  await ui.capture("blinkit");
  assert.match(ui.text(), /Couldn’t verify prices/);
  await ui.press("Close Blinkit");
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Not compared: Blinkit, /);
  assert.deepEqual(claims(ui), []);
});
test("one connected store makes no comparison", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["zepto"]);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
  await ui.press(/^Add Amul/);
  assert.deepEqual(claims(ui), []);
  assert.match(ui.text(), /Not compared: 6 stores/);
});
test("a pack that only one of the seven stores has is said to be only there", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, all);
  await ui.search();
  await answerAll(ui, {
    blinkit: [milk("blinkit", 1, 45)],
    zepto: [milk("zepto", 0, 30)],
  });
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Only on Zepto/);
});
test("sign-in can always be rechecked and the old label goes when a check starts", async (t) => {
  const ui = await results(t);
  await ui.press(/^Connect your stores/);
  ui.label(/^Zepto, Connected. Guest/);
  await ui.press("Check sign-in on Zepto");
  await ui.press("Close Zepto");
  assert.ok(!ui.labels().some((l) => /^Zepto, Connected. Guest/.test(l)));
  ui.label(/^Blinkit, Connected. Signed in/);
});
const instamart = "https://www.swiggy.com/instamart";
/** Starts a sync from the store list and waits for Instamart's page; the point lookup finds nothing. */
async function startSync(t, ui) {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  await ui.press(/^Connect your stores/);
  // A sync still running for the other stores has to end first.
  for (
    let i = 0;
    !ui.labels().includes("Sync location to all stores") && i < 40;
    i++
  ) {
    const [web] = ui.webs();
    if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
    else await ui.tick(0);
  }
  await ui.press("Sync location to all stores");
  return syncPage(ui);
}
/** Fails the other stores' pages until the running sync reaches Instamart's. */
async function syncPage(ui) {
  const page = () => ui.webs().find((w) => w.source.uri === instamart);
  for (let i = 0; !page() && i < 20; i++) {
    const [web] = ui.webs();
    if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
    else await ui.tick(0);
  }
  return page;
}
test("a refused Instamart sync keeps the store connected and says that it doesn’t open here", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await ui.search();
  await ui.capture("swiggy", [instamartMilk]);
  ui.label("Instamart: 1 found");
  const page = await startSync(t, ui);
  await act(async () =>
    page().onHttpError({ nativeEvent: { url: instamart, statusCode: 403 } }),
  );
  ui.label(/^Instamart, Didn’t load/);
  assert.ok(ui.labels().includes("Disconnect Instamart"));
  assert.match(ui.text(), /Instamart doesn’t open/);
  assert.doesNotMatch(ui.text(), /Finish location on Instamart/);
  assert.doesNotMatch(ui.text(), /busy|minute/);
  // The one button of the row leaves thriftto, and asks first.
  assert.ok(!ui.labels().includes("Open Instamart’s page"));
  await ui.press("Open Instamart outside thriftto");
  assert.equal(ui.alerts.at(-1).title, "Leave thriftto?");
  assert.equal(ui.alerts.at(-1).note, "Open www.swiggy.com in another app?");
  await ui.press("Close store list");
  assert.doesNotMatch(ui.text(), /No matches yet/);
  await ui.tick(60_000);
  await ui.search();
  await ui.capture("swiggy", [instamartMilk]);
  await ui.press(/^Connect your stores/);
  assert.doesNotMatch(ui.text(), /Instamart doesn’t open/);
  ui.label("Open Instamart’s page");
  assert.ok(!ui.labels().includes("Open Instamart outside thriftto"));
});
/** A refused sync, with the store list still open. */
async function refusedInstamart(t, before) {
  const ui = await launch(t, false, ["instamart"]);
  await before?.(ui);
  const page = await startSync(t, ui);
  const refuse = async () =>
    act(async () =>
      page().onHttpError({ nativeEvent: { url: instamart, statusCode: 403 } }),
    );
  await refuse();
  assert.match(ui.text(), /Instamart doesn’t open/);
  return { ui, page, refuse };
}
/** Then its Instamart row, opened and retried after the pause. */
async function retriedInstamart(t, answer = "synced") {
  const { ui, page, refuse } = await refusedInstamart(t);
  await ui.press(/^Instamart, Didn’t load/);
  await ui.tick(60_000);
  await ui.press("Retry Instamart");
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  if (answer) await ui.send(page(), `thriftto-location:${token}:${answer}`);
  const closed = async () => {
    await ui.press("Close Instamart");
    if (!ui.labels().includes("Close store list"))
      await ui.press(/^Connect your stores/);
  };
  return { ui, page, refuse, closed };
}
test("a later Instamart answer replaces an old refusal", async (t) => {
  withInstamart(t);
  const { ui, closed } = await retriedInstamart(t);
  await ui.capture("swiggy", [], "login");
  await closed();
  assert.doesNotMatch(ui.text(), /Instamart doesn’t open/);
  ui.label(/^Instamart, Sign in/);
});
for (const [name, answer, finish, row] of [
  ["sign in", "login", undefined, /^Instamart, Sign in/],
  ["set address", "address", undefined, /^Instamart, Set location/],
  ["timed out", "", ({ ui }) => ui.tick(60_000), /^Instamart, Set location/],
  [
    "sign-in page",
    "",
    ({ page }) =>
      act(async () =>
        page().onLoad({
          nativeEvent: { url: "https://www.swiggy.com/login" },
        }),
      ),
    /^Instamart, Sign in/,
  ],
  [
    "load error",
    "",
    ({ page }) =>
      act(async () => page().onError({ nativeEvent: { url: instamart } })),
    /^Instamart, Retry/,
  ],
  ["location set", "synced", undefined, /^Instamart, Connected/],
])
  test(`a location step that ends as "${name}" replaces an old refusal`, async (t) => {
    withInstamart(t);
    const journey = await retriedInstamart(t, answer);
    await finish?.(journey);
    await journey.closed();
    assert.doesNotMatch(journey.ui.text(), /Instamart doesn’t open/);
    journey.ui.label(row);
  });
test("a second refusal after a location answer shows as busy again", async (t) => {
  withInstamart(t);
  const { ui, refuse, closed } = await retriedInstamart(t, "login");
  await refuse();
  await closed();
  assert.match(ui.text(), /Instamart doesn’t open/);
});
test("closing a retried Instamart page before it answers keeps the refusal", async (t) => {
  withInstamart(t);
  const { ui, closed } = await retriedInstamart(t, "");
  await closed();
  assert.match(ui.text(), /Instamart doesn’t open/);
  ui.label(/^Instamart, Didn’t load/);
});
const priceChecks = {
  "Ask thriftto": async (t) => {
    const { ui } = await refusedInstamart(t);
    await ui.press("Close store list");
    const reopen = async () => {
      await ui.press("Ask thriftto or paste a list");
      await ui.change("Shopping list", "500 ml milk");
      await ui.press("Preview list");
    };
    const check = () => ui.press(/^Search stores for/);
    return { ui, reopen, check, close: "Close shopping list" };
  },
  "the cart's price refresh": async (t) => {
    const { ui } = await refusedInstamart(t, async (ui) => {
      await ui.search();
      await ui.capture("swiggy", [instamartMilk]);
      await ui.press(/^Add Amul/);
      await ui.press(/^Add 1 Amul/);
    });
    await ui.press("Close store list");
    const reopen = () => ui.press(/^View cart/);
    const check = async () => {
      await ui.press("Refresh cart prices");
      await ui.press(/^Refresh prices/);
    };
    return { ui, reopen, check, close: "Close cart" };
  },
};
for (const [name, open] of Object.entries(priceChecks))
  test(`an Instamart answer from ${name} replaces an old refusal`, async (t) => {
    withInstamart(t);
    const { ui, reopen, check, close } = await open(t);
    await reopen();
    await ui.tick(60_000);
    const answer = async (...reply) => {
      await check();
      await ui.capture("swiggy", ...reply);
      await ui.press(close);
      await ui.press(/^Connect your stores/);
      const text = ui.text();
      await ui.press("Close store list");
      return text;
    };
    const text = await answer([], "login");
    assert.doesNotMatch(text, /Instamart doesn’t open/);
    assert.match(text, /Sign in on the store/);
    await reopen();
    assert.match(await answer([], "blocked"), /Instamart doesn’t open/);
    await reopen();
    await check();
    // Other stores' sync pages may still be open.
    assert.equal(
      ui
        .webs()
        .filter((web) =>
          (web.source.uri ?? web.source.baseUrl ?? "").includes("swiggy"),
        ).length,
      0,
      "the back-off holds",
    );
  });
for (const [name, answer, row] of [
  ["succeeds", "synced", /^Instamart, Connected/],
  ["ends as set address", "address", /^Instamart, Set location/],
])
  test(`a sync that ${name} replaces a refusal Ask thriftto got during the one before`, async (t) => {
    withInstamart(t);
    const ui = await launch(t, false, ["instamart"]);
    await startSync(t, ui);
    await ui.press("Close store list");
    await ui.press("Ask thriftto or paste a list");
    await ui.change("Shopping list", "500 ml milk");
    await ui.press("Preview list");
    await ui.press(/^Search stores for/);
    await ui.capture("swiggy", [], "blocked");
    await ui.press("Close shopping list");
    // The sync that waited sends nothing to a store that has just refused.
    await ui.tick(0);
    assert.ok(!pageOf(ui, "swiggy"));
    await openStores(ui);
    assert.match(ui.text(), /Instamart doesn’t open/);
    await ui.press("Close store list");
    await ui.tick(60_000);
    const page = await startSync(t, ui);
    const script = await ui.load(page());
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(page(), `thriftto-location:${token}:${answer}`);
    if (answer === "synced") await ui.capture("swiggy", [instamartMilk]);
    assert.doesNotMatch(ui.text(), /Instamart doesn’t open/);
    ui.label(row);
  });
/** The location script's answer on the sync's Instamart page. */
async function answerSync(ui, page, answer) {
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(page(), `thriftto-location:${token}:${answer}`);
}
const unconfirmed = /^Instamart, Connected.*Location not confirmed/;
test("an Instamart header with the wrong state cannot win the price comparison", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["instamart", "zepto"]);
  await ui.press(/^Connect your stores/);
  await ui.press(/^Instamart, Connected/);
  const page = await syncPage(ui);
  const script = await ui.load(page());
  // The saved PIN is in Karnataka. Even a matching area and PIN cannot override the state.
  const { document } = parseHTML(
    '<html><body><div data-testid="address-bar">Test City, Maharashtra 560001</div></body></html>',
  );
  const header = document.querySelector("div");
  header.getBoundingClientRect = () => ({
    width: 80,
    height: 24,
    top: 0,
    left: 0,
  });
  document.elementFromPoint = () => header;
  const messages = [];
  const window = {
    ReactNativeWebView: { postMessage: (m) => messages.push(m) },
  };
  runInNewContext(script, {
    window,
    top: window,
    document,
    location: new URL(instamart),
    setTimeout: (fn) => fn(),
  });
  assert.match(messages.at(-1), /:unknown$/);
  for (const message of messages) await ui.send(page(), message);
  await ui.capture("swiggy", [instamartMilk]);
  ui.label(unconfirmed);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.capture("swiggy", [instamartMilk]);
  // Only Zepto's price counts, and one price is no comparison.
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
  await ui.press("Add Amul Toned Milk, 500 ml");
  ui.label(/^Instamart, ₹29, Location not confirmed/);
  ui.label(/^Zepto, ₹30, in stock/);
  assert.deepEqual(claims(ui), []);
  await ui.press("Add 1 Amul Toned Milk, 500 ml, auto-adjust, ₹30");
  await ui.press(/^View cart/);
  ui.label(/^Amul .*auto-adjust. Pin to Zepto/);
  assert.match(ui.text(), /All from Zepto: ₹30 for the items/);
  assert.match(ui.text(), /₹30 items/);
  assert.doesNotMatch(ui.text(), /₹29|Save ₹|₹1 more/);
});

/** The next sync from an open store list, answered by the location script. */
async function resync(t, ui, answer) {
  await ui.press("Close store list");
  await answerSync(ui, await startSync(t, ui), answer);
}
for (const [name, between, row] of [
  ["stays through later syncs", async () => {}, unconfirmed],
  [
    "does not outlive a sign-out",
    ({ t, ui }) => resync(t, ui, "login"),
    /^Instamart, Set location/,
  ],
  [
    "does not outlive a refusal",
    async ({ t, ui }) => {
      await ui.press("Close store list");
      const page = await startSync(t, ui);
      await act(async () =>
        page().onHttpError({
          nativeEvent: { url: instamart, statusCode: 403 },
        }),
      );
      assert.match(ui.text(), /Instamart doesn’t open/);
      await ui.tick(60_000);
    },
    /^Instamart, Set location/,
  ],
])
  test(`an unconfirmed Instamart ${name}`, async (t) => {
    withInstamart(t);
    const ui = await launch(t, false, ["instamart"]);
    await answerSync(ui, await startSync(t, ui), "unknown");
    await ui.capture("swiggy", [instamartMilk]);
    ui.label(unconfirmed);
    await between({ t, ui });
    // A renamed area answers "manual" from then on: its header no longer changes.
    await resync(t, ui, "manual");
    ui.label(row);
    await resync(t, ui, "tap-share");
    ui.label(row);
  });
/** The first set-up on Instamart's page: its script runs, and the page says each of these. */
async function firstSetup(t, ...said) {
  const ui = await launch(t, false, []);
  const page = await startSync(t, ui);
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  const say = (state) => ui.send(page(), `thriftto-location:${token}:${state}`);
  for (const state of said) await say(state);
  const count = () => ui.loads.filter((uri) => uri === instamart).length;
  return { ui, page, say, count, loads: count() };
}
test("Instamart's set-up waits along for a slow header, and a header that comes counts", async (t) => {
  withInstamart(t);
  const { ui, page, say } = await firstSetup(t);
  await ui.tick(3_000);
  await say("waiting");
  await ui.tick(65_000);
  assert.ok(page(), "still open");
  ui.label(/^Instamart, Syncing…/);
  await say("synced");
  assert.ok(ui.webs().some((w) => /instamart\/search/.test(w.source.uri)));
});
test("a set-up whose Instamart page never says it waits still ends in time", async (t) => {
  withInstamart(t);
  const { ui, page } = await firstSetup(t);
  await ui.tick(60_000);
  assert.equal(page(), undefined);
});
for (const [name, end] of [
  ["says so", ({ say }) => say("no-header")],
  ["falls silent", ({ ui }) => ui.tick(120_000)],
])
  test(`an Instamart page that shows no header and ${name} is one clear row, not loaded again`, async (t) => {
    withInstamart(t);
    const run = await firstSetup(t, "waiting");
    const { ui } = run;
    await end(run);
    ui.label(/^Instamart, Retry/);
    assert.match(ui.text(), /Its page didn’t load. Tap to try again/);
    assert.doesNotMatch(ui.text(), /Finish location on Instamart/);
    await ui.tick(600_000);
    assert.equal(run.count(), run.loads);
    // The tap sets the place, it doesn't only look for prices.
    await ui.press(/^Instamart, Retry/);
    assert.equal(ui.webs()[0].source.uri, instamart);
    assert.match(await ui.load(ui.webs()[0]), /const target=/);
  });
/** What a store's page is told when it asks for the position, on a fresh document each time. */
async function told(web, times = 1) {
  const answers = [];
  const window = {};
  // As in a browser, the functions stand on the class. 1,1 is the phone's own position.
  class Geolocation {
    getCurrentPosition(ok) {
      ok({ coords: { latitude: 1, longitude: 1 } });
    }
  }
  const navigator = { geolocation: new Geolocation() };
  runInNewContext(web.injectedJavaScriptBeforeContentLoaded ?? "", {
    window,
    top: window,
    navigator,
    location: new URL(web.source.uri),
    setTimeout: (fn) => fn(),
    EventTarget,
  });
  for (let i = 0; i < times; i++)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => answers.push(`${coords.latitude},${coords.longitude}`),
      ({ code }) => answers.push(`denied ${code}`),
    );
  return answers;
}
/** The map service knows this PIN, or no PIN at all. */
const maps = (t, known = true) =>
  t.mock.method(globalThis, "fetch", async (url) =>
    known && /photon/.test(url)
      ? Response.json({
          features: [
            {
              properties: { countrycode: "IN", postcode: "560001" },
              geometry: { type: "Point", coordinates: [77.5, 12.5] },
            },
          ],
        })
      : Response.json(null, { status: 404 }),
  );
for (const restarted of [false, true])
  test(`after "tap-share" a tap by hand gives Instamart the chosen point, also when its page is opened later${restarted ? ", after the app was started again" : ""}`, async (t) => {
    withInstamart(t);
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:00:00Z"),
    });
    maps(t);
    const area = [
      "thriftto.confirmedPin",
      JSON.stringify({ pin: "560001", locality: "Test City", scope: "s" }),
    ];
    const kept = new Map([["thriftto.installed", "1"], area]);
    let ui = await launch(t, false, [], undefined, { kept });
    await ui.press(/^Connect your stores/);
    await ui.press("Sync location to all stores");
    const page = await syncPage(ui);
    const script = await ui.load(page());
    const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    assert.equal(target.hasPoint, true);
    assert.deepEqual(await told(page()), ["12.5,77.5"], "in the set-up");
    await ui.send(page(), `thriftto-location:${target.token}:tap-share`);
    ui.label(/^Instamart, Set location/);
    await ui.tick(300_000);
    if (restarted) {
      // The phone's protected store kept it.
      kept.set(...area);
      ui = await launch(t, false, [], undefined, { kept });
      await ui.press(/^Connect your stores/);
    }
    await ui.press(/^Instamart, Set location/);
    await ui.tick(0);
    const open = () => ui.webs().find((w) => w.source.uri === instamart);
    // After a new start the point is looked up first, and the page waits for it.
    for (let i = 0; !open() && i < 20; i++) await ui.tick(10);
    assert.ok(open(), ui.text().slice(-600));
    await answerSync(ui, open, "tap-share");
    assert.match(ui.text(), /Tap “Share location” on Instamart/);
    // The tap comes late, twice, and the store reloads its page after it.
    await ui.tick(300_000);
    assert.deepEqual(await told(open(), 2), ["12.5,77.5", "12.5,77.5"]);
    await answerSync(ui, open, "manual");
    assert.deepEqual(await told(open()), ["12.5,77.5"]);
    // Done, and the page once more later.
    await ui.press("Close Instamart");
    await ui.tick(300_000);
    await ui.press(/^Instamart, Set location/);
    await ui.tick(0);
    assert.deepEqual(await told(open()), ["12.5,77.5"]);
  });
test("without a known point a tap by hand on Share location is refused", async (t) => {
  withInstamart(t);
  maps(t, false);
  const ui = await launch(t, false, ["instamart"]);
  await ui.press(/^Connect your stores/);
  await ui.press(/^Instamart, Connected/);
  await ui.tick(6_000);
  const web = ui.webs()[0];
  const script = await ui.load(web);
  assert.doesNotMatch(script, /"hasPoint":true/);
  assert.deepEqual(await told(web), ["denied 1"]);
});
test("an open Instamart page without a header says it didn't load", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await ui.press(/^Connect your stores/);
  await ui.press(/^Instamart, Connected/);
  await answerSync(ui, () => ui.webs()[0], "no-header");
  assert.match(ui.text(), /Couldn’t load the store. Close and retry/);
  assert.doesNotMatch(ui.text(), /Finish location/);
});
test("a set-up that needs the user's Share location says so in the row, and loads nothing again", async (t) => {
  withInstamart(t);
  const run = await firstSetup(t, "tap-share");
  const { ui } = run;
  ui.label(/^Instamart, Set location/);
  assert.match(ui.text(), /Tap “Share location” on Instamart, then Done/);
  assert.doesNotMatch(ui.text(), /Finish location on Instamart/);
  await ui.tick(600_000);
  assert.equal(run.count(), run.loads);
});
test("an unconfirmed Instamart does not outlive its delivery area", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await answerSync(ui, await startSync(t, ui), "unknown");
  await ui.capture("swiggy", [instamartMilk]);
  await ui.press(/^Edit default delivery location/);
  await ui.send(
    ui.webs().find((w) => w.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  ui.label(/^Delivery PIN 560002/);
  await answerSync(ui, await syncPage(ui), "manual");
  ui.label(/^Instamart, Set location/);
});
for (const answer of ["unknown", "synced"])
  test(`a retry after a "${answer}" location step only checks prices`, async (t) => {
    withInstamart(t);
    const ui = await launch(t, false, ["instamart"]);
    await answerSync(ui, await startSync(t, ui), answer);
    await act(async () =>
      pageOf(ui, "swiggy").onError({ nativeEvent: { url: "" } }),
    );
    const search = () =>
      ui.webs().some((w) => /swiggy.*\?/.test(w.source.uri ?? ""));
    for (let i = 0; !search() && i < 30; i++) {
      assert.ok(!ui.webs().some((w) => w.source.uri === instamart));
      const [web] = ui.webs();
      if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
      else await ui.tick(0);
    }
    assert.ok(!ui.webs().some((w) => w.source.uri === instamart));
    await ui.capture("swiggy", [instamartMilk]);
    ui.label(/^Instamart, Connected/);
    assert.equal(
      ui.labels().some((label) => unconfirmed.test(label)),
      answer === "unknown",
    );
  });
test("a refused Instamart page stops the price check it was running", async (t) => {
  withInstamart(t);
  const { ui, refuse, closed } = await retriedInstamart(t);
  await refuse();
  await ui.tick(59_000);
  await closed();
  assert.match(ui.text(), /Instamart doesn’t open/);
  ui.label(/^Instamart, Didn’t load/);
});
test("a page that shows both sign-in and account clears only its own store's label", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart", "zepto"]);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)], "ok", "guest");
  await ui.capture("swiggy", [instamartMilk], "ok", "signed-in");
  await ui.press(/^Connect your stores/);
  ui.label(/^Instamart, Connected. Signed in/);
  await ui.press("Close store list");
  await ui.press("Compare prices");
  await ui.capture("swiggy", [instamartMilk], "ok", "unclear");
  await ui.press(/^Connect your stores/);
  assert.ok(!ui.labels().some((l) => /^Instamart, .*Signed in/.test(l)));
  ui.label(/^Zepto, Connected. Guest/);
});
test("a guest who signs in is not left as Guest by an account button", async (t) => {
  // Constructed header: an account button and nothing that proves a sign-in.
  const { document } = parseHTML(
    '<header><button data-testid="account-btn">My account</button></header>',
  );
  for (const node of document.querySelectorAll("*"))
    node.getBoundingClientRect = () => ({ width: 20, height: 20 });
  const ui = await launch(t, false, ["zepto"]);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)], "ok", "guest");
  await ui.press(/^Connect your stores/);
  ui.label(/^Zepto, Connected. Guest/);
  await ui.press("Close store list");
  await ui.press("Compare prices");
  const read = observeSession(document, "zepto");
  await ui.capture("zepto", [milk("zepto", 0, 30)], "ok", read);
  await ui.press(/^Connect your stores/);
  assert.ok(!ui.labels().some((l) => /^Zepto, .*Guest/.test(l)));
});
test("timeouts show retry", async (t) => {
  withInstamart(t);
  const ui = await results(t);
  await ui.press("Compare prices");
  await ui.tick(90000);
  // A page in the late place gets its longer time only once the clock stands at its limit.
  await ui.tick(40_000);
  assert.match(ui.text(), /Didn’t load in time/);
  ui.label("Blinkit didn’t load. Open to check");
  ui.label("Zepto didn’t load. Open to check");
  await ui.press("Connect your stores. 2 of 7 connected");
  ui.label(/^Blinkit, Didn’t load. Open to check. Signed in/);
  ui.label(/^Zepto, Didn’t load. Open to check. Guest/);
  assert.doesNotMatch([...ui.labels(), ui.text()].join(" "), /\bConnected\b/);
  assert.doesNotMatch(
    [...ui.labels(), ui.text()].join(" "),
    /cards|no response| ms /,
  );
});

test("a connected store that answered with an error says why, never Connected", async (t) => {
  const ui = await results(t);
  await ui.press("Compare prices");
  await ui.capture(
    "blinkit",
    JSON.stringify({
      type: "thriftto-capture",
      page: "ok",
      candidates: [],
      diagnostic: { cards: 0, reason: "parserError" },
    }),
  );
  ui.label("Blinkit: couldn’t read this store’s results. Opens Blinkit.");
  await ui.press(/^Connect your stores\./);
  ui.label(/^Blinkit, Couldn’t read this store’s results/);
});

test("a sign-in check with no clear answer says nothing on the page, and a later answer still counts", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Check sign-in on Blinkit");
  const web = () => ui.webs()[0];
  const loads = ui.loads.length;
  const script = await ui.load(web());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  const quiet = ui.text();
  const say = (state) =>
    ui.send(web(), `thriftto-location:${token}:session:${state}`);
  await say("unclear");
  await ui.tick(80_000);
  assert.equal(ui.text(), quiet);
  assert.ok(!has(ui, "Try again") && !has(ui, "Close") && !has(ui, "Retry"));
  await say("signed-in");
  assert.match(ui.text(), /Signed in/);
  // The store's page moves on: the answer is dropped.
  await ui.load(web());
  assert.equal(ui.text(), quiet);
  assert.equal(ui.loads.length, loads, "no load of its own");
  await ui.press("Close Blinkit");
  assert.ok(!uris(ui).includes("https://blinkit.com/account"));
  const row = ui.label(/^Blinkit, Check your area/);
  assert.equal(row.accessibilityValue.text, "Sign-in status unknown");
});

for (const [name, account, signIn] of [
  ["Zepto", "https://www.zepto.com/account", "https://www.zepto.com/login"],
  [
    "Amazon Now",
    "https://www.amazon.in/",
    "https://www.amazon.in/ax/claim?arb=1",
  ],
])
  test(`${name} sending a signed-in user to its sign-in page leaves sign-in unknown`, async (t) => {
    const store = name === "Zepto" ? "zepto" : "amazon-now";
    const ui = await launch(t, false, [store]);
    await openStores(ui);
    await ui.press(`Check sign-in on ${name}`);
    const web = () => ui.webs().find((w) => w.source.uri === account);
    const script = await ui.load(web());
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(web(), `thriftto-location:${token}:session:signed-in`);
    const page = web();
    await act(async () => {
      page.onNavigationStateChange({ url: signIn });
      page.onLoad({ nativeEvent: { url: signIn } });
    });
    assert.doesNotMatch(ui.text(), /Guest|Signed in/);
    await ui.press(`Close ${name}`);
    const row = ui.label(
      new RegExp(
        `^${name}, ${["zepto", "blinkit", "amazon-now"].includes(store) ? "Check your area" : "Connected"}`,
      ),
    );
    assert.equal(row.accessibilityValue.text, "Sign-in status unknown");
  });

test("a signed-in user asked for the password again at checkout is not called a guest", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  await ui.press(/^Checkout on/);
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  await act(async () => job.onError({ nativeEvent: { url: job.source.uri } }));
  await ui.press(/^Continue to/);
  const [page] = ui.webs();
  assert.equal(page.source.uri, "https://blinkit.com/");
  await act(async () =>
    page.onLoad({ nativeEvent: { url: "https://blinkit.com/login" } }),
  );
  assert.match(ui.text(), /You'll sign in on Blinkit to check out/);
  await ui.press("Close Blinkit");
  await ui.press("Close cart");
  await openStores(ui);
  const row = ui.label(/^Blinkit, /);
  assert.doesNotMatch(row.accessibilityLabel, /Guest|Signed in/);
  assert.equal(row.accessibilityValue.text, "Sign-in status unknown");
});

test("a background sync sent to the sign-in page leaves sign-in unknown", async (t) => {
  const ui = await launch(t, false, ["zepto"]);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)], "ok", "signed-in");
  await openStores(ui);
  await ui.press("Sync location to all stores");
  const web = ui.webs().find((w) => w.source.uri.includes("zepto"));
  await act(async () => {
    web.onShouldStartLoadWithRequest({
      url: "https://www.zepto.com/login",
      isTopFrame: true,
    });
  });
  assert.ok(!ui.labels().some((l) => /^Zepto, .*(Guest|Signed in)/.test(l)));
});

const noCards = JSON.stringify({
  type: "thriftto-capture",
  page: "ok",
  candidates: [],
  diagnostic: { cards: 0, reason: "notProduct" },
});

test("zero Zepto cards without an empty message explain the problem and open the store", async (t) => {
  const ui = await launch(t, false, ["zepto"]);
  await ui.search();
  await ui.capture("zepto", noCards);
  assert.match(ui.text(), /Zepto: Couldn’t read results/);
  assert.doesNotMatch(ui.text(), /No matches|didn’t load/i);
  await ui.press("Zepto: couldn’t read this store’s results. Opens Zepto.");
  ui.label("Done with Zepto");
});

function notCompared(ui) {
  const text = ui.text();
  assert.match(text, /Not compared: Zepto, /);
  assert.doesNotMatch(
    text,
    /Stores missing items|Zepto · \d of |Left out: [^.]*Zepto/,
  );
}

for (const [problem, response] of [
  ["an unreadable page", noCards],
  [
    "only an unrelated price beside an unconfirmed card",
    JSON.stringify({
      type: "thriftto-capture",
      page: "ok",
      candidates: [milk("zepto", 0, 30)],
      diagnostic: { cards: 2, reason: "priceAmbiguous" },
    }),
  ],
]) {
  test(`the list marks Zepto as not compared after ${problem}`, async (t) => {
    const ui = await launch(t);
    await ui.press("Ask thriftto or paste a list");
    await ui.change("Shopping list", "Amul milk, Nandini milk");
    await ui.press("Preview list");
    for (const [index, brand] of ["Amul", "Nandini"].entries()) {
      await ui.press(new RegExp(`^Search stores for .*${brand}`, "i"));
      await ui.capture("blinkit", [milk("blinkit", index, 29)]);
      await ui.capture("zepto", index ? response : [milk("zepto", 0, 30)]);
      await ui.press(new RegExp(`^${brand} .*Blinkit · ₹`));
    }
    assert.match(ui.text(), /Blinkit · 2\/2 available/);
    notCompared(ui);
  });

  test(`a cart refresh marks Zepto as not compared after ${problem}`, async (t) => {
    const ui = await launch(t);
    await ui.search();
    await ui.capture("blinkit", [
      milk("blinkit", 0, 29),
      milk("blinkit", 1, 45),
    ]);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    for (const brand of ["Amul", "Nandini"]) {
      await ui.press(new RegExp(`^Add ${brand}`));
      await ui.press(new RegExp(`^Add 1 ${brand}`));
    }
    await ui.press(/^View cart/);
    assert.match(ui.text(), /Left out: Zepto \(1 of 2 items\)/);
    await ui.press("Refresh cart prices");
    await ui.press(/^Refresh prices/);
    for (const index of [0, 1]) {
      await ui.capture("blinkit", [milk("blinkit", index, 29)]);
      await ui.capture("zepto", index ? response : [milk("zepto", 0, 30)]);
    }
    notCompared(ui);
  });
}

test("stores saved in the old form start as not confirmed where the area's name alone confirmed them", async (t) => {
  withInstamart(t);
  // The helper saves today's form: read it as it was before the place rule.
  const get = Map.prototype.get;
  const old = t.mock.method(Map.prototype, "get", function (key) {
    const value = get.call(this, key);
    if (key !== "thriftto.storeAccess" || !value) return value;
    const list = JSON.parse(value);
    return JSON.stringify({
      ...list,
      placeRule: undefined,
      unshown: undefined,
    });
  });
  const doubted = ["blinkit", "zepto", "bigbasket", "flipkart-minutes"];
  const ui = await launch(t, false, [...doubted, "jiomart"]);
  old.mock.restore();
  await openStores(ui);
  for (const store of doubted) {
    const { name } = STORES[store];
    const says = store !== "bigbasket" ? "Check your area" : "Connected";
    ui.label(new RegExp(`^${name}, ${says}.*Location not confirmed`));
    ui.label(`Check ${name}’s place`);
  }
  const jiomart = ui.label(/^JioMart, Connected/).accessibilityLabel;
  assert.doesNotMatch(jiomart, /Location not confirmed/);
  // Only JioMart had its place confirmed.
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
  // The doubt alone opens no page.
  await ui.tick(600_000);
  assert.deepEqual(ui.loads, []);
});

const domains = {
  blinkit: "blinkit.com",
  zepto: "zepto.com",
  instamart: "swiggy.com",
  bigbasket: "bigbasket.com",
  jiomart: "jiomart.com",
  "amazon-now": "amazon.in",
  "flipkart-minutes": "flipkart.com",
};
/** How many times each store was loaded: its place step plus its price checks. */
const loadsByStore = (ui) =>
  Object.fromEntries(
    PROVIDERS.map((provider) => [
      provider,
      ui.loads.filter((url) =>
        new URL(url).hostname.endsWith(domains[provider]),
      ).length,
    ]),
  );
const each = (count, instamart = count) =>
  Object.fromEntries(
    PROVIDERS.map((provider) => [
      provider,
      provider === "instamart" ? instamart : count,
    ]),
  );
const top = (url) => ({ url, isTopFrame: true });
const at = (web, path) => new URL(path, web.source.uri).href;
const redirect = (path) => async (ui, web) => {
  await ui.load(web);
  await act(async () => {
    web.onShouldStartLoadWithRequest(top(at(web, path)));
  });
};
const placed = async (ui, web, state = "synced") => {
  const script = await ui.load(web);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(web, `thriftto-location:${token}:${state}`);
};
/** A price page's own answer. Its script is the page's, not the one the place step sent to the same address. */
const priced =
  (page = "ok", facts) =>
  async (ui, web) => {
    await ui.load(web);
    const context = JSON.parse(
      /const context=(.*?);/.exec(web.injectedJavaScript)[1],
    );
    await ui.send(
      web,
      JSON.stringify({
        ...context,
        data: JSON.stringify({
          type: "thriftto-capture",
          page,
          candidates: [],
          ...(facts && {
            diagnostic: { cards: 0, reason: "searchIncomplete", facts },
          }),
        }),
      }),
    );
  };
const failed = async (ui, web) => {
  await ui.load(web);
  await act(async () => web.onError({ nativeEvent: { url: web.source.uri } }));
};
/** The HTTP refusal, then whatever the refusal page goes on to do. */
const limited = async (ui, web, statusCode = 429) => {
  await act(async () =>
    web.onHttpError?.({
      nativeEvent: { url: web.source.uri, statusCode },
    }),
  );
  if (ui.webs().some((w) => w.source.uri === web.source.uri))
    await placed(ui, web, "unknown");
};
/** Runs the whole setup of all seven stores, with the store list open. */
async function syncEvery(t, place, price = priced()) {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, []);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await runSetup(ui, place, price);
  return ui;
}
/** Answers every page the setup opens, until it has no more. */
async function runSetup(ui, place, price = priced()) {
  for (let i = 0; i < 60; i++) {
    const [web] = ui.webs();
    if (!web) await ui.tick(0);
    else if (web.injectedJavaScript?.includes("location-ready"))
      await place(ui, web);
    else await price(ui, web);
  }
  assert.equal(ui.webs().length, 0);
}
const rows = (ui, text) => {
  for (const provider of PROVIDERS)
    ui.label(new RegExp(`^${STORES[provider].name}, ${text}`));
};
const check = "The store wants you to complete a check";
const refusal = "The store blocked this search";
/** Every row says it was refused; Instamart's refusal keeps its own words. */
const refused = (ui) => {
  for (const provider of PROVIDERS)
    ui.label(
      new RegExp(
        `^${STORES[provider].name}, ${provider === "instamart" ? "Didn’t load" : refusal}`,
      ),
    );
};

test("a check page met by the price check ends that store's setup", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, redirect("/challenge"));
  assert.deepEqual(loadsByStore(ui), each(2));
  rows(ui, check);
});
test("a check page met by the place step ends that store's setup", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, redirect("/challenge"));
  assert.deepEqual(loadsByStore(ui), each(1));
  rows(ui, check);
});
for (const state of ["captcha", "blocked"])
  test(`a place step that reads "${state}" ends that store's setup`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, (ui, web) => placed(ui, web, state));
    assert.deepEqual(loadsByStore(ui), each(1));
    if (state === "captcha") rows(ui, check);
    else refused(ui);
  });
for (const status of [401, 405, 429])
  test(`a ${status} in the place step is not followed by a price check`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, (ui, web) => limited(ui, web, status));
    assert.deepEqual(loadsByStore(ui), each(1));
    if (status === 405) rows(ui, check);
    else refused(ui);
  });
for (const status of [401, 405])
  test(`a ${status} in the price check is not tried again, and a sync right after it leaves the stores alone`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, placed, async (ui, web) => {
      await ui.load(web);
      await limited(ui, web, status);
    });
    assert.deepEqual(loadsByStore(ui), each(2));
    if (status === 405) rows(ui, check);
    else refused(ui);
    await ui.press("Sync location to all stores");
    await runSetup(ui, placed);
    assert.deepEqual(loadsByStore(ui), each(2));
  });
test("Instamart's check page with its 405 stays open for the user, who can solve it", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, []);
  await openStores(ui);
  await ui.press(/^Instamart, /);
  await ui.tick(0);
  const page = pageOf(ui, "swiggy");
  await act(async () =>
    page.onHttpError({
      nativeEvent: { url: page.source.uri, statusCode: 405 },
    }),
  );
  await ui.load(page);
  assert.ok(pageOf(ui, "swiggy"));
  assert.match(ui.text(), new RegExp(check));
  assert.doesNotMatch(ui.text(), /Instamart doesn’t open inside thriftto/);
});
for (const page of ["captcha", "blocked"])
  test(`a price page read as "${page}" is not tried again`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, placed, priced(page));
    assert.deepEqual(loadsByStore(ui), each(2));
    if (page === "captcha") rows(ui, check);
    else refused(ui);
  });
for (const [name, price] of [
  ["wants a sign-in", priced("login")],
  ["lies behind a sheet nobody could judge", priced("ok", "covered sheet")],
])
  test(`a price page that ${name} is not tried again`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, placed, price);
    assert.deepEqual(loadsByStore(ui), each(2));
    await ui.tick(600_000);
    assert.deepEqual(loadsByStore(ui), each(2));
    assert.doesNotMatch(ui.labels().join("\n"), /didn’t load/i);
  });
test("an ordinary load error still gets its one retry", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, failed);
  // Instamart's place is not asked for again.
  assert.deepEqual(loadsByStore(ui), each(4, 3));
});
for (const [step, place, price] of [
  ["place step", redirect("/challenge"), priced()],
  ["price check", placed, redirect("/challenge")],
])
  test(`after a check in the ${step}, only the user's tap tries again, once`, async (t) => {
    const ui = await syncEvery(t, place, price);
    const before = ui.loads.length;
    await ui.tick(600_000);
    assert.equal(ui.loads.length, before);
    await ui.press(/^Zepto, /);
    for (let i = 0; i < 5; i++) await ui.tick(60_000);
    assert.equal(ui.loads.length, before + 1);
    assert.match(ui.loads.at(-1), /zepto/);
  });
test("a check met by a search takes that store out of the setup that is waiting", async (t) => {
  const ui = await launch(t, false, PROVIDERS);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  // Blinkit still waits for its setup.
  await ui.capture("blinkit", [], "captcha");
  const loads = loadsByStore(ui).blinkit;
  await ui.tick(120_000);
  await runSetup(ui, placed);
  assert.equal(loadsByStore(ui).blinkit, loads);
  await openStores(ui);
  ui.label(new RegExp(`^Blinkit, ${check}`));
});
/** One product each store's reader could report. */
const eggs = (provider) => {
  const [productUrl, productId] = {
    blinkit: ["https://blinkit.com/prn/eggs/prid/123", "123"],
    zepto: [
      "https://www.zepto.com/pn/eggs/pvid/12345678-abcd-4123-8abc-123456789abc",
      "12345678-abcd-4123-8abc-123456789abc",
    ],
    instamart: [
      "https://www.swiggy.com/instamart/item/SAMPLE1234",
      "SAMPLE1234",
    ],
    bigbasket: ["https://www.bigbasket.com/pd/123456/sample-eggs", "123456"],
    jiomart: ["https://www.jiomart.com/product/sample-eggs-abc123-999", "999"],
    "amazon-now": ["https://www.amazon.in/dp/SAMPLE1234", "SAMPLE1234"],
    "flipkart-minutes": [
      "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
      "SAMPLE1234567890",
    ],
  }[provider];
  return {
    productUrl,
    productId,
    label: "Sample Eggs",
    variant: "White",
    pack: "6 pieces",
    priceInr: "49",
    available: true,
    ...(["bigbasket", "jiomart"].includes(provider) && { quickService: true }),
  };
};
/** The user's own search, answered by every store it opens. */
async function searchAll(ui, words, page, session) {
  await ui.change("Search groceries", words);
  await ui.press("Compare prices");
  const asked = [];
  for (let i = 0; i < 20; i++) {
    const [web] = ui.webs();
    if (!web) break;
    const provider = PROVIDERS.find((store) =>
      new URL(web.source.uri).hostname.endsWith(domains[store]),
    );
    asked.push(provider);
    await ui.capture(
      // Amazon Now's search starts from its home page.
      domains[provider].replace("amazon.in", "amazon"),
      page === "ok" ? [eggs(provider)] : [],
      page,
      session,
    );
  }
  assert.deepEqual(asked.toSorted(), [...PROVIDERS].toSorted(), words);
}
const everyConnected = "Connect your stores. 7 of 7 connected";

test("a sign-in asked for at one product doesn't cost a guest the store: the next search has its price, without a tap", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, PROVIDERS);
  await searchAll(ui, "milk", "login");
  assert.equal(count(ui), everyConnected);
  await openStores(ui);
  for (const provider of PROVIDERS)
    ui.label(
      new RegExp(
        `^${STORES[provider].name}, Sign in on the store. Sign in required for prices`,
      ),
    );
  await ui.press("Close store list");
  await searchAll(ui, "eggs", "ok", "guest");
  assert.deepEqual(loadsByStore(ui), each(2));
  await openStores(ui);
  for (const provider of PROVIDERS)
    ui.label(new RegExp(`^${STORES[provider].name}, Connected. Guest`));
  assert.doesNotMatch(ui.text(), /Sign in required/);
});

test("a store that really wants a sign-in is loaded once for each search the user makes, and never by the app itself", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, PROVIDERS);
  for (const [i, words] of ["milk", "eggs"].entries()) {
    await searchAll(ui, words, "login");
    await ui.tick(600_000);
    assert.deepEqual(loadsByStore(ui), each(i + 1), words);
  }
  assert.equal(count(ui), everyConnected);
});

test("Amazon Now goes on to its guest listing after a sign-in redirect: one more page, in the same search", async (t) => {
  const ui = await launch(t, false, ["amazon-now"]);
  for (const [i, words] of ["milk", "eggs"].entries()) {
    await ui.change("Search groceries", words);
    await ui.press("Compare prices");
    const [web] = ui.webs();
    await redirect("/ap/signin")(ui, web);
    assert.equal(ui.webs().length, 1);
    await ui.capture("amazon", [], "login");
    await ui.tick(600_000);
    assert.equal(loadsByStore(ui)["amazon-now"], 2 * (i + 1), words);
  }
});

for (const browsing of [false, true])
  test(`a search the app repeats once another store is set up${browsing ? " and the search box is left" : ""} doesn't ask a store again that wanted a sign-in`, async (t) => {
    const ui = await launch(t, false, ["blinkit", "zepto"]);
    await ui.search();
    await ui.capture("blinkit", [], "login");
    await ui.capture("zepto", unreadable);
    const { blinkit, zepto } = loadsByStore(ui);
    await ui.press(/^Zepto: /);
    if (browsing) await act(async () => ui.label("Search groceries").onFocus());
    await ui.load(pageOf(ui, "zepto"));
    await ui.press("Done with Zepto");
    await answerSync(ui, () => pageOf(ui, "zepto"), "synced");
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    if (browsing) await act(async () => ui.label("Search groceries").onBlur());
    await ui.tick(1_000);
    // The page, its place and price check, then the search once more.
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    assert.deepEqual(uris(ui), [], "both stores have answered");
    assert.ok(loadsByStore(ui).zepto > zepto);
    assert.equal(loadsByStore(ui).blinkit, blinkit);
    // Its answer stays, and the user's own search asks it again.
    if (!browsing) ui.label(/^Blinkit: Sign in on the store/);
    await ui.search();
    assert.equal(loadsByStore(ui).blinkit, blinkit + 1);
  });

for (const [name, wall] of [
  [
    "a pasted list",
    async (ui) => {
      await ui.press("Ask thriftto or paste a list");
      await ui.change("Shopping list", "500 ml milk");
      await ui.press("Preview list");
      await ui.press(/^Search stores for/);
      await ui.capture("blinkit", [], "login");
      await ui.capture("zepto", unreadable);
      await ui.press("Close shopping list");
    },
  ],
  [
    "an add to cart",
    async (ui) => {
      await ui.press(/^Add Amul/);
      await ui.press(/^Add 1 Amul/);
      await ui.press(/^View cart/);
      await ui.press("Checkout on Blinkit");
      await ui.press(/^Review on/);
      const [job] = ui.webs();
      const script = await ui.load(job);
      const context = JSON.parse(/const context=(.*?);/.exec(script)[1]);
      const data = JSON.stringify({
        type: "thriftto-cart",
        status: "attention",
        page: "login",
        added: 0,
      });
      await ui.send(job, JSON.stringify({ ...context, data }));
      await ui.press("Close cart");
    },
  ],
])
  test(`a store that wanted a sign-in for ${name} isn't loaded by a search the app repeats, but by the user's next one`, async (t) => {
    const ui = await launch(t, false, ["blinkit", "zepto"]);
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
    await ui.capture("zepto", unreadable);
    await wall(ui);
    const { blinkit, zepto } = loadsByStore(ui);
    await openStores(ui);
    ui.label(/^Blinkit, Sign in/);
    await ui.press(/^Zepto, /);
    await placedOnOpenPage(ui);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    await ui.tick(600_000);
    assert.deepEqual(uris(ui), []);
    assert.ok(loadsByStore(ui).zepto > zepto + 1, "the search ran again");
    assert.equal(loadsByStore(ui).blinkit, blinkit);
    if (has(ui, "Close store list")) await ui.press("Close store list");
    await ui.search();
    assert.equal(loadsByStore(ui).blinkit, blinkit + 1);
  });

test("a setup that reads a store's prices ends the sign-in it asked for in a search", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [], "login");
  await openStores(ui);
  // The setup that was waiting leaves Blinkit alone; the user starts another.
  await runSetup(ui, placed);
  await ui.press("Sync location to all stores");
  await placed(ui, pageOf(ui, "blinkit"));
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Blinkit, Connected/);
});

test("a store that wanted a sign-in and changed its address isn't looked at again by the app itself", async (t) => {
  const ui = await launch(t, false, ["flipkart-minutes"]);
  await ui.search();
  await moveMinutes(ui, "flipkart.com/search");
  await ui.capture("flipkart.com/search", [], "login");
  const loads = ui.loads.length;
  await ui.tick(600_000);
  assert.equal(ui.loads.length, loads);
  assert.deepEqual(uris(ui), []);
});

test("a visible store page that meets a check waits for the user's tap", async (t) => {
  const ui = await syncEvery(t, redirect("/challenge"));
  await ui.press(/^Zepto, /);
  const web = () => ui.webs().at(-1);
  const url = web().source.uri;
  const before = ui.script(url);
  await act(async () =>
    web().onHttpError({ nativeEvent: { url, statusCode: 429 } }),
  );
  await ui.load(web());
  assert.ok(ui.script(url) === before, "nothing runs on the refusal page");
  assert.match(ui.text(), new RegExp(refusal));
  const loads = ui.loads.length;
  // The tap loads the store's page again: the refusal page has nothing to read.
  await ui.press("Retry Zepto sign-in check");
  assert.equal(ui.loads.length, loads + 1);
  await act(async () =>
    web().onHttpError({ nativeEvent: { url, statusCode: 429 } }),
  );
  await ui.load(web());
  await ui.tick(600_000);
  assert.equal(ui.loads.length, loads + 1, "a second refusal loads nothing");
  await ui.press("Retry Zepto sign-in check");
  assert.equal(ui.loads.length, loads + 2);
  await ui.load(web());
  assert.match(ui.text(), /Checking Test City on Zepto/);
  assert.ok(ui.script(url) !== before);
});

/** Blinkit's own pages that check no store. Each leaves its place in doubt. */
const ownPages = {
  "its account page": async (ui) => {
    await openStores(ui);
    await ui.press("Check sign-in on Blinkit");
  },
  "a product's page": async (ui) => {
    await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
    await ui.press(/^Buy Amul/);
  },
  "its checkout page": async (ui) => {
    await ui.press(/^Add Amul/);
    await ui.press(/^Add 1 Amul/);
    await ui.press(/^View cart/);
    await toCheckout(ui);
  },
};
const stops = {
  "a 429": [
    (web) =>
      web.onHttpError({
        nativeEvent: { url: web.source.uri, statusCode: 429 },
      }),
    refusal,
  ],
  "a check redirect": [
    (web) => web.onLoad({ nativeEvent: { url: at(web, "/challenge") } }),
    check,
  ],
};
/** The store list, from wherever a store's page was closed to. */
async function storeList(ui) {
  if (has(ui, "Close cart")) await ui.press("Close cart");
  if (!has(ui, "Close store list")) await openStores(ui);
}
for (const [name, open] of Object.entries(ownPages))
  for (const [what, [stop, words]] of Object.entries(stops))
    test(`after ${what} on ${name} the app doesn't load the store again`, async (t) => {
      const ui = await results(t);
      await open(ui);
      await act(async () => stop(ui.webs()[0]));
      await ui.press("Close Blinkit");
      const loads = ui.loads.length;
      await ui.tick(600_000);
      assert.deepEqual(uris(ui), []);
      assert.equal(ui.loads.length, loads);
      await storeList(ui);
      ui.label(new RegExp(`^Blinkit, ${words}`));
    });
for (const [what, [stop, words]] of Object.entries(stops))
  test(`a look at a place that meets ${what} is not tried again`, async (t) => {
    const ui = await results(t);
    await visits["its sign-in page"](ui);
    const web = pageOf(ui, "blinkit");
    await act(async () => stop(web));
    await ui.tick(600_000);
    assert.deepEqual(uris(ui), []);
    await storeList(ui);
    ui.label(new RegExp(`^Blinkit, ${words}`));
  });
test("a check in the words of an account page is not read as a sign-in", async (t) => {
  const ui = await results(t);
  await ownPages["its account page"](ui);
  const web = ui.webs()[0];
  const script = await ui.load(web);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(web, `thriftto-location:${token}:captcha`);
  await ui.press("Close Blinkit");
  await ui.tick(600_000);
  assert.deepEqual(uris(ui), []);
});

/** Three Blinkit lines in the cart, then "Refresh prices". Blinkit's first page gets `answer`. */
async function refreshedCart(t, answer, ui) {
  ui ??= await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^Add Nandini/);
  // Where Zepto is connected too, its milk is the cheaper one.
  if (ui.labels().some((l) => l.startsWith("Blinkit, ₹45")))
    await ui.press(/^Blinkit, ₹45/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^Add Mother/);
  await ui.press(/^Add 1 Mother/);
  await ui.press(/^View cart/);
  await ui.press("Refresh cart prices");
  const before = loadsByStore(ui);
  await ui.press(/^Refresh prices/);
  await refreshPages(ui, answer);
  const after = loadsByStore(ui);
  return {
    ui,
    blinkit: after.blinkit - before.blinkit,
    zepto: after.zepto - before.zepto,
  };
}
async function refreshPages(ui, blinkit) {
  for (let i = 0; i < 20 && ui.webs().length; i++) {
    const web = pageOf(ui, "blinkit");
    if (web) await blinkit(ui, web);
    else await ui.capture("zepto", [milk("zepto", 0, 30)]);
  }
}
for (const [name, answer, words] of [
  ["a 429", (_, web) => act(async () => stops["a 429"][0](web)), refusal],
  [
    "a check redirect",
    (_, web) =>
      act(async () => {
        web.onShouldStartLoadWithRequest(top(at(web, "/challenge")));
      }),
    check,
  ],
  ["a captcha", (ui) => ui.capture("blinkit", [], "captcha"), check],
  ["a blocked page", (ui) => ui.capture("blinkit", [], "blocked"), refusal],
  ["a sign-in", (ui) => ui.capture("blinkit", [], "login"), "Sign in"],
  [
    "a sheet over the page",
    (ui) => ui.capture("blinkit", unproven.replace("offers", "covered sheet")),
    "Connected",
  ],
])
  test(`a cart refresh that meets ${name} loads that store once, and the others go on`, async (t) => {
    const { ui, blinkit, zepto } = await refreshedCart(t, answer);
    assert.equal(blinkit, 1);
    assert.equal(zepto, 3);
    const loads = ui.loads.length;
    await ui.tick(600_000);
    assert.deepEqual(uris(ui), []);
    assert.equal(ui.loads.length, loads);
    await storeList(ui);
    ui.label(new RegExp(`^Blinkit, ${words}`));
  });
for (const [name, page] of [
  ["a sign-in", [[], "login"]],
  ["a sheet over the page", [unproven.replace("offers", "covered sheet")]],
])
  test(`a cart refresh in two parts leaves the store that met ${name} out of the second, and the next one asks it once more`, async (t) => {
    withInstamart(t);
    const ui = await launch(t, false, PROVIDERS);
    await ui.search();
    await answerAll(ui, {
      blinkit: [
        milk("blinkit", 0, 29),
        milk("blinkit", 1, 45),
        milk("blinkit", 2, 55),
      ],
    });
    for (const name of ["Amul", "Nandini", "Mother"]) {
      await ui.press(new RegExp(`^Add ${name}`));
      await ui.press(new RegExp(`^Add 1 ${name}`));
    }
    await ui.press(/^View cart/);
    const refresh = async (label) => {
      const before = loadsByStore(ui);
      await ui.press(label);
      await ui.press(/^Refresh prices/);
      for (let i = 0; i < 30 && ui.webs().length; i++) {
        const [web] = ui.webs();
        const store = PROVIDERS.find((provider) =>
          new URL(web.source.uri ?? web.source.baseUrl).hostname.endsWith(
            domains[provider],
          ),
        );
        await ui.capture(
          domains[store].replace("amazon.in", "amazon"),
          ...(store === "blinkit" ? page : [[]]),
        );
      }
      const after = loadsByStore(ui);
      return [after.blinkit - before.blinkit, after.zepto - before.zepto];
    };
    assert.deepEqual(await refresh("Refresh cart prices"), [1, 2]);
    assert.deepEqual(await refresh("Continue refreshing cart prices"), [0, 1]);
    assert.deepEqual(await refresh("Refresh cart prices"), [1, 2]);
  });
test("the user's next refresh asks the store once more, and an answer clears the stop", async (t) => {
  const { ui } = await refreshedCart(t, (_, web) =>
    act(async () => stops["a 429"][0](web)),
  );
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  await refreshPages(ui, (ui) =>
    ui.capture("blinkit", [milk("blinkit", 0, 29)]),
  );
  await storeList(ui);
  ui.label(/^Blinkit, Connected/);
});

/** The open address page takes the place. Its handlers are read again after each step. */
async function placedOnOpenPage(ui) {
  const script = await ui.load(ui.webs()[0]);
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(ui.webs()[0], `thriftto-location:${token}:synced`);
}
/** Blinkit refused on its account page: its place is in doubt and it has a stop. */
async function stoppedBlinkit(t) {
  const ui = await results(t);
  await ownPages["its account page"](ui);
  await act(async () => stops["a 429"][0](ui.webs()[0]));
  await ui.press("Close Blinkit");
  return ui;
}
test("after a sign-in demand on a store's own page, closing it doesn't load the store", async (t) => {
  const ui = await results(t);
  await openStores(ui);
  await ui.press(/^Blinkit, Connected/);
  // The open page takes the place, then its price check asks for a sign-in.
  await placedOnOpenPage(ui);
  await ui.capture("blinkit", [], "login");
  const loads = ui.loads.length;
  await ui.press("Close Blinkit");
  await ui.tick(600_000);
  assert.deepEqual(uris(ui), []);
  assert.equal(ui.loads.length, loads);
});
test("a search the app repeats by itself doesn't load a store that refused", async (t) => {
  const ui = await stoppedBlinkit(t);
  const { blinkit } = loadsByStore(ui);
  // Done on Zepto's page searches again, but not at Blinkit.
  await ui.press(/^Zepto, /);
  await placedOnOpenPage(ui);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  assert.equal(loadsByStore(ui).blinkit, blinkit);
  const loads = ui.loads.length;
  await ui.tick(600_000);
  assert.deepEqual(uris(ui), []);
  assert.equal(ui.loads.length, loads);
  await storeList(ui);
  ui.label(new RegExp(`^Blinkit, ${refusal}`));
});
test("the search that a user's yes repeats doesn't clear another store's stop", async (t) => {
  const ui = await stoppedBlinkit(t);
  await ui.press("Check sign-in on Zepto");
  await ui.press("Close Zepto");
  await shows(ui, "zepto", zeptoPlace);
  const { blinkit } = loadsByStore(ui);
  await sayYes(ui);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  assert.equal(loadsByStore(ui).blinkit, blinkit);
  await storeList(ui);
  ui.label(byYou);
  ui.label(new RegExp(`^Blinkit, ${refusal}`));
});
for (const [what, act_] of [
  [
    "a search of their own",
    async (ui) => {
      await ui.press("Close store list");
      await ui.press("Compare prices");
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.capture("zepto", [milk("zepto", 0, 30)]);
      await openStores(ui);
    },
  ],
  [
    "a new setup of all stores",
    async (ui) => {
      await ui.tick(60_000); // once the store's pause is over
      await ui.press("Sync location to all stores");
      await runSetup(ui, placed);
    },
  ],
  [
    "a new area",
    async (ui) => {
      await ui.tick(60_000); // once the store's pause is over
      await ui.press(/^Edit default delivery location/);
      await pickArea(ui);
      await runSetup(ui, placed);
    },
  ],
  [
    "disconnecting the store",
    async (ui) => {
      await ui.press("Disconnect Blinkit");
      await answer(ui, "Disconnect");
    },
  ],
])
  test(`the user's ${what} clears the stop`, async (t) => {
    const ui = await stoppedBlinkit(t);
    ui.label(new RegExp(`^Blinkit, ${refusal}`));
    await act_(ui);
    ui.label(/^Blinkit, /);
    assert.ok(!ui.labels().some((l) => l.includes(refusal)));
  });

/** Zepto's open page, its place taken, with the price check under way. */
async function zeptoPriceCheck(t, page) {
  const ui = await results(t);
  await openStores(ui);
  await ui.press(/^Zepto, /);
  await placedOnOpenPage(ui);
  await ui.capture("zepto", [], page);
  return ui;
}
test("after a check in an open page's price check, Retry checks the prices once more", async (t) => {
  const ui = await zeptoPriceCheck(t, "captcha");
  // The page says why, not that the prices couldn't be verified.
  assert.doesNotMatch(ui.text(), /Couldn’t verify prices/);
  const [web] = ui.webs();
  const script = ui.script(web.source.uri);
  // Nothing the page does by itself reads it again.
  await ui.load(web);
  assert.equal(ui.script(web.source.uri), script);
  const loads = ui.loads.length;
  await ui.press("Retry Zepto sign-in check");
  await placedOnOpenPage(ui);
  assert.equal(ui.loads.length, loads + 1);
  assert.match(ui.loads.at(-1), /zepto\.com\/search/);
  // The tap's own answer clears the stop.
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  if (has(ui, "Close store list")) ui.label(/^Zepto, Connected/);
  else {
    await openStores(ui);
    ui.label(/^Zepto, Connected/);
  }
});
test("an account page that answers a guest with 401 is read, and is no refusal", async (t) => {
  const ui = await results(t);
  await ownPages["its account page"](ui);
  const [web] = ui.webs();
  await act(async () =>
    web.onHttpError({ nativeEvent: { url: web.source.uri, statusCode: 401 } }),
  );
  await placed(ui, web, "session:guest");
  assert.match(ui.text(), /Guest/);
  await ui.press("Close Blinkit");
  await storeList(ui);
  ui.label(/^Blinkit, /);
  assert.ok(!ui.labels().some((label) => label.includes(refusal)));
});
test("Try again on a refused account page reads it again", async (t) => {
  const ui = await results(t);
  await ownPages["its account page"](ui);
  await act(async () => stops["a 429"][0](ui.webs()[0]));
  await ui.tick(120_000);
  const loads = ui.loads.length;
  await ui.press("Retry");
  assert.equal(ui.loads.length, loads + 1);
  const script = await ui.load(ui.webs()[0]);
  assert.match(script, /"accountOnly":true/);
});

/** HTTP 503, then whatever its error page goes on to do. */
const overloaded = async (ui, web) => {
  await act(async () =>
    web.onHttpError?.({
      nativeEvent: { url: web.source.uri, statusCode: 503 },
    }),
  );
  if (ui.webs().some((w) => w.source.uri === web.source.uri))
    await placed(ui, web, "unknown");
};
const overloadedPrice = async (ui, web) => {
  await ui.load(web);
  await act(async () =>
    web.onHttpError({
      nativeEvent: { url: web.source.uri, statusCode: 503 },
    }),
  );
};
for (const [step, place, price, count] of [
  ["place step", overloaded, priced(), 1],
  ["price check", placed, overloadedPrice, 2],
])
  test(`after a 503 in the ${step} the setup doesn't load the store again`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, place, price);
    assert.deepEqual(loadsByStore(ui), each(count));
    rows(ui, "Retry");
    await ui.tick(600_000);
    assert.deepEqual(loadsByStore(ui), each(count));
  });
test("a 503 in a search is no lasting stop: the next search asks the store again", async (t) => {
  const ui = await results(t);
  await ui.press("Compare prices");
  await act(async () =>
    pageOf(ui, "blinkit").onHttpError({
      nativeEvent: { url: pageOf(ui, "blinkit").source.uri, statusCode: 503 },
    }),
  );
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  const loads = loadsByStore(ui).blinkit;
  await ui.press("Compare prices");
  assert.equal(loadsByStore(ui).blinkit, loads + 1);
});

test("with only one store connected, a refused refresh loads it once", async (t) => {
  const one = await launch(t, false, ["blinkit"]);
  await one.search();
  await one.capture(
    "blinkit",
    [milk("blinkit", 0, 29), milk("blinkit", 1, 45), milk("blinkit", 2, 55)],
    "ok",
    "signed-in",
  );
  const { blinkit } = await refreshedCart(
    t,
    (_, web) => act(async () => stops["a 429"][0](web)),
    one,
  );
  assert.equal(blinkit, 1);
});

/** BigBasket refused on its account page. It is the third store a request gets to. */
async function stoppedThird(t, before = async () => {}) {
  const ui = await launch(t, false, ["blinkit", "zepto", "bigbasket"]);
  await before(ui);
  await openStores(ui);
  await ui.press("Check sign-in on BigBasket");
  await act(async () => stops["a 429"][0](ui.webs()[0]));
  await ui.press("Close BigBasket");
  await ui.press("Close store list");
  return ui;
}
/** Nothing loads BigBasket again, and it still says why. */
async function staysStopped(ui, loads) {
  await ui.tick(600_000);
  assert.equal(loadsByStore(ui).bigbasket, loads);
  await storeList(ui);
  ui.label(new RegExp(`^BigBasket, ${refusal}`));
}
test("a search cancelled before it reaches a stopped store clears nothing", async (t) => {
  const ui = await stoppedThird(t);
  const loads = loadsByStore(ui).bigbasket;
  await ui.search();
  await ui.change("Search groceries", "curd");
  await staysStopped(ui, loads);
});
test("a list closed before its search reaches a stopped store clears nothing", async (t) => {
  const ui = await stoppedThird(t);
  const loads = loadsByStore(ui).bigbasket;
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  await ui.press("Close shopping list");
  await staysStopped(ui, loads);
});
test("a refresh stopped before it reaches a stopped store clears nothing", async (t) => {
  const ui = await stoppedThird(t, async (ui) => {
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    await ui.capture("bigbasket", []);
    await ui.press(/^Add Amul/);
    await ui.press(/^Add 1 Amul/);
  });
  const loads = loadsByStore(ui).bigbasket;
  await ui.press(/^View cart/);
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  await ui.press("Stop refreshing prices");
  await ui.press("Close cart");
  await staysStopped(ui, loads);
});
test("an add to the cart that fails before it starts clears nothing", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ownPages["its account page"](ui);
  await act(async () => stops["a 429"][0](ui.webs()[0]));
  await ui.press("Close Blinkit");
  await ui.press("Close store list");
  const loads = loadsByStore(ui).blinkit;
  await ui.press(/^View cart/);
  ui.storage.setItem = async () => {
    throw Error("full");
  };
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  assert.match(ui.text(), /couldn’t save cart progress/);
  await ui.press("Close cart");
  await ui.tick(600_000);
  assert.equal(loadsByStore(ui).blinkit, loads);
});
for (const early of [false, true])
  test(`Instamart opened during its pause${early ? ", with an early Retry," : ""} clears nothing`, async (t) => {
    withInstamart(t);
    const ui = await launch(t, false, ["instamart"]);
    await openStores(ui);
    await ui.press(/^Instamart, Connected/);
    // Its position is looked up before the page starts to load.
    await ui.tick(1000);
    await act(async () => stops["a 429"][0](ui.webs()[0]));
    await ui.press("Close Instamart");
    const loads = loadsByStore(ui).instamart;
    await ui.press(/^Instamart, (Connected|Didn’t load)/);
    if (early) await ui.press("Retry Instamart");
    await ui.tick(61_000);
    await ui.press("Close Instamart");
    await ui.tick(600_000);
    assert.equal(loadsByStore(ui).instamart, loads);
  });

test("an early search clears a stop only when it starts that store's page", async (t) => {
  const ui = await searchTooEarly(t);
  await focusBox(ui);
  await syncOne(ui, "blinkit");
  // Blinkit refuses while the search still waits.
  await ownPages["its account page"](ui);
  await act(async () => stops["a 429"][0](pageOf(ui, "blinkit")));
  await ui.press("Close Blinkit");
  await ui.tick(60_000);
  assert.equal(searching(ui), 0);
  ui.label(new RegExp(`^Blinkit, ${refusal}`));
  await ui.press("Close store list");
  await leaveBox(ui);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await openStores(ui);
  ui.label(/^Blinkit, Check your area/);
});

const bagh = ["Delivery in 8 minutes", "Karol Bagh, New Delhi, Delhi, India"];
const dlf = { pin: "122009", locality: "DLF Phase 5" };
/** A saved area without a place name. */
const bare = { pin: "122009" };
/** The app is set to DLF Phase 5, or to `area`, and these stores were confirmed for it. */
async function inGurugram(t, stores = ["blinkit", "zepto"], area = dlf) {
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.parse("2026-01-01T09:00:00Z"),
  });
  const scope = "00000000-0000-4000-8000-000000000000";
  const saved = new Map([
    ["thriftto.confirmedPin", JSON.stringify({ ...area, scope })],
    [
      access,
      JSON.stringify({
        scope,
        placeRule: 3,
        unshown: [],
        ...Object.fromEntries(stores.map((store) => [store, "connected"])),
      }),
    ],
  ]);
  return launch(t, false, stores, undefined, {
    kept: saved,
    restarted: false,
  });
}
/** One milk of Blinkit for ₹20 and two others of Zepto for ₹32 are in the cart, which is closed. */
async function mixedCart(t, area) {
  const ui = await inGurugram(t, undefined, area);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30), milk("zepto", 1, 32)]);
  await ui.press(/^Add Amul/);
  await ui.press(/^Blinkit, ₹20/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^Add Nandini/);
  await ui.press("Increase quantity");
  await ui.press(/^Add 2 Nandini/);
  return ui;
}
const markedIn = (ui) => JSON.parse(ui.saved.get(access)).elsewhere;
const total = (ui) => /Incomplete total \| From (.*?) \|/.exec(ui.text())?.[1];
/** Its own page was open and closed again. Then the place is read, which may show this. */
async function visitBlinkit(ui, parts, state) {
  await openStores(ui);
  await ui.press("Check sign-in on Blinkit");
  await ui.press("Close Blinkit");
  await ui.press("Close store list");
  if (parts === undefined) return;
  await shows(ui, "blinkit", parts, state);
  await ui.tick(0);
}
/** Every store with a line in the cart answers a refresh, each with its own price. */
async function refreshCart(ui, price = 20) {
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  let asked = 0;
  for (let i = 0; i < 20 && ui.webs().length; i++)
    if (pageOf(ui, "blinkit")) {
      asked++;
      await ui.capture("blinkit", [milk("blinkit", 0, price)]);
    } else
      await ui.capture("zepto", [milk("zepto", 0, 30), milk("zepto", 1, 32)]);
  return asked;
}
/** Blinkit's set-up ends without proof of the place, with this header, and shows a price. */
async function setUpBlinkit(ui, parts, price = 20) {
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await shows(ui, "blinkit", parts);
  await ui.capture("blinkit", [milk("blinkit", 0, price)]);
  await ui.tick(0);
}
test("a store set to another city is in no total, also after a refresh of the prices", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹84");
  await ui.press("Close cart");
  await setUpBlinkit(ui, bagh);
  ui.label(/^Blinkit, Check your area/);
  assert.match(ui.text(), /Location set on|Syncing locations/);
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹64", "Zepto's part only");
  // Nothing is searched for a line that doesn't count.
  await ui.press("Refresh cart prices");
  ui.label("Refresh prices (1 of 1 searches)");
  await ui.press("Back to cart");
  await refreshCart(ui);
  assert.equal(total(ui), "₹64");
  assert.doesNotMatch(ui.text(), /₹20|Location not confirmed/);
  // No way to buy there, and the store isn't one of the orders.
  assert.ok(!has(ui, "Checkout on Blinkit"));
  assert.ok(!ui.labels().some((label) => /^Review \d orders/.test(label)));
  ui.label("Checkout on Zepto");
  // Only the store's name is kept.
  const all = JSON.stringify([[...ui.saved], log.mock.calls, ui.requests]);
  assert.doesNotMatch(all, /Karol|Bagh|Delhi/);
  assert.deepEqual(markedIn(ui), ["blinkit"]);
});

/** What a search or basket page answers when its own header surely shows another place. */
const fromElsewhere = (answer) => `elsewhere:${JSON.stringify(answer)}`;
const answerOf = (candidates) =>
  fromElsewhere({ type: "thriftto-capture", page: "ok", candidates });

for (const store of ["blinkit", "zepto"])
  test(`a search page of ${store} that shows another place counts nowhere, and its row says so`, async (t) => {
    const { name } = STORES[store];
    const other = store === "zepto" ? "blinkit" : "zepto";
    const ui = await inGurugram(t);
    await ui.search();
    // The page is told the user's place, so that it can compare its own header.
    const { source, injectedJavaScript } = pageOf(ui, store);
    await ui.capture(store, answerOf([milk(store, 0, 20)]));
    const target = /const target=(.*?);/.exec(
      injectedJavaScript ?? ui.script(source.uri),
    )?.[1];
    assert.deepEqual(JSON.parse(target), { provider: store, ...dlf });
    await ui.capture(other, [milk(other, 0, 47)]);
    assert.deepEqual(markedIn(ui), [store]);
    assert.doesNotMatch(ui.text(), /₹20/);
    assert.match(ui.text(), /₹47/);
    const loads = ui.loads.length;
    await openStores(ui);
    assert.match(ui.text(), new RegExp(anotherPlace(store)));
    ui.label(`Change it in ${name}`);
    await ui.tick(600_000);
    assert.equal(ui.loads.length, loads, "nothing loads by itself");
    await ui.press("Close store list");
    // Still so after a restart, until its place is read again.
    const again = await restart(t, ui, undefined, dlf);
    await again.search();
    await again.capture(store, [milk(store, 0, 20)]);
    await again.capture(other, [milk(other, 0, 47)]);
    assert.doesNotMatch(again.text(), /₹20/);
    await openStores(again);
    await again.press("Sync location to all stores");
    await shows(again, store, undefined, "synced");
    await again.capture(store, [milk(store, 0, 20)]);
    await again.tick(0);
    assert.equal(markedIn(again), undefined);
  });

test("what a store at another place showed is in no count and no suggestion", async (t) => {
  const ui = await inGurugram(t, ["blinkit"]);
  const west = { ...milk("blinkit", 0, 20), label: "SampleWest Milk" };
  for (let i = 0; i < 2; i++) {
    await ui.search();
    await ui.capture("blinkit", answerOf([west]));
    await ui.tick(0);
    assert.equal(ui.announced.at(-1), "0 prices from your stores");
  }
  // Its next page shows no place at all, so its products do reach the app.
  const east = { ...milk("blinkit", 1, 20), label: "SampleEast Milk" };
  await ui.search();
  await ui.capture("blinkit", [east]);
  await ui.tick(0);
  await ui.change("Search groceries", "Sample");
  await focusBox(ui);
  await ui.tick(1_000);
  assert.doesNotMatch(ui.labels().join() + ui.text(), /SampleWest|SampleEast/);
  assert.doesNotMatch(JSON.stringify([...ui.saved]), /SampleWest/);
});

test("a price check that shows another place undoes the place its set-up has just confirmed", async (t) => {
  const ui = await inGurugram(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await shows(ui, "blinkit", undefined, "synced");
  await ui.capture("blinkit", answerOf([milk("blinkit", 0, 20)]));
  await ui.tick(0);
  assert.deepEqual(markedIn(ui), ["blinkit"]);
});

test("a store whose basket page shows another place gets nothing, and the cart says why", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  const loads = ui.loads.length;
  const [job] = ui.webs();
  const script = await ui.load(job);
  const context = JSON.parse(/const context=(.*?);/.exec(script)[1]);
  const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  assert.deepEqual(target, { provider: "blinkit", ...dlf });
  const data = fromElsewhere({
    type: "thriftto-cart",
    status: "failed",
    reason: "another_place",
    added: 0,
  });
  await ui.send(job, JSON.stringify({ ...context, data }));
  assert.match(ui.text(), new RegExp(`Not added: ${anotherPlace("blinkit")}`));
  await ui.tick(600_000);
  assert.equal(ui.loads.length, loads, "nothing loads by itself");
  assert.deepEqual(markedIn(ui), ["blinkit"]);
  const line = ui.saved.get("thriftto.cart");
  assert.doesNotMatch(line, /"uncertain":true/, "the line stays free");
});

test("a refresh of the cart that shows another place takes the store out of the total", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹84");
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  let asked = 0;
  for (let i = 0; i < 20 && ui.webs().length; i++)
    if (pageOf(ui, "blinkit")) {
      asked++;
      await ui.capture("blinkit", answerOf([milk("blinkit", 0, 20)]));
    } else
      await ui.capture("zepto", [milk("zepto", 0, 30), milk("zepto", 1, 40)]);
  assert.equal(asked, 1, "its other searches are dropped at once");
  assert.equal(total(ui), "₹80", "Zepto's new prices are taken over");
  assert.doesNotMatch(ui.text(), /A store was just set up/);
  assert.deepEqual(markedIn(ui), ["blinkit"]);
  assert.ok(!has(ui, "Checkout on Blinkit"));
});

test("a price from before the store showed another place stops counting at once, in the open cart too", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui);
  await ui.press(/^View cart/);
  // In doubt since the visit, so it is in no total.
  assert.equal(total(ui), "₹64");
  await shows(ui, "blinkit", bagh);
  assert.equal(total(ui), "₹64");
  assert.ok(
    !JSON.parse(ui.saved.get("thriftto.cart")).find(
      (item) => item.provider === "blinkit",
    ).observedAt,
  );
});

test("a doubtful reading alone never marks a store as elsewhere", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui, ["Old Delhi Road, Sample Colony"]);
  assert.equal(markedIn(ui), undefined);
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹64");
  assert.match(ui.text(), /Location not confirmed on Blinkit/);
});

test("a list saved under the older place rule doubts Blinkit, Zepto and BigBasket once, until their place is read again", async (t) => {
  const stores = ["blinkit", "bigbasket", "zepto"];
  const older = (list) => ({ ...list, placeRule: 1 });
  let ui = await restart(t, await inGurugram(t, stores), older, dlf);
  const lowest = /lowest of .* on Blinkit/;
  const search = async (blinkit) => {
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 10)]);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    await ui.capture("bigbasket", [milk("bigbasket", 0, 12)]);
    // Each is read once more. Two of them get no answer in time.
    if (blinkit === "unclear") {
      await shows(ui, "zepto", undefined, "synced");
      await ui.tick(600_000);
      return;
    }
    for (const store of ["blinkit", "zepto"])
      await shows(ui, store, undefined, "synced");
  };
  // Also after the list was saved under the new rule.
  for (const again of [false, true]) {
    if (again) ui = await restart(t, ui, undefined, dlf);
    await openStores(ui);
    // The user sets the place of these two, so an open question shows at once. Zepto's was read since.
    ui.label(/^Blinkit, Check your area.*Location not confirmed$/);
    ui.label(
      again
        ? /^Zepto, Connected$/
        : /^Zepto, Check your area.*Location not confirmed$/,
    );
    ui.label(/^BigBasket, Connected$/);
    assert.doesNotMatch(ui.text(), /You confirmed this area/);
    await ui.press("Close store list");
    await search("unclear");
    ui.label("Blinkit: 1 found. Location not confirmed. Check Blinkit’s place");
    ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
    assert.ok(!ui.labels().some((label) => /lowest of/i.test(label)));
  }
  await openStores(ui);
  ui.label(/^We can’t read Blinkit’s place\. Its prices don’t count\./);
  ui = await restart(t, ui, undefined, dlf);
  await search();
  ui.label(lowest);
  assert.deepEqual(JSON.parse(ui.saved.get(access)).unshown, ["bigbasket"]);
});

test("a store that shows another place is in no result, no claim and no plan, and is named once", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 10), milk("blinkit", 2, 5)]);
  await ui.capture("zepto", [milk("zepto", 0, 30), milk("zepto", 1, 32)]);
  assert.doesNotMatch(ui.text(), /₹10|₹5 |Mother Dairy|Lowest/);
  assert.deepEqual(claims(ui), []);
  for (const opener of [/^Add Amul/, /^Amul Toned Milk, 500 ml, ₹30/]) {
    await ui.press(opener);
    const [line, ...more] = ui
      .text()
      .split(" | ")
      .filter((text) => /^Not compared: .*,.*\.$/.test(text));
    assert.deepEqual(more, []);
    assert.equal(line.split("Blinkit").length, 2, line);
    assert.doesNotMatch(ui.text(), /₹10|Only on/);
    await ui.press(opener.source.includes("Add") ? "Close" : "Close product");
  }
  await ui.press(/^Add Amul/);
  assert.ok(ui.label(/^Blinkit, /).disabled);
  await ui.press(/^Add 1 Amul.* ₹30$/);
  await ui.press(/^View cart/);
  assert.ok(!ui.labels().some((label) => /^Apply suggestion/.test(label)));
  assert.match(ui.text(), /Not compared: Blinkit, /);
  assert.doesNotMatch(ui.text(), /Left out|₹10/);
});

for (const [opener, close] of [
  [/^Add Amul/, "Close"],
  [/^Amul Toned Milk, 500 ml/, "Close product"],
])
  for (const both of [false, true])
    test(`an open sheet (${close}) ${both ? "keeps only the other store's price" : "closes"} once its store shows another place, also after the mark ends`, async (t) => {
      const ui = await inGurugram(t);
      await openStores(ui);
      const { look } = ui.list();
      await ui.press("Close store list");
      await visitBlinkit(ui);
      await ui.search();
      await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
      await ui.capture("zepto", both ? [milk("zepto", 0, 30)] : []);
      await ui.press(opener);
      assert.match(ui.text(), /₹20/);
      if (close === "Close product" || both) await ui.press(/^Blinkit, ₹20/);
      await shows(ui, "blinkit", bagh);
      assert.doesNotMatch(ui.text(), /₹20/);
      assert.equal(has(ui, close), both);
      const stays = () =>
        both &&
        (close === "Close product"
          ? waits(ui, "Blinkit", "No price now")
          : holds(ui, "Blinkit, No price now"));
      await stays();
      // The old price doesn't come back with the store.
      await act(async () => look("blinkit"));
      await shows(ui, "blinkit", undefined, "synced");
      assert.equal(markedIn(ui), undefined);
      assert.doesNotMatch(ui.text(), /₹20/);
      assert.equal(has(ui, close), both);
      await stays();
    });

test("a card whose pack is gone from all stores shows the one there is", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui);
  await ui.search();
  await ui.capture("blinkit", [litre("blinkit", 60)]);
  await ui.capture("zepto", [milk("zepto", 0, 32)]);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 1 l, ₹60, on Blinkit"]);
  await shows(ui, "blinkit", bagh);
  assert.deepEqual(card(ui), ["Amul Toned Milk, 500 ml, ₹32, on Zepto"]);
});

test("another place outlasts a restart, a search, a refresh, time and a header that can't be read", async (t) => {
  const first = await mixedCart(t);
  await visitBlinkit(first, bagh);
  const ui = await later(t, first, undefined, dlf);
  const stands = async (why) => {
    assert.deepEqual(markedIn(ui), ["blinkit"], why);
    await ui.press(/^View cart/);
    // Zepto's prices expire too.
    assert.equal(total(ui), why === "a day" ? undefined : "₹64", why);
    assert.ok(!has(ui, "Checkout on Blinkit"), why);
    await ui.press("Close cart");
  };
  await stands("restart");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await stands("search");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  await ui.press("Close cart");
  await stands("refresh");
  await visitBlinkit(ui, null);
  await stands("nothing read");
  for (const parts of [["Select Location"], ["8 mins"], ["Store closed"]]) {
    await visitBlinkit(ui, parts);
    await stands(parts[0]);
  }
  await ui.tick(86_400_000);
  await stands("a day");
});

test("a store that was elsewhere counts again once its page proves the place, but only with new prices", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui, bagh);
  // Read while it was elsewhere.
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await visitBlinkit(ui);
  await ui.press(/^View cart/);
  // Nothing moves until the place is read.
  assert.equal(total(ui), "₹64");
  await shows(ui, "blinkit", undefined, "synced");
  assert.equal(markedIn(ui), undefined);
  assert.equal(total(ui), undefined);
  assert.match(ui.text(), /Refresh stale prices/);
  assert.equal((await refreshCart(ui)) > 0, true);
  assert.equal(total(ui), "₹84");
  assert.doesNotMatch(ui.text(), /Location not confirmed on Blinkit/);
  ui.label("Checkout on Blinkit");
  await ui.press("Close cart");
  assert.doesNotMatch(ui.text(), /₹20/);
});

test("a doubtful reading never ends the mark of another place, only the proof of the user's own does", async (t) => {
  let ui = await mixedCart(t);
  await visitBlinkit(ui, bagh);
  for (const parts of [
    ["Delivery in 8 minutes", "New Delhi"],
    ["Old Delhi Road, Sample Colony"],
    // Another city proves nothing beside an area without one.
    ["Sector 5, Noida"],
    ["Sample Colony"],
    null,
  ])
    for (const again of [false, true]) {
      if (again) ui = await later(t, ui, undefined, dlf);
      else await visitBlinkit(ui, parts);
      assert.deepEqual(markedIn(ui), ["blinkit"], parts?.join());
      await ui.press(/^View cart/);
      assert.equal(total(ui), "₹64", parts?.join());
      await ui.press("Close cart");
    }
  await visitBlinkit(ui, undefined);
  await shows(ui, "blinkit", undefined, "synced");
  assert.equal(markedIn(ui), undefined);
});

test("a cart with an unconfirmed price has no plan and no saving that counts it", async (t) => {
  const ui = await offered(t);
  ui.label(/^Apply suggestion/);
  await ui.press("Close cart");
  await visitBlinkit(ui, ["Sample Colony"]);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 28), milk("zepto", 1, 32)]);
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹32");
  assert.doesNotMatch(cartText(ui), /₹61|[Ss]av(?:e|ing)|Apply/);
});
test("disconnecting and connecting again frees a store whose place is never proven", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui, bagh);
  await visitBlinkit(ui, ["Sample Colony"]);
  assert.deepEqual(markedIn(ui), ["blinkit"]);
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  // The user connects it again; only then does a sync take it along.
  await ui.press("Blinkit, Set location");
  await placedOnOpenPage(ui);
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  if (has(ui, "Done with Blinkit")) await ui.press("Done with Blinkit");
  await setUpBlinkit(ui, ["Sample Colony"]);
  ui.label(/^Blinkit, Check your area.*Location not confirmed$/);
  assert.equal(markedIn(ui), undefined);
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  assert.equal(total(ui), "₹64");
  assert.match(ui.text(), /Location not confirmed on Blinkit/);
});

test("a set-up that is cut short after another place leaves the store marked and unconfirmed", async (t) => {
  const ui = await mixedCart(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await shows(ui, "blinkit", bagh);
  assert.deepEqual(markedIn(ui), ["blinkit"]);
  // No store's page answers any more.
  for (let i = 0; i < 20 && ui.webs().length; i++) await ui.tick(60_000);
  await ui.press("Sync location to all stores");
  await shows(ui, "blinkit", ["Sample Colony"]);
  const list = JSON.parse(ui.saved.get(access));
  assert.deepEqual(list.elsewhere, ["blinkit"]);
  assert.deepEqual(list.unshown, ["blinkit"]);
});

test("an unproven place that nothing speaks against stays as it was, in cart, plan and results", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui, ["Sample Colony"]);
  assert.equal(markedIn(ui), undefined);
  await ui.press(/^View cart/);
  assert.equal(total(ui), "₹64");
  assert.match(ui.text(), /Without Blinkit: 1 item not counted/);
  assert.match(ui.text(), /Location not confirmed on Blinkit/);
  assert.match(ui.text(), /500 ml · ₹20 · Location not confirmed/);
  assert.ok(!ui.labels().some((label) => /^Apply suggestion/.test(label)));
  ui.label("Checkout on Blinkit");
  await ui.press("Close cart");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20), milk("blinkit", 2, 5)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label("Blinkit: 2 found. Location not confirmed. Check Blinkit’s place");
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
  ui.label(
    /^Mother Dairy Milk, 500 ml, ₹5, on Blinkit, Location not confirmed/,
  );
});

test("a cart with only lines from another place has no total, no plan and no checkout", async (t) => {
  const ui = await inGurugram(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", []);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await visitBlinkit(ui, bagh);
  await ui.press(/^View cart/);
  const cart = ui.text().slice(ui.text().indexOf("Your cart"));
  assert.doesNotMatch(cart, /₹|stimated|Refresh/);
  assert.ok(!ui.labels().some((label) => /^Checkout|^Review/.test(label)));
  // The line itself can still be changed and taken out.
  await ui.press("Add one Amul Toned Milk, 500 ml, Blinkit");
  ui.label(/Blinkit, quantity 2$/);
});

for (const [name, end] of Object.entries({
  "another area": async (ui) => {
    await ui.press(/^Edit default delivery location/);
    await pickArea(ui);
    await ui.press(/^Switch/);
  },
  "disconnecting the store": async (ui) => {
    await ui.press("Disconnect Blinkit");
    await answer(ui, "Disconnect");
  },
  Forget: async (ui) => {
    await ui.press("Close store list");
    await ui.press(/^Delivery PIN/);
    await ui.press("Enter address manually");
    await ui.press("Forget saved location");
    await answer(ui, "Forget and show stores");
  },
}))
  test(`${name} removes the mark of another place, and no old price counts`, async (t) => {
    const ui = await mixedCart(t);
    await setUpBlinkit(ui, bagh);
    assert.deepEqual(markedIn(ui), ["blinkit"]);
    await end(ui);
    assert.equal(markedIn(ui), undefined);
    const line = JSON.parse(ui.saved.get("thriftto.cart"))[0];
    assert.equal(line.provider, "blinkit");
    assert.ok(!line.observedAt);
  });

for (const [name, spoil, marked] of [
  ["without the list of marks", ({ elsewhere: _, ...list }) => list, undefined],
  ["with broken marks", (list) => ({ ...list, elsewhere: "x" }), PROVIDERS],
  [
    "with a broken list of unconfirmed stores",
    (list) => ({ ...list, unshown: 1 }),
    ["blinkit"],
  ],
])
  test(`saved stores ${name} never confirm a store that was elsewhere`, async (t) => {
    const first = await mixedCart(t);
    await visitBlinkit(first, bagh);
    const ui = await restart(t, first, spoil, dlf);
    assert.deepEqual(markedIn(ui), marked);
    await openStores(ui);
    // Both are read again first.
    ui.label(/^Blinkit, Check your area.*Location not confirmed$/);
    ui.label(
      name === "without the list of marks"
        ? /^Zepto, Connected$/
        : /^Zepto, Check your area.*Location not confirmed$/,
    );
    // Whatever the list lost, no price counts before the place is read.
    await ui.press("Close store list");
    ui.label("Blinkit");
    ui.label("Zepto");
    await searchBoth(ui);
    assert.ok(!ui.labels().some((label) => /lowest of/i.test(label)));
    // Its price went with the mark, so an old list brings none back.
    assert.ok(!JSON.parse(ui.saved.get("thriftto.cart"))[0].observedAt);
  });

const names7 = PROVIDERS.map((provider) => [provider, STORES[provider].name]);
for (const [i, [provider, name]] of names7.entries())
  test(`${name} on another place is marked, whatever shows it`, async (t) => {
    if (name === "Instamart") withInstamart(t);
    const parts = [
      ["Sample Heights 560002"],
      ["Sample Heights, Kerala, India"],
      bagh,
    ][i % 3];
    const ui = await inGurugram(t, [provider]);
    await openStores(ui);
    await ui.press(
      ui
        .labels()
        .find((label) =>
          [`Check sign-in on ${name}`, `Open ${name}’s page`].includes(label),
        ),
    );
    await ui.press(`Close ${name}`);
    await shows(ui, domains[provider], parts);
    assert.deepEqual(markedIn(ui), [provider]);
  });

test("Minutes that shows another place after it moved by itself is marked", async (t) => {
  const ui = await inGurugram(t, ["blinkit", "flipkart-minutes"]);
  await ui.search();
  await moveMinutes(ui);
  await ui.capture("flipkart", [minutesMilk]);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await shows(ui, "flipkart", bagh);
  assert.deepEqual(markedIn(ui), ["flipkart-minutes"]);
  assert.doesNotMatch(ui.text(), /₹25/);
});

test("with only a PIN as the area, a store's price is in no total and in no claim, and the cart says why", async (t) => {
  // Old saved data: its stores are connected, so no place is asked for.
  const ui = await restart(t, await mixedCart(t), undefined, bare);
  await openStores(ui);
  ui.label(/^Blinkit, Check your area.*Location not confirmed$/);
  await ui.press("Close store list");
  await ui.search();
  // The only store that answered, then the cheapest of two.
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  assert.deepEqual(claims(ui), []);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.press(
    /^Amul Toned Milk, 500 ml, ₹20, on Blinkit, Location not confirmed/,
  );
  assert.match(ui.text(), /₹20/);
  assert.deepEqual(claims(ui), []);
  await ui.press("Close product");
  await ui.press(/^View cart/);
  await refreshCart(ui);
  assert.match(
    ui.text(),
    /No total yet \| Location not confirmed on Blinkit, Zepto\./,
  );
  // Each price stays, but no sum of them does.
  assert.match(cartText(ui), /500 ml · ₹20 · Location not confirmed/);
  assert.match(cartText(ui), /500 ml · ₹32 · Location not confirmed/);
  assert.doesNotMatch(cartText(ui), /₹(64|84)|Store total|Item subtotal \| ₹/);
  ui.label("Checkout on Blinkit");
  ui.label("Checkout on Zepto");
  assert.deepEqual(claims(ui), []);
  assert.doesNotMatch(ui.text(), /[Ss]av(?:e|ing)|Apply suggestion/);
});
const showed = (name) => `${name} showed another place, not your area`;
const cartText = (ui) => ui.text().slice(ui.text().indexOf("Your cart"));

test("the cart says once per store why its lines count nowhere, and what the total leaves out", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui, bagh);
  await ui.press(/^View cart/);
  const text = cartText(ui);
  // Directly under the total.
  assert.match(text, /₹64 \| Without Blinkit: 1 item not counted \| ₹/);
  assert.ok(
    ui.readTogether().some((all) => /₹64 \| Without Blinkit: 1/.test(all)),
  );
  for (const once of ["Not in the total", showed("Blinkit")])
    assert.equal(text.split(once).length, 2, once);
  ui.label(`Blinkit, not in the total. ${showed("Blinkit")}.`);
  assert.match(text, /500 ml · No price for your area/);
  assert.doesNotMatch(text, /₹20|Not confirmed|Location not confirmed/);
  assert.equal(text.split("Item subtotal").length, 2, "Zepto's only");
  await ui.press("Add one Amul Toned Milk, 500 ml, Blinkit");
  assert.match(ui.text(), /Without Blinkit: 2 items not counted/);
  // One way to fix it, and no price to refresh there.
  assert.doesNotMatch(ui.text(), /Connect Blinkit|need refreshing|expired/);
  await ui.press("Change it in Blinkit");
  assert.ok(ui.webs().some((web) => web.source.uri.includes("blinkit")));
});

test("a cart with only lines from two other places has no total, and names no amount", async (t) => {
  const first = await mixedCart(t);
  await visitBlinkit(first, bagh);
  const ui = await later(
    t,
    first,
    (list) => ({ ...list, elsewhere: ["blinkit", "zepto"] }),
    dlf,
  );
  await ui.press(/^View cart/);
  const text = cartText(ui);
  assert.match(
    text,
    /No total yet \| None of these prices are for your area\. \|/,
  );
  assert.equal(text.split("Not in the total").length, 3);
  assert.doesNotMatch(text, /₹|Without|Item subtotal|Refresh/);
  assert.ok(!ui.labels().some((l) => /^(?:Checkout|Review|Apply)/.test(l)));
});

test("a total names every store it leaves out", () => {
  const lines = ["blinkit", "zepto", "jiomart"].map((provider) => ({
    provider,
    quantity: 1,
  }));
  for (const [stores, text] of [
    [[], undefined],
    [["instamart"], undefined],
    [["blinkit"], "Without Blinkit: 1 item not counted"],
    [["zepto", "blinkit"], "Without Blinkit and Zepto: 2 items not counted"],
    [PROVIDERS, "Without Blinkit, Zepto and JioMart: 3 items not counted"],
  ])
    assert.equal(notInTotal(lines, stores), text);
});

test("the store list says what the store showed, and later only that it was another place", async (t) => {
  const first = await inGurugram(t);
  await visitBlinkit(first, bagh);
  await openStores(first);
  assert.match(
    first.text(),
    /Compare both places: \| Yours: .*122009 \| Blinkit: .*New Delhi/,
  );
  first.label("Change it in Blinkit");
  const ui = await later(t, first, undefined, dlf);
  await openStores(ui);
  assert.match(ui.text(), new RegExp(showed("Blinkit")));
  assert.doesNotMatch(ui.text(), /Blinkit shows|Is this your area/);
  assert.ok(!has(ui, "Check Blinkit’s place"));
  // Nothing was read there after the visit either.
  await ui.press("Change it in Blinkit");
  await ui.press("Close Blinkit");
  await shows(ui, "blinkit", null);
  assert.match(ui.text(), new RegExp(showed("Blinkit")));
  ui.label("Change it in Blinkit");
});

test("with only a PIN as the area, a store in another state says so and can be changed", async (t) => {
  const first = await inGurugram(t, undefined, { pin: "122009" });
  const ui = await restart(
    t,
    first,
    (list) => ({ ...list, unshown: ["blinkit"], elsewhere: ["blinkit"] }),
    { pin: "122009" },
  );
  await openStores(ui);
  assert.match(ui.text(), new RegExp(showed("Blinkit")));
  ui.label("Change it in Blinkit");
});

test("nothing in the cart moves while the place is read again, and the store's row offers nothing", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui, bagh);
  await ui.press(/^View cart/);
  const before = cartText(ui);
  await ui.press("Change it in Blinkit");
  await ui.press("Close Blinkit");
  await ui.press(/^View cart/);
  assert.equal(cartText(ui), before);
  await ui.press("Close cart");
  await openStores(ui);
  assert.match(ui.text(), /Syncing…/);
  assert.ok(!has(ui, "Change it in Blinkit"));
  assert.ok(!has(ui, "Check Blinkit’s place"));
  await shows(ui, "blinkit", undefined, "synced");
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  // Today's words for a price that needs a refresh, and no word of success.
  const after = cartText(ui);
  assert.doesNotMatch(after, /Not in the total|another place|Without|₹20/);
  assert.match(after, /500 ml · Not confirmed/);
});

test("the results name a store that is elsewhere as the one to fix, and its rows have no price", async (t) => {
  const ui = await inGurugram(t, PROVIDERS);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 10)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  for (let i = 0; i < 20 && ui.webs().length; i++) await ui.tick(60_000);
  assert.doesNotMatch(ui.text(), /Location not confirmed on any store/);
  ui.label(`${showed("Blinkit")}. Change it in Blinkit`);
  await ui.press(/^Add Amul/);
  const row = ui.label(/^Blinkit, /);
  assert.equal(row.accessibilityLabel, "Blinkit, No price for your area");
  assert.ok(row.disabled);
  await ui.press("Close");
  await ui.press(/^Amul Toned Milk, 500 ml, ₹30/);
  ui.label("Blinkit, No price for your area");
  await ui.press("Close product");
});

test("“Blinkit needs attention” leads to the page where its place is changed", async (t) => {
  withInstamart(t);
  // Blinkit is the only store in need, as the others are all connected and answer.
  const ui = await inGurugram(t, PROVIDERS);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await answerAll(ui, {
    ...Object.fromEntries(PROVIDERS.map((store) => [store, []])),
    zepto: [milk("zepto", 0, 30)],
  });
  await ui.press("Blinkit needs attention");
  assert.match(ui.text(), /Set your delivery location on Blinkit to PIN/);
});

const colony = ["Sample Colony"];
const confirmed = /^Blinkit, Connected.*You confirmed this area$/;
/** The store list is open. Blinkit was elsewhere, and its newest header has nothing against the area. */
async function backInArea(t, start = mixedCart) {
  const ui = await start(t);
  await visitBlinkit(ui, bagh);
  await visitBlinkit(ui, colony);
  assert.deepEqual(markedIn(ui), ["blinkit"]);
  await openStores(ui);
  return ui;
}
async function yesBlinkit(ui) {
  await ui.press("Check Blinkit’s place");
  await ui.press("Yes, Sample Colony is my area for Blinkit");
  await ui.tick(0);
}

test("a user's yes to the newest header brings a store back that was elsewhere, and only with new prices", async (t) => {
  const ui = await backInArea(t);
  assert.match(ui.text(), new RegExp(showed("Blinkit")));
  ui.label("Change it in Blinkit");
  await ui.press("Check Blinkit’s place");
  ui.label(
    "Blinkit shows this place:. Sample Colony. Your area: DLF Phase 5, 122009. Is this your area?",
  );
  // Asking alone changes nothing.
  assert.deepEqual(markedIn(ui), ["blinkit"]);
  await ui.press("Yes, Sample Colony is my area for Blinkit");
  await ui.tick(0);
  assert.equal(markedIn(ui), undefined);
  // The user's word, never the store's proof.
  ui.label(confirmed);
  assert.match(ui.text(), /Location set on 2 of 2 connected stores/);
  assert.equal(ui.text().match(/Location synced · /g).length, 1);
  assert.deepEqual(JSON.parse(ui.saved.get(access)).unshown, ["blinkit"]);
  await ui.press("Close store list");
  await ui.press(/^View cart/);
  assert.equal(total(ui), undefined);
  assert.match(ui.text(), /Refresh stale prices/);
  assert.ok(ui.label("Checkout on Blinkit").disabled);
  await refreshCart(ui);
  assert.equal(total(ui), "₹84");
  assert.ok(!ui.label("Checkout on Blinkit").disabled);
});

test("a price read while the store was elsewhere is in no comparison after the yes, and one search reads the new one", async (t) => {
  const ui = await backInArea(t, async (t) => {
    const ui = await inGurugram(t);
    await visitBlinkit(ui, bagh);
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 10)]);
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    return ui;
  });
  const { blinkit } = loadsByStore(ui);
  await yesBlinkit(ui);
  await ui.press("Close store list");
  assert.doesNotMatch(ui.text(), /₹10/);
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  assert.doesNotMatch(ui.text(), /₹10/);
  ui.label(/^Amul Toned Milk, 500 ml, ₹20, lowest of .* on Blinkit/);
  await ui.tick(600_000);
  assert.equal(loadsByStore(ui).blinkit, blinkit + 1);
});

test("a store that was elsewhere can't be confirmed by a header from before a restart or by one that names no place, and one of another place stands beside the area", async (t) => {
  const first = await backInArea(t);
  first.label("Check Blinkit’s place");
  const ui = await later(t, first, undefined, dlf);
  const none = async (why) => {
    await openStores(ui);
    assert.match(ui.text(), /Blinkit show/, why);
    assert.ok(!has(ui, "Check Blinkit’s place"), why);
    assert.doesNotMatch(ui.text(), /Is this your area/, why);
    ui.label("Change it in Blinkit");
    await ui.press("Close store list");
  };
  await none("restart");
  for (const parts of [null, ["Select Location"], ["Store closed"]]) {
    // What was read before the newest header doesn't count either.
    await visitBlinkit(ui, colony);
    await visitBlinkit(ui, parts);
    await none(parts?.join() ?? "nothing read");
    assert.deepEqual(markedIn(ui), ["blinkit"]);
  }
  for (const parts of [["Old Delhi Road, Sample Colony"], bagh]) {
    await visitBlinkit(ui, parts);
    assert.deepEqual(markedIn(ui), ["blinkit"]);
    await openStores(ui);
    assert.match(
      ui.text(),
      /Compare both places: \| Yours: DLF Phase 5, PIN 122009 \| Blinkit: /,
    );
    await ui.press("Close store list");
  }
});

test("another place after the yes marks the store again at once, and the yes is gone", async (t) => {
  for (const [parts, marked] of [
    [bagh, ["blinkit"]],
    [["Sample Colony 560001"], ["blinkit"]],
    [["Sample Heights"], undefined],
    [null, undefined],
  ]) {
    const ui = await backInArea(t);
    await yesBlinkit(ui);
    ui.label(confirmed);
    await visitBlinkit(ui, parts);
    assert.deepEqual(markedIn(ui), marked);
    // A page on which nothing can be read says nothing against the yes: it waits, and doesn't count.
    assert.equal(
      JSON.parse(ui.saved.get(access)).byYou?.blinkit.held,
      parts ? undefined : true,
    );
    await openStores(ui);
    ui.label(/^Blinkit, Check your area.*Location not confirmed$/);
    t.mock.timers.reset();
  }
});

test("what is already in the cart of a store that is elsewhere can still be checked there, and nothing more is added", async (t) => {
  const first = await mixedCart(t);
  await visitBlinkit(first, bagh);
  const saved = JSON.parse(first.saved.get("thriftto.cart"));
  for (const [change, there] of [
    [{}, false],
    [{ added: 1 }, true],
    [{ uncertain: true }, true],
  ]) {
    first.saved.set(
      "thriftto.cart",
      JSON.stringify(
        saved.map((item) =>
          item.provider === "blinkit" ? { ...item, ...change } : item,
        ),
      ),
    );
    t.mock.timers.reset();
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:00:00Z"),
    });
    const ui = await later(t, first, undefined, dlf);
    await ui.press(/^View cart/);
    assert.match(cartText(ui), /Not in the total/);
    assert.equal(has(ui, "Check cart on Blinkit"), there);
    assert.ok(!has(ui, "Checkout on Blinkit"));
    assert.ok(!has(ui, "Mark Blinkit order done and clear it"));
    if (!there) continue;
    await ui.press("Check cart on Blinkit");
    assert.ok(ui.webs().some((web) => web.source.uri.includes("blinkit")));
  }
});

test("“needs attention” with several stores opens the first one's page, as for any other reason", async (t) => {
  const ui = await inGurugram(t, PROVIDERS);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 10)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  for (let i = 0; i < 20 && ui.webs().length; i++) await ui.tick(60_000);
  await ui.press(/^\d stores need attention$/);
  assert.match(ui.text(), /Set your delivery location on Blinkit to PIN/);
});

test("the saved list of stores names those in doubt and those elsewhere, and nothing of what they showed", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await visitBlinkit(ui, colony);
  const { scope, ...list } = JSON.parse(ui.saved.get(access));
  assert.match(scope, /^[0-9a-f-]{36}$/);
  assert.deepEqual(list, {
    blinkit: "connected",
    zepto: "connected",
    placeRule: 3,
    unshown: ["blinkit"],
    elsewhere: ["blinkit"],
  });
  const all = JSON.stringify([[...ui.saved], log.mock.calls, ui.requests]);
  assert.doesNotMatch(all, /Karol|Bagh|New Delhi|Colony/);
});

test("a list and a checkout say why a store that is elsewhere isn't asked, never that it isn't connected", async (t) => {
  for (const stores of [["blinkit", "zepto"], ["blinkit"]]) {
    const ui = await inGurugram(t, stores);
    await visitBlinkit(ui, bagh);
    await ui.press("Ask thriftto or paste a list");
    await ui.change("Shopping list", "milk 500 ml on Blinkit");
    await ui.press("Preview list");
    const list = ui.text().slice(ui.text().lastIndexOf("Ask thriftto |"));
    assert.match(list, new RegExp(showed("Blinkit")));
    assert.doesNotMatch(list, /Connect (?:Blinkit|stores)/);
    t.mock.timers.reset();
  }
  const ui = await mixedCart(t);
  await visitBlinkit(ui);
  await ui.press(/^View cart/);
  await ui.press("Checkout on Blinkit");
  await shows(ui, "blinkit", bagh);
  await ui.press("Review on Blinkit");
  assert.match(ui.text(), new RegExp(`${showed("Blinkit")}\\.`));
  assert.doesNotMatch(ui.text(), /Connect Blinkit/);
});

test("a refresh that was asked for before the mark leaves out the store that is elsewhere", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui);
  await ui.press(/^View cart/);
  await ui.press("Refresh cart prices");
  ui.label("Refresh prices (4 of 4 searches)");
  await shows(ui, "blinkit", bagh);
  await ui.press("Refresh prices (1 of 1 searches)");
  assert.equal(pageOf(ui, "blinkit"), undefined);
  assert.ok(pageOf(ui, "zepto"));
});

test("a refresh that was asked for only at a store that is elsewhere loads nothing", async (t) => {
  const ui = await inGurugram(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", []);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await visitBlinkit(ui);
  await ui.press(/^View cart/);
  await ui.press("Refresh cart prices");
  await shows(ui, "blinkit", bagh);
  assert.ok(!ui.labels().some((label) => /^Refresh/.test(label)));
  assert.match(cartText(ui), /Not in the total/);
  assert.equal(ui.webs().length, 0);
});

test("the count for a screen reader leaves out a store that is elsewhere", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 10), milk("blinkit", 1, 12)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  assert.equal(ui.announced.at(-1), "1 prices from your stores");
});

test("a shopping list asks no store that is elsewhere", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  assert.equal(pageOf(ui, "blinkit"), undefined);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label(/^Amul Toned Milk · .*Zepto/);
});

test("a cart that was just reviewed can't go on to a store that turns out to be elsewhere", async (t) => {
  const ui = await mixedCart(t);
  await visitBlinkit(ui);
  await ui.press(/^View cart/);
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  await act(async () => job.onError({ nativeEvent: { url: job.source.uri } }));
  ui.label("Continue to Blinkit");
  await shows(ui, "blinkit", bagh);
  assert.ok(!has(ui, "Continue to Blinkit"));
  ui.label("Edit cart");
});

test("a saved yes never lifts the mark of another place", async (t) => {
  const first = await unsureZepto(t);
  await sayYes(first);
  const ui = await later(t, first, (list) => ({
    ...list,
    elsewhere: ["zepto"],
  }));
  await openStores(ui);
  ui.label(/^Zepto, Check your area.*Location not confirmed$/);
  assert.match(ui.text(), new RegExp(showed("Zepto")));
  assert.doesNotMatch(ui.text(), /You confirmed this area/);
});

test("a product found only at a store that is elsewhere isn't shown, and the store is named", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 10)]);
  await ui.capture("zepto", []);
  const text = ui.text();
  assert.match(text, /No matches yet \| .* \| Not compared: Blinkit\./);
  assert.doesNotMatch(text, /₹10|1 found/);
  await openStores(ui);
  await ui.press("Disconnect Zepto");
  await answer(ui, "Disconnect");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 10)]);
  assert.doesNotMatch(ui.text(), /Location not confirmed on any store/);
});

test("a page that didn't load comes before another place", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  for (let i = 0; i < 20 && ui.webs().length; i++) await ui.tick(60_000);
  ui.label(/^Blinkit didn’t load\. Open to check/);
  assert.ok(!ui.labels().some((label) => label.startsWith(showed("Blinkit"))));
});

test("a refusal comes before another place", async (t) => {
  const ui = await inGurugram(t);
  await visitBlinkit(ui, bagh);
  await ui.search();
  await ui.capture("blinkit", [], "captcha");
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  assert.ok(!ui.labels().some((label) => label.startsWith(showed("Blinkit"))));
  await openStores(ui);
  assert.ok(!has(ui, "Change it in Blinkit"));
});

const asksForPlace = (ui) => has(ui, "Close delivery map");
async function choosePlace(ui, place, pin) {
  await ui.press("Enter address manually");
  await ui.change("Area or locality", place);
  if (pin) await ui.change("Six-digit Indian PIN", pin);
  await ui.press("Sync to stores");
}
/** What the user has: lines, quantities, PINs, and the stores. */
const kept = (ui) => [
  JSON.parse(ui.saved.get("thriftto.cart")).map((item) => [
    item.key,
    item.quantity,
    item.pin,
    item.observedAt,
  ]),
  ui.saved.get(access),
];
/** Every way to connect Blinkit: each starts and ends on the main screen. */
const connects = {
  "the store list": async (ui) => {
    await openStores(ui);
    await ui.press(/^Blinkit, Set location/);
  },
  "the results": async (ui) => {
    await ui.search();
    await ui.press("Set your delivery address on Blinkit");
  },
  "the cart": async (ui) => {
    await ui.press(/^View cart/);
    await ui.press("Connect Blinkit to refresh its prices.");
  },
};
const starts = {
  "after Forget": async (t) => {
    const ui = await mixedCart(t);
    await ui.press(/^Delivery PIN/);
    await ui.press("Enter address manually");
    await ui.press("Forget saved location");
    await answer(ui, "Forget");
    return ui;
  },
  "with no saved place": async (t) => {
    const first = await mixedCart(t);
    first.saved.delete("thriftto.confirmedPin");
    return launch(t, false, undefined, undefined, {
      kept: first.saved,
    });
  },
  "with a saved place at another PIN than the cart": async (t) =>
    restart(t, await mixedCart(t)),
};
for (const [start, begin] of Object.entries(starts))
  for (const [way, connect] of Object.entries(connects))
    test(`a full cart ${start}: ${way} asks for a place first, and a store elsewhere then counts nowhere`, async (t) => {
      const ui = await begin(t);
      // Old enough for the cart to offer its button.
      await ui.tick(31 * 60_000);
      const before = kept(ui);
      for (const _ of ["the first tap", "the next tap"]) {
        await connect(ui);
        assert.ok(asksForPlace(ui));
        assert.deepEqual(syncing(ui), []);
        await ui.press("Close delivery map");
        assert.ok(!asksForPlace(ui));
        // Closing it changed nothing, and nothing asks by itself.
        assert.deepEqual(kept(ui), before);
        await ui.tick(60_000);
        assert.ok(!asksForPlace(ui));
        assert.deepEqual(syncing(ui), []);
        if (way === "the store list") await ui.press("Close store list");
      }
      await connect(ui);
      await choosePlace(ui, "DLF Phase 5");
      await shows(ui, "blinkit", bagh);
      await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
      assert.deepEqual(markedIn(ui), ["blinkit"]);
      await ui.press("Close store list");
      await ui.press(/^View cart/);
      assert.match(cartText(ui), /Without Blinkit: 1 item not counted/);
      assert.doesNotMatch(cartText(ui), /₹20/);
    });

test("the place question, answered with another PIN than the cart's, asks about the switch as before", async (t) => {
  const ui = await starts["with no saved place"](t);
  await connects["the store list"](ui);
  await choosePlace(ui, "Test City", "560001");
  ui.label(/^Switch/);
  assert.equal(JSON.parse(ui.saved.get("thriftto.cart"))[0].pin, "122009");
});

const notInCart = async (ui) => {
  await answer(ui, "Not ordered");
  await answer(ui, "Not in cart");
};
test("Not ordered, not in cart frees a store's added line, so the PIN can change again", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "20" });
  assert.equal(blinkitLine(ui).uncertain, true);
  // Locked: the PIN can't change while an add may be in the store's cart.
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Test City", "560001");
  assert.match(ui.text(), /Items may already be in a store cart/);
  await ui.press("Keep current cart");
  await ui.press(/^View cart/);
  await ui.press("Check cart on Blinkit");
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  await notInCart(ui);
  assert.equal(blinkitLine(ui).added, 0);
  assert.equal(blinkitLine(ui).uncertain, undefined);
  // Unlocked: the place can change again.
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Test City", "560001");
  ui.label(/^Switch to 560001/);
});

test("a refused page shows no cart, so what Blinkit has can't be freed there and is never added twice", async (t) => {
  const checked = "I checked my cart on Blinkit";
  for (const statusCode of [403, 429, 500, 503]) {
    const ui = await mixedCart(t);
    await ui.press(/^View cart/);
    const { says } = await adding(ui);
    await says({ status: "added", added: 1, priceInr: "20" });
    await ui.press("Check cart on Blinkit");
    const [web] = ui.webs();
    const event = { nativeEvent: { url: web.source.uri } };
    await act(async () => web.onLoadStart(event));
    await act(async () =>
      web.onHttpError({ nativeEvent: { ...event.nativeEvent, statusCode } }),
    );
    await act(async () => web.onLoad(event));
    let again;
    if (!ui.label(checked).disabled) {
      await ui.press(checked);
      await notInCart(ui);
      again = (await adding(ui)).asked;
    }
    assert.equal(again, undefined, `${statusCode}: added a second time`);
    assert.equal(blinkitLine(ui).uncertain, true);
    // The way out: closed and opened again, and this time the cart is there.
    await ui.press("Close Blinkit");
    await ui.press("Check cart on Blinkit");
    assert.ok(ui.label(checked).disabled);
    await ui.load(ui.webs()[0]);
    await ui.press(checked);
    await notInCart(ui);
    assert.equal(blinkitLine(ui).uncertain, undefined);
    t.mock.timers.reset();
  }
});

/** Blinkit has the line and was perhaps paid. Its page is back, with an empty cart. */
async function backFromBlinkit(t) {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "20" });
  await ui.press("Continue to Blinkit");
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  return ui;
}
test("after a possible payment the question sends the user to their orders, and no unlocking answer is true for a paid order", async (t) => {
  const os = platform.OS;
  t.after(() => {
    platform.OS = os;
  });
  for (const [phone, order] of [
    ["ios", ["Keep locked", "Order completed", "Not ordered"]],
    // The last button has the main place on Android.
    ["android", ["Keep locked", "Not ordered", "Order completed"]],
  ]) {
    platform.OS = phone;
    const ui = await backFromBlinkit(t);
    const { title, note, buttons } = ui.alerts.at(-1);
    assert.equal(title, "Did you order on Blinkit?");
    assert.match(note, /^Your cart there is also empty after you pay\./);
    assert.match(note, /first check your orders on Blinkit, or your bank\./);
    assert.deepEqual(
      buttons.map((b) => b.text),
      order,
    );
    assert.equal(buttons[0].style, "cancel");
    const saved = ui.saved.get("thriftto.cart");
    await answer(ui, "Keep locked");
    assert.equal(ui.saved.get("thriftto.cart"), saved);
    await ui.press("Close Blinkit");
    assert.ok(!has(ui, "Checkout on Blinkit"));
    ui.label("Check cart on Blinkit");
    t.mock.timers.reset();
  }
});

/** The app opened again with an add on Blinkit that nobody confirmed. */
async function lockedCart(t, stores, change = { uncertain: true }) {
  const first = await mixedCart(t);
  const [line, ...others] = JSON.parse(first.saved.get("thriftto.cart"));
  first.saved.set(
    "thriftto.cart",
    JSON.stringify([{ ...line, ...change }, ...others]),
  );
  t.mock.timers.reset();
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.parse("2026-01-01T09:01:00Z"),
  });
  if (stores) return later(t, first, undefined, dlf);
  first.saved.delete("thriftto.confirmedPin");
  return launch(t, false, undefined, undefined, {
    kept: first.saved,
  });
}
const unlock = "Unlock items from Blinkit";
const fewer = /^Remove one Amul .*Blinkit$/;

test("who didn't order unlocks the items in the cart, without the store's page and also when the store isn't connected", async (t) => {
  for (const [stores, change] of [
    [true, { uncertain: true }],
    [true, { added: 1, opened: 1 }],
    [false, { uncertain: true }],
  ]) {
    const ui = await lockedCart(t, stores, change);
    await ui.press(/^View cart/);
    assert.equal(ui.label(fewer).disabled, true);
    const pages = uris(ui);
    const saved = ui.saved.get("thriftto.cart");
    await ui.press(unlock);
    const { title, note } = ui.alerts.at(-1);
    assert.equal(title, "Did you order on Blinkit?");
    assert.match(note, /first check your orders on Blinkit, or your bank\./);
    await answer(ui, "Keep locked");
    await answer(ui, "Not ordered");
    assert.equal(ui.saved.get("thriftto.cart"), saved, "one answer more");
    assert.equal(
      ui.alerts.at(-1).title,
      "Are your items still in your Blinkit cart?",
    );
    await answer(ui, "Keep locked");
    assert.equal(ui.saved.get("thriftto.cart"), saved);
    await answer(ui, "Yes, or not sure");
    assert.deepEqual(
      [
        blinkitLine(ui).added,
        blinkitLine(ui).uncertain,
        blinkitLine(ui).opened,
      ],
      [0, undefined, 1],
    );
    assert.deepEqual(uris(ui), pages, "nothing was loaded");
    assert.ok(!has(ui, unlock));
    await ui.press(oneMore);
    assert.equal(blinkitLine(ui).quantity, 2);
    await ui.press(fewer);
    await ui.press(fewer);
    assert.equal(blinkitLine(ui), undefined);
    t.mock.timers.reset();
  }
});

test("items unlocked as perhaps in the store's cart are never added again by thriftto", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "20" });
  await ui.press("Edit cart");
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  const asked = ui.alerts.length;
  await ui.press("Checkout on Blinkit");
  assert.equal(ui.alerts.length, asked + 1);
  assert.equal(ui.alerts.at(-1).title, "Did you order on Blinkit?");
  await answer(ui, "Not ordered");
  assert.ok(!ui.labels().some((label) => /^Review on/.test(label)));
  assert.deepEqual(uris(ui), ["https://blinkit.com/"]);
  // A guest whose cart shows only a sign-in has a true answer on the page too.
  await ui.load(ui.webs()[0]);
  await ui.tick(1000);
  await ui.press("I checked my cart on Blinkit");
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  assert.equal(blinkitLine(ui).opened, 1);
  assert.ok(!has(ui, "Close Blinkit"));
  ui.label("Checkout on Blinkit");
});

test("Order completed and Not in cart are answers in the cart too", async (t) => {
  const ui = await lockedCart(t, true);
  await ui.press(/^View cart/);
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  await answer(ui, "Not in cart");
  assert.equal(blinkitLine(ui).uncertain, undefined);
  assert.equal(blinkitLine(ui).opened, undefined);
  t.mock.timers.reset();
  const again = await lockedCart(t, true);
  await again.press(/^View cart/);
  await again.press(unlock);
  await answer(again, "Order completed");
  assert.equal(blinkitLine(again), undefined);
});

test("a new PIN is reached from its own sheet, once the user has unlocked the items", async (t) => {
  const ui = await lockedCart(t, true);
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Test City", "560001");
  assert.match(ui.text(), /Items may already be in a store cart/);
  await ui.press(unlock);
  await answer(ui, "Keep locked");
  assert.match(ui.text(), /Items may already be in a store cart/);
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  await ui.press("Switch to 560001");
  assert.equal(blinkitLine(ui).pin, "560001");
  assert.equal(blinkitLine(ui).opened, 1);
});

test("the mark of unlocked items outlives a new PIN, plus and minus, a restart and the store disconnected and connected again", async (t) => {
  let ui = await lockedCart(t, true);
  await ui.press(/^View cart/);
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  await ui.press(oneMore);
  await ui.press(oneMore);
  await ui.press(fewer);
  const marked = () => {
    const { quantity, opened, added } = blinkitLine(ui);
    assert.deepEqual([quantity, opened, added], [2, 1, 0]);
  };
  marked();
  t.mock.timers.reset();
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.parse("2026-01-01T09:02:00Z"),
  });
  ui = await later(t, ui, undefined, dlf);
  marked();
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  marked();
  await ui.press("Close store list");
  await connects["the store list"](ui);
  await ui.press("Close Blinkit");
  marked();
  await ui.press("Close store list");
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Test City", "560001");
  await ui.press("Switch to 560001");
  assert.equal(blinkitLine(ui).pin, "560001");
  marked();
});

test("with one in the store's cart and two in the line, thriftto asks at the next checkout and adds nothing", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "20" });
  await ui.press("Edit cart");
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  await ui.press(oneMore);
  await ui.press("Checkout on Blinkit");
  assert.match(
    ui.alerts.at(-1).note,
    /may still be in its cart, so thriftto won't add it again\./,
  );
  assert.deepEqual(uris(ui), []);
  await answer(ui, "Not ordered");
  // The store's own cart for the user, and no page that adds.
  assert.deepEqual(uris(ui), ["https://blinkit.com/"]);
  await ui.press("Close Blinkit");
  const { quantity, opened, added } = blinkitLine(ui);
  assert.deepEqual([quantity, opened, added], [2, 2, 0]);
});

test("both questions close without an answer as Keep locked, and none unlocks beside the store's open page", async (t) => {
  const ui = await lockedCart(t, true);
  await ui.press(/^View cart/);
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  for (const { buttons } of ui.alerts.slice(-2)) {
    assert.equal(buttons[0].text, "Keep locked");
    assert.equal(buttons[0].style, "cancel");
    assert.equal(buttons[0].onPress, undefined);
  }
  // Pressed before the page came, answered after.
  await ui.press("Check cart on Blinkit");
  assert.ok(!has(ui, unlock));
  const saved = ui.saved.get("thriftto.cart");
  for (const text of ["Not in cart", "Yes, or not sure"])
    await answer(ui, text);
  await answer(ui, "Order completed", ui.alerts.at(-2));
  assert.equal(ui.saved.get("thriftto.cart"), saved);
  await ui.press("Close Blinkit");
  ui.label(unlock);
});

/** thriftto added one on Blinkit, and the user said: not ordered, perhaps still in the cart there. */
async function unsureCart(t) {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "20" });
  await ui.press("Edit cart");
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  return ui;
}
/** The user takes the line out of the list, and adds the same product on Blinkit again. */
async function addAgain(t, ui, restarted) {
  await ui.press(fewer);
  assert.equal(blinkitLine(ui), undefined);
  await ui.press("Close cart");
  if (restarted) {
    t.mock.timers.reset();
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:01:00Z"),
    });
    ui = await later(t, ui, undefined, dlf);
    await ui.search();
    await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
    await ui.capture("zepto", [milk("zepto", 0, 30), milk("zepto", 1, 32)]);
  }
  await ui.press(/^Add Amul/);
  await ui.press(/^Blinkit, ₹20/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  assert.equal(blinkitLine(ui).quantity, 1);
  return ui;
}

test("an unlocked item that is deleted and added again is asked about at checkout and never added a second time", async (t) => {
  for (const restarted of [false, true]) {
    const ui = await addAgain(t, await unsureCart(t), restarted);
    assert.equal(blinkitLine(ui).opened, 1);
    const asked = ui.alerts.length;
    await ui.press("Checkout on Blinkit");
    assert.equal(ui.alerts.length, asked + 1);
    assert.equal(ui.alerts.at(-1).title, "Did you order on Blinkit?");
    await answer(ui, "Not ordered");
    assert.ok(!ui.labels().some((label) => /^Review on/.test(label)));
    assert.deepEqual(uris(ui), ["https://blinkit.com/"]);
    t.mock.timers.reset();
  }
});

test("the mark of a deleted item ends with the user's answer, and with nothing else", async (t) => {
  for (const [ends, reply] of [
    [
      true,
      async (ui) => {
        await answer(ui, "Not ordered");
        await ui.load(ui.webs()[0]);
        await ui.tick(1000);
        await ui.press("I checked my cart on Blinkit");
        await notInCart(ui);
      },
    ],
    [
      false,
      async (ui) => {
        await answer(ui, "Not ordered");
        await ui.press("Close Blinkit");
      },
    ],
    [false, (ui) => answer(ui, "Cancel")],
  ]) {
    let ui = await addAgain(t, await unsureCart(t));
    await ui.press("Checkout on Blinkit");
    await reply(ui);
    ui = await addAgain(t, ui);
    const asked = ui.alerts.length;
    await ui.press("Checkout on Blinkit");
    assert.equal(ui.alerts.length, asked + (ends ? 0 : 1));
    assert.equal(
      ui.labels().some((label) => /^Review on/.test(label)),
      ends,
    );
    t.mock.timers.reset();
  }
  // The order is done, so a new line is a new wish.
  for (const done of ["Order completed", "Mark done"]) {
    const ui = await unsureCart(t);
    if (done === "Mark done")
      await ui.press("Mark Blinkit order done and clear it");
    else {
      await ui.press("Checkout on Blinkit");
      await answer(ui, done);
    }
    assert.equal(blinkitLine(ui), undefined);
    await ui.press("Close cart");
    await ui.press(/^Add Amul/);
    await ui.press(/^Blinkit, ₹20/);
    await ui.press(/^Add 1 Amul/);
    assert.equal(blinkitLine(ui).opened, undefined, done);
    t.mock.timers.reset();
  }
});

test("a build that doesn't know the mark keeps an unlocked line locked", async (t) => {
  let ui = await unsureCart(t);
  const line = JSON.parse(ui.saved.get("thriftto.cart")).find(
    (item) => item.provider === "blinkit",
  );
  // The rules of 3a13a793: this one is valid there, and is neither added, moved, changed nor deleted.
  assert.equal(line.uncertain, true);
  assert.ok(line.quantity >= 1 && line.added === 0);
  // This build reads it as unlocked, with its mark.
  t.mock.timers.reset();
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.parse("2026-01-01T09:01:00Z"),
  });
  ui = await later(t, ui, undefined, dlf);
  await ui.press(/^View cart/);
  assert.ok(!has(ui, unlock));
  await ui.press("Checkout on Blinkit");
  assert.equal(ui.alerts.at(-1).title, "Did you order on Blinkit?");
});

test("the second question has the careful answer where the first had Not ordered", async (t) => {
  const os = platform.OS;
  t.after(() => {
    platform.OS = os;
  });
  for (const phone of ["ios", "android"]) {
    platform.OS = phone;
    const ui = await lockedCart(t, true);
    await ui.press(/^View cart/);
    await ui.press(unlock);
    await answer(ui, "Not ordered");
    const [first, second] = ui.alerts
      .slice(-2)
      .map(({ buttons }) => buttons.map((b) => b.text));
    assert.equal(second.length, 3);
    assert.equal(
      second.indexOf("Yes, or not sure"),
      first.indexOf("Not ordered"),
      phone,
    );
    t.mock.timers.reset();
  }
});

test("Unlock items tapped twice asks once, in the cart and in the PIN sheet", async (t) => {
  const ui = await lockedCart(t, true);
  await ui.press(/^View cart/);
  await ui.press(unlock);
  await ui.press(unlock);
  assert.equal(ui.alerts.length, 1);
  await ui.press("Close cart");
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Test City", "560001");
  await ui.tick(1000);
  await ui.press(unlock);
  await ui.press(unlock);
  assert.equal(ui.alerts.length, 2);
});

test("a cart emptied by Order completed in the PIN sheet goes straight on to the new PIN", async (t) => {
  for (const both of [false, true]) {
    const first = await lockedCart(t, true);
    const lines = JSON.parse(first.saved.get("thriftto.cart"));
    first.saved.set(
      "thriftto.cart",
      JSON.stringify(
        both
          ? lines.map((line) => ({ ...line, uncertain: true }))
          : lines.filter((line) => line.provider === "blinkit"),
      ),
    );
    t.mock.timers.reset();
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:02:00Z"),
    });
    const ui = await later(t, first, undefined, dlf);
    await ui.press(/^Delivery PIN/);
    await choosePlace(ui, "Test City", "560001");
    if (both) {
      await ui.press("Unlock items from Zepto");
      await answer(ui, "Order completed");
      assert.match(ui.text(), /Items may already be in a store cart/);
      ui.label("Keep current cart");
      await ui.tick(1000);
    }
    await ui.press(unlock);
    await answer(ui, "Order completed");
    assert.deepEqual(savedLines(ui), []);
    assert.ok(!has(ui, "Keep current cart"));
    assert.doesNotMatch(ui.text(), /no confirmed PIN|stay in the cart/);
    ui.label(/^Delivery PIN.*560001/);
    t.mock.timers.reset();
  }
});

/** The store took nothing from thriftto, so nothing is locked, and its checkout is open to add by hand. */
async function byHandAtCheckout(t) {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says(nowCosts("22"));
  assert.equal(blinkitLine(ui).uncertain, undefined);
  assert.equal(ui.alerts.length, 0, "no question before the first opening");
  await ui.press("Continue to Blinkit");
  assert.deepEqual(uris(ui), ["https://blinkit.com/"]);
  return ui;
}
const blinkitCart = (ui) =>
  savedLines(ui).filter((item) => item.provider === "blinkit");
test("what was perhaps added by hand and paid is never offered again without a question, also after a restart", async (t) => {
  let ui = await byHandAtCheckout(t);
  await ui.press("Close Blinkit");
  for (const restarted of [false, true]) {
    if (restarted) {
      t.mock.timers.reset();
      t.mock.timers.enable({
        apis: ["setTimeout", "setInterval", "Date"],
        now: Date.parse("2026-01-01T09:01:00Z"),
      });
      ui = await later(t, ui, undefined, dlf);
      await ui.press(/^View cart/);
    }
    const saved = blinkitCart(ui);
    const asked = ui.alerts.length;
    await ui.press("Checkout on Blinkit");
    assert.equal(ui.alerts.length, asked + 1);
    const { title, note, buttons } = ui.alerts.at(-1);
    assert.equal(title, "Did you order on Blinkit?");
    assert.match(note, /first check your orders on Blinkit, or your bank\./);
    assert.deepEqual(
      buttons.map((b) => b.text),
      ["Cancel", "Order completed", "Not ordered"],
    );
    await answer(ui, "Cancel");
    assert.ok(!has(ui, "Close Blinkit"));
    await answer(ui, "Not ordered");
    assert.equal(ui.alerts.length, asked + 1, "one question");
    // The store's own cart, and no page that adds.
    assert.ok(has(ui, "Close Blinkit"));
    assert.ok(!ui.labels().some((label) => /^Review on/.test(label)));
    assert.deepEqual(blinkitCart(ui), saved);
    await ui.press("Close Blinkit");
  }
  await ui.press("Checkout on Blinkit");
  await answer(ui, "Order completed");
  assert.deepEqual(blinkitCart(ui), []);
});

test("the store's checkout loads only once its mark is saved", async (t) => {
  const ui = await byHandAtCheckout(t);
  await ui.press("Close Blinkit");
  await ui.press("Checkout on Blinkit");
  const { setItem } = ui.storage;
  let save;
  ui.storage.setItem = (...args) =>
    new Promise((done) => {
      save = () => done(setItem(...args));
    });
  await answer(ui, "Not ordered");
  assert.ok(!has(ui, "Close Blinkit"));
  await act(async () => save());
  assert.equal(blinkitLine(ui).opened, 1);
  assert.ok(has(ui, "Close Blinkit"));
});

test("a checkout whose mark can't be saved opens on no tap, says so, and opens once it is saved", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  const { says } = await adding(ui);
  await says(nowCosts("22"));
  const { setItem } = ui.storage;
  ui.storage.setItem = async () => {
    throw Error("full");
  };
  // After the first tap the line has its mark on screen, but still not on the phone.
  for (const tap of [1, 2]) {
    await ui.press("Continue to Blinkit");
    assert.deepEqual(uris(ui), [], `tap ${tap}`);
    assert.ok(!has(ui, "Close Blinkit"), `tap ${tap}`);
    assert.match(
      ui.text(),
      /Couldn’t save your cart, so checkout wasn’t opened\. Try again\./,
    );
  }
  assert.equal(blinkitLine(ui).opened, undefined);
  ui.storage.setItem = setItem;
  await ui.press("Continue to Blinkit");
  assert.equal(blinkitLine(ui).opened, 1);
  assert.deepEqual(uris(ui), ["https://blinkit.com/"]);
});

test("an item that never got into the store's cart can be added again after Not ordered, not in cart", async (t) => {
  const ui = await byHandAtCheckout(t);
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  await notInCart(ui);
  assert.equal(blinkitLine(ui).opened, undefined);
  const asked = ui.alerts.length;
  await adding(ui);
  assert.equal(ui.alerts.length, asked);
});

test("an item added after checkout was opened is asked for once with the others, and stays when their order is done", async (t) => {
  for (const [reply, add] of [
    ["Not ordered", true],
    ["Order completed", false],
  ]) {
    const ui = await byHandAtCheckout(t);
    await ui.press("Close Blinkit");
    await ui.press("Close cart");
    const [old] = blinkitCart(ui);
    const { opened: _, ...line } = old;
    const added = {
      ...line,
      key: `${old.key}9`,
      productId: `${old.productId}9`,
      productUrl: `${old.productUrl}9`,
      label: "Late Milk",
    };
    ui.saved.set("thriftto.cart", JSON.stringify([old, added]));
    t.mock.timers.reset();
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:01:00Z"),
    });
    const next = await later(t, ui, undefined, dlf);
    await next.press(/^View cart/);
    assert.equal(blinkitCart(next).length, 2);
    await next.press("Checkout on Blinkit");
    assert.equal(next.alerts.length, 1);
    await answer(next, reply);
    if (add) {
      await next.press(/^Review on/);
      assert.equal(next.alerts.length, 1);
      assert.deepEqual(
        blinkitCart(next).map((item) => !!item.uncertain),
        [false, true],
      );
    } else
      assert.deepEqual(
        blinkitCart(next).map((item) => item.label),
        ["Late Milk"],
      );
    t.mock.timers.reset();
  }
});

const oneMore = /^Add one Amul .*Blinkit$/;
const askedPlain =
  "If you may have paid, first check your orders on Blinkit, or your bank. What you added there may still be in its cart, so thriftto won't add it again.";
const askedChanged = (...rows) =>
  `${askedPlain}\n\nBlinkit's cart may have another number:\n${rows.join("\n")}\nCheck the number on Blinkit's page.`;
const row = ({ label, pack }, then, now) =>
  `${label} · ${pack}: ${then} before, now ${now} here`;
test("a changed number is told before that cart opens", async (t) => {
  const ui = await byHandAtCheckout(t);
  await ui.press("Close Blinkit");
  // The same number: the question as it was.
  await ui.press("Checkout on Blinkit");
  assert.equal(ui.alerts.at(-1).note, askedPlain);
  await answer(ui, "Cancel");
  const line = blinkitLine(ui);
  for (const [press, then, now] of [
    [oneMore, 1, 2],
    [fewer, 2, 1],
  ]) {
    await ui.press(press);
    const asked = ui.alerts.length;
    await ui.press("Checkout on Blinkit");
    assert.equal(ui.alerts.length, asked + 1, "one question");
    assert.equal(ui.alerts.at(-1).note, askedChanged(row(line, then, now)));
    assert.ok(!has(ui, "Close Blinkit"), "told before the cart opens");
    await answer(ui, "Not ordered");
    assert.ok(has(ui, "Close Blinkit"));
    assert.equal(blinkitLine(ui).quantity, now);
    await ui.press("Close Blinkit");
  }
});

test("every changed line is named, and a new line is not", async (t) => {
  const first = await byHandAtCheckout(t);
  await first.press("Close Blinkit");
  await first.press("Close cart");
  const saved = savedLines(first);
  const [old] = blinkitCart(first);
  const another = (n, label) => ({
    ...old,
    key: `${old.key}${n}`,
    productId: `${old.productId}${n}`,
    productUrl: `${old.productUrl}${n}`,
    label,
  });
  const more = { ...old, quantity: 2 };
  const less = { ...another(8, "Less Milk"), opened: 3 };
  const { opened: _, ...late } = another(9, "Late Milk");
  first.saved.set(
    "thriftto.cart",
    JSON.stringify([
      more,
      less,
      late,
      ...saved.filter((item) => item.provider !== "blinkit"),
    ]),
  );
  t.mock.timers.reset();
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.parse("2026-01-01T09:01:00Z"),
  });
  const ui = await later(t, first, undefined, dlf);
  await ui.press(/^View cart/);
  await ui.press("Checkout on Blinkit");
  assert.equal(
    ui.alerts.at(-1).note,
    askedChanged(row(more, 1, 2), row(less, 3, 1)),
  );
});

test("what was raised after checkout was opened stays when that order is done, and thriftto adds it at the next checkout", async (t) => {
  for (const restarted of [false, true]) {
    let ui = await byHandAtCheckout(t);
    await ui.press("Close Blinkit");
    await ui.press(oneMore);
    if (restarted) {
      t.mock.timers.reset();
      t.mock.timers.enable({
        apis: ["setTimeout", "setInterval", "Date"],
        now: Date.parse("2026-01-01T09:01:00Z"),
      });
      ui = await later(t, ui, undefined, dlf);
      await ui.press(/^View cart/);
    }
    assert.deepEqual(
      [blinkitLine(ui).quantity, blinkitLine(ui).opened],
      [2, 1],
    );
    await ui.press("Checkout on Blinkit");
    await answer(ui, "Order completed");
    assert.equal(blinkitLine(ui).quantity, 1);
    assert.equal(blinkitLine(ui).opened, undefined);
    const asked = ui.alerts.length;
    const { asked: wanted } = await adding(ui);
    assert.equal(wanted[1], 1);
    assert.equal(ui.alerts.length, asked);
    t.mock.timers.reset();
  }
});

test("Not ordered opens checkout with all of a raised line, and no order leaves all of it without a mark", async (t) => {
  const ui = await byHandAtCheckout(t);
  await ui.press("Close Blinkit");
  await ui.press(oneMore);
  await ui.press("Checkout on Blinkit");
  await answer(ui, "Not ordered");
  assert.equal(blinkitLine(ui).opened, 2);
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  await notInCart(ui);
  assert.equal(blinkitLine(ui).quantity, 2);
  assert.equal(blinkitLine(ui).opened, undefined);
});

test("no savings plan moves an item that may be paid to another store", async (t) => {
  const ui = await offered(t);
  const plan = ui.label(/^Apply suggestion. Move Amul/).accessibilityLabel;
  const { says } = await adding(ui);
  await says(nowCosts("31"));
  await ui.press("Continue to Blinkit");
  await ui.press("Close Blinkit");
  await reread(ui, "blinkit");
  assert.ok(blinkitLine(ui).opened);
  assert.ok(!has(ui, plan));
  // Only the mark held it back.
  await ui.press("Checkout on Blinkit");
  await answer(ui, "Not ordered");
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  await notInCart(ui);
  await reread(ui, "blinkit");
  ui.label(plan);
});

test("no savings plan moves an unlocked item that may be in the store's cart", async (t) => {
  const ui = await offered(t);
  const plan = ui.label(/^Apply suggestion. Move Amul/).accessibilityLabel;
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "29" });
  await ui.press("Edit cart");
  await ui.press(unlock);
  await answer(ui, "Not ordered");
  await answer(ui, "Yes, or not sure");
  assert.ok(!has(ui, plan));
  // Only the mark held it back.
  await ui.tick(1000);
  await ui.press("Checkout on Blinkit");
  await answer(ui, "Not ordered");
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  await notInCart(ui);
  await reread(ui, "blinkit");
  ui.label(plan);
});

test("Order completed in the cart's own question goes on to the next store too", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  await ui.press("Review 2 orders one at a time");
  const { says } = await adding(ui);
  await says(nowCosts("22"));
  await ui.press("Continue to Blinkit");
  await ui.press("Close Blinkit");
  await ui.press("Checkout on Blinkit");
  await answer(ui, "Order completed");
  assert.equal(blinkitLine(ui), undefined);
  assert.match(ui.text(), /Order 2 of 2: Zepto/);
  ui.label("Checkout on Zepto");
});

test("Order completed finishes the store's order and goes on to the next store", async (t) => {
  const ui = await mixedCart(t);
  await ui.press(/^View cart/);
  await ui.press("Review 2 orders one at a time");
  const { says } = await adding(ui);
  await says({ status: "added", added: 1, priceInr: "20" });
  await ui.press("Continue to Blinkit");
  await ui.load(ui.webs()[0]);
  await ui.press("I checked my cart on Blinkit");
  await answer(ui, "Order completed");
  assert.equal(blinkitLine(ui), undefined);
  assert.match(ui.text(), /Order 2 of 2: Zepto/);
  ui.label("Checkout on Zepto");
});

test("without a place name the connected stores still work, and buying or checkout asks for nothing", async (t) => {
  const ui = await restart(t, await mixedCart(t), undefined, bare);
  await openStores(ui);
  // Blinkit's page can't be asked about without the user's own place, so that comes first.
  await ui.press(/^Blinkit, Check your area/);
  assert.ok(asksForPlace(ui));
  assert.ok(!has(ui, "Close Blinkit"));
  await ui.press("Close delivery map");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹/);
  await ui.press(/^View cart/);
  await refreshCart(ui);
  await toCheckout(ui);
  assert.ok(!asksForPlace(ui));
});

test("the store's own cart opens without a question, also when the store isn't connected", async (t) => {
  withInstamart(t);
  const first = await mixedCart(t);
  // An add that the store never confirmed.
  const [line, ...others] = JSON.parse(first.saved.get("thriftto.cart"));
  first.saved.set(
    "thriftto.cart",
    JSON.stringify([{ ...line, uncertain: true }, ...others]),
  );
  for (const [button, page] of [
    ["Check cart on Blinkit", "https://blinkit.com/"],
    ["Fix Amul Toned Milk on Blinkit", line.productUrl],
  ]) {
    first.saved.delete("thriftto.confirmedPin");
    const again = [t, false, undefined, undefined, { kept: first.saved }];
    const ui = await launch(...again);
    assert.equal(count(ui), "Connect your stores. 0 of 7 connected");
    await ui.press(/^View cart/);
    await ui.press(button);
    assert.ok(!asksForPlace(ui));
    assert.deepEqual(uris(ui), [page]);
  }
});

test("an area with a place name is never asked for one", async (t) => {
  const ui = await restart(
    t,
    await mixedCart(t),
    ({ scope }) => ({ scope, placeRule: 3, unshown: [] }),
    dlf,
  );
  for (const [way, connect] of Object.entries(connects)) {
    if (way === "the cart") await ui.tick(31 * 60_000);
    await connect(ui);
    assert.ok(!asksForPlace(ui), way);
    await ui.press("Close Blinkit");
    if (way === "the store list") await ui.press("Close store list");
  }
});

test("with an empty cart a store that is connected asks for a place too, as before", async (t) => {
  const ui = await inGurugram(t, ["blinkit"], bare);
  await openStores(ui);
  await ui.press(/^Blinkit, Check your area/);
  assert.ok(asksForPlace(ui));
});

test("an app without any area asks for a place, as before", async (t) => {
  const ui = await inGurugram(t, []);
  await ui.press(/^Delivery PIN/);
  await ui.press("Enter address manually");
  await ui.press("Forget saved location");
  await answer(ui, "Forget");
  await connects["the store list"](ui);
  assert.ok(asksForPlace(ui));
});

/** Blinkit is the cheapest of two stores that answer a search. */
async function searchBoth(ui) {
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
}
const older = {
  "": (list) => list,
  " from before the place rule": ({ placeRule: _, unshown: __, ...list }) =>
    list,
  " with a yes of the user": (list) => ({
    ...list,
    unshown: ["blinkit"],
    byYou: {
      blinkit: {
        digest: "0".repeat(64),
        salt: "0",
        pin: "122009",
        held: false,
      },
    },
  }),
};
for (const [name, change] of Object.entries(older))
  test(`a saved area without a place name confirms no store of an old list${name} after a restart`, async (t) => {
    const ui = await restart(t, await mixedCart(t), change, bare);
    await openStores(ui);
    for (const row of ["Blinkit, Check your area", "Zepto, Check your area"])
      ui.label(new RegExp(`^${row}.*Location not confirmed$`));
    await ui.press("Close store list");
    // They still answer a search.
    await searchBoth(ui);
    assert.deepEqual(claims(ui), []);
    assert.match(ui.text(), /₹20/);
    await ui.press(/^View cart/);
    assert.match(ui.text(), /Location not confirmed on Blinkit, Zepto/);
  });

for (const [end, parts, state] of [
  ["the store is confirmed and counts again", undefined, "synced"],
  ["a store in another city counts nowhere", bagh, "unknown"],
])
  test(`from an old area without a place name, “Set your delivery place” leads out: ${end}`, async (t) => {
    const ui = await restart(t, await mixedCart(t), undefined, bare);
    await openStores(ui);
    assert.match(ui.text(), /Set your delivery place first/);
    await ui.press("Set your delivery place");
    await choosePlace(ui, "DLF Phase 5");
    await shows(ui, "blinkit", parts, state);
    await ui.capture("blinkit", [milk("blinkit", 0, 20)]);
    await shows(ui, "zepto", undefined, "synced");
    await ui.capture("zepto", [milk("zepto", 0, 30)]);
    if (parts) assert.deepEqual(markedIn(ui), ["blinkit"]);
    else ui.label(/^Blinkit, Connected$/);
    ui.label(/^Zepto, Connected$/);
    await ui.press("Close store list");
    await searchBoth(ui);
    if (parts) assert.doesNotMatch(ui.text(), /₹20/);
    else ui.label(/^Amul Toned Milk, 500 ml, ₹20, lowest of the 2 stores/);
    // And the mark is still there after the next start.
    const again = await restart(t, ui, undefined, dlf);
    await openStores(again);
    if (parts) assert.deepEqual(markedIn(again), ["blinkit"]);
    // An open question shows at once. A confirmed place is read again before anything is said against it.
    again.label(
      parts
        ? /^Blinkit, Check your area.*Location not confirmed$/
        : /^Blinkit, Connected$/,
    );
  });

test("after a restart the prices of confirmed stores count only once each place was read again", async (t) => {
  const ui = await restart(t, await mixedCart(t), undefined, dlf);
  await openStores(ui);
  ui.label(/^Blinkit, Connected$/);
  await ui.press("Close store list");
  await searchBoth(ui);
  assert.equal(ui.hasPriceTile(), false);
  await shows(ui, "blinkit", undefined, "synced");
  assert.equal(ui.hasPriceTile(), true);
  assert.ok(!ui.labels().some((label) => /lowest of/i.test(label)));
  await shows(ui, "zepto", undefined, "synced");
  ui.label(/^Amul Toned Milk, 500 ml, ₹20, lowest of the 2 stores/);
});

test("after a restart a cart refresh has each store's place read again, too", async (t) => {
  const ui = await restart(t, await mixedCart(t), undefined, dlf);
  await ui.press(/^View cart/);
  await ui.press("Refresh cart prices");
  await ui.press(/^Refresh prices/);
  const reading = () => ui.webs().find((w) => w.source.uri?.includes("?"));
  for (let i = 0; i < 20 && reading(); i++) {
    const store = reading().source.uri.includes("blinkit")
      ? "blinkit"
      : "zepto";
    await ui.capture(store, [milk(store, 0, 20), milk(store, 1, 32)]);
  }
  for (const store of ["blinkit", "zepto"])
    await shows(ui, store, undefined, "synced");
  assert.deepEqual(syncing(ui), []);
  assert.doesNotMatch(cartText(ui), /not confirmed/);
  await ui.tick(600_000);
  assert.deepEqual(syncing(ui), []);
});

test("Amazon Now's products that come after 25 s still show their price", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["amazon-now"]);
  await ui.search();
  await ui.tick(25_000);
  await ui.capture("amazon", [sampleMilk("amazon-now", "30")]);
  ui.label(/^Amazon Now: 1 found/);
  ui.label(/₹30/);
});

test("Amazon Now going on to amazon.in holds no other store's setup", async (t) => {
  const ui = await launch(t, false, ["amazon-now"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  const amazon = () => pageOf(ui, "amazon.in");
  // Stores ahead of Amazon Now leave the setup until it has a page.
  while (!syncing(ui).includes("www.amazon.in")) {
    const [next] = syncing(ui);
    // A store that looks its position up first has no page yet.
    if (!next) {
      await ui.tick(2000);
      continue;
    }
    const web = pageOf(ui, next);
    const script = await ui.load(web);
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(web, `thriftto-location:${token}:manual`);
  }
  const beside = syncing(ui).find((host) => host !== "www.amazon.in");
  assert.ok(beside, "no store beside Amazon Now");
  let script = await ui.load(amazon());
  let target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(amazon(), `thriftto-location:${target.token}:no-control`);
  assert.equal(amazon().source.uri, "https://www.amazon.in/");
  // The store beside it finishes while Amazon is still on its way.
  await syncOne(ui, beside.split(".").at(-2));
  await ui.load(amazon());
  // The helper files a page's scripts under the address it opened with.
  script = await ui.load({
    source: { uri: "https://www.amazon.in/tez/browse/home" },
  });
  target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  assert.equal(target.askAccount, true);
  await ui.send(amazon(), `thriftto-location:${target.token}:unclear`);
  ui.label(/^Amazon Now, Set location/);
});

/** Amazon Now's place step for a guest whose home page has no place control; `then` answers amazon.in. */
const overAmazon = (then) => async (ui, web) => {
  await placed(ui, web, web.source.uri === NOW_HOME ? "no-control" : "synced");
  if (web.source.uri !== NOW_HOME) return;
  const page = () => ui.webs().find((w) => w.source.uri === AMAZON_IN);
  assert.ok(page(), "no way to amazon.in");
  await then(ui, page());
};
const NOW_HOME = "https://www.amazon.in/tez/browse/home";
const AMAZON_IN = "https://www.amazon.in/";
const answerThere = (state) => async (ui, web) => {
  await ui.load(web);
  // The helper files a page's scripts under the address it opened with.
  const script = await ui.load({ source: { uri: NOW_HOME } });
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  // Only a guest's place is proven there.
  if (state === "synced")
    await ui.send(web, `thriftto-location:${token}:session:guest`);
  await ui.send(web, `thriftto-location:${token}:${state}`);
};
const amazonVisits = (ui) => ui.loads.filter((url) => url === AMAZON_IN).length;

test("a setup that got no answer in time tries amazon.in once more, and never a third time", async (t) => {
  const slow = async (ui) => ui.tick(90_000);
  const ui = await syncEvery(t, overAmazon(slow));
  assert.equal(amazonVisits(ui), 2);
  await ui.tick(600_000);
  assert.equal(amazonVisits(ui), 2);
});
for (const [name, there, price] of [
  ["a check", answerThere("captcha")],
  ["a refusal", answerThere("blocked")],
  ["a 429", limited],
  ["a 503", overloaded],
  ["a sign-in", redirect("/ap/signin")],
  ["a sign-in field", answerThere("login")],
  ["no place", answerThere("unknown")],
  ["a covering sheet at the price", answerThere("synced"), "covered sheet"],
  ["a sign-in at the price", answerThere("synced"), "login"],
])
  test(`after ${name} the setup doesn't open amazon.in a second time`, async (t) => {
    const answer = price === "login" ? priced("login") : priced("ok", price);
    const ui = await syncEvery(t, overAmazon(there), answer);
    assert.equal(amazonVisits(ui), 1);
    await ui.tick(600_000);
    assert.equal(amazonVisits(ui), 1);
  });

/** "Sync to stores", with every page answering. */
async function syncAll(ui) {
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await runSetup(ui, placed);
}
test("a store the user disconnected gets no page load from a sync, until it is connected again", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  let ui = await launch(t);
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  await ui.press("Close store list");
  const loaded = () => loadsByStore(ui);
  await syncAll(ui);
  assert.equal(loaded().blinkit, 0);
  assert.ok(loaded().zepto > 0);
  assert.ok(loaded().bigbasket > 0, "a store never connected still joins");
  // It is remembered. A name the app doesn't know is ignored.
  ui = await restart(t, ui, (list) => ({
    ...list,
    off: [...list.off, "nope"],
  }));
  await syncAll(ui);
  assert.equal(loaded().blinkit, 0);
  assert.ok(loaded().zepto > 0);
  // The user connects it again: it is synced like any other.
  await ui.press("Blinkit, Set location");
  await placedOnOpenPage(ui);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  if (has(ui, "Done with Blinkit")) await ui.press("Done with Blinkit");
  if (has(ui, "Close store list")) await ui.press("Close store list");
  const before = loaded().blinkit;
  await syncAll(ui);
  assert.ok(loaded().blinkit > before);
});

test("Forget saved location forgets which stores were disconnected", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  const off = async () =>
    JSON.parse(await ui.storage.getItem("thriftto.storeAccess")).off;
  assert.deepEqual(await off(), ["blinkit"]);
  await ui.press("Close store list");
  await ui.press(/^Delivery PIN/);
  await ui.press("Enter address manually");
  await ui.press("Forget saved location");
  await answer(ui, "Forget");
  assert.equal(await off(), undefined);
});

const syncAgain = async (ui) => {
  await ui.press("Sync location to all stores");
  await runSetup(ui, placed);
};
for (const [what, stop, words] of [
  ["showed a check", (ui, web) => placed(ui, web, "captcha"), check],
  ["refused", limited, refusal],
])
  test(`a store that just ${what} isn't loaded by a sync until its pause ends`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, stop);
    const loads = loadsByStore(ui);
    await syncAgain(ui);
    assert.deepEqual(loadsByStore(ui), loads, "all seven rest");
    // Its words stay, so the list says why nothing happens.
    ui.label(new RegExp(`^Blinkit, ${words}`));
    await ui.tick(60_000);
    await syncAgain(ui);
    for (const provider of PROVIDERS)
      assert.ok(loadsByStore(ui)[provider] > loads[provider], provider);
  });

test("the user's own tap on a resting store opens it, and it joins the next sync", async (t) => {
  const ui = await syncEvery(t, (ui, web) => placed(ui, web, "captcha"));
  const loads = loadsByStore(ui);
  await ui.press(new RegExp(`^Blinkit, ${check}`));
  await placedOnOpenPage(ui);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  if (has(ui, "Done with Blinkit")) await ui.press("Done with Blinkit");
  const tapped = loadsByStore(ui).blinkit;
  assert.ok(tapped > loads.blinkit);
  await syncAgain(ui);
  assert.ok(loadsByStore(ui).blinkit > tapped);
  assert.equal(loadsByStore(ui).zepto, loads.zepto);
});

/** Any store's search page answers with a price. */
const milkPrice = (ui, web) => {
  const store = PROVIDERS.find((provider) =>
    hostOf(web).endsWith(domains[provider]),
  );
  return ui.capture(domains[store].replace("amazon.in", "amazon"), [
    { ...eggs(store), label: "Sample Milk" },
  ]);
};
const zeptoSays = (answer) => (ui, web) =>
  (hostOf(web).includes("zepto") ? answer : milkPrice)(ui, web);
/** The store list's own line about all stores. */
const headline = (ui) => /Location set on [^|]*(?= \|)/.exec(ui.text())?.[0];
const refuses = (_, web) =>
  act(async () =>
    web.onHttpError({ nativeEvent: { url: web.source.uri, statusCode: 429 } }),
  );
const ownPage = async (ui, store, meet) => {
  await ui.press(
    new RegExp(`^(Check sign-in on ${store}|Open ${store}’s page)$`),
  );
  await meet?.(ui, ui.webs()[0]);
  await ui.press(`Close ${store}`);
};

for (const [what, answer] of [
  ["wants a sign-in", priced("login")],
  ["shows a check", redirect("/challenge")],
  ["never loads", failed],
])
  test(`a store whose place was confirmed counts as synced in its row and above, also if its price check ${what}`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, placed, zeptoSays(answer));
    ui.label(/^Zepto, (?!Connected)/);
    assert.equal(ui.text().match(/Location synced · /g).length, 7);
    // A page that never answered leaves the store connected.
    assert.match(headline(ui), /^Location set on 7 of 7 (connected )?stores$/);
  });
test("a store's place stays confirmed when a later search meets a check, until its page was open again", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, milkPrice);
  assert.equal(headline(ui), "Location set on 7 of 7 connected stores");
  await ui.press("Close store list");
  await ui.change("Search groceries", "milk");
  await ui.press("Compare prices");
  await runSetup(ui, undefined, zeptoSays(redirect("/challenge")));
  await openStores(ui);
  ui.label(new RegExp(`^Zepto, ${check}`));
  assert.equal(headline(ui), "Location set on 7 of 7 stores");
  await ownPage(ui, "Zepto");
  await runSetup(ui, placed);
  assert.equal(headline(ui), "Location set on 6 of 7 stores. Not set: Zepto");
  assert.equal(ui.text().match(/Location synced · /g).length, 6);
});
test("a place read again after a visit counts, also when a later search meets a check", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, milkPrice);
  await ownPage(ui, "Zepto");
  await runSetup(ui, placed);
  assert.equal(headline(ui), "Location set on 7 of 7 connected stores");
  await ui.press("Close store list");
  await ui.change("Search groceries", "milk");
  await ui.press("Compare prices");
  await runSetup(ui, undefined, zeptoSays(redirect("/challenge")));
  await openStores(ui);
  assert.equal(headline(ui), "Location set on 7 of 7 stores");
});
const elsewhereCheck = (ui) =>
  ui.capture(
    "zepto",
    fromElsewhere({
      type: "thriftto-capture",
      page: "captcha",
      candidates: [],
    }),
  );
test("a store whose price check shows another place and a check isn't synced", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, zeptoSays(elsewhereCheck));
  ui.label(new RegExp(`^Zepto, ${check}`));
  assert.equal(headline(ui), "Location set on 6 of 7 stores. Not set: Zepto");
  assert.equal(ui.text().match(/Location synced · /g).length, 6);
});
test("a store the user disconnected isn't named as not synced, also if it delivers later only", async (t) => {
  withInstamart(t);
  const late = await syncEvery(t, placed, (ui, web) =>
    hostOf(web).includes("jiomart")
      ? ui.capture("jiomart", priceCheck("quickServiceUnknown"))
      : milkPrice(ui, web),
  );
  late.label(/^JioMart, Couldn’t confirm quick delivery/);
  await late.press("Disconnect JioMart");
  await answer(late, "Disconnect");
  assert.equal(headline(late), "Location set on 6 of 6 connected stores");
});
const ownPageEnds = [
  ["refuses", refuses],
  // On an open page only the check page itself, once loaded, says so.
  [
    "shows a check",
    async (ui, web) => {
      await ui.load(web);
      await act(async () =>
        web.onLoad({ nativeEvent: { url: at(web, "/challenge") } }),
      );
    },
  ],
  ["doesn't load", failed],
];
for (const [ends, meet] of ownPageEnds) {
  for (const store of ["Blinkit", "Instamart"])
    test(`${store}, disconnected, isn't named as not synced when its own page ${ends}`, async (t) => {
      withInstamart(t);
      const ui = await launch(t, false, all);
      await openStores(ui);
      await ui.press(`Disconnect ${store}`);
      await answer(ui, `Disconnect and open ${store}`);
      await meet(ui, ui.webs()[0]);
      await ui.press(`Close ${store}`);
      assert.equal(headline(ui), "Location set on 6 of 6 connected stores");
    });
  for (const store of ["Zepto", "Instamart"])
    test(`${store}, never set up, isn't named as not synced when its own page ${ends}, only after a sync it had to miss`, async (t) => {
      withInstamart(t);
      const ui = await launch(t, false, ["blinkit"]);
      await openStores(ui);
      await ownPage(ui, store, meet);
      assert.equal(headline(ui), "Location set on 1 of 1 connected stores");
      if (meet === failed) return;
      await ui.press("Sync location to all stores");
      await runSetup(ui, placed, milkPrice);
      assert.equal(
        headline(ui),
        `Location set on 6 of 7 stores. Not set: ${store}`,
      );
    });
}
test("a store that changes its address during the price check, and then shows a check, isn't synced", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, async (ui, web) => {
    if (!hostOf(web).includes("flipkart")) return milkPrice(ui, web);
    await moveMinutes(ui, "flipkart.com/search");
    await ui.capture("flipkart.com/search", [], "captcha");
  });
  ui.label(new RegExp(`^Flipkart Minutes, ${check}`));
  assert.equal(
    headline(ui),
    "Location set on 6 of 7 stores. Not set: Flipkart Minutes",
  );
});
test("Instamart is named as not synced when the set-up page the user opened refuses, also after a restart", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press(/^Instamart, Set location/);
  await ui.tick(0);
  await refuses(ui, ui.webs()[0]);
  await ui.press("Close Instamart");
  const named = "Location set on 1 of 2 stores. Not set: Instamart";
  assert.equal(headline(ui), named);
  const again = await later(t, ui);
  await openStores(again);
  assert.equal(headline(again), named);
});
test("a store that shows another place in a later search, and a check, isn't synced", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, milkPrice);
  await ui.press("Close store list");
  await ui.change("Search groceries", "milk");
  await ui.press("Compare prices");
  await runSetup(ui, undefined, zeptoSays(elsewhereCheck));
  await openStores(ui);
  assert.equal(headline(ui), "Location set on 6 of 7 stores. Not set: Zepto");
  assert.equal(ui.text().match(/Location synced · /g).length, 6);
});
/** Zepto's place step ends in turn like this; a price check that never loads gives it a second round. */
const zeptoRounds = (...ends) => {
  let round = 0;
  return (ui, web) =>
    hostOf(web).includes("zepto")
      ? shows(ui, "zepto", ["Block B"], ends[round++])
      : placed(ui, web);
};
for (const [ends, synced] of [
  [["mapped", "mapped"], true],
  [["synced", "synced"], true],
  [["unknown", "mapped"], true],
  // The very header its map said yes to.
  [["mapped", "unknown"], true],
  [["synced", "unknown"], false],
  [["unknown", "unknown"], false],
])
  test(`a place read as "${ends.join('", then "')}" ${synced ? "counts" : "doesn't count"} as synced when the price check fails both times`, async (t) => {
    withInstamart(t);
    const later = async (ui, web) => {
      await ui.tick(0);
      await failed(ui, web);
    };
    const ui = await syncEvery(t, zeptoRounds(...ends), zeptoSays(later));
    // Only its prices are missing where its area is proven.
    ui.label(synced ? /^Zepto, The store page didn’t load/ : /^Zepto, Retry/);
    assert.match(
      headline(ui),
      synced
        ? /^Location set on 7 of 7 connected stores$/
        : /^Location set on 6 of 7 stores\. Not set: Zepto$/,
    );
    // The row of a place its map proved says that instead.
    assert.equal(
      ui.text().match(/Location synced · /g).length,
      ends[1] === "synced" ? 7 : 6,
    );
  });
for (const last of ["Done again, which proves nothing", "closing it"])
  test(`a place confirmed on the open page isn't synced after a failed price check and ${last}`, async (t) => {
    const ui = await launch(t, false, ["blinkit"]);
    await openStores(ui);
    await ui.press(/^Zepto, Set location/);
    await ui.tick(0);
    await shows(ui, "zepto", undefined, "synced");
    await ui.capture("zepto", unreadable);
    if (last !== "closing it") {
      await ui.press("Retry Zepto sign-in check");
      // The user is asked at once, so its page is closed.
      await shows(ui, "zepto", ["Block B"], "unknown", sameLoad(ui));
      assert.equal(ui.text().match(/Location synced · /g).length, 1);
      assert.match(ui.text(), /Is this your area\?/);
    } else await ui.press("Close Zepto");
    assert.equal(headline(ui), "Location set on 1 of 2 stores. Not set: Zepto");
  });
test("a place that Zepto's map window proved counts as synced", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await mappedZepto(t);
  await runSetup(ui, placed, milkPrice);
  ui.label(byMap);
  assert.equal(headline(ui), "Location set on 7 of 7 connected stores");
});

/** A later search meets a check at this store: only a mark that was left over would call it synced now. */
const checkedLater = async (ui, store = "Zepto") => {
  if (has(ui, "Close store list")) await ui.press("Close store list");
  await ui.change("Search groceries", "milk");
  await ui.press("Compare prices");
  await runSetup(ui, undefined, (ui, web) =>
    hostOf(web).includes(store === "Zepto" ? "zepto" : "flipkart")
      ? redirect("/challenge")(ui, web)
      : milkPrice(ui, web),
  );
  await openStores(ui);
  ui.label(new RegExp(`^${store}, ${check}`));
};
for (const [denied, deny] of [
  [
    "the user takes it back",
    (ui) => ui.press("Not my area, take back for Zepto"),
  ],
  [
    "a search asks for a sign-in",
    async (ui) => {
      await ui.press("Close store list");
      await ui.change("Search groceries", "bread");
      await ui.press("Compare prices");
      await runSetup(ui, undefined, zeptoSays(priced("login")));
      await openStores(ui);
    },
  ],
])
  test(`a place that Zepto's map window proved isn't synced after ${denied}, nor after a later check`, async (t) => {
    withInstamart(t);
    t.mock.method(globalThis, "fetch", async () =>
      Response.json(null, { status: 404 }),
    );
    const ui = await mappedZepto(t);
    await runSetup(ui, placed, milkPrice);
    const named = "Location set on 6 of 7 stores. Not set: Zepto";
    await deny(ui);
    assert.equal(headline(ui), named);
    await checkedLater(ui);
    assert.equal(headline(ui), named);
    assert.equal(ui.text().match(/Location synced · /g).length, 6);
  });
test("a place that Zepto's map window proved stays synced when a later search meets a check", async (t) => {
  withInstamart(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await mappedZepto(t);
  await runSetup(ui, placed, milkPrice);
  await checkedLater(ui);
  assert.equal(headline(ui), "Location set on 7 of 7 stores");
});
test("a connected store stays synced when the next sync proves its place and its price check wants a sign-in", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, milkPrice);
  await ui.press("Sync location to all stores");
  await runSetup(ui, placed, zeptoSays(priced("login")));
  ui.label(/^Zepto, Sign in/);
  assert.equal(headline(ui), "Location set on 7 of 7 stores");
});
test("Minutes that changed its address on the open page before Done isn't synced after a re-read without proof and a later check", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await openStores(ui);
  await ui.press(/^Flipkart Minutes, Connected/);
  await answerSync(ui, () => pageOf(ui, "flipkart"), "synced");
  await moveMinutes(ui, "flipkart.com/search");
  await ui.capture("flipkart.com/search", [minutesMilk]);
  await reread(ui, "flipkart", "manual");
  await runSetup(ui, placed, milkPrice);
  const named = "Location set on 1 of 2 stores. Not set: Flipkart Minutes";
  await checkedLater(ui, "Flipkart Minutes");
  assert.equal(headline(ui), named);
});
test("Minutes' place from before its closed hours isn't synced when its page doesn't load after them", async (t) => {
  withInstamart(t);
  const ui = await syncEvery(t, placed, milkPrice);
  await ui.press("Close store list");
  await ui.change("Search groceries", "milk");
  await ui.press("Compare prices");
  await runSetup(ui, undefined, (ui, web) =>
    hostOf(web).includes("flipkart")
      ? ui.capture("flipkart", "closed:3:00 PM")
      : milkPrice(ui, web),
  );
  await ui.tick(31 * 60_000);
  await openStores(ui);
  await runSetup(ui, failed);
  ui.label(/^Flipkart Minutes, Retry/);
  assert.equal(
    headline(ui),
    "Location set on 6 of 7 stores. Not set: Flipkart Minutes",
  );
});

for (const [end, fails] of [
  ["stays at the old place", (ui, web) => placed(ui, web, "address")],
  ["asks for a hand", (ui, web) => placed(ui, web, "manual")],
  ["wants a sign-in", (ui, web) => placed(ui, web, "login")],
  ["never loads", failed],
  ["turns the page away", limited],
])
  for (const start of ["change of place", "first set-up"])
    test(`after a ${start}, the synced count names Instamart if it ${end}, also after the next sync`, async (t) => {
      withInstamart(t);
      t.mock.method(globalThis, "fetch", async () =>
        Response.json(null, { status: 404 }),
      );
      const place = (ui, web) =>
        (hostOf(web).includes("swiggy") ? fails : placed)(ui, web);
      const moves = start === "change of place";
      const ui = await launch(t, false, moves ? all : []);
      if (moves) {
        await ui.press(/^Delivery PIN/);
        await choosePlace(ui, "Other Town", "122009");
      } else {
        await openStores(ui);
        await ui.press("Sync location to all stores");
      }
      await runSetup(ui, place, milkPrice);
      const named = /Location set on 6 of 7 stores\. Not set: Instamart \|/;
      ui.label("Connect next: Instamart");
      assert.match(ui.text(), named);
      await ui.press("Sync location to all stores");
      await runSetup(ui, place, milkPrice);
      assert.match(ui.text(), named);
    });

for (const [what, words, again, ...answers] of [
  ["was refused in its setup", refusal, "", limited],
  [
    "met a check in its setup",
    check,
    "",
    (ui, web) => placed(ui, web, "captcha"),
  ],
  [
    "was refused in its setup's price check",
    refusal,
    "Retry ",
    placed,
    priced("blocked"),
  ],
])
  test(`the search results say why a store that ${what} shows no prices`, async (t) => {
    withInstamart(t);
    const ui = await syncEvery(t, ...answers);
    const loads = ui.loads.length;
    await ui.press("Close store list");
    await ui.search();
    const text = ui.text();
    assert.match(text, /Your stores/);
    assert.doesNotMatch(text, /Set location|Sign in to Flipkart/);
    for (const provider of PROVIDERS) {
      const { name } = STORES[provider];
      const busy = provider === "instamart" && words === refusal;
      const said = busy
        ? "Instamart doesn’t open inside thriftto right now"
        : `${name}: ${words}`;
      assert.ok(text.includes(said), said);
      ui.label(again && !busy ? `${again}${name}. ${words}` : said);
    }
    assert.equal(ui.loads.length, loads, "the search asks none of them");
  });

test("a new area doesn't load a store that just showed a check", async (t) => {
  const ui = await syncEvery(t, (ui, web) => placed(ui, web, "captcha"));
  const loads = ui.loads.length;
  await ui.press("Close store list");
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Other Town", "122009");
  await runSetup(ui, placed);
  assert.equal(ui.loads.length, loads);
});

/**
 * A set-up of all seven stores on the simulated clock. `plan` says when a store's place page first says it is there
 * (`ready`), has loaded (`load`) and answers (`answers`), in ms from its start; `null` is never. `at` runs once at its time.
 */
async function timed(t, plan = () => ({}), until = 600_000) {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, []);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  const pages = [];
  const open = new Map();
  const tries = {};
  let now = 0;
  /** Takes in the pages mounted since the last look. Only a place page is started here: a price page's answer starts it. */
  const look = async () => {
    const seen = new Map();
    for (const { source } of ui.webs()) {
      const url = source.uri;
      const web = () => ui.webs().find((w) => w.source.uri === url);
      // An address that changes within a page is still that page.
      const provider = PROVIDERS.find((p) =>
        new URL(url).hostname.endsWith(domains[p]),
      );
      const key = `${provider}#${ui.loads.filter((u) => new URL(u).hostname.endsWith(domains[provider])).length}`;
      let page = open.get(key);
      if (!page) {
        const place =
          !web().source.uri.match(/[?&]q=|query=/) &&
          !web().injectedJavaScript?.includes("__thrifttoSettle");
        if (place) tries[provider] = (tries[provider] ?? 0) + 1;
        page = {
          provider,
          place,
          from: now,
          done: {},
          first: web(),
          ...(place && {
            ready: 1000,
            answers: 1500,
            load: 2000,
            ...plan(provider, tries[provider]),
          }),
        };
        open.set(key, page);
        pages.push(page);
        if (place)
          await act(async () => web().onLoadStart?.({ nativeEvent: { url } }));
      }
      page.to = now + 500;
      seen.set(key, { page, web });
    }
    return seen;
  };
  const run = async (end) => {
    for (; now <= end; now += 500, await ui.tick(500)) {
      for (const { page, web } of (await look()).values()) {
        const { provider } = page;
        if (!web()) continue;
        const age = now - page.from;
        const due = (what) => {
          const yes =
            web() &&
            page[what] != null &&
            age >= page[what] &&
            !page.done[what];
          if (yes) page.done[what] = true;
          return yes;
        };
        if (!page.place) {
          if (age < 2000) continue;
          if (provider === "blinkit")
            await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
          else await priced("login")(ui, web());
          continue;
        }
        if (due("at")) await page.run(ui, web());
        if (due("ready")) await ui.send(web(), "thriftto-location-ready");
        if (due("load"))
          await act(async () =>
            web().onLoad({ nativeEvent: { url: web().source.uri } }),
          );
        // A script is filed under the address its page was mounted with.
        const script = web() && ui.script(page.mounted ?? web().source.uri);
        if (script && due("answers")) {
          const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
          // A page that changed its address answers from there.
          const url = page.sender ?? web().source.uri;
          // On amazon.in only a guest's place is proven.
          for (const said of url === AMAZON_IN
            ? ["session:guest", "synced"]
            : ["synced"])
            await act(async () =>
              web().onMessage({
                nativeEvent: {
                  url,
                  data: `thriftto-location:${token}:${said}`,
                },
              }),
            );
        }
      }
      // What this step's answers mounted starts now, not at the next step.
      const seen = await look();
      for (const key of open.keys()) if (!seen.has(key)) open.delete(key);
    }
  };
  await run(until);
  const of = (provider) => pages.filter((p) => p.provider === provider);
  return {
    ui,
    run,
    pages,
    of,
    /** How long each place page of a store was held. */
    held: (provider) =>
      of(provider)
        .filter((p) => p.place)
        .map((p) => p.to - p.from),
    ended: (but = []) =>
      Math.max(
        ...pages.filter((p) => !but.includes(p.provider)).map((p) => p.to),
      ),
  };
}
const silent = { ready: null, load: null, answers: null };
const connectedRow = (ui) => ui.label(/^Blinkit, Connected/);

test("a silent set-up page gives up its place after 1x when a store waits, and its second try keeps 3x", async (t) => {
  const { pages, held, of } = await timed(t, (p) =>
    p === "blinkit" || p === "zepto" ? silent : {},
  );
  assert.deepEqual(held("blinkit"), [30_000, 90_000]);
  assert.equal(of("blinkit").length, 2);
  // The next store starts once the first place is free, and that is Zepto's.
  assert.equal(pages.find((p) => p.provider === "bigbasket").from, 20_000);
});
test("every second try keeps 3x, also while other stores wait", async (t) => {
  withInstamart(t);
  const { held } = await timed(t, () => silent, 900_000);
  for (const provider of PROVIDERS)
    assert.equal(
      held(provider)[1],
      ["zepto", "instamart"].includes(provider)
        ? 60_000
        : ["amazon-now", "jiomart", "bigbasket", "blinkit"].includes(provider)
          ? 90_000
          : 45_000,
      provider,
    );
});
test("with nobody waiting, a silent page keeps 3x on both tries", async (t) => {
  withInstamart(t);
  const { held } = await timed(t, (p) => (p === "instamart" ? silent : {}));
  assert.deepEqual(held("instamart"), [60_000, 60_000]);
});
for (const [sign, plan] of [
  ["says it is there", { ready: 29_500, answers: 40_000, load: null }],
  ["has loaded", { ready: null, load: 29_500, answers: 40_000 }],
])
  test(`a page that ${sign} just before the limit and answers later isn't cut off`, async (t) => {
    const { ui, held } = await timed(t, (p) => (p === "blinkit" ? plan : {}));
    assert.equal(held("blinkit").length, 1);
    connectedRow(ui);
  });
for (const [name, plan] of [
  [
    "that shows nothing for 40 s on every load",
    () => ({ ready: 40_000, load: 40_000, answers: 40_500 }),
  ],
  [
    "whose second try answers between 2x and 3x",
    (attempt) =>
      attempt === 1 ? silent : { ready: 70_000, load: null, answers: 70_500 },
  ],
])
  test(`a page ${name} is connected on its second try, with one extra load`, async (t) => {
    const { ui, held } = await timed(t, (p, attempt) =>
      p === "blinkit" ? plan(attempt) : {},
    );
    assert.equal(held("blinkit").length, 2);
    // Its two place pages and one price page.
    assert.equal(ui.loads.filter((url) => url.includes("blinkit")).length, 3);
    connectedRow(ui);
  });
test("Android keeps 3x on every try, also while another store waits", async (t) => {
  platform.OS = "android";
  t.after(() => {
    platform.OS = "ios";
  });
  // No price page here: the helper's answer to one is the iPhone's.
  const ui = await launch(t, false, []);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  const blinkit = () => uris(ui).includes("https://blinkit.com/");
  await ui.tick(89_999);
  assert.ok(blinkit());
  await ui.tick(1);
  assert.ok(!blinkit());
});
test("page loads: 2 a store when every page answers, and a silent store gets no more", async (t) => {
  for (const [hanging, all] of [
    [[], 14],
    [PROVIDERS, 14],
  ])
    await t.test(`${hanging.length} silent`, async (t) => {
      withInstamart(t);
      const { ui } = await timed(
        t,
        (p) => (hanging.includes(p) ? silent : {}),
        900_000,
      );
      assert.deepEqual(loadsByStore(ui), each(2));
      assert.equal(ui.loads.length, all);
    });
});
test("a page given up on is gone, and what it says afterwards counts for nothing", async (t) => {
  const { ui, run, of } = await timed(
    t,
    (p) => (p === "blinkit" ? silent : {}),
    30_500,
  );
  assert.ok(!uris(ui).some((url) => url.includes("blinkit")));
  const { first } = of("blinkit")[0];
  const loads = ui.loads.length;
  await act(async () => {
    first.onLoad({ nativeEvent: { url: first.source.uri } });
  });
  await ui.send(first, "thriftto-location-ready");
  assert.equal(ui.loads.length, loads);
  await run(600_000);
  assert.equal(of("blinkit").length, 2);
  assert.ok(!ui.labels().some((l) => l.startsWith("Blinkit, Connected")));
});
for (const [what, run] of [
  [
    "a refusal",
    (_, web) =>
      act(async () =>
        web.onHttpError({
          nativeEvent: { url: web.source.uri, statusCode: 429 },
        }),
      ),
  ],
  [
    "a check page",
    (_, web) =>
      act(async () => {
        web.onShouldStartLoadWithRequest(top(at(web, "/challenge")));
      }),
  ],
  [
    "a sign-in page",
    (_, web) =>
      act(async () => {
        web.onShouldStartLoadWithRequest(top(at(web, "/login")));
      }),
  ],
])
  test(`${what} just before the limit is not followed by a second load`, async (t) => {
    const { ui, of } = await timed(t, (p) =>
      p === "blinkit" ? { ...silent, at: 29_000, run } : {},
    );
    assert.equal(of("blinkit").length, 1);
    assert.equal(ui.loads.filter((url) => url.includes("blinkit")).length, 1);
  });
test("an error status is not silence: that page isn't cut off at 1x", async (t) => {
  const { held } = await timed(t, (p) =>
    p === "blinkit"
      ? {
          ...silent,
          at: 29_000,
          run: (_, web) =>
            act(async () =>
              web.onHttpError({
                nativeEvent: { url: web.source.uri, statusCode: 500 },
              }),
            ),
          answers: null,
        }
      : {},
  );
  assert.equal(held("blinkit")[0], 90_000);
});
test("Amazon Now sent on to Amazon's home page isn't cut off there", async (t) => {
  const sentOn = {
    ...silent,
    at: 5_000,
    run: (_, web) =>
      act(async () => {
        web.onShouldStartLoadWithRequest(
          top("https://www.amazon.in/ap/signin"),
        );
      }),
  };
  const { ui, held } = await timed(t, (p, attempt) => {
    if (p !== "amazon-now") return {};
    // The second is Amazon's home page, which the first was sent on to.
    return attempt === 1
      ? sentOn
      : {
          ...silent,
          load: 40_000,
          answers: 41_000,
          mounted: "https://www.amazon.in/tez/browse/home",
        };
  });
  // The page it was sent on to is held until it answers, and is loaded once.
  assert.equal(held("amazon-now").length, 2);
  assert.ok(held("amazon-now")[1] > 40_000);
  assert.equal(ui.loads.filter((url) => url.includes("amazon")).length, 3);
});
test("Minutes sent on to its second page keeps the longer limit", async (t) => {
  const gate =
    "https://www.flipkart.com/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=%2Fflipkart-minutes-store";
  const { held } = await timed(t, (p) =>
    p === "flipkart-minutes"
      ? {
          ...silent,
          at: 10_000,
          run: (_, web) =>
            act(async () => web.onNavigationStateChange({ url: gate })),
          answers: 20_000,
          sender: gate,
        }
      : {},
  );
  assert.equal(held("flipkart-minutes").length, 1);
});
test("a silent look at a place keeps 3x, also while another look waits", async (t) => {
  const ui = await launch(t, false, ["blinkit", "zepto", "bigbasket"]);
  await openStores(ui);
  for (const name of ["Blinkit", "Zepto", "BigBasket"]) {
    await ui.press(`Check sign-in on ${name}`);
    await ui.press(`Close ${name}`);
  }
  const looks = uris(ui);
  const loads = ui.loads.length;
  await ui.tick(59_999);
  assert.deepEqual(uris(ui), looks);
  // A second try has the same address, so the loads are counted too.
  assert.equal(ui.loads.length, loads);
});
test("one or two silent stores hold the others up for 1x each at most", async (t) => {
  const times = {};
  for (const [name, hanging] of [
    ["all answer", []],
    ["Blinkit silent", ["blinkit"]],
    ["Blinkit and BigBasket silent", ["blinkit", "bigbasket"]],
  ]) {
    await t.test(name, async (t) => {
      const run = await timed(t, (p) => (hanging.includes(p) ? silent : {}));
      times[name] = { others: run.ended(hanging), all: run.ended() };
    });
  }
  if (process.env.SLOW_TIMES) console.log(times);
  const normal = times["all answer"].others;
  assert.ok(times["Blinkit silent"].others <= normal + 30_000);
  assert.ok(times["Blinkit and BigBasket silent"].others <= normal + 60_000);
});

test("Minutes' row for a sign-in asked in a search opens the page that asked", async (t) => {
  const ui = await launch(t, false, ["flipkart-minutes"]);
  await ui.search();
  await ui.capture("flipkart", [], "login");
  await openStores(ui);
  await ui.press(/^Flipkart Minutes, Sign in on the store/);
  assert.deepEqual(
    uris(ui).map((url) => new URL(url).pathname),
    ["/search"],
  );
});

test("Minutes asking for a sign-in at the set-up's price has a way to sign in, and the set-up goes on", async (t) => {
  const ui = await launch(t, false, []);
  await openStores(ui);
  await ui.press("Flipkart Minutes, Set location");
  const web = () =>
    ui.webs().find((w) => w.source.uri.includes("flipkart-minutes-store"));
  await answerSync(ui, web, "synced");
  await ui.capture("flipkart", [], "login");
  await ui.press("Sign in to Flipkart for Minutes prices");
  assert.deepEqual(
    uris(ui).map((url) => new URL(url).pathname),
    ["/search"],
  );
  // Signed in there, Done leads back: the place is read again and the price asked again.
  await ui.load(ui.webs()[0]);
  await ui.press("Done with Flipkart Minutes");
  await answerSync(ui, web, "synced");
  await ui.capture("flipkart", [minutesMilk]);
  await openStores(ui);
  ui.label(/^Flipkart Minutes, connected/i);
});

test("Done may not read a sign-in, a check or a checkout, at any depth of the address", () => {
  const home = "https://blinkit.com/";
  for (const path of [
    "/user/login",
    "/shop/sign-in",
    "/x/auth/otp",
    "/x/captcha",
    "/#/checkout",
    "/#!/user/login",
  ])
    assert.equal(
      doneReads("blinkit", new URL(path, home).href, home),
      false,
      path,
    );
  assert.equal(doneReads("blinkit", `${home}prn/milk/prid/1`, home), true);
});

test("a search that asks for a sign-in while a set-up waits doesn't load that store again", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await ui.press("Close store list");
  await ui.search();
  const { blinkit } = loadsByStore(ui);
  await ui.capture("blinkit", [], "login");
  await runSetup(ui, placed);
  assert.equal(loadsByStore(ui).blinkit, blinkit);
});

/** A set-up of all seven stores, whose place pages all show `parts` and prove nothing. Every price page answers with `prices`. */
async function setUpUnproven(t, parts, prices) {
  const ui = await launch(t, false, []);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (let i = 0; i < 60; i++) {
    const web = ui.webs().find(hostOf);
    if (!web) {
      await ui.tick(1000);
      continue;
    }
    const store = Object.values(domains).find((d) => hostOf(web).endsWith(d));
    if (syncing(ui).includes(hostOf(web))) await shows(ui, store, parts);
    else await prices(ui, store);
    await ui.tick(0);
  }
  await ui.tick(600_000);
  assert.ok(!ui.webs().some(hostOf), "nothing is left to load");
  return ui;
}
const unread = (ui, store) =>
  ui.capture(store === domains["amazon-now"] ? "amazon" : store, unreadable);

for (const [shown, parts] of [
  ["no place", undefined],
  ["only its own words", ["Select Location"]],
])
  test(`a store whose page shows ${shown} is loaded once, not four times, and can still be set`, async (t) => {
    withInstamart(t);
    const ui = await setUpUnproven(t, parts, unread);
    // Instamart's place is carried over to its price check.
    assert.deepEqual(loadsByStore(ui), each(1, 2));
    for (const provider of PROVIDERS)
      ui.label(
        new RegExp(
          `^${STORES[provider].name}, ${provider === "instamart" ? "Retry" : "Set location"}`,
        ),
      );
    // The user's own tap always loads the store again.
    await ui.press(/^Zepto, Set location/);
    assert.equal(loadsByStore(ui).zepto, 2);
  });

test("a price check that answers without prices isn't loaded a second time", async (t) => {
  withInstamart(t);
  const ui = await setUpUnproven(t, ["Sample Heights"], unread);
  assert.deepEqual(loadsByStore(ui), each(2));
  for (const provider of PROVIDERS)
    ui.label(new RegExp(`^${STORES[provider].name}, Retry`));
});

test("a price check that never loads is tried once more", async (t) => {
  withInstamart(t);
  let failed = false;
  const ui = await setUpUnproven(t, ["Sample Heights"], async (ui, store) => {
    if (store !== domains.zepto || failed) return unread(ui, store);
    failed = true;
    await act(async () =>
      pageOf(ui, store).onError({ nativeEvent: { url: "" } }),
    );
  });
  assert.deepEqual(loadsByStore(ui), { ...each(2), zepto: 4 });
});

test("Instamart's price check waits long enough once: it isn't started a second time", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await answerSync(ui, await startSync(t, ui), "synced");
  assert.equal(loadsByStore(ui).instamart, 2);
  for (let i = 0; i < 60; i++) await ui.tick(10_000);
  assert.ok(!pageOf(ui, "swiggy"));
  assert.equal(loadsByStore(ui).instamart, 2);
});

test("where the user can say yes to the place shown, its price check still runs", async (t) => {
  const ui = await setUpUnproven(t, ["Sample Heights"], async (ui, store) =>
    store === domains.zepto
      ? ui.capture(store, [milk("zepto", 0, 30)])
      : unread(ui, store),
  );
  assert.equal(loadsByStore(ui).zepto, 2);
  await ui.press("Check Zepto’s place");
  await ui.press("Yes, Sample Heights is my area for Zepto");
  await ui.tick(0);
  ui.label(byYou);
});

/** A set-up of every store, up to the page BigBasket or JioMart gets for its price check. */
async function lateSetup(t, store, place) {
  const first = PROVIDERS.filter((provider) => provider !== store).slice(0, 1);
  const ui = await launch(t, false, first);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (let i = 0; i < 20 && !pageOf(ui, store); i++) {
    await answerSync(ui, () => ui.webs().find(hostOf), "address");
    await ui.tick(0);
  }
  await place(ui);
  return ui;
}
const priceCheck = (reason, cards = 5) =>
  JSON.stringify({
    type: "thriftto-capture",
    page: "ok",
    candidates: [],
    diagnostic: { cards, reason },
  });
const proven = (store) => (ui) =>
  answerSync(ui, () => pageOf(ui, store), "synced");
const laterRows = [
  [
    "bigbasket",
    "hoursOnly:5-5",
    /^BigBasket, BigBasket delivers in about 5 hours here/,
  ],
  [
    "bigbasket",
    "hoursOnly:3-5",
    /^BigBasket, BigBasket delivers in 3 to 5 hours here/,
  ],
  [
    "bigbasket",
    "quickServiceUnknown",
    /^BigBasket, Couldn’t confirm quick delivery at BigBasket/,
  ],
  [
    "jiomart",
    "quickServiceUnknown",
    /^JioMart, Couldn’t confirm quick delivery at JioMart/,
  ],
];
for (const [store, reason, row] of laterRows)
  test(`${store}: a proven place stays set when its price check says ${reason}`, async (t) => {
    const ui = await lateSetup(t, store, proven(store));
    await ui.capture(store, priceCheck(reason));
    const said = ui.label(row).accessibilityLabel;
    assert.doesNotMatch(said, /Retry|not confirmed/);
    assert.doesNotMatch(ui.text(), /Is this your area/);
    const loads = loadsByStore(ui)[store];
    for (let i = 0; i < 10 && ui.webs().some(hostOf); i++) {
      await answerSync(ui, () => ui.webs().find(hostOf), "address");
      await ui.tick(0);
    }
    await ui.tick(120_000);
    assert.equal(loadsByStore(ui)[store], loads, "no second try");
    assert.match(ui.text(), /Location set on 1 of/);
    const again = await restart(t, ui);
    await openStores(again);
    again.label(new RegExp(`^${row.source.slice(1, 8)}.*, Connected`));
    assert.equal(loadsByStore(again)[store], 0);
  });

test("the row stops saying hours once a search finds BigBasket's quick prices", async (t) => {
  const ui = await lateSetup(t, "bigbasket", proven("bigbasket"));
  await ui.capture("bigbasket", priceCheck("hoursOnly:5-5"));
  ui.label(/^BigBasket, .*5 hours here/);
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("bigbasket", [
    {
      ...milk("blinkit", 0, 29),
      productUrl: "https://www.bigbasket.com/pd/400101/milk/",
      productId: "400101",
      quickService: true,
    },
  ]);
  await ui.press("Clear search");
  await openStores(ui);
  // Another store's set-up clears the results of that search.
  await ui.press(/^Blinkit, /);
  await answerSync(ui, () => pageOf(ui, "blinkit"), "synced");
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await openStores(ui);
  ui.label(/^Blinkit, Connected/);
  ui.label(/^BigBasket, Connected/);
  assert.doesNotMatch(ui.text(), /hours here/);
});

test("results on screen name a store that was set up beside them without a quick price", async (t) => {
  for (const [reason, line] of [
    [
      "quickServiceUnknown",
      "Couldn’t confirm quick delivery at BigBasket when you set it up. Search again to check.",
    ],
    [
      "hoursOnly:3-5",
      "BigBasket had only later delivery when you set it up. Search again to check.",
    ],
  ])
    await t.test(reason, async (t) => {
      const ui = await launch(t);
      await ui.search();
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.capture("zepto", [milk("zepto", 0, 30)]);
      assert.doesNotMatch(
        ui.text(),
        /BigBasket (?:delivers|\.)|quick delivery/,
      );
      await openStores(ui);
      await ui.press(/^BigBasket, /);
      await answerSync(ui, () => pageOf(ui, "bigbasket"), "synced");
      await ui.capture("bigbasket", priceCheck(reason));
      if (ui.text().includes("Location set on"))
        await ui.press("Close store list");
      const text = ui.text();
      assert.equal(text.split(line).length, 2, text);
      await ui.press(/^Add Amul/);
      assert.match(ui.text(), /Not compared: [^|]*BigBasket/);
      // The cart's refresh finds a quick price there, so the set-up's answer is over.
      await ui.press(/^Blinkit, ₹29/);
      await ui.press(/^Add 1 Amul/);
      await ui.press(/^View cart/);
      await ui.press("Refresh cart prices");
      await ui.press(/^Refresh prices/);
      const quick = sampleMilk("bigbasket", "31");
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.capture("zepto", [milk("zepto", 0, 30)]);
      await ui.capture("bigbasket", [quick]);
      await ui.press("Close cart");
      assert.match(ui.text(), /Amul Toned Milk/);
      assert.doesNotMatch(ui.text(), /when you set it up/);
    });
});

for (const [store, reason, line] of [
  ["bigbasket", "hoursOnly:3-5", "BigBasket delivers in 3 to 5 hours here."],
  ["jiomart", "laterOnly", "JioMart: Only later delivery for this search."],
])
  test(`${store}: its prices go when a search finds only later delivery, and come back with a quick one`, async (t) => {
    const ui = await launch(t, false, ["blinkit", store]);
    const search = async (answer) => {
      await ui.search();
      await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
      await ui.capture(store, answer);
      return ui.text();
    };
    let text = await search([sampleMilk(store, "27")]);
    assert.match(text, /₹27/);
    assert.ok(!text.includes(line), text);
    text = await search(priceCheck(reason));
    assert.match(text, /₹29/);
    assert.doesNotMatch(text, /₹27/);
    assert.ok(text.split(" | ").includes(line), text);
    text = await search([sampleMilk(store, "26")]);
    assert.match(text, /₹26/);
    assert.ok(!text.includes(line), text);
  });

test("BigBasket's hours never prove its place: the user is asked, also without a quick price", async (t) => {
  for (const reason of ["hoursOnly:5-5", "quickServiceUnknown"])
    await t.test(reason, async (t) => {
      const ui = await lateSetup(t, "bigbasket", (ui) =>
        shows(ui, "bigbasket", ["Deliver to", "Test City"]),
      );
      await ui.capture("bigbasket", priceCheck(reason));
      ui.label(/^BigBasket, .*Location not confirmed/);
      await ui.press("Check BigBasket’s place");
      ui.label(/^BigBasket shows this place:.*Is this your area\?/s);
    });
});

test("only quick delivery is forgiven: what isn't read or is another store's is said beside the proven place, and a refusal stays a fault", async (t) => {
  for (const [store, answer, row] of [
    [
      "bigbasket",
      priceCheck("priceAmbiguous"),
      /^BigBasket, Couldn’t read this store/,
    ],
    [
      "jiomart",
      priceCheck("hoursOnly:5-5"),
      /^JioMart, Couldn’t read this store/,
    ],
    ["zepto", priceCheck("hoursOnly:5-5"), /^Zepto, Couldn’t read this store/],
    [
      "bigbasket",
      JSON.stringify({
        type: "thriftto-capture",
        page: "blocked",
        candidates: [],
      }),
      /^BigBasket, The store blocked/,
    ],
  ])
    await t.test(`${store} ${row}`, async (t) => {
      const ui = await lateSetup(t, store, proven(store));
      await ui.capture(store, answer);
      ui.label(row);
      assert.doesNotMatch(ui.text(), /hours here|Couldn’t confirm quick/);
    });
});

test("a store that answered the user's own search is asked by a sync right after its refusal", async (t) => {
  const ui = await stoppedBlinkit(t);
  await ui.press("Close store list");
  await ui.press("Compare prices");
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await openStores(ui);
  const { blinkit } = loadsByStore(ui);
  await ui.press("Sync location to all stores");
  await runSetup(ui, placed);
  assert.ok(loadsByStore(ui).blinkit > blinkit);
});

test("a sign-in asked for on a page opened from the cart leaves the waiting set-up", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Blinkit, ₹29/);
  await ui.press(/^Add 1 Amul/);
  if (has(ui, "Close cart")) await ui.press("Close cart");
  await ui.press(/^Delivery PIN/);
  await choosePlace(ui, "Other Town", "122009");
  if (has(ui, "Switch to 122009")) await ui.press("Switch to 122009");
  if (has(ui, "Close store list")) await ui.press("Close store list");
  await ui.press(/^View cart/);
  await ui.press(/^Connect Blinkit to refresh/);
  await placedOnOpenPage(ui);
  await ui.capture("blinkit", [], "login");
  const { blinkit } = loadsByStore(ui);
  await ui.press("Close Blinkit");
  if (has(ui, "Close cart")) await ui.press("Close cart");
  await runSetup(ui, placed);
  assert.equal(loadsByStore(ui).blinkit, blinkit);
});

test("an Instamart search for a name with an apostrophe reads its page", async (t) => {
  withInstamart(t);
  const ui = await launch(t, false, ["instamart"]);
  await ui.change("Search groceries", "lay's");
  await ui.press("Compare prices");
  const web = pageOf(ui, "swiggy");
  // A page's own address has %27 where encodeURIComponent leaves an apostrophe.
  const url = new URL(web.source.uri).href;
  assert.match(url, /lay%27s$/);
  assert.equal(
    web.onShouldStartLoadWithRequest({ url, isTopFrame: true }),
    true,
  );
  await act(async () => web.onLoadStart({ nativeEvent: { url } }));
  assert.ok(
    pageOf(ui, "swiggy"),
    "the page was closed as if it had gone elsewhere",
  );
  assert.doesNotMatch(
    ui.labels().join(),
    /Instamart: The store page didn’t load/,
  );
});
