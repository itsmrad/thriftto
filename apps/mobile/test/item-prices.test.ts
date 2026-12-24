import assert from "node:assert/strict";
import test from "node:test";
import { optimizeBasket } from "../basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import type { CartItem } from "../cart.ts";
import { compareList, type Line } from "../list.ts";
import { basketAdvice, leftOut } from "../shopping.ts";

// All of these run on the real settings: no store's fees are known.
const now = new Date("2026-12-24T10:00:00Z");
const pin = "122002";
const id = (n: number) =>
  `0a1b2c3d-1111-2222-3333-${String(n).padStart(12, "0")}`;
const pages: Partial<Record<Provider, (n: number) => [string, string]>> = {
  blinkit: (n) => [`${n}`, `https://blinkit.com/prn/x/prid/${n}`],
  zepto: (n) => [id(n), `https://www.zepto.com/pn/x/pvid/${id(n)}`],
  bigbasket: (n) => [`${n}`, `https://www.bigbasket.com/pd/${n}/sample`],
  jiomart: (n) => [
    `${n}`,
    `https://www.jiomart.com/product/sample-abc123-${n}`,
  ],
};
const names = ["Milk", "Bread", "Eggs"];
/** The nth item at a store. */
function at(provider: Provider, n: number, price: number): ReviewItem {
  const [productId, productUrl] = pages[provider]?.(n + 101) ?? ["", ""];
  return {
    id: `${provider}:${productId}`,
    provider,
    productId,
    productUrl,
    storeId: "web",
    label: names[n] ?? "",
    variant: names[n] ?? "",
    pack: "500 ml",
    priceInr: String(price),
    available: true,
    sku: "x",
    needsSkuMapping: true,
    observedAt: now.toISOString(),
    pin,
  };
}
const line = (item: ReviewItem, quantity = 1): CartItem => ({
  ...item,
  key: item.id,
  quantity,
  added: 0,
});
const connected = PROVIDERS;
const advise = (
  cart: CartItem[],
  offers: ReviewItem[],
  unconfirmed: Provider[] = [],
) => basketAdvice(cart, offers, connected, unconfirmed, now);
const LIMIT = "Delivery and fees not included.";
const said = (n: number) =>
  `Lowest item prices for everything from one store, ${n} stores checked. ${LIMIT}`;

test("with no fee known, the cart suggests the one store with the lowest sum of item prices", () => {
  const cart = [line(at("blinkit", 0, 30), 2), line(at("blinkit", 1, 40))];
  const offers = [
    ...[at("blinkit", 0, 30), at("blinkit", 1, 40)],
    ...[at("zepto", 0, 32), at("zepto", 1, 30)],
    ...[at("jiomart", 0, 20), at("jiomart", 1, 70)],
  ];
  const { suggestion, plan } = advise(cart, offers);
  assert.equal(plan?.lowest, said(3));
  assert.deepEqual(
    [plan?.best.provider, plan?.best.itemsPaise, plan?.current],
    ["zepto", 9400, 10000],
  );
  // Cheaper item by item would be JioMart and Zepto. That is two orders, so it is never offered.
  assert.deepEqual(
    suggestion?.moves.map(({ from, to, quantity }) => [from, to, quantity]),
    [
      ["blinkit", "zepto", 2],
      ["blinkit", "zepto", 1],
    ],
  );
  assert.deepEqual(
    [...new Set(suggestion?.next.map((i) => i.provider))],
    ["zepto"],
  );
  assert.equal(
    suggestion?.description,
    `Move Milk 500 ml ×2 from Blinkit to Zepto; Move Bread 500 ml ×1 from Blinkit to Zepto. All from Zepto: ₹94 for the items. Your cart now: ₹100 for the items. ${said(3)}`,
  );
  assert.doesNotMatch(
    JSON.stringify([suggestion?.description, plan?.lowest]),
    /sav(?:e|ing)|cheap|total|to pay|less|estimat/i,
  );
});

test("a cart spread over stores is offered in one only if its items cost less there", () => {
  const cart = [line(at("blinkit", 0, 30)), line(at("zepto", 1, 30))];
  const said3 = said(3);
  const jiomart = (milk: number) =>
    advise(cart, [
      ...[at("blinkit", 0, 30), at("blinkit", 1, 45)],
      ...[at("zepto", 0, 32), at("zepto", 1, 30)],
      ...[at("jiomart", 0, milk), at("jiomart", 1, 30)],
    ]);
  // Dearer or the same: no offer, and no other store is named.
  for (const milk of [31, 30]) {
    const { suggestion, plan } = jiomart(milk);
    assert.deepEqual([suggestion, plan], [undefined, undefined], `${milk}`);
  }
  const { suggestion, plan } = jiomart(29);
  assert.deepEqual([plan?.best.provider, plan?.lowest], ["jiomart", said3]);
  assert.equal(
    suggestion?.description,
    `Move Milk 500 ml ×1 from Blinkit to JioMart; Move Bread 500 ml ×1 from Zepto to JioMart. All from JioMart: ₹59 for the items. Your cart now: ₹60 for the items, from 2 stores. ${said3}`,
  );
});

test("a pin names another store only if the cart's items cost less there", () => {
  const cart = [
    { ...line(at("zepto", 0, 30)), pinned: true as const },
    line(at("blinkit", 1, 30)),
  ];
  const named = (bread: number) =>
    advise(cart, [
      ...[at("zepto", 0, 30), at("zepto", 1, 50)],
      ...[at("blinkit", 0, 30), at("blinkit", 1, 30)],
      ...[at("jiomart", 0, 30), at("jiomart", 1, bread)],
    ]).plan;
  assert.equal(named(31), undefined);
  assert.equal(named(30), undefined);
  assert.deepEqual(
    [named(29)?.best.provider, named(29)?.pinned],
    ["jiomart", true],
  );
});

test("a store never wins by leaving an item out", () => {
  const cart = [line(at("blinkit", 0, 30)), line(at("blinkit", 1, 40))];
  const offers = [
    ...[at("blinkit", 0, 30), at("blinkit", 1, 40)],
    ...[at("zepto", 0, 32), at("zepto", 1, 41)],
    at("jiomart", 0, 1),
    ...[at("bigbasket", 0, 1), { ...at("bigbasket", 1, 1), available: false }],
  ];
  const { suggestion, plan } = advise(cart, offers);
  assert.equal(suggestion, undefined);
  assert.equal(plan?.best.provider, "blinkit");
  assert.equal(plan?.lowest, said(2));
  assert.equal(
    leftOut(plan?.left ?? [], ["jiomart", "bigbasket"]),
    "Left out: BigBasket (1 of 2 items), JioMart (1 of 2 items). Not compared: Instamart, Amazon Now, Flipkart Minutes.",
  );
  // No store has both: nothing is suggested.
  assert.equal(
    advise(cart, [at("zepto", 0, 1), at("jiomart", 1, 1)]).plan,
    undefined,
  );
});

test("a store whose place isn't confirmed counts nowhere", () => {
  const cart = [line(at("blinkit", 0, 30))];
  const offers = [
    at("blinkit", 0, 30),
    at("zepto", 0, 10),
    at("jiomart", 0, 20),
  ];
  const { suggestion, plan } = advise(cart, offers, ["zepto"]);
  assert.equal(plan?.best.provider, "jiomart");
  assert.equal(suggestion?.moves[0]?.to, "jiomart");
  assert.equal(plan?.lowest, said(2));
  assert.match(
    leftOut(plan?.left ?? [], []),
    /Zepto \(location not confirmed\)/,
  );
  // Without a price that counts for the cart's own store there is nothing to compare it with.
  assert.equal(advise(cart, offers, ["blinkit"]).plan, undefined);
});

test("a pinned item never moves, and the lowest store is still named", () => {
  const cart = [
    { ...line(at("blinkit", 0, 30)), pinned: true as const },
    line(at("blinkit", 1, 40)),
  ];
  const offers = [
    ...[at("blinkit", 0, 30), at("blinkit", 1, 40)],
    ...[at("zepto", 0, 20), at("zepto", 1, 20)],
  ];
  const { suggestion, plan } = advise(cart, offers);
  assert.equal(suggestion, undefined);
  assert.equal(plan?.best.provider, "zepto");
  assert.equal(plan?.pinned, true);
  assert.equal(plan?.lowest, said(2));
  // Pinned at the store that is the lowest anyway, the others may join it.
  const joined = advise(
    [{ ...line(at("zepto", 0, 20)), pinned: true }, line(at("blinkit", 1, 40))],
    offers,
  );
  assert.equal(joined.plan?.pinned, false);
  assert.deepEqual(
    joined.suggestion?.moves.map(({ label, to }) => [label, to]),
    [["Bread", "zepto"]],
  );
});

test("equal sums keep the cart's own store, and name the same store every time", () => {
  for (const own of ["blinkit", "zepto", "jiomart"] as const) {
    const offers = (["blinkit", "zepto", "jiomart"] as const).map((p) =>
      at(p, 0, 30),
    );
    for (const list of [offers, [...offers].reverse()]) {
      const { suggestion, plan } = advise([line(at(own, 0, 30))], list);
      assert.equal(suggestion, undefined);
      assert.equal(plan?.best.provider, own);
      assert.equal(plan?.lowest, said(3));
    }
  }
  const cart = [line(at("jiomart", 0, 30))];
  const offers = [
    at("zepto", 0, 20),
    at("blinkit", 0, 20),
    at("jiomart", 0, 30),
  ];
  for (const list of [offers, [...offers].reverse()])
    assert.equal(advise(cart, list).plan?.best.provider, "blinkit");
});

test("with one store compared nothing is called the lowest, and nothing moves", () => {
  const cart = [line(at("blinkit", 0, 30))];
  const { suggestion, plan } = advise(cart, [at("blinkit", 0, 30)]);
  assert.deepEqual(
    [suggestion, plan?.lowest, plan?.best.provider],
    [undefined, undefined, "blinkit"],
  );
});

test("a cheaper listing of the same thing at the item's own store ends the claim and the suggestion", () => {
  const cart = [line(at("blinkit", 0, 30))];
  const twin = { ...at("blinkit", 6, 10), label: "Milk", variant: "Milk" };
  const offers = [at("blinkit", 0, 30), twin, at("zepto", 0, 20)];
  // Zepto is lower than the item in the cart, but not than that listing: it isn't named at all.
  assert.equal(advise(cart, offers).plan, undefined);
  twin.priceInr = "25";
  assert.equal(advise(cart, offers).plan?.lowest, said(2));
});

test("a pasted list follows the same rule: item sums per store, one store, no total", () => {
  const lines = names.slice(0, 2).map(
    (name, n): Line => ({
      id: name,
      source: name,
      intent: { query: name, packHint: null, qty: 2 },
      chosen: at("blinkit", n, 30),
      items: [at("blinkit", n, 30), at("zepto", n, 25)],
    }),
  );
  const { stores, plan } = compareList(
    lines,
    ["blinkit", "zepto"],
    [],
    now,
    pin,
  );
  assert.deepEqual(
    stores.map(({ provider, itemsPaise }) => [provider, itemsPaise]),
    [
      ["zepto", 10000],
      ["blinkit", 12000],
    ],
  );
  assert.equal(plan?.best?.provider, "zepto");
  assert.equal(plan?.lowest, said(2));
});

test("a pasted list names another store only if the chosen items cost less there", () => {
  const list = (chosen: ReviewItem[]) =>
    compareList(
      chosen.map((item, n): Line => {
        const items = [
          at("blinkit", n, 30 + 15 * n),
          at("zepto", n, 32 - 2 * n),
        ];
        const intent = { query: item.label, packHint: null, qty: 1 };
        return {
          id: item.label,
          source: item.label,
          intent,
          chosen: item,
          items,
        };
      }),
      ["blinkit", "zepto"],
      [],
      now,
      pin,
    ).plan?.best?.provider;
  // Each item at its lowest store is ₹60, and all from Zepto ₹62.
  assert.equal(list([at("blinkit", 0, 30), at("zepto", 1, 30)]), undefined);
  assert.equal(list([at("blinkit", 0, 30), at("blinkit", 1, 45)]), "zepto");
  assert.equal(list([at("zepto", 0, 32), at("zepto", 1, 30)]), "zepto");
  // Blinkit has the same milk for less than Zepto: no store is named beside it.
  const twin = { ...at("blinkit", 6, 10), label: "Milk", variant: "Milk" };
  const dear = { ...at("blinkit", 0, 30), priceInr: "40" };
  assert.equal(
    compareList(
      [
        {
          id: "Milk",
          source: "Milk",
          intent: { query: "Milk", packHint: null, qty: 1 },
          chosen: dear,
          items: [dear, twin, at("zepto", 0, 20)],
        },
      ],
      ["blinkit", "zepto"],
      [],
      now,
      pin,
    ).plan,
    undefined,
  );
});

test("the best store agrees with adding up every store by hand", () => {
  const stores = ["blinkit", "zepto", "bigbasket", "jiomart"] as const;
  for (let seed = 1; seed <= 200; seed++) {
    const price = (n: number, s: number) =>
      (seed * 17 + n * 23 + s * 37 + n * s * seed) % 11;
    // A price of 0 stands for an item the store doesn't have.
    const offers = names.flatMap((_, n) =>
      stores.flatMap((p, s) => (price(n, s) ? [at(p, n, price(n, s))] : [])),
    );
    const cart = names.map((_, n) => line(at("blinkit", n, 5), 1 + (n % 2)));
    const sums = stores.map((_, s) =>
      names.every((_, n) => price(n, s))
        ? names.reduce(
            (sum, _, n) => sum + price(n, s) * 100 * (1 + (n % 2)),
            0,
          )
        : Infinity,
    );
    const { best } = optimizeBasket({
      cart,
      offers,
      connected,
      unconfirmed: [],
      now,
    });
    assert.equal(best?.itemsPaise ?? Infinity, Math.min(...sums), `${seed}`);
    if (best)
      assert.equal(
        sums[stores.indexOf(best.provider as "zepto")],
        best.itemsPaise,
      );
  }
});
