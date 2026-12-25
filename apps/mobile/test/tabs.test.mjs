import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h, useEffect, useState } from "react";
import { act } from "react-test-renderer";
import { launch, platform } from "./journey.mjs";

const milk = [
  {
    productUrl: "https://blinkit.com/prn/milk/prid/101",
    productId: "101",
    storeId: "web",
    label: "Amul Toned Milk",
    variant: "Amul Toned Milk",
    pack: "500 ml",
    priceInr: "29",
    available: true,
  },
];

let mounted = 0;
/** A made-up page whose own clock runs from its load on. */
function Page(props) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    mounted++;
    const clock = setInterval(() => setCount((n) => n + 1), 1000);
    return () => clearInterval(clock);
  }, []);
  return h("Web", { ...props, count });
}

const style = (node) =>
  Object.assign({}, ...[node.props.style].flat(Number.POSITIVE_INFINITY));
/** The native views a node lies in, the nearest first. */
function above(node) {
  const views = [];
  for (let up = node.parent; up; up = up.parent)
    if (typeof up.type === "string") views.push(up);
  return views;
}

async function open(t, options = {}) {
  const { first, stores, ...rest } = options;
  const ui = await launch(t, first, stores, undefined, {
    tabs: {},
    ...rest,
  });
  const button = (name) =>
    ui.hosts().find((n) => n.props.accessibilityLargeContentTitle === name)
      .props;
  return {
    ...ui,
    button,
    go: (name) => act(async () => button(name).onPress({})),
    /** The tab a user sees. A screen reader and a finger reach no other. */
    front: () => {
      const scenes = ui
        .hosts()
        .filter((n) => n.props.collapsable === false)
        .filter((n) => n.props["aria-hidden"] !== undefined);
      assert.equal(scenes.length, 3);
      for (const scene of scenes) {
        const hidden = scene.props["aria-hidden"];
        assert.equal(above(scene)[0].props.pointerEvents === "none", hidden);
        // It covers the tabs behind it.
        assert.match(style(scene).backgroundColor, /^#[0-9a-f]{6}$/i);
      }
      const shown = scenes.filter((n) => !n.props["aria-hidden"]);
      assert.equal(shown.length, 1);
      return ["Grocery", "Shop", "Rides"][scenes.indexOf(shown[0])];
    },
    mode: (id) =>
      ui.hosts().find((n) => n.type === "View" && n.props.testID === id).props,
  };
}

// A switch that is on would break this build: it stubs the tab library.
test("with every tab switch off there is no tab and no bar, and nothing of rides runs", async (t) => {
  const ui = await launch(t);
  await ui.tick(60_000);
  assert.ok(!ui.hosts().some((n) => n.props.role === "tablist"));
  // Leaving a store out and reading its place beside a search both start from this alone.
  assert.equal(ui.tab(), undefined);
  ui.label("Search groceries");
  // No ride count is read or written, and no ride page is loaded.
  assert.ok(ui.read.length, "the app did read what it keeps");
  assert.doesNotMatch([...ui.read, ...ui.saved.keys()].join(), /ride/i);
  assert.doesNotMatch(ui.loads.join(), /rapido/i);
});

test("a grocery page counts on through ten tab changes and is never loaded again", async (t) => {
  const ui = await open(t, { WebView: Page });
  await ui.search();
  const page = () => ui.webs().find((w) => w.source.uri.includes("blinkit"));
  await ui.tick(1000);
  const { count } = page();
  const pages = mounted;
  for (let i = 0; i < 10; i++) {
    const to = ["Shop", "Rides", "Grocery"][i % 3];
    await ui.go(to);
    assert.equal(ui.front(), to);
    await ui.tick(1000);
    assert.equal(page().count, count + i + 1);
  }
  assert.equal(mounted, pages);
});

for (const os of ["ios", "android"])
  test(`${os}: no page behind another tab is hidden from the phone`, async (t) => {
    platform.OS = os;
    t.after(() => {
      platform.OS = "ios";
    });
    const ui = await open(t);
    await ui.search();
    for (const name of ["Shop", "Rides", "Grocery"]) {
      await ui.go(name);
      const pages = ui.hosts().filter((n) => n.type === "Web");
      assert.ok(pages.length);
      for (const view of pages.flatMap(above)) {
        // An iPhone then ends the page. Android gives it no size, so nothing on it can be read.
        assert.notEqual(style(view).display, "none");
        // A native screen may take its tab out of the window.
        assert.doesNotMatch(view.type, /^RNS/);
      }
    }
  });

test("a grocery search goes on behind the other tabs, and Shop hears of it", async (t) => {
  const ui = await open(t);
  assert.equal(ui.mode("shop").groceriesBusy, false);
  await ui.search();
  assert.equal(ui.mode("shop").groceriesBusy, true);
  await ui.go("Shop");
  await ui.capture("blinkit", milk);
  await ui.go("Rides");
  await ui.capture("zepto");
  assert.equal(ui.mode("shop").groceriesBusy, false);
  await ui.go("Grocery");
  assert.ok(ui.hasPriceTile());
});

test("setting a store's place goes on behind another tab", async (t) => {
  const ui = await open(t, { first: true });
  await ui.send(ui.webs()[0], JSON.stringify({ lat: 12, lng: 77 }));
  await ui.tick(401);
  await ui.press("Confirm location");
  const page = () => ui.webs().find((w) => w.source.uri.includes("blinkit"));
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  const { loads } = ui;
  const before = loads.length;
  await ui.go("Rides");
  assert.equal(loads.length, before);
  await ui.send(page(), `thriftto-location:${token}:session:signed-in`);
  await ui.send(page(), `thriftto-location:${token}:synced`);
  await ui.capture("blinkit", milk);
  await ui.go("Grocery");
  await ui.press(/^Connect your stores/);
  ui.label(/^Blinkit, Connected/);
});

test("Android's Back belongs to the tab in front", async (t) => {
  platform.OS = "android";
  t.after(() => {
    platform.OS = "ios";
  });
  const ui = await open(t);
  await ui.search();
  await ui.capture("blinkit", milk);
  await ui.capture("zepto");
  for (const [name, id] of [
    ["Shop", "shop"],
    ["Rides", "rides"],
  ]) {
    await ui.go(name);
    await act(async () => ui.mode(id).openPage(true));
    // Its open page stays open behind Grocery and takes no Back there.
    await ui.go("Grocery");
    await ui.go(name);
    assert.ok(await ui.back());
    assert.equal(ui.mode(id).page, false);
    assert.equal(ui.front(), name);
    // Nothing left to close: to Grocery, whose results are still there.
    assert.ok(await ui.back());
    assert.equal(ui.front(), "Grocery");
    assert.ok(ui.hasPriceTile());
  }
  await act(async () => ui.mode("shop").openPage(true));
  assert.ok(await ui.back());
  assert.ok(!ui.hasPriceTile());
  assert.equal(ui.mode("shop").page, true);
  assert.equal(await ui.back(), false);
});

test("Amazon's own page puts Amazon Now's place in doubt until it is read with Grocery in front", async (t) => {
  const ui = await open(t, { stores: ["amazon-now"] });
  const inDoubt = async () =>
    JSON.parse(
      await ui.storage.getItem("thriftto.storeAccess"),
    ).unshown.includes("amazon-now");
  const syncing = () =>
    ui.webs().filter((w) => w.injectedJavaScript?.includes("location-ready"));
  const proven = async () => {
    const [page] = syncing();
    const script = await ui.load(page);
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(page, `thriftto-location:${token}:synced`);
  };
  await ui.go("Shop");
  await act(async () => ui.mode("shop").onVisit("another-shop"));
  assert.equal(await inDoubt(), false);
  await act(async () => ui.mode("shop").onVisit("amazon"));
  assert.equal(await inDoubt(), true);
  // The user may only now change the place there.
  await ui.tick(1000);
  assert.equal(syncing().length, 0);
  await ui.go("Grocery");
  assert.equal(syncing().length, 1);
  await proven();
  assert.equal(await inDoubt(), false);
  // That page can still be open in Shop, and the place change after all.
  await ui.go("Shop");
  assert.equal(await inDoubt(), true);
  assert.equal(syncing().length, 0);
  await ui.go("Grocery");
  await proven();
  assert.equal(await inDoubt(), false);
  // Shopping can say it any number of times.
  await ui.go("Shop");
  await act(async () => ui.mode("shop").onVisit("amazon"));
  await act(async () => ui.mode("shop").onVisit("amazon"));
  assert.equal(await inDoubt(), true);
});

const amazon = [
  {
    ...milk[0],
    productUrl: "https://www.amazon.in/dp/B0ABCDEFGH",
    productId: "B0ABCDEFGH",
    priceInr: "27",
  },
];
const LEFT_OUT = /Not in these results, as its location may have changed/;
const STILL_TO_COME =
  "Amazon Now: Searching…. Location not confirmed. Check Amazon Now’s place";
/** The same for a store that showed another place: its own page is where that is changed. */
const STILL_AWAY =
  "Amazon Now: Searching…. Location not confirmed. Check in Amazon Now";

/** Amazon was opened in Shop once, and its place read since. Then a search that Blinkit has answered. */
async function afterAmazon(t, stores = ["blinkit", "amazon-now"]) {
  const ui = await open(t, { stores });
  const reading = () =>
    ui.webs().filter((w) => w.injectedJavaScript?.includes("location-ready"));
  const answer = async (...results) => {
    const [page] = reading();
    assert.ok(page, "its place is not being read");
    const script = await ui.load(page);
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    for (const result of results)
      await ui.send(page, `thriftto-location:${token}:${result}`);
  };
  const more = {
    reading,
    proven: () => answer("synced"),
    unproven: () => answer("unverified"),
    elsewhere: async () => {
      const text = "Delivering to New Delhi 110005";
      const place = JSON.stringify({ text, label: "", parts: [text] });
      await answer(`place:${place}`, "unknown");
      await ui.tick(1000);
    },
    visit: () => act(async () => ui.mode("shop").onVisit("amazon")),
    searching: () =>
      ui
        .webs()
        .filter((w) => w.source.uri.includes("amazon"))
        .filter((w) => !reading().includes(w)),
    /** Loads of Amazon since the last call. */
    asked: () =>
      ui.loads.splice(0).filter((uri) => uri.includes("amazon")).length,
    chip: () => ui.labels().find((l) => /^Amazon Now/.test(l)),
  };
  await ui.go("Shop");
  await more.visit();
  await ui.go("Grocery");
  await more.proven();
  await ui.search();
  if (stores.includes("blinkit")) await ui.capture("blinkit", milk);
  for (const store of ["zepto", "bigbasket"])
    if (stores.includes(store)) await ui.capture(store, []);
  ui.loads.length = 0;
  return { ...ui, ...more };
}

test("a search runs on through Rides after Amazon was opened in Shop", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Rides");
  await ui.capture("amazon", amazon);
  await ui.go("Grocery");
  assert.match(ui.text(), /₹27/);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  for (let i = 0; i < 5; i++) {
    await ui.go("Rides");
    await ui.go("Grocery");
  }
  assert.equal(ui.asked(), 0);
});

test("Amazon Now's slow page stays open behind Rides", async (t) => {
  const ui = await afterAmazon(t);
  const [page] = ui.searching();
  await ui.load(page);
  await ui.send(page, "thriftto-alive");
  await ui.tick(31_000);
  assert.equal(ui.chip(), "Amazon Now: Loading prices");
  await ui.go("Rides");
  await ui.go("Grocery");
  assert.equal(ui.chip(), "Amazon Now: Loading prices");
  assert.equal(ui.searching().length, 1);
});

test("a trip to Shop ends Amazon Now's search, and one more follows once its place is read", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  // Its page was loaded before the place may change, so it says nothing any more.
  assert.equal(ui.searching().length, 0);
  await ui.visit();
  await ui.visit();
  await ui.tick(60_000);
  assert.equal(ui.asked(), 0);
  await ui.go("Grocery");
  assert.equal(ui.reading().length, 1);
  assert.equal(ui.searching().length, 0);
  assert.equal(ui.chip(), STILL_TO_COME);
  await ui.proven();
  assert.equal(ui.searching().length, 1);
  await ui.capture("amazon", amazon);
  assert.match(ui.text(), /₹27/);
  ui.label("Blinkit: 1 found");
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  await ui.tick(60_000);
  // Its place and one search.
  assert.equal(ui.asked(), 2);
  // A complete answer from a confirmed place outlasts the next trip: only the place is read.
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.proven();
  await ui.tick(60_000);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  assert.equal(ui.asked(), 1);
});

test("Amazon Now is said to be missing when its place isn't confirmed after a trip to Shop", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.unproven();
  await ui.tick(60_000);
  assert.match(ui.chip(), LEFT_OUT);
  assert.doesNotMatch(ui.text(), /₹27/);
  assert.equal(ui.searching().length, 0);
  assert.equal(ui.asked(), 1);
  // The user's own search asks it again.
  await ui.press("Compare prices");
  assert.equal(ui.searching().length, 1);
});

test("Amazon Now's slow page ends with a trip to Shop and is searched once more", async (t) => {
  const ui = await afterAmazon(t);
  const [page] = ui.searching();
  await ui.load(page);
  await ui.send(page, "thriftto-alive");
  await ui.tick(31_000);
  await ui.go("Shop");
  assert.equal(ui.searching().length, 0);
  await ui.go("Grocery");
  await ui.proven();
  await ui.capture("amazon", amazon);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  assert.equal(ui.asked(), 2);
});

test("a second trip before the repeated search has answered costs one more, not two", async (t) => {
  const ui = await afterAmazon(t);
  for (let trip = 0; trip < 2; trip++) {
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.proven();
    assert.equal(ui.searching().length, 1);
    assert.equal(ui.asked(), 2);
  }
  await ui.capture("amazon", amazon);
  await ui.tick(60_000);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  assert.equal(ui.asked(), 0);
});

test("quick tab changes cost no more than one reading and one search for each trip to Shop", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  // Rides and back, again and again, while the place is being read: that reading goes on.
  for (const name of ["Grocery", "Rides", "Grocery", "Rides", "Grocery"])
    await ui.go(name);
  assert.equal(ui.reading().length, 1);
  assert.equal(ui.asked(), 1);
  // To Shop again before the reading has ended: a second trip.
  await ui.go("Shop");
  assert.equal(ui.reading().length, 0);
  await ui.go("Rides");
  await ui.go("Grocery");
  await ui.proven();
  for (const name of ["Rides", "Grocery"]) await ui.go(name);
  assert.equal(ui.searching().length, 1);
  await ui.capture("amazon", amazon);
  await ui.tick(60_000);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  assert.equal(ui.asked(), 2);
});

test("new words while the place is read after Shop cost one search, for the last of them", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  await ui.go("Grocery");
  for (const word of ["bread", "eggs"]) {
    await ui.search(word);
    assert.equal(ui.chip(), STILL_TO_COME);
    assert.equal(ui.searching().length, 0);
    // The same page goes on, and with it no more than two are open.
    assert.equal(ui.reading().length, 1);
    assert.equal(ui.webs().length, 2);
  }
  await ui.proven();
  assert.equal(ui.searching().length, 1);
  assert.equal(ui.webs().length, 2);
  await ui.capture("amazon", [
    { ...amazon[0], label: "Eggs", variant: "Eggs", pack: "6 pcs" },
  ]);
  await ui.capture("blinkit", []);
  await ui.tick(60_000);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
  assert.equal(ui.asked(), 2);
});

test("a new word while the place is read isn't asked at Amazon Now if that place isn't confirmed", async (t) => {
  for (const end of ["unproven", "silent"]) {
    const ui = await afterAmazon(t);
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.search("bread");
    if (end === "unproven") await ui.unproven();
    await ui.capture("blinkit", []);
    await ui.tick(200_000);
    await ui.tick(200_000);
    assert.match(ui.chip(), LEFT_OUT);
    assert.equal(ui.reading().length, 0);
    assert.equal(ui.asked(), 1, end);
    await ui.quit();
    t.mock.timers.reset();
  }
});

test("long after a trip to Shop a doubt of another kind keeps its own rule", async (t) => {
  const ui = await afterAmazon(t);
  await ui.capture("amazon", amazon);
  // Its own page puts the place in doubt, and is closed again without an answer.
  await ui.press(/^Connect your stores/);
  await ui.press(/^Amazon Now, /);
  await ui.press("Close Amazon Now");
  await ui.press("Close store list");
  assert.equal(ui.reading().length, 1);
  await ui.search("bread");
  // Asked at once, and its price is marked.
  assert.equal(ui.searching().length, 1);
  const bread = { ...amazon[0], label: "Bread", variant: "Bread" };
  await ui.capture("amazon", [bread]);
  assert.match(ui.chip(), /1 found. Location not confirmed/);
  // Read in doubt, so a trip to Shop takes it off the results and it is asked once more.
  await ui.go("Shop");
  assert.equal(ui.chip(), STILL_TO_COME);
  assert.doesNotMatch(ui.text(), /₹27/);
  await ui.go("Grocery");
  await ui.proven();
  await ui.capture("amazon", [bread]);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
});

test("three stores and a reading never have more than two pages at work", async (t) => {
  const ui = await afterAmazon(t, [
    "blinkit",
    "zepto",
    "bigbasket",
    "amazon-now",
  ]);
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.search("bread");
  const seen = [];
  const step = async (what) => {
    assert.ok(ui.webs().length <= 2, `${ui.webs().length} after ${what}`);
    seen.push(what);
  };
  await step("search");
  await ui.proven();
  await step("place");
  for (const store of ["blinkit", "zepto", "bigbasket"]) {
    await ui.capture(store, []);
    await step(store);
  }
  await ui.capture("amazon", []);
  assert.equal(seen.length, 5);
  assert.equal(ui.asked(), 2);
});

test("back at Grocery's home nothing is searched once Amazon Now's place is read", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  await ui.go("Grocery");
  assert.ok(await ui.back());
  assert.ok(!ui.labels().includes("Loading prices"));
  await ui.proven();
  await ui.tick(1000);
  assert.ok(!ui.labels().includes("Loading prices"));
  // A search without words opens no page, but holds up every other store until its time is over.
  assert.equal(ui.mode("shop").groceriesBusy, false);
  // The place alone. The next words ask it again.
  assert.equal(ui.asked(), 1);
  await ui.search("bread");
  assert.equal(ui.searching().length, 1);
});

test("a trip to Shop from Grocery's home leaves nothing loading there", async (t) => {
  const ui = await afterAmazon(t);
  await ui.capture("amazon", amazon);
  await ui.press(/^Connect your stores/);
  await ui.press(/^Amazon Now, /);
  await ui.press("Close Amazon Now");
  await ui.press("Close store list");
  await ui.search();
  await ui.capture("amazon", amazon);
  await ui.capture("blinkit", milk);
  // Read in doubt, so the trip takes it off the results, which are no longer on screen.
  assert.match(ui.chip(), /1 found. Location not confirmed/);
  assert.ok(await ui.back());
  await ui.go("Shop");
  await ui.go("Grocery");
  assert.ok(!ui.labels().includes("Loading prices"));
  await ui.proven();
  await ui.tick(1000);
  assert.ok(!ui.labels().includes("Loading prices"));
  assert.equal(ui.searching().length, 0);
});

test("a trip to Shop keeps the sign-in Amazon Now asked for, while its next search waits", async (t) => {
  const ui = await afterAmazon(t, ["blinkit", "zepto", "amazon-now"]);
  await ui.capture("amazon", [], "login");
  await ui.search("bread");
  // The two other stores have both places.
  assert.equal(ui.searching().length, 0);
  await ui.go("Shop");
  await ui.go("Grocery");
  assert.match(ui.chip(), /Sign in on the store/);
  for (const store of ["blinkit", "zepto"]) await ui.capture(store, []);
  await ui.tick(60_000);
  assert.match(ui.chip(), /Sign in on the store/);
  // The user's next search asks it.
  await ui.search("eggs");
  for (const store of ["blinkit", "zepto"]) await ui.capture(store, []);
  assert.equal(ui.searching().length, 1);
});

/** What Amazon Now's page may ask for instead of an answer, and the words that then stay on screen. */
const STOPS = {
  login: /Sign in on the store/,
  captcha: /The store wants you to complete a check/,
  blocked: /The store blocked this search/,
  location: /Set your delivery address on Amazon Now/,
};
for (const [stop, words] of Object.entries(STOPS))
  for (const others of [["blinkit"], []])
    test(`two trips to Shop after two sign-in stops, then "${stop}", ${others.length ? "beside Blinkit" : "alone"}: the row keeps its words`, async (t) => {
      const ui = await afterAmazon(t, [...others, "amazon-now"]);
      const trip = async () => {
        await ui.go("Shop");
        await ui.go("Grocery");
      };
      const says = (expected) => {
        assert.match(ui.text(), expected);
        assert.doesNotMatch(ui.text(), LEFT_OUT);
        // A store that is no longer connected has another label there.
        assert.doesNotMatch(ui.chip() ?? "", /Connected|Searching/);
      };
      await ui.capture("amazon", [], "login");
      await trip();
      says(STOPS.login);
      for (const [query, page] of [
        ["bread", "login"],
        ["eggs", stop],
      ]) {
        await ui.search(query);
        for (const store of others) await ui.capture(store, []);
        await ui.capture("amazon", [], page);
        ui.asked();
        const expected = page === stop ? words : STOPS.login;
        says(expected);
        for (let i = 0; i < 2; i++) {
          await trip();
          says(expected);
        }
        await ui.tick(60_000);
        says(expected);
        assert.equal(ui.asked(), 0);
      }
    });

test("a second trip to Shop costs one reading and one search, whatever Amazon Now said in doubt", async (t) => {
  const answers = {
    found: (ui) => ui.capture("amazon", amazon),
    nothing: (ui) => ui.capture("amazon", []),
    unreadable: (ui) => ui.capture("amazon", [], "unreadable"),
    "no answer yet": () => {},
    "left out": undefined,
  };
  for (const [name, answer] of Object.entries(answers)) {
    const ui = await afterAmazon(t);
    await ui.capture("amazon", [], "login");
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.search("milk");
    await ui.capture("blinkit", milk);
    if (answer) await answer(ui);
    else {
      await ui.go("Shop");
      await ui.go("Grocery");
    }
    await ui.go("Shop");
    await ui.go("Grocery");
    assert.equal(ui.chip(), STILL_TO_COME, name);
    assert.equal(ui.searching().length, 0, name);
    ui.asked();
    await ui.proven();
    assert.equal(ui.searching().length, 1, name);
    await ui.capture("amazon", amazon);
    await ui.tick(60_000);
    assert.equal(ui.chip(), "Amazon Now: 1 found", name);
    assert.equal(ui.asked(), 1, name);
    await ui.quit();
    t.mock.timers.reset();
  }
});

for (const [name, between] of Object.entries({
  "its answer from before": () => {},
  "an answer from there": async (ui) => {
    await ui.search("milk");
    await ui.capture("blinkit", milk);
    await ui.capture("amazon", amazon);
  },
  "a search still running there": async (ui) => {
    await ui.search("milk");
    await ui.capture("blinkit", milk);
  },
}))
  test(`Amazon Now is searched once more when a trip to Shop brings it back from another place, with ${name}`, async (t) => {
    const ui = await afterAmazon(t);
    await ui.capture("amazon", amazon);
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.elsewhere();
    assert.match(ui.chip(), /another place/);
    await between(ui);
    await ui.go("Shop");
    assert.equal(ui.searching().length, 0);
    await ui.go("Grocery");
    assert.equal(ui.reading().length, 1);
    assert.equal(ui.chip(), STILL_AWAY);
    ui.asked();
    await ui.proven();
    assert.equal(ui.searching().length, 1);
    await ui.capture("amazon", amazon);
    await ui.tick(60_000);
    assert.equal(ui.chip(), "Amazon Now: 1 found");
    assert.equal(ui.asked(), 1);
    // Still another place: the row says that again, and nothing is searched.
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.elsewhere();
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.elsewhere();
    assert.match(ui.chip(), /another place/);
    assert.equal(ui.searching().length, 0);
    // At Grocery's home there is nothing to search for.
    assert.ok(await ui.back());
    await ui.go("Shop");
    await ui.go("Grocery");
    assert.ok(!ui.labels().includes("Loading prices"));
    await ui.proven();
    await ui.tick(1000);
    assert.ok(!ui.labels().includes("Loading prices"));
    assert.equal(ui.searching().length, 0);
  });

test("Amazon Now as the only store is searched once more when a trip to Shop brings it back from another place", async (t) => {
  const ui = await afterAmazon(t, ["amazon-now"]);
  await ui.capture("amazon", amazon);
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.elsewhere();
  await ui.go("Shop");
  await ui.go("Grocery");
  assert.equal(ui.chip(), STILL_AWAY);
  await ui.proven();
  await ui.capture("amazon", amazon);
  assert.equal(ui.chip(), "Amazon Now: 1 found");
});

test("Amazon Now is searched once more when a pasted list got past its sign-in stop", async (t) => {
  const ui = await afterAmazon(t);
  await ui.capture("amazon", [], "login");
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.search("bread");
  await ui.capture("blinkit", []);
  await ui.capture("amazon", [], "login");
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "500 ml milk");
  await ui.press("Preview list");
  await ui.press(/^Search stores for/);
  await ui.capture("blinkit", []);
  await ui.capture("amazon", []);
  await ui.press("Close shopping list");
  assert.equal(ui.chip(), STILL_TO_COME);
  await ui.proven();
  assert.equal(ui.searching().length, 1);
});

test("no way out of a search leaves Amazon Now loading or searched for it", async (t) => {
  const stores = async (ui, ...presses) => {
    await ui.press(/^Connect your stores/);
    for (const name of presses) await ui.press(name);
    const { buttons } = ui.alerts.at(-1);
    await act(async () =>
      buttons.find((b) => b.text === "Disconnect").onPress(),
    );
    await ui.press("Close store list");
  };
  const ways = {
    home: (ui) => ui.back(),
    "Amazon Now disconnected": (ui) => stores(ui, "Disconnect Amazon Now"),
    "another store disconnected": (ui) => stores(ui, "Disconnect Blinkit"),
    "new area": async (ui) => {
      await ui.press(/^Delivery PIN/);
      await ui.send(ui.webs().at(-1), JSON.stringify({ lat: 13, lng: 78 }));
      await ui.tick(401);
      await ui.press("Confirm location");
      await ui.press("Close store list");
    },
    "words typed": (ui) => ui.change("Search groceries", "bre"),
    "words cleared": (ui) => ui.change("Search groceries", ""),
  };
  // Its place is still being read, or its one more search runs.
  for (const [name, leave] of Object.entries(ways))
    for (const searching of [false, true]) {
      const ui = await afterAmazon(t);
      await ui.go("Shop");
      await ui.go("Grocery");
      if (searching) await ui.proven();
      assert.equal(ui.searching().length, Number(searching));
      await leave(ui);
      const quiet = () => {
        const what = `${name}, ${searching ? "searching" : "reading"}`;
        assert.ok(!ui.labels().includes("Loading prices"), what);
        assert.equal(ui.searching().length, 0, what);
        assert.equal(ui.mode("shop").groceriesBusy, false, what);
      };
      quiet();
      if (ui.reading().length) await ui.proven();
      await ui.tick(1000);
      quiet();
      // Another trip starts nothing either.
      await ui.go("Shop");
      await ui.go("Grocery");
      quiet();
      if (ui.reading().length) await ui.proven();
      await ui.tick(1000);
      quiet();
      await ui.quit();
      t.mock.timers.reset();
    }
});

test("a search after Amazon Now's sign-in stop never has its place read beside it", async (t) => {
  const ui = await afterAmazon(t);
  await ui.capture("amazon", [], "login");
  assert.match(ui.chip(), /Sign in on the store/);
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.search("bread");
  // Leaves room for a second page.
  await ui.capture("blinkit", []);
  assert.equal(ui.searching().length, 1);
  assert.equal(ui.reading().length, 0);
  // Its place is read after the search.
  await ui.capture("amazon", []);
  assert.equal(ui.searching().length, 0);
  assert.equal(ui.reading().length, 1);
});

test("Amazon Now's row names another place that its page showed after a trip to Shop", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.elsewhere();
  assert.match(ui.chip(), /another place/);
  assert.equal(ui.searching().length, 0);
});

test("Amazon opened by Shop while Grocery is in front has its place read at once", async (t) => {
  const ui = await open(t, { stores: ["blinkit", "amazon-now"] });
  await act(async () => ui.mode("shop").onVisit("amazon"));
  assert.equal(
    ui.webs().filter((w) => w.source.uri.includes("amazon")).length,
    1,
  );
});

test("after a start, the look at Amazon Now that a trip to Shop began is not cut off when the next search ends", async (t) => {
  const stores = ["blinkit", "zepto", "amazon-now"];
  const ui = await open(t, { stores, restarted: true });
  const look = () =>
    ui
      .webs()
      .filter((w) => w.injectedJavaScript?.includes("location-ready"))
      .find((w) => w.source.uri.includes("amazon"));
  await ui.search();
  await ui.capture("blinkit", milk);
  await ui.capture("zepto", [], "error");
  await ui.capture("amazon", amazon);
  const script = await ui.load(look());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(look(), `thriftto-location:${token}:synced`);
  assert.equal(look(), undefined);
  // The other two places are still to be read.
  await ui.go("Shop");
  await act(async () => ui.mode("shop").onVisit("amazon"));
  await ui.go("Grocery");
  await ui.search("bread");
  ui.loads.length = 0;
  assert.ok(look(), "not read beside the search");
  await ui.capture("blinkit", milk);
  await ui.capture("zepto");
  assert.ok(look(), "cut off");
  assert.ok(!ui.loads.some((uri) => uri.includes("amazon")), "loaded again");
});

test("after a start, coming back from Shop once the search has ended cuts no other store's look off", async (t) => {
  const stores = ["blinkit", "zepto", "amazon-now"];
  const ui = await open(t, { stores, restarted: true });
  await ui.search();
  await ui.go("Shop");
  await act(async () => ui.mode("shop").onVisit("amazon"));
  await ui.capture("blinkit", milk);
  await ui.capture("zepto");
  const looks = () =>
    ui
      .webs()
      .filter((w) => w.injectedJavaScript?.includes("location-ready"))
      .map((w) => new URL(w.source.uri).hostname);
  const running = looks();
  assert.equal(running.length, 2);
  await ui.go("Grocery");
  assert.deepEqual(looks(), running);
  await ui.tick(600_000);
  // One search and one look each.
  for (const host of running)
    assert.equal(ui.loads.filter((uri) => uri.includes(host)).length, 2, host);
});

test("a trip to Shop that puts nothing in doubt leaves the user's own look its second try", async (t) => {
  const ui = await afterAmazon(t);
  await ui.go("Shop");
  await ui.go("Grocery");
  await ui.unproven();
  await ui.go("Shop");
  await ui.go("Grocery");
  assert.equal(ui.reading().length, 0);
  ui.asked();
  await ui.press(/^Connect your stores/);
  await ui.press("Check Amazon Now’s place");
  assert.equal(ui.asked(), 1);
  // Its page stays silent.
  await ui.tick(200_000);
  assert.equal(ui.asked(), 1);
});

for (const end of ["ends", "is closed"])
  test(`Amazon Now is searched once more only after a pasted list's search ${end}`, async (t) => {
    const ui = await afterAmazon(t);
    // Blinkit's place is read again too, and Amazon Now's search waits for that.
    await ui.go("Shop");
    await ui.go("Grocery");
    await ui.press(/^Connect your stores/);
    await ui.press("Check sign-in on Blinkit");
    await ui.press("Close Blinkit");
    await ui.press("Close store list");
    const amazonNow = ui
      .reading()
      .find((page) => page.source.uri.includes("amazon"));
    const script = await ui.load(amazonNow);
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(amazonNow, `thriftto-location:${token}:synced`);
    assert.equal(ui.chip(), "Amazon Now: Searching…");
    assert.equal(ui.reading().length, 1);
    assert.equal(ui.searching().length, 0);
    // The list ends that reading.
    await ui.press("Ask thriftto or paste a list");
    await ui.change("Shopping list", "500 ml milk");
    await ui.press("Preview list");
    await ui.press(/^Search stores for/);
    assert.equal(ui.reading().length, 0);
    assert.equal(ui.searching().length, 1);
    if (end === "ends") {
      await ui.capture("blinkit", []);
      await ui.capture("amazon", []);
    }
    await ui.press("Close shopping list");
    // First Blinkit's place, then the search that waited.
    assert.equal(ui.reading().length, 1);
    assert.equal(ui.searching().length, 0);
    ui.asked();
    const blinkit = await ui.load(ui.reading()[0]);
    const blinkits = JSON.parse(/const target=(.*?);/.exec(blinkit)[1]);
    await ui.send(
      ui.reading()[0],
      `thriftto-location:${blinkits.token}:synced`,
    );
    assert.equal(ui.searching().length, 1);
    await ui.capture("amazon", amazon);
    await ui.tick(60_000);
    assert.equal(ui.chip(), "Amazon Now: 1 found");
    assert.equal(ui.asked(), 1);
  });

test("ending Amazon Now's page leaves the other stores' search alone", async (t) => {
  const ui = await afterAmazon(t);
  await ui.search("bread");
  const blinkit = () =>
    ui.webs().filter((w) => w.source.uri.includes("blinkit"));
  assert.equal(blinkit().length, 1);
  ui.loads.length = 0;
  await ui.go("Shop");
  assert.equal(ui.searching().length, 0);
  assert.equal(blinkit().length, 1);
  assert.equal(ui.mode("shop").groceriesBusy, true);
  await ui.capture("blinkit", [
    { ...milk[0], label: "Bread", variant: "Bread" },
  ]);
  await ui.go("Grocery");
  ui.label("Blinkit: 1 found");
  assert.match(ui.text(), /₹29/);
  assert.equal(ui.loads.filter((uri) => uri.includes("blinkit")).length, 0);
});

test("a search that starts behind Shop leaves its keyboard open", async (t) => {
  let closed = 0;
  const ui = await open(t, {
    first: true,
    tabs: {
      Keyboard: {
        addListener: () => ({ remove() {} }),
        dismiss: () => closed++,
      },
    },
  });
  await ui.send(ui.webs()[0], JSON.stringify({ lat: 12, lng: 77 }));
  await ui.tick(401);
  await ui.press("Confirm location");
  await ui.press("Close store list");
  await ui.search();
  const page = () => ui.webs().find((w) => w.source.uri.includes("blinkit"));
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.go("Shop");
  closed = 0;
  await ui.send(page(), `thriftto-location:${token}:session:signed-in`);
  await ui.send(page(), `thriftto-location:${token}:synced`);
  await ui.capture("blinkit", milk);
  await ui.tick(1000);
  ui.label("Blinkit: Searching…");
  assert.equal(closed, 0);
});

test("a tab that goes behind gives up its text field, before the next tab can take one", async (t) => {
  const log = [];
  const ui = await open(t, {
    tabs: {
      Keyboard: {
        addListener: () => ({ remove() {} }),
        dismiss: () => log.push("closed"),
      },
      // The first thing the made-up tabs do when they come in front with a page open.
      BackHandler: {
        addEventListener: () => {
          log.push("in front");
          return { remove() {} };
        },
      },
    },
  });
  await ui.go("Shop");
  await act(async () => ui.mode("shop").openPage(true));
  await ui.go("Rides");
  await act(async () => ui.mode("rides").openPage(true));
  for (const name of ["Shop", "Rides"]) {
    log.length = 0;
    await ui.go(name);
    assert.deepEqual(log, ["closed", "in front"]);
    // Its own tab tapped again, and whatever goes on behind it.
    await ui.go(name);
    await ui.tick(60_000);
    assert.equal(log.length, 2);
  }
  log.length = 0;
  await ui.go("Grocery");
  assert.equal(log.filter((what) => what === "closed").length, 1);
  assert.equal(log[0], "closed");
});

test("on Android a hidden tab refuses the keyboard's focus, and its pages stay", async (t) => {
  platform.OS = "android";
  t.after(() => {
    platform.OS = "ios";
  });
  const ui = await open(t, { WebView: Page });
  await ui.search();
  const pages = mounted;
  const behind = () => {
    const tabs = ui.hosts().filter((n) => n.type === "TabFocus");
    // Everything of a tab lies in its own one.
    assert.equal(tabs[0].findAllByType("Web").length, ui.webs().length);
    assert.equal(tabs[1].findAllByProps({ testID: "shop" }).length > 0, true);
    assert.equal(tabs[2].findAllByProps({ testID: "rides" }).length > 0, true);
    return tabs.map((n) => n.props.behind);
  };
  assert.deepEqual(behind(), [false, true, true]);
  await ui.go("Shop");
  assert.deepEqual(behind(), [true, false, true]);
  await ui.go("Rides");
  assert.deepEqual(behind(), [true, true, false]);
  await ui.go("Grocery");
  assert.deepEqual(behind(), [false, true, true]);
  assert.equal(mounted, pages);
});

test("an iPhone gets no view of ours around a tab", async (t) => {
  const ui = await open(t);
  assert.ok(!ui.hosts().some((n) => n.type === "TabFocus"));
});

test("the bar grows with the text, up to twice the size", async (t) => {
  let fontScale;
  const ui = await open(t, {
    tabs: {
      useWindowDimensions: () => ({ width: 320, height: 640, fontScale }),
    },
  });
  const bar = async (scale) => {
    fontScale = scale;
    await ui.go("Shop");
    await ui.go("Grocery");
    await act(async () => ui.mode("shop").onVisit("amazon"));
    const list = ui.hosts().find((n) => n.props.role === "tablist");
    const label = style(list.findAllByType("Text")[0]);
    const { height, paddingBottom } = style(list.parent);
    return { room: height - paddingBottom, ...label };
  };
  const small = await bar(1);
  const large = await bar(2);
  const largest = await bar(3.1);
  assert.equal(large.fontSize, 2 * small.fontSize);
  // Padding 5 above and below, and an icon of 28.
  for (const { room, lineHeight } of [small, large])
    assert.ok(room >= 10 + 28 + lineHeight, `${room} for ${lineHeight}`);
  assert.deepEqual(largest, large);
});
