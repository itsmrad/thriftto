import assert from "node:assert/strict";
import test from "node:test";
import { launch, platform } from "./journey.mjs";
import { answer, box, look, openStores, storePage } from "./store-pages.mjs";

/**
 * BigBasket, JioMart and a guest's Amazon show the PIN in their header. DLF Phase 1 and DLF Phase 3 share one, so the
 * user is asked where the header names another place beside it, and only there. The names of the elements are the
 * stores', the words around the areas are ours.
 */
const heads = {
  bigbasket: (place) =>
    `<div data-testid="addressDropdown" id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 2, 170, 14)}>Deliver to Selected Location ▾</span> <span ${box(10, 18, 170, 14)}>${place}</span> <span ${box(10, 34, 170, 14)}>Delivers in ⚡25 mins</span></div>`,
  jiomart: (place) =>
    `<div class="DeliverySection__addressCntAndDropdown" id="bar" ${box(0, 0, 390, 56)}><span ${box(10, 28, 170, 20)}>Delivery to: ${place}</span></div>`,
  "amazon-now": (place, who = "Hello, sign in") =>
    `<a id="nav-link-accountList" ${box(300, 0, 80, 20)}>${who}</a><div id="glow-ingress-block" ${box(0, 24, 290, 30)}>Deliver to ${place}</div>`,
};
const PINNED = Object.keys(heads);
const FRONT = "https://www.amazon.in/";
const page = (provider, place, who) =>
  storePage(provider, {
    handler: "[data-none]",
    head: () => heads[provider](place, who),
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
    [{ pin: "400076", locality: "Hiranandani, Powai, Mumbai" }, "Mumbai 400076"],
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
test("the header of an account at Amazon is read as before: Now's own page asks its owner", () => {
  for (const place of ["Zorblax - Gurugram 122002", NEIGHBOUR])
    assert.equal(
      at("amazon-now", place, ours, { check: true }, "Hello, Zorblax"),
      "synced",
    );
});

const milk = {
  bigbasket: {
    productUrl: "https://www.bigbasket.com/pd/1/milk/",
    productId: "1",
  },
  jiomart: {
    productUrl: "https://www.jiomart.com/p/groceries/milk/1",
    productId: "1",
  },
};
const capture = async (ui, provider) => {
  await ui.capture(provider, [
    {
      ...milk[provider],
      storeId: "web",
      label: "Amul Toned Milk",
      variant: "Amul Toned Milk",
      pack: "500 ml",
      priceInr: "29",
      available: true,
    },
  ]);
  await ui.tick(1000);
};
const saved = (ui) => JSON.parse(ui.saved.get("thriftto.storeAccess"));
const unshown = (ui, provider) => saved(ui).unshown.includes(provider);
const yesOf = (ui) =>
  ui.labels().find((label) => /^Yes, .* is my area for /.test(label));
/** The store's address page shows this place, and after it its price page a milk. */
async function visit(ui, provider, place) {
  await answer(ui, provider, page(provider, place));
  await ui.tick(1000);
  await capture(ui, provider);
}
for (const [provider, name] of [
  ["bigbasket", "BigBasket"],
  ["jiomart", "JioMart"],
])
  for (const os of ["ios", "android"]) {
    const on = (t) => {
      const { OS } = platform;
      t.after(() => Object.assign(platform, { OS }));
      platform.OS = os;
    };
    for (const [place, proven] of [
      [NEIGHBOUR, false],
      ["Gurugram 122002", true],
    ]) {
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
        await visit(ui, provider, place);
        assert.equal(unshown(ui, provider), !proven);
        if (!proven) {
          if (!yesOf(ui)) await ui.press(`Check ${name}’s place`);
          assert.match(yesOf(ui) ?? "", /DLF Phase 1/);
          await ui.press(yesOf(ui));
          await ui.tick(0);
          assert.equal(saved(ui).byYou[provider].held, false);
        }
        assert.ok(!yesOf(ui));
        ui.label(new RegExp(`^${name}, Connected`));
      });
      test(`${name}, ${os}: after a restart, with "${place}" its kept prices count ${proven ? "again" : "nowhere"}`, async (t) => {
        on(t);
        const ui = await launch(t, false, [provider], undefined, {
          area: ours,
          restarted: true,
        });
        await ui.search();
        await capture(ui, provider);
        await answer(ui, provider, page(provider, place));
        await ui.tick(1000);
        if (!proven) {
          // Its place is set anew once, and still isn't ours.
          assert.equal(ui.hasPriceTile(), false);
          await visit(ui, provider, place);
        }
        assert.equal(ui.hasPriceTile(), proven);
        assert.equal(unshown(ui, provider), !proven);
      });
    }
  }
