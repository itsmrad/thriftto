import assert from "node:assert/strict";
import test from "node:test";
import { locationDebugScript } from "../capture.bundle.ts";
import { STORES } from "../capture.ts";
import { launch, platform, withAutomaticSteps } from "./journey.mjs";
import { answer, box, look, openStores, storePage } from "./store-pages.mjs";

/**
 * On 24 December 2026 the real Blinkit stood on DLF Phase 1 while thriftto's area was DLF Phase 3-U Block. Its header
 * showed the PIN that both share, and thriftto said "Connected". The names of the elements are the store's, the
 * words around the areas are ours.
 */
const ours = { pin: "122002", locality: "DLF Phase 3-U Block, Gurugram" };
const REST = "Gurugram, Haryana 122002, India";
const PHASE1 = `DLF Phase 1, Sector 26, ${REST}`;
const head = ({ place }) =>
  `<div class="LocationBar__Container-sc-1" id="bar" ${box(0, 0, 390, 56)}><div class="LocationBar__Title-sc-2" ${box(10, 4, 170, 20)}>Delivery in 8 minutes</div><div class="LocationBar__Subtitle-sc-3" data-line ${box(10, 28, 170, 20)}>${place}</div></div>`;
const blinkit = (place) =>
  storePage("blinkit", { handler: "[data-none]", head, shown: { place } });
const at = (place, more) => look(blinkit(place), "blinkit", more);

for (const [when, more] of [
  ["at the start", {}],
  ["at a later look", { check: true }],
  ["at the look after a restart", { check: true, waits: true }],
  ["after the user's Done", { check: true, done: true }],
  ["on a page the store moved on to", { check: true, moved: true }],
])
  test(`Blinkit on DLF Phase 1 with our PIN is not DLF Phase 3-U Block, ${when}`, () => {
    // "unknown": not confirmed, and the user is asked.
    assert.equal(at(PHASE1, { ...ours, ...more }), "unknown");
  });

test("the phone's log of that day, PIN shown and ours but not the area, ends unconfirmed", () => {
  const url = STORES.blinkit.start;
  const target = { provider: "blinkit", ...ours, url, token: "t", check: true };
  const said = blinkit(PHASE1).run(locationDebugScript, url, { target });
  const facts = said
    .filter((line) => line.includes("trace:"))
    .map((line) => JSON.parse(line.split("trace:")[1]))
    .findLast((row) => row.headerRead);
  assert.deepEqual(
    [facts.pinShown, facts.pinOurs, facts.areaPart, facts.headerMatch],
    [true, true, false, false],
  );
  assert.equal(said.at(-1), "thriftto-location:t:unknown");
});

test("without our PIN nothing may stand before our area, as before", () => {
  const place = "Flat 3, DLF Phase 1, Sector 26, Gurugram, Haryana, India";
  assert.notEqual(at(place, { ...phase1, check: true }), "synced");
});

const phase1 = { pin: "122002", locality: "DLF Phase 1, Gurugram" };
const sector = { pin: "122002", locality: "Sector 26, Gurugram" };
const block = { pin: "122002", locality: "Block B, Sector 43, Gurugram" };
for (const [area, place] of [
  [phase1, `DLF Phase 3, Sector 24, ${REST}`],
  [phase1, `DLF Phase 2, DLF Phase 1, ${REST}`],
  [phase1, `DLF Phase 1 Market, Sector 26, ${REST}`],
  [phase1, `DLF, Sector 26, ${REST}`],
  [phase1, `Sushant Lok, ${REST}`],
  [phase1, REST],
  [phase1, "122002"],
  [phase1, "DLF Phase 1, Sector 26, Noida, Uttar Pradesh 122002, India"],
  [phase1, "DLF Phase 1, Sector 26, Gurugram, Haryana 122018, India"],
  [ours, `S Block, DLF Phase 3-U Block, ${REST}`],
  [ours, `DLF Phase 3-S Block, ${REST}`],
  [ours, `DLF Phase 3, Sector 24, ${REST}`],
  [sector, `Sector 27, ${REST}`],
  [block, `Block C, Sector 43, ${REST}`],
  [block, `Block B, Sector 44, ${REST}`],
])
  test(`Blinkit's header "${place}" doesn't prove "${area.locality}"`, () => {
    assert.notEqual(at(place, { ...area, check: true }), "synced");
  });
for (const [area, place] of [
  [ours, `DLF Phase 3-U Block, ${REST}`],
  [phase1, PHASE1],
  [phase1, `Home, ${PHASE1}`],
  // Our area and our PIN need no city.
  [phase1, "DLF Phase 1, 122002"],
  [phase1, `Flat 3, Block A, ${PHASE1}`],
  [phase1, "DLF Phase 1, Sector 26, Gurugram 122002, Haryana, India"],
  [phase1, "DLF Phase 1, Sector 26, Gurugram, Haryana, 122002"],
  [phase1, "DLF Phase 1, Sector 26, Gurugram, Haryana 122002, In..."],
  // As the store wrote it on the phone, without a PIN and cut off.
  [phase1, "DLF Phase 1, Sector 26, Gurugram, Hary..."],
  [sector, `Sector 26, ${REST}`],
  [block, `Block B, Sector 43, ${REST}`],
])
  test(`Blinkit's header "${place}" proves "${area.locality}"`, () => {
    assert.equal(at(place, { ...area, check: true }), "synced");
  });

/** Blinkit's list has our area, and its header shows the place that was pressed. */
const set = (area, name, rest, shown) => {
  const page = blinkit("Karol Bagh, New Delhi, Delhi, India");
  const { document } = page;
  const choose = () => {
    document.querySelector("[data-list]").innerHTML =
      `<div data-row class="LocationSearchList__LocationListContainer-sc-1" ${box(10, 200, 370, 60)}><div class="LocationSearchList__LocationDetailContainer-sc-2"><div class="LocationSearchList__LocationLabel-sc-3" ${box(10, 200, 370, 20)}>${name}</div><div ${box(10, 220, 370, 40)}>${rest}</div></div></div>`;
    document.querySelector("[data-row]").addEventListener("click", () => {
      document.querySelector("[data-sheet]").remove();
      document.querySelector("[data-line]").textContent = shown;
    });
  };
  document.querySelector("#bar").addEventListener("click", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div data-sheet class="ReactModalPortal"><div role="dialog" aria-modal="true" ${box(0, 60, 390, 780)}><input type="text" name="select-locality" placeholder="search delivery location" ${box(10, 110, 370, 40)}><div data-list ${box(10, 160, 370, 600)}></div></div></div>`,
    );
    document.querySelector("input").addEventListener("input", choose);
  });
  return look(page, "blinkit", area);
};
const DETAIL = "Sector 26, Gurugram, Haryana, India";
test("set by us: DLF Phase 1 is proven by its own header, with and without the PIN", () => {
  for (const shown of [`DLF Phase 1, ${DETAIL}`, PHASE1])
    assert.equal(set(phase1, "DLF Phase 1", DETAIL, shown), "synced");
});
test("set by us: a header with our PIN that then names another phase proves nothing", () => {
  const rest = "Gurugram, Haryana, India";
  assert.equal(set(ours, "DLF Phase 3-U Block", rest, PHASE1), "unknown");
});

/** The store's address page shows this place, and after it its price page a milk. */
async function visit(ui, place) {
  await answer(ui, "blinkit", blinkit(place));
  await ui.tick(1000);
  await ui.capture("blinkit", [milk]);
  await ui.tick(1000);
}
const milk = {
  productUrl: "https://blinkit.com/prn/milk/prid/1",
  productId: "1",
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
const unshown = (ui) =>
  JSON.parse(ui.saved.get("thriftto.storeAccess")).unshown.includes("blinkit");
/** Each phone's app, with the store on the neighbour and then on our own area. */
const onBoth = ["ios", "android"].flatMap((os) => [
  [os, PHASE1, false],
  [os, `DLF Phase 3-U Block, ${REST}`, true],
]);
function on(t, os) {
  const { OS } = platform;
  t.after(() => Object.assign(platform, { OS }));
  platform.OS = os;
}
for (const [os, place, proven] of onBoth)
  test(`${os}: the area changes from DLF Phase 1 to DLF Phase 3-U Block: "${place}" is ${proven ? "" : "not "}confirmed`, async (t) => {
    on(t, os);
    withAutomaticSteps(t);
    const ui = await launch(t, false, ["blinkit"], undefined, { area: phase1 });
    await openStores(ui);
    ui.label(/^Blinkit, Connected/);
    await ui.press(/^Edit default delivery location/);
    await ui.press("Enter address manually");
    await ui.change("Area or locality", ours.locality);
    await ui.press("Sync to stores");
    await visit(ui, place);
    ui.label(proven ? /^Blinkit, Connected/ : /^Blinkit, .*not confirmed/);
    assert.equal(unshown(ui), !proven);
  });
for (const [os, place, proven] of onBoth)
  test(`${os}: a place kept from before, after a restart: with "${place}" its prices count ${proven ? "again" : "nowhere"}`, async (t) => {
    on(t, os);
    withAutomaticSteps(t);
    const ui = await launch(t, false, ["blinkit"], undefined, {
      area: ours,
      restarted: true,
    });
    await ui.search();
    await ui.capture("blinkit", [milk]);
    await ui.tick(1000);
    await answer(ui, "blinkit", blinkit(place));
    await ui.tick(1000);
    if (!proven) {
      // Its place is set anew once, and still isn't ours.
      assert.equal(ui.hasPriceTile(), false);
      await visit(ui, place);
    }
    assert.equal(ui.hasPriceTile(), proven);
    assert.equal(unshown(ui), !proven);
  });
