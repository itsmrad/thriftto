import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { searchIdentity } from "@thriftto/capture";
import { parseHTML } from "linkedom";
import { act } from "react-test-renderer";
import { PROVIDERS, STORES } from "../capture.ts";
import { observeSession } from "../session.ts";
import { launch } from "./journey.mjs";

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
  ui.label(/^Blinkit, Connected. Signed in/);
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
  const ui = await launch(t, false, ["instamart"]);
  await openStores(ui);
  await ui.press("Open Instamart’s page");
  assert.deepEqual(uris(ui), ["https://www.swiggy.com/instamart"]);
  assert.ok(!has(ui, "Done with Instamart"));
  assert.match(ui.text(), /Instamart’s own page\. Close to return to stores\./);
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
  // A load error on its own page, after the pause, must not disconnect it.
  await ui.tick(61_000);
  await ui.press("Open Instamart’s page");
  const again = ui.webs()[0];
  await act(async () =>
    again.onError({ nativeEvent: { url: again.source.uri } }),
  );
  await ui.press("Close Instamart");
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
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

test("a page that may be a sign-in wall didn't load: never no matches, and its store can be opened from there", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", unproven);
  assert.doesNotMatch(ui.text(), /No match/);
  // Zepto and the five that were never set up.
  assert.match(ui.text(), /Not compared: 6 stores/);
  assert.deepEqual(claims(ui), []);
  // From the results.
  await ui.press(/^Zepto: The store page didn’t load/);
  assert.ok(uris(ui).some((uri) => uri.startsWith("https://www.zepto.com/")));
  ui.label("Done with Zepto");
  await ui.press("Close Zepto");
  // From the store list, for the check again and as the store's own page.
  await openStores(ui);
  await ui.press(/^Zepto, The store page didn’t load/);
  ui.label("Done with Zepto");
  await ui.press("Close Zepto");
  if (!has(ui, "Close store list")) await openStores(ui);
  ui.label("Check sign-in on Zepto");
});

test("a page behind a sheet did load: its prices are unverified and the store stays", async (t) => {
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
async function results(t, fees) {
  const ui = await launch(t, false, undefined, undefined, fees);
  await ui.search();
  await ui.capture(
    "blinkit",
    [milk("blinkit", 0, 29), milk("blinkit", 1, 45), milk("blinkit", 2, 55)],
    "ok",
    "signed-in",
  );
  await ui.capture(
    "zepto",
    [milk("zepto", 0, 30), milk("zepto", 1, 32), milk("zepto", 2, 10, false)],
    "ok",
    "guest",
  );
  return ui;
}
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
test("plan explanations stay silent on decline and show an error on failure", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  const explain = "Ask thriftto to explain this plan";
  await ui.press(explain);
  await ui.press("Not now");
  assert.deepEqual(ui.requests, []);
  assert.deepEqual(ui.alerts, []);
  await ui.press(explain);
  await ui.press("Allow AI for this session");
  assert.deepEqual(
    ui.requests.map((r) => r.task),
    ["savings"],
  );
  assert.equal(ui.alerts[0].title, "Couldn’t explain this plan");
  ui.label(explain);
});
test("auto-adjust and pinned choice reach cart", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Zepto, ₹32/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
  ui.label(/^Amul .*auto-adjust. Pin to Blinkit/);
  ui.label(/^Nandini .*pinned to Zepto/);
  await ui.press(/^Apply suggestion. Move Amul/);
  ui.label(/^Amul .*auto-adjust. Pin to Zepto/);
  ui.label(/^Nandini .*pinned to Zepto/);
  await ui.press("Close cart");
  await ui.press(/^Add Mother Dairy/);
  await ui.press(/^Add 1 Mother Dairy/);
  await ui.press(/^View cart/);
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
test("no screen claims a lowest price or a saving without its limit", async (t) => {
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
  assert.match(said.join("|"), /Possible plan · ₹/);
  const limit = /on items and estimated fees\. Other charges not known\./;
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
    claims.some((text) => /^Lowest of the 2 stores checked, on/.test(text)),
  );
  assert.ok(claims.some((text) => /^Pinned items cost/.test(text)));
  assert.ok(claims.some((text) => /^Apply suggestion.*less than/.test(text)));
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
  const five = ["blinkit", "zepto", "bigbasket", "flipkart-minutes", "jiomart"];
  const ui = await launch(t, false, five, undefined, null);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.capture("bigbasket", []);
  await ui.capture("flipkart", [], "blocked");
  await ui.press(/^Add Amul/);
  await ui.press(/^Zepto, ₹30/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  await ui.press(/^Amul .*Switch to auto-adjust/);
  const reasons =
    /Left out: Blinkit \(fees not known\), BigBasket \(0 of 1 item\)\. Not compared: Instamart, Amazon Now, Flipkart Minutes, JioMart\./;
  assert.match(ui.text(), reasons);
  // Only Zepto could be compared, so nothing is said to be the lowest.
  assert.match(ui.text(), /Your plan/);
  assert.doesNotMatch(ui.text(), /Lowest[^|]* on items/);
});
test("a store that timed out on one item's search is not compared, whatever it said about another", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Blinkit, ₹29/);
  await ui.press(/^Add 1 Amul/);
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 1, 45)]);
  await ui.tick(120_000);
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
test("with the real fee settings a Blinkit cart shows no full total, saving or plan", async (t) => {
  const ui = await results(t, null);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Blinkit, ₹45/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
  const text = ui.text();
  assert.match(
    text,
    /Incomplete total \| From ₹45 \| ₹45 items · fees not known/,
  );
  assert.match(text, /Store total \| From ₹45 · fees not known/);
  assert.match(text, /Delivery \| Unknown, shown at store/);
  // Zepto sells the same milk for ₹32, but nobody knows what Blinkit adds to its ₹45.
  assert.doesNotMatch(text, /Save |save |cheaper|estimated|Estimated|₹0/);
  assert.ok(!ui.labels().some((label) => /^Apply suggestion/.test(label)));
});
test("location change invalidates results and session evidence before resync", async (t) => {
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
test("Minutes' sign-in answer keeps it connected in a search, and not in the setup, whose row opens its page", async (t) => {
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
  const address = pageOf(ui, "flipkart").source.uri;
  await answerSync(ui, () => pageOf(ui, "flipkart"), "login");
  ui.label(/^Flipkart Minutes, Sign in\./);
  await ui.press(/^Flipkart Minutes, Sign in\./);
  ui.label("Done with Flipkart Minutes");
  assert.equal(pageOf(ui, "flipkart").source.uri, address);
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
  const target = await syncOne(ui, "blinkit");
  assert.equal(target.pin, "560002");
  assert.equal(count(ui), "Connect your stores. 1 of 7 connected");
});

test("Instamart's kept search page closes before its setup goes on", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["instamart"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
  await ui.press("Close store list");
  await ui.search();
  for (const store of ["blinkit", "zepto"]) await ui.capture(store);
  await ui.capture("swiggy", [instamartMilk]);
  ui.label("Instamart: 1 found");
  await ui.tick(0);
  assert.deepEqual(syncing(ui), ["www.swiggy.com"]);
});

test("an Instamart setup cut short after its place was accepted only checks prices again", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
  await ui.tick(0);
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
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["instamart"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
  await ui.tick(0);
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
  await ui.press("Zepto: The store page didn’t load");
  assert.ok(pageOf(ui, "zepto"));
  assert.deepEqual(syncing(ui), []);
  await ui.press("Close Zepto");
  // What is left for it is a look at its place, and then it is done.
  await reread(ui, "zepto");
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.swiggy.com"]);
});

test("an address page left open holds the setup, which goes on as soon as it closes", async (t) => {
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
  await ui.press("Zepto: The store page didn’t load");
  await ui.load(pageOf(ui, "zepto"));
  await ui.press("Done with Zepto");
  await answerSync(ui, () => pageOf(ui, "zepto"), "synced");
  await ui.capture("zepto", [milk("zepto", 0, 27)]);
  // The search runs once more, now with Zepto, and the setup waits for it.
  assert.deepEqual(syncing(ui), []);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  await ui.capture("zepto", [milk("zepto", 0, 27)]);
  assert.match(ui.text(), /₹27/);
  assert.match(ui.text(), /Lowest of 2/);
  assert.deepEqual(syncing(ui), ["blinkit.com", "www.swiggy.com"]);
});

test("a store that connects after a search counts as not compared until the next one", async (t) => {
  const ui = await launch(t);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await answerSync(ui, () => pageOf(ui, "blinkit"), "unknown");
  await ui.capture("blinkit", [milk("blinkit", 0, 25)]);
  ui.label(/^Blinkit, Connected.*Location not confirmed/);
  // Ends this setup, so that a second one can start.
  await ui.press("Disconnect Zepto");
  await answer(ui, "Disconnect");
  await ui.press("Sync location to all stores");
  await syncOne(ui, "zepto");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("blinkit", [milk("blinkit", 0, 25)]);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label("Blinkit: 1 found. Location not confirmed. Check in Blinkit");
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
  "Instamart's page is opened and closed": async (ui) => {
    await openStores(ui);
    await ui.press(/^Instamart, /);
    await ui.load(pageOf(ui, "swiggy"));
    assert.deepEqual(syncing(ui), []);
    await ui.press("Close Instamart");
    await ui.press("Close store list");
  },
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
  ],
};
for (const [name, [start, open, close]] of Object.entries(elsewhere))
  test(`an early search waits behind ${name} and runs once it is closed`, async (t) => {
    const ui = await start(t);
    await focusBox(ui);
    await syncOne(ui, "blinkit");
    await act(async () => ui.label("Search groceries").onBlur());
    await ui.press(open);
    await ui.tick(500);
    assert.equal(searching(ui), 0);
    await ui.press(close);
    assert.equal(searching(ui), 1);
    await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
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
const asks = "Blinkit: 3 found. Location not confirmed. Check in Blinkit";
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
  await act(async () => moving.onLoad());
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

test("Minutes that moved for a search that was then left is still in doubt", async (t) => {
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await ui.search();
  await moveMinutes(ui);
  await ui.change("Search groceries", "mil");
  await openStores(ui);
  ui.label(/^Flipkart Minutes, Connected.*Location not confirmed/);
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
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Zepto, ₹32/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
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
  ui.label(/^Flipkart Minutes, Connected.*Location not confirmed/);
  await reread(ui, "flipkart", "manual");
  assert.deepEqual(uris(ui), [], "no loop");
  ui.label(/^Flipkart Minutes, Connected.*Location not confirmed/);
});

test("Minutes that moved in a setup which was then stopped is in doubt too", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  const ui = await launch(t, false, ["blinkit", "flipkart-minutes"]);
  await openStores(ui);
  await ui.press("Sync location to all stores");
  await syncOne(ui, "blinkit");
  for (const store of ["zepto", "swiggy", "bigbasket"]) {
    await ui.tick(0);
    await answerSync(ui, () => pageOf(ui, store), "address");
  }
  await answerSync(ui, () => pageOf(ui, "flipkart"), "synced");
  await moveMinutes(ui, "flipkart.com/search");
  await ui.press("Disconnect Blinkit");
  await answer(ui, "Disconnect");
  ui.label(/^Flipkart Minutes, Connected.*Location not confirmed/);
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
  for (const [when, before] of [
    ["during the first setup", false],
    ["before the first area was set", true],
  ])
    test(`Instamart tapped ${when} holds the setup until ${name}`, async (t) => {
      t.mock.method(globalThis, "fetch", async () =>
        Response.json(null, { status: 404 }),
      );
      const ui = await launch(t, true);
      if (before) {
        await ui.press("Close delivery map");
        await ui.press(/^Instamart, Set location/);
      }
      await pickArea(ui);
      if (!before) {
        assert.deepEqual(syncing(ui), ["blinkit.com", "www.zepto.com"]);
        await ui.press(/^Instamart, Set location/);
      }
      await ui.tick(0);
      ui.label("Done with Instamart");
      assert.deepEqual(syncing(ui), []);
      assert.deepEqual(uris(ui), [instamart]);
      await finish(ui);
      // It goes on once, and doesn't come back to Instamart.
      assert.deepEqual(syncing(ui), ["blinkit.com", "www.zepto.com"]);
      for (const store of ["blinkit", "zepto"]) await syncOne(ui, store);
      await ui.tick(0);
      assert.deepEqual(syncing(ui), ["www.bigbasket.com", "www.amazon.in"]);
      assert.ok(!pageOf(ui, "swiggy"));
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
  test(`an open ${sheet} sheet still says that a price is from before the setup`, async (t) => {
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
    assert.match(ui.text(), /₹55/);
    assert.match(ui.text(), /Location not confirmed/);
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
  // A fresh install: Instamart was never set up, the other six answer.
  const six = all.filter((store) => store !== "instamart");
  const ui = await launch(t, false, six);
  await ui.search();
  await answerAll(ui, both(), six);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest of the 2 stores checked on/);
  assert.match(ui.text(), /Lowest of 2 \| Not compared: Instamart/);
  await ui.press(/^Add Amul/);
  assert.match(ui.text(), /Lowest of the 2 stores checked/);
  assert.match(ui.text(), /Not compared: Instamart\./);
  assert.ok(!ui.text().split(" | ").includes("Lowest"));
});

test("a price is plainly lowest once all seven stores have answered", async (t) => {
  const ui = await launch(t, false, all);
  await ui.search();
  await answerAll(ui, both());
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest on Blinkit/);
  assert.ok(ui.text().split(" | ").includes("Lowest"));
  assert.doesNotMatch(ui.text(), /Not compared/);
});

test("someone with two stores is told of both comparisons and the five left out", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await answerAll(ui, both(), ["blinkit", "zepto"]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹29, lowest of the 2 stores checked on/);
  assert.match(ui.text(), /Lowest of 2 \| Not compared: 5 stores/);
});

test("a store whose check finds no products isn't left out of a comparison silently", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.tick(90000);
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
  const ui = await launch(t, false, ["zepto"]);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  ui.label(/^Amul Toned Milk, 500 ml, ₹30, on Zepto/);
  await ui.press(/^Add Amul/);
  assert.deepEqual(claims(ui), []);
  assert.match(ui.text(), /Not compared: 6 stores/);
});
test("a pack that only one of the seven stores has is said to be only there", async (t) => {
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
test("a refused Instamart sync keeps the store connected and says it is busy", async (t) => {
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
  assert.match(ui.text(), /Instamart is busy/);
  assert.doesNotMatch(ui.text(), /Finish location on Instamart/);
  await ui.press("Close store list");
  assert.doesNotMatch(ui.text(), /No matches yet/);
  await ui.tick(60_000);
  await ui.search();
  await ui.capture("swiggy", [instamartMilk]);
  await ui.press(/^Connect your stores/);
  assert.doesNotMatch(ui.text(), /Instamart is busy/);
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
  assert.match(ui.text(), /Instamart is busy/);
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
  const { ui, closed } = await retriedInstamart(t);
  await ui.capture("swiggy", [], "login");
  await closed();
  assert.doesNotMatch(ui.text(), /Instamart is busy/);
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
    const journey = await retriedInstamart(t, answer);
    await finish?.(journey);
    await journey.closed();
    assert.doesNotMatch(journey.ui.text(), /Instamart is busy/);
    journey.ui.label(row);
  });
test("a second refusal after a location answer shows as busy again", async (t) => {
  const { ui, refuse, closed } = await retriedInstamart(t, "login");
  await refuse();
  await closed();
  assert.match(ui.text(), /Instamart is busy/);
});
test("closing a retried Instamart page before it answers keeps the refusal", async (t) => {
  const { ui, closed } = await retriedInstamart(t, "");
  await closed();
  assert.match(ui.text(), /Instamart is busy/);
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
    assert.doesNotMatch(text, /Instamart is busy/);
    assert.match(text, /Sign in on the store/);
    await reopen();
    assert.match(await answer([], "blocked"), /Instamart is busy/);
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
    assert.match(ui.text(), /Instamart is busy/);
    await ui.press("Close store list");
    await ui.tick(60_000);
    const page = await startSync(t, ui);
    const script = await ui.load(page());
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(page(), `thriftto-location:${token}:${answer}`);
    if (answer === "synced") await ui.capture("swiggy", [instamartMilk]);
    assert.doesNotMatch(ui.text(), /Instamart is busy/);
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
  ui.label(/^Zepto: items ₹30/);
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
      assert.match(ui.text(), /Instamart is busy/);
      await ui.tick(60_000);
    },
    /^Instamart, Set location/,
  ],
])
  test(`an unconfirmed Instamart ${name}`, async (t) => {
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
test("an unconfirmed Instamart does not outlive its delivery area", async (t) => {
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
    const ui = await launch(t, false, ["instamart"]);
    await answerSync(ui, await startSync(t, ui), answer);
    await ui.capture("swiggy", []);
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
  const { ui, refuse, closed } = await retriedInstamart(t);
  await refuse();
  await ui.tick(59_000);
  await closed();
  assert.match(ui.text(), /Instamart is busy/);
  ui.label(/^Instamart, Didn’t load/);
});
test("a page that shows both sign-in and account clears only its own store's label", async (t) => {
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
  const ui = await results(t);
  await ui.press("Compare prices");
  await ui.tick(90000);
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
  ui.label("Blinkit: The store page didn’t load");
  await ui.press(/^Connect your stores\./);
  ui.label(/^Blinkit, The store page didn’t load/);
});

test("a sign-in check with no clear answer says it couldn't tell, and a later answer replaces that", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  await openStores(ui);
  await ui.press("Check sign-in on Blinkit");
  const web = () => ui.webs()[0];
  const answer = async () => {
    const script = await ui.load(web());
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    return (state) =>
      ui.send(web(), `thriftto-location:${token}:session:${state}`);
  };
  await (await answer())("unclear");
  await ui.tick(14_999);
  assert.match(ui.text(), /Checking sign-in on Blinkit/);
  assert.doesNotMatch(ui.text(), /Couldn’t tell/);
  await ui.tick(1);
  assert.match(ui.text(), /Couldn’t tell if you’re signed in to Blinkit\./);
  assert.doesNotMatch(ui.text(), /Checking sign-in|Signed in|Guest/);
  await ui.press("Try again");
  assert.match(ui.text(), /Checking sign-in on Blinkit/);
  assert.doesNotMatch(ui.text(), /Couldn’t tell/);
  const late = await answer();
  await ui.tick(15_000);
  assert.match(ui.text(), /Couldn’t tell/);
  await late("signed-in");
  assert.match(ui.text(), /Signed in/);
  assert.doesNotMatch(ui.text(), /Couldn’t tell|Checking sign-in/);
  await ui.tick(60_000);
  assert.doesNotMatch(ui.text(), /Couldn’t tell/);
  // The store's page moves on: the answer is dropped and the wait starts again.
  await ui.load(web());
  assert.doesNotMatch(ui.text(), /Couldn’t tell/);
  await ui.tick(15_000);
  await ui.press("Close");
  assert.ok(!uris(ui).includes("https://blinkit.com/account"));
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
    const row = ui.label(new RegExp(`^${name}, Connected`));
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

test("stores saved in the old form start as not confirmed where the area's name alone confirmed them", async (t) => {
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
  const ui = await launch(t, false, ["blinkit", "zepto", "flipkart-minutes"]);
  old.mock.restore();
  await openStores(ui);
  ui.label(/^Zepto, Connected.*Location not confirmed/);
  ui.label(/^Flipkart Minutes, Connected.*Location not confirmed/);
  const blinkit = ui.label(/^Blinkit, Connected/).accessibilityLabel;
  assert.doesNotMatch(blinkit, /Location not confirmed/);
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
const limited = async (ui, web) => {
  await act(async () =>
    web.onHttpError?.({
      nativeEvent: { url: web.source.uri, statusCode: 429 },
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
  const ui = await syncEvery(t, placed, redirect("/challenge"));
  assert.deepEqual(loadsByStore(ui), each(2));
  rows(ui, check);
});
test("a check page met by the place step ends that store's setup", async (t) => {
  const ui = await syncEvery(t, redirect("/challenge"));
  assert.deepEqual(loadsByStore(ui), each(1));
  rows(ui, check);
});
for (const state of ["captcha", "blocked"])
  test(`a place step that reads "${state}" ends that store's setup`, async (t) => {
    const ui = await syncEvery(t, (ui, web) => placed(ui, web, state));
    assert.deepEqual(loadsByStore(ui), each(1));
    if (state === "captcha") rows(ui, check);
    else refused(ui);
  });
test("a 429 in the place step is not followed by a price check", async (t) => {
  const ui = await syncEvery(t, limited);
  assert.deepEqual(loadsByStore(ui), each(1));
  refused(ui);
});
for (const page of ["captcha", "blocked"])
  test(`a price page read as "${page}" is not tried again`, async (t) => {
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
    const ui = await syncEvery(t, placed, price);
    assert.deepEqual(loadsByStore(ui), each(2));
    await ui.tick(600_000);
    assert.deepEqual(loadsByStore(ui), each(2));
    assert.doesNotMatch(ui.labels().join("\n"), /didn’t load/i);
  });
test("an ordinary load error still gets its one retry", async (t) => {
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
test("an answer to a search the app repeats by itself doesn't clear a stop", async (t) => {
  const ui = await stoppedBlinkit(t);
  // Done on Zepto's page searches again, at Blinkit too.
  await ui.press(/^Zepto, /);
  await placedOnOpenPage(ui);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  await ui.capture("blinkit", []);
  await ui.capture("zepto", [milk("zepto", 0, 30)]);
  const loads = ui.loads.length;
  await ui.tick(600_000);
  assert.deepEqual(uris(ui), []);
  assert.equal(ui.loads.length, loads);
  await storeList(ui);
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
      await ui.press("Sync location to all stores");
      await runSetup(ui, placed);
    },
  ],
  [
    "a new area",
    async (ui) => {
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
test("Try again on a refused account page reads it again", async (t) => {
  const ui = await results(t);
  await ownPages["its account page"](ui);
  await act(async () => stops["a 429"][0](ui.webs()[0]));
  await ui.tick(120_000);
  const loads = ui.loads.length;
  await ui.press("Try again");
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
  ui.label(/^Blinkit, Connected/);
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
  await ui.send(web, `thriftto-location:${token}:${state}`);
};
const amazonVisits = (ui) => ui.loads.filter((url) => url === AMAZON_IN).length;

test("a setup that got no answer in time tries amazon.in once more, and never a third time", async (t) => {
  const slow = async (ui) => ui.tick(60_000);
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
