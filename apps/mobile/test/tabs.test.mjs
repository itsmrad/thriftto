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
  const ui = await launch(t, first, stores, undefined, undefined, {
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
test("with both switches off there is no tab and no bar, and nothing of rides runs", async (t) => {
  const ui = await launch(t);
  await ui.tick(60_000);
  assert.ok(!ui.hosts().some((n) => n.props.role === "tablist"));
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
