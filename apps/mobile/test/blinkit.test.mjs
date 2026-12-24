import assert from "node:assert/strict";
import test from "node:test";
import { launch, withAutomaticSteps } from "./journey.mjs";
import {
  answer,
  area,
  openStores,
  ours,
  pages,
  storePage,
  turnOf,
  webOf,
} from "./store-pages.mjs";

// The automatic steps are switched off, not gone: this is how they work with the switch on.
withAutomaticSteps();

const karolBagh = { place: "Karol Bagh, New Delhi, Delhi, India" };
const noPlace = { place: "Select Location" };
const row = (ui) =>
  ui
    .labels()
    .filter((text) => text.startsWith("Blinkit, "))
    .at(-1);
/** A finger on Blinkit's own list: its header shows the place that was picked. */
const pick = (page, place) => {
  page.document.querySelector("#outer").innerHTML = pages.blinkit.head(place);
};
/** Blinkit's place control answers to a finger only, so the setup ends at "Set location", which opens its page. */
async function setLocation(t, shown) {
  const ui = await launch(t, false, ["blinkit"], undefined, {
    area,
  });
  await openStores(ui);
  const page = storePage("blinkit", { handler: "[data-finger-only]", shown });
  await ui.press("Sync location to all stores");
  await turnOf(ui, "blinkit");
  const said = (await answer(ui, "blinkit", page)).at(-1);
  // Prices prove no place, so where none shows the setup doesn't ask for any.
  assert.match(said, shown === noPlace ? /:unknown$/ : /:manual$/);
  await ui.press(/^Blinkit, Set location/);
  const state = (await answer(ui, "blinkit", page)).at(-1).split(":").at(-1);
  assert.equal(state, shown === noPlace ? "unknown" : "manual");
  assert.match(ui.text(), /Choose DLF Phase 5, Gurugram and tap Done/);
  return { ui, page };
}
const done = async (ui, page) => {
  await ui.press("Done with Blinkit");
  const { source } = webOf(ui, "blinkit");
  const said = page.run(ui.script(source.uri), source.uri);
  for (const text of said)
    if (webOf(ui, "blinkit")) await ui.send(webOf(ui, "blinkit"), text);
  return said.at(-1).split(":").at(-1);
};
async function milk(ui) {
  await ui.capture("blinkit", [
    {
      productId: "101",
      productUrl: "https://blinkit.com/prn/milk/prid/101",
      quickService: true,
      storeId: "web",
      label: "Amul Toned Milk",
      variant: "Amul Toned Milk",
      pack: "500 ml",
      priceInr: "29",
      available: true,
    },
  ]);
}

for (const [from, shown] of [
  ["another place", karolBagh],
  ["no place yet", noPlace],
]) {
  for (const reloads of [false, true])
    test(`one pick on Blinkit's page takes it from ${from} to ours${reloads ? ", also when the page loads again" : ""}`, async (t) => {
      const { ui, page } = await setLocation(t, shown);
      pick(page, ours);
      const presses = page.presses.length;
      // After a load the app looks by itself, without "Done".
      if (reloads)
        assert.match((await answer(ui, "blinkit", page)).at(-1), /:synced$/);
      else assert.equal(await done(ui, page), "synced");
      // Now it only reads.
      assert.equal(page.presses.length, presses);
      await milk(ui);
      assert.match(row(ui), /^Blinkit, Connected/);
      assert.doesNotMatch(row(ui), /not confirmed/);
    });

  for (const [what, place] of [
    ["another place was picked", { place: "Kolkata, West Bengal, India" }],
    ["nothing was picked", shown],
  ])
    test(`"Done" on Blinkit's page, from ${from}, doesn't confirm our place when ${what}`, async (t) => {
      const { ui, page } = await setLocation(t, shown);
      pick(page, place);
      const presses = page.presses.length;
      assert.equal(
        await done(ui, page),
        place === noPlace ? "unread" : "unknown",
      );
      assert.equal(page.presses.length, presses);
      // Without a place in the header there is nothing to ask about: the page stays open.
      if (place === noPlace)
        return assert.match(ui.text(), /We can’t read Blinkit’s area/);
      await milk(ui);
      assert.match(row(ui), /^Blinkit, Connected.*Location not confirmed/);
    });
}
