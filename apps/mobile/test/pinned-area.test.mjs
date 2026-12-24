import assert from "node:assert/strict";
import test from "node:test";
import { launch, platform } from "./journey.mjs";
import {
  answer,
  box,
  look,
  openStores,
  storePage,
  webOf,
} from "./store-pages.mjs";

/**
 * BigBasket, JioMart and a guest's Amazon show the PIN in their header. DLF Phase 1 and DLF Phase 3 share one, so the
 * user is asked where the header names another place beside it, and only there. The names of the elements are the
 * stores', the words around the areas are ours.
 */
const heads = {
  bigbasket: (place, minutes = 25) =>
    `<div data-testid="addressDropdown" id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 2, 170, 14)}>Deliver to Selected Location ▾</span> <span ${box(10, 18, 170, 14)}>${place}</span> <span ${box(10, 34, 170, 14)}>Delivers in ⚡${minutes} mins</span></div>`,
  jiomart: (place) =>
    `<div class="DeliverySection__addressCntAndDropdown" id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 28, 170, 20)}>Delivery to: ${place}</span></div>`,
  "amazon-now": (place, who = "Hello, sign in") =>
    `<a id="nav-link-accountList" ${box(300, 0, 80, 20)}>${who}</a><div id="glow-ingress-block" ${box(0, 24, 290, 30)}>Deliver to ${place}</div>`,
};
const PINNED = Object.keys(heads);
const FRONT = "https://www.amazon.in/";
/** `more`: who is there at Amazon, or BigBasket's minutes. */
const page = (provider, place, more) =>
  storePage(provider, {
    handler: "[data-none]",
    head: () => heads[provider](place, more),
  });
const at = (provider, place, area, more, who) =>
  look(page(provider, place, who), provider, {
    ...(provider === "amazon-now" && { url: FRONT }),
    ...area,
    ...more,
  });

const ours = { pin: "122002", locality: "DLF Phase 3-U Block, Gurugram" };
const phase1 = { pin: "122002", locality: "DLF Phase 1, Gurugram" };
const phase5 = { pin: "122009", locality: "DLF Phase 5, Gurugram" };
const stage = { pin: "560038", locality: "Indiranagar 1st Stage, Bengaluru" };
const west = { pin: "400053", locality: "Andheri West, Mumbai" };
const mysuru = { pin: "570002", locality: "Gokulam, Mysuru" };
const REST = "Gurugram, Haryana 122002, India";
const NEIGHBOUR = `DLF Phase 1, Sector 26, ${REST}`;
const LOOKS = [
  {},
  { check: true },
  { check: true, waits: true },
  { check: true, hasPoint: true },
];

for (const provider of PINNED) {
  for (const [area, place] of [
    // Only the city and the PIN, or the PIN alone: nothing speaks against us.
    [ours, "Gurugram 122002"],
    [ours, "122002 Gurgaon"],
    [ours, "122002"],
    [ours, "Haryana 122002"],
    [mysuru, "570002 Mysore"],
    [west, "Mumbai 400053 - Update location ⌵"],
    // Typed without a city: the PIN says that it can be this one.
    [{ ...ours, locality: "DLF Phase 1" }, "Gurugram 122002"],
    [
      { pin: "400076", locality: "Hiranandani, Powai, Mumbai" },
      "Mumbai 400076",
    ],
    // Our area, also in the stores' other spellings.
    [phase1, NEIGHBOUR],
    [phase1, "DLF Phase 1, 122002"],
    [ours, `DLF Phase 3-U Block, ${REST}`],
    [ours, `U Block, DLF Phase 3, ${REST}`],
    [stage, "Stage 1, Indiranagar, Bangalore, 560038"],
    // As BigBasket wrote it.
    [west, "Veera Desai Industrial Estate, Andheri West, Mumbai, 400053"],
  ])
    test(`${provider}: "${place}" connects "${area.locality}" at once, without a question`, () => {
      for (const more of LOOKS)
        assert.equal(at(provider, place, area, more), "synced");
    });
  for (const [area, place] of [
    [ours, NEIGHBOUR],
    [ours, "DLF Phase 1, 122002"],
    [ours, `DLF Phase 3-S Block, ${REST}`],
    [ours, "Faridabad 122002"],
    [ours, "New Delhi 122002"],
    [{ ...ours, locality: "DLF Phase 1" }, "Pune 122002"],
    // Neither ours nor known.
    [west, "Lokhandwala, Mumbai, 400053"],
    // As BigBasket wrote them.
    [stage, "Stage 3, Indiranagar, Bengaluru, 560038"],
    [phase5, "DLF Phase IV, Sector 29, New Delhi, 122009"],
  ])
    test(`${provider}: "${place}" for "${area.locality}" is the user's to judge: neither connected nor refused`, () => {
      for (const more of LOOKS)
        assert.equal(at(provider, place, area, more), "unknown");
    });
  test(`${provider}: another PIN is refused as before, beside our own area too`, () => {
    for (const place of ["DLF Phase 1, Gurugram 122018", "Gurugram 122018"])
      assert.equal(at(provider, place, phase1, { check: true }), "manual");
  });
}
test("BigBasket's lines may run together: the other city beside our PIN is still asked about", () => {
  const place = "DLF Phase IV, Sector 29, New Delhi, 122009";
  const made = storePage("bigbasket", {
    handler: "[data-none]",
    head: () =>
      heads.bigbasket(place).replaceAll("</span> <span", "</span><span"),
  });
  assert.equal(look(made, "bigbasket", { ...phase5, check: true }), "unknown");
});
test("the header of an account at Amazon is read as before: Now's own page asks its owner", () => {
  for (const place of ["Zorblax - Gurugram 122002", NEIGHBOUR])
    assert.equal(
      at("amazon-now", place, ours, { check: true }, "Hello, Zorblax"),
      "synced",
    );
});

const milk = {
  bigbasket: ["https://www.bigbasket.com/pd/123456/sample-milk", "123456"],
  jiomart: ["https://www.jiomart.com/product/sample-milk-abc123-999", "999"],
};
const saved = (ui) => JSON.parse(ui.saved.get("thriftto.storeAccess"));
const unshown = (ui, provider) => saved(ui).unshown.includes(provider);
const yesOf = (ui) =>
  ui.labels().find((label) => /^Yes, .* is my area for /.test(label));
/** Every page the app opens at the store answers, until its place is read: the address page shows this one, a price page a milk. */
async function goOn(ui, provider, place, more) {
  const [productUrl, productId] = milk[provider];
  let read = false;
  await ui.tick(1000);
  for (let i = 0; i < 40; i++) {
    const web = webOf(ui, provider);
    if (!web && read) return;
    // Other stores may be before it.
    if (!web) await ui.tick(30_000);
    else if (!web.source.uri.includes("?")) {
      await answer(ui, provider, page(provider, place, more));
      read = true;
    } else
      await ui.capture(provider, [
        {
          productUrl,
          productId,
          storeId: "web",
          label: "Amul Toned Milk",
          variant: "Amul Toned Milk",
          pack: "500 ml",
          priceInr: "29",
          available: true,
          quickService: true,
        },
      ]);
    await ui.tick(1000);
  }
  assert.fail(`${provider}'s place was never read`);
}
async function sayYes(ui, provider, name) {
  if (!yesOf(ui)) await ui.press(new RegExp(`Check ${name}’s place`));
  assert.match(yesOf(ui) ?? "", /DLF Phase 1/);
  await ui.press(yesOf(ui));
  await ui.tick(0);
  assert.equal(saved(ui).byYou[provider].held, false);
}
for (const [provider, name] of [
  ["bigbasket", "BigBasket"],
  ["jiomart", "JioMart"],
])
  for (const os of ["ios", "android"])
    for (const [place, proven] of [
      [NEIGHBOUR, false],
      ["Gurugram 122002", true],
    ]) {
      const on = (t) => {
        const { OS } = platform;
        t.after(() => Object.assign(platform, { OS }));
        platform.OS = os;
      };
      test(`${name}, ${os}: the area changes to its neighbour: "${place}" ${proven ? "connects without a question" : "is asked about, and the yes connects"}`, async (t) => {
        on(t);
        const ui = await launch(t, false, [provider], undefined, {
          area: phase1,
        });
        await openStores(ui);
        await ui.press(/^Edit default delivery location/);
        await ui.press("Enter address manually");
        await ui.change("Area or locality", ours.locality);
        await ui.press("Sync to stores");
        await goOn(ui, provider, place);
        assert.equal(unshown(ui, provider), !proven);
        if (!proven) {
          await sayYes(ui, provider, name);
        }
        assert.ok(!yesOf(ui));
        ui.label(new RegExp(`^${name}, Connected`));
      });
      test(`${name}, ${os}: after a restart, with "${place}" ${proven ? "its prices count again" : "its kept prices go, and new ones come with a warning"}`, async (t) => {
        on(t);
        const ui = await launch(t, false, [provider], undefined, {
          area: ours,
          restarted: true,
        });
        await ui.search();
        await goOn(ui, provider, place);
        assert.equal(unshown(ui, provider), !proven);
        assert.equal(
          /Location not confirmed on any store\. Prices may be for another area/.test(
            ui.text(),
          ),
          !proven,
        );
        assert.equal(ui.text().includes(`Check ${name}’s place`), !proven);
        if (proven) return;
        await sayYes(ui, provider, name);
        await ui.quit();
        // The yes stands for this header, whatever its minutes say, and for no other one.
        for (const [now, stands] of [
          [NEIGHBOUR, true],
          [`DLF Phase 2, Sector 25, ${REST}`, false],
        ]) {
          const kept = new Map(ui.saved);
          kept.set(
            "thriftto.confirmedPin",
            JSON.stringify({ scope: saved(ui).scope, ...ours }),
          );
          const again = await launch(t, false, undefined, undefined, { kept });
          await again.search();
          await goOn(again, provider, now, 6);
          assert.equal(
            saved(again).byYou?.[provider]?.held,
            stands ? false : undefined,
          );
          await again.quit();
        }
      });
    }
