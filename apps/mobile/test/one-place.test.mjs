import assert from "node:assert/strict";
import test from "node:test";
import { STORES } from "../capture.ts";
import { launch, withInstamart } from "./journey.mjs";
import {
  answer,
  area,
  box,
  openStores,
  ours,
  pages,
  storePage,
  turnOf,
  webOf,
} from "./store-pages.mjs";

/** The user typed the place, so the phone has no point for it and looks one up. */
const { point: _, ...typed } = area;
const lookups = {
  fails: async () => {
    throw new Error("offline");
  },
  "never answers": () => new Promise(() => {}),
  "finds nothing": async () => ({
    ok: true,
    status: 200,
    json: async () => ({ features: [] }),
  }),
};
async function withoutPoint(t, provider, lookup, opts) {
  t.mock.method(globalThis, "fetch", lookup);
  const ui = await launch(t, false, [provider], undefined, {
    area: typed,
  });
  await openStores(ui);
  await ui.press("Sync location to all stores");
  // The lookup gets six seconds, and no more.
  for (let i = 0; i < 20 && !webOf(ui, provider); i++) await ui.tick(6_001);
  await turnOf(ui, provider);
  const script = await ui.load(webOf(ui, provider));
  assert.equal(
    JSON.parse(/const target=(.*?);/.exec(script)[1]).hasPoint,
    undefined,
  );
  // BigBasket's card is confirmed for a guest only.
  const extra =
    provider === "bigbasket"
      ? `<button data-testid="loginButton" ${box(300, 60, 80, 40)}>Login/ Sign Up</button>`
      : "";
  const page = storePage(provider, { extra, ...opts });
  const said = await answer(ui, provider, page);
  return { ui, page, state: said.at(-1).split(":").at(-1) };
}
/** The map on which the store wants its own yes. */
const map = (place) =>
  `<div class="gm-style" ${box(0, 160, 390, 300)}></div><p ${box(10, 470, 370, 40)}>${place}</p><button data-confirm ${box(10, 520, 370, 50)}>Confirm Location</button>`;
/** BigBasket's header with the area and city only. */
const noPin = ({ area, rest }) => pages.bigbasket.head({ area, rest, pin: "" });

for (const [name, lookup] of Object.entries(lookups)) {
  for (const provider of ["bigbasket", "jiomart"])
    for (const [way, opts] of [
      ["at once", {}],
      ["after its map", { confirm: map(`${ours.place} ${ours.pin}`) }],
      [
        "after its map, whose button comes late",
        { confirm: map(`${ours.place} ${ours.pin}`), late: 5 },
      ],
      ...(provider === "bigbasket"
        ? [["with a header that has no PIN", { head: noPin }]]
        : []),
    ])
      test(`${provider}: takes the place ${way} when the point's lookup ${name}`, async (t) => {
        const { page, state } = await withoutPoint(t, provider, lookup, opts);
        assert.equal(state, "synced");
        assert.match(page.header(), /DLF Phase 5|122009/);
      });

  test(`instamart: asks for the place when the point's lookup ${name}, and never shares the phone's own`, async (t) => {
    withInstamart(t);
    const { ui, page, state } = await withoutPoint(t, "instamart", lookup);
    assert.equal(state, "manual");
    assert.match(page.header(), /Karol Bagh/);
    assert.ok(!page.presses.includes("picker"));
    ui.label(/^Instamart, Set location/);
  });
}

for (const provider of ["bigbasket", "jiomart"])
  for (const [name, confirm, late] of [
    // The harness never runs this many waits, so the button never comes.
    ["never shows its button", map(`${ours.place} ${ours.pin}`), 1e6],
    ["shows another place", map("Karol Bagh, New Delhi 110005"), 0],
  ])
    test(`${provider}: a map that ${name} ends with one next step`, async (t) => {
      const { ui, page, state } = await withoutPoint(
        t,
        provider,
        lookups.fails,
        { confirm, late },
      );
      assert.equal(state, "manual");
      assert.match(page.header(), /110005/);
      ui.label(new RegExp(`^${STORES[provider].name}, Set location`));
    });

test("instamart: a header with the user's place needs no point", async (t) => {
  withInstamart(t);
  const { state } = await withoutPoint(t, "instamart", lookups.fails, {
    shown: ours,
  });
  assert.equal(state, "synced");
});
