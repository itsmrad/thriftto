import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { launch, platform } from "./journey.mjs";

const milk = {
  productUrl: "https://blinkit.com/prn/milk/prid/101",
  productId: "101",
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
const TITLE = "Ride compare is coming soon";
const LINE =
  "You'll compare Uber, Ola and Rapido here and book on their own pages.";

/** The app as shipped: the real modes and switches, in the real bar. */
async function shipped(t) {
  const ui = await launch(t, false, undefined, undefined, undefined, {
    tabs: {},
    modes: "../shell/modes.ts",
  });
  const tabs = () =>
    ui
      .hosts()
      .map((n) => n.props.accessibilityLargeContentTitle)
      .filter(Boolean);
  const go = (name) =>
    act(async () =>
      ui
        .hosts()
        .find((n) => n.props.accessibilityLargeContentTitle === name)
        .props.onPress({}),
    );
  /** The tab a user sees. */
  const front = () => {
    const scenes = ui
      .hosts()
      .filter((n) => n.props.collapsable === false)
      .filter((n) => n.props["aria-hidden"] !== undefined);
    return tabs()[scenes.findIndex((n) => !n.props["aria-hidden"])];
  };
  return { ...ui, tabs, go, front };
}

test("the shipped app has a Rides tab that only says ride compare is coming", async (t) => {
  const ui = await shipped(t);
  assert.deepEqual(ui.tabs(), ["Grocery", "Rides"]);
  const loads = ui.loads.length;
  await ui.go("Rides");
  assert.equal(ui.front(), "Rides");
  await ui.tick(60_000);

  const scroll = ui
    .hosts()
    .find(
      (n) =>
        n.type === "ScrollView" &&
        n.findAll((m) => m.props.children === TITLE).length,
    );
  const [icon, title, line] = scroll.children;
  const host = (node) => node.find((n) => typeof n.type === "string").props;
  assert.equal(host(icon).accessibilityElementsHidden, true);
  assert.equal(host(icon).importantForAccessibility, "no-hide-descendants");
  assert.equal(host(title).accessibilityRole, "header");
  assert.equal(host(title).children, TITLE);
  assert.equal(host(line).children, LINE);
  assert.equal(scroll.findAll((n) => n.props.onPress).length, 0);

  // The real ride screen was never drawn, and nothing of rides was read, kept or loaded.
  assert.doesNotMatch(ui.labels().join(), /pickup|drop/i);
  assert.doesNotMatch(ui.text(), /fare/i);
  assert.doesNotMatch([...ui.read, ...ui.saved.keys()].join(), /ride/i);
  assert.equal(ui.loads.length, loads);
  assert.doesNotMatch(ui.loads.join(), /rapido|uber|olacabs/i);
});

for (const os of ["ios", "android"])
  test(`${os}: Grocery goes on as it was behind the Rides tab`, async (t) => {
    platform.OS = os;
    t.after(() => {
      platform.OS = "ios";
    });
    const ui = await shipped(t);
    await ui.search();
    await ui.capture("blinkit", [milk]);
    await ui.press("Add Amul Toned Milk, 500 ml");
    await ui.press(/^Add 1 Amul/);
    ui.label("View cart, 1 items");
    // One store still to answer, and a store's own page open. Its window covers the bar on a phone.
    await ui.press(/^Connect your stores/);
    await ui.press("Check sign-in on Blinkit");
    const pages = () => ui.webs().map((w) => w.source.uri);
    const open = pages();
    assert.ok(open.includes("https://blinkit.com/account"), open.join());
    const loads = ui.loads.length;
    await ui.go("Rides");
    await ui.tick(1000);
    assert.deepEqual(pages(), open);
    if (os === "android") assert.ok(await ui.back());
    else await ui.go("Grocery");
    assert.equal(ui.front(), "Grocery");
    assert.deepEqual(pages(), open);
    assert.equal(ui.loads.length, loads);
    ui.label("Close Blinkit");
    assert.equal(
      ui.label("Search groceries").value,
      "milk",
      "the search is kept",
    );
    assert.ok(ui.hasPriceTile());
    ui.label("View cart, 1 items");
  });
