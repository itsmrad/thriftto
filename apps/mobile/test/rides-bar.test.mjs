import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { launch } from "./journey.mjs";

const ORIGIN = "http://127.0.0.1:9456";
const PLACES = { Lime: 12.97, Fern: 12.93 };
/** The made-up place search. */
const answer = (url) => {
  if (!url.startsWith(ORIGIN)) return;
  const words = new URL(url).searchParams.get("q") ?? "";
  return {
    features: Object.entries(PLACES)
      .filter(([name]) => words.startsWith(name))
      .map(([name, latitude]) => ({
        geometry: { type: "Point", coordinates: [77.6, latitude] },
        properties: {
          countrycode: "IN",
          name,
          city: "Bengaluru",
          state: "Karnataka",
        },
      })),
  };
};

test("the real Rides in the real bar keeps its fares through a change of tabs, and drops old ones", async (t) => {
  const ui = await launch(t, false, ["blinkit"], undefined, undefined, {
    tabs: {},
    modes: "./rides-bar-modes.ts",
    define: {
      __DEV__: "true",
      "process.env.EXPO_PUBLIC_RIDES_MADE_UP": JSON.stringify(ORIGIN),
    },
    answer,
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
  assert.deepEqual(tabs(), ["Grocery", "Rides"]);
  await go("Rides");
  for (const [field, name] of [
    ["Pickup", "Lime"],
    ["Drop", "Fern"],
  ]) {
    await ui.change(`${field} place`, name);
    await ui.tick(400);
    await ui.press(new RegExp(`^Choose ${name}`));
  }
  await ui.press("Compare fares");
  const windows = () =>
    ui.hosts().filter((n) => n.type === "Modal" && n.props.onShow);
  await act(async () => windows()[0].props.onShow());
  const pages = () => ui.webs().filter((w) => w.source.uri?.startsWith(ORIGIN));
  assert.equal(pages().length, 3);
  const places = {
    pickup: "Lime, Bengaluru, Karnataka, India",
    drop: "Fern, Bengaluru, Karnataka, India",
  };
  for (const [i, page] of pages().entries())
    await ui.send(
      page,
      JSON.stringify({
        type: "thriftto-page",
        answer: {
          state: "ok",
          data: {
            ...places,
            fares: [
              {
                id: "bike",
                vehicle: "Bike",
                waitMin: null,
                fare: { from: 6000 + i * 2000, to: 6000 + i * 2000 },
              },
            ],
          },
        },
      }),
    );
  const loaded = () =>
    ui.loads.filter((url) => url.startsWith(`${ORIGIN}/c/`)).length;
  const rows = () => ui.labels().filter((label) => label.includes("Read "));
  assert.equal(rows().length, 3);
  assert.match(rows()[0], /Lowest shown/);
  assert.equal(loaded(), 3);

  await go("Grocery");
  await ui.tick(29 * 60_000);
  await go("Rides");
  assert.equal(rows().length, 3);
  await go("Grocery");
  await ui.tick(2 * 60_000);
  await go("Rides");
  assert.equal(rows().length, 0);
  assert.doesNotMatch(ui.text(), /Lowest/);
  // Both places stay, and only the user's own tap asks again.
  assert.match(ui.text(), /Lime.*Fern/);
  ui.label("Compare fares");
  assert.equal(loaded(), 3);
  assert.equal(windows().length, 0);
});
