import assert from "node:assert/strict";
import "./some-known-fees.ts";
import test from "node:test";
import {
  type CartBill,
  FEE_CONFIG,
  feeLines,
  feesFor,
  freeAt,
  lowestOf,
  lowestSum,
  type Minimum,
} from "../basket/fees.ts";
import { optimizeBasket } from "../basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import { basketAdvice, cartSummary, feesKnown, leftOut } from "../shopping.ts";

const now = new Date("2026-12-22T10:00:00Z");
const at = (provider: Provider, priceInr: string): ReviewItem => ({
  id: `${provider}:1`,
  provider,
  productId: "1",
  productUrl:
    provider === "blinkit"
      ? "https://blinkit.com/prn/milk/prid/1"
      : `https://${provider}.example/1`,
  storeId: "web",
  label: "Milk",
  variant: "Toned",
  pack: "500 ml",
  priceInr,
  available: true,
  sku: "milk",
  needsSkuMapping: true,
  observedAt: now.toISOString(),
  pin: "110001",
});
const said = (count: number) =>
  `Lowest item prices of the ${count} stores checked. Delivery and fees not included.`;
const line = (item: ReviewItem) => ({
  ...item,
  key: item.id,
  quantity: 1,
  added: 0,
});

/** Constructed from the labels of one real cart: items ₹86, delivery ₹25, handling ₹2, grand total ₹113. */
const bill = (change: Partial<CartBill> = {}): CartBill => ({
  observedAt: now.toISOString(),
  itemsPaise: 8600,
  fees: { delivery: 2500, handling: 200, smallCart: 0, other: 0 },
  minimum: { state: "unknown" },
  ...change,
});
const rules = (provider: Provider, read: CartBill) => ({
  ...FEE_CONFIG.stores,
  [provider]: { ...FEE_CONFIG.stores[provider], bill: read },
});
const summary = (cart: ReviewItem[], read: CartBill) => {
  const { state, total } = cartSummary(cart.map(line), rules("blinkit", read));
  return [state, total];
};

test("constructed Blinkit cart: a read bill gives the store's own total, for this item total only", () => {
  assert.deepEqual(summary([at("blinkit", "86")], bill()), ["read", 11300]);
  assert.deepEqual(summary([at("blinkit", "87")], bill()), ["unknown", null]);
});

test("one unread fee on a read bill keeps the total unknown, whichever fee it is", () => {
  for (const kind of ["delivery", "handling", "smallCart", "other"] as const) {
    const read = bill({ fees: { ...bill().fees, [kind]: null } });
    assert.deepEqual(summary([at("blinkit", "86")], read), ["unknown", null]);
    const rule = { ...FEE_CONFIG.stores.blinkit, bill: read };
    assert.deepEqual(feeLines(rule, 8600)[kind], {
      state: "unknown",
      paise: null,
    });
  }
});

test("constructed JioMart cart: the estimate stays, and a total of read and estimated fees is estimated", () => {
  const jiomart = at("jiomart", "36");
  const { state, total, stores } = cartSummary([line(jiomart)]);
  assert.deepEqual([state, total], ["estimated", 6600]);
  assert.equal(stores[0]?.lines.delivery.state, "estimated");
  assert.deepEqual(summary([at("blinkit", "86"), jiomart], bill()), [
    "estimated",
    17900,
  ]);
});

test("constructed JioMart cart: only a minimum known to stop the order keeps a plan from winning", () => {
  const jiomart = at("jiomart", "36");
  const amazonNow = at("amazon-now", "60");
  const best = (minimum: Minimum, from = amazonNow) => {
    const read = bill({
      itemsPaise: null,
      fees: { delivery: null, handling: null, smallCart: null, other: null },
      minimum,
    });
    const { best } = optimizeBasket({
      cart: [line(from)],
      offers: [jiomart, amazonNow],
      connected: ["jiomart", "amazon-now"],
      unconfirmed: [],
      now,
      fees: rules("jiomart", read),
    });
    return [best?.provider, best?.itemsPaise];
  };
  const wins = ["jiomart", 3600];
  // The page showed "Minimum order value ₹199" next to "To Pay ₹66.00" and no bill.
  assert.deepEqual(best({ state: "unclear", paise: 19900 }), wins);
  assert.deepEqual(best({ state: "unknown" }), wins);
  const known = { state: "known", paise: 19900 } as const;
  assert.deepEqual(best(known), ["amazon-now", 6000]);
  assert.deepEqual(best({ ...known, paise: 3600 }), wins);
  assert.deepEqual(best(known, jiomart), ["amazon-now", 6000]);
});

test("a read bill replaces the guide's free-delivery limit", () => {
  const rule = { ...FEE_CONFIG.stores.jiomart, bill: bill() };
  assert.equal(freeAt(rule, 8600), null);
  assert.equal(freeAt(rule, 8700), 19900);
});

test("fees read from one store's cart change nothing in the comparison: one rule for every store", () => {
  const blinkit = at("blinkit", "86");
  const amazonNow = at("amazon-now", "85");
  const free = { delivery: 0, handling: 0, smallCart: 0, other: 0 };
  for (const read of [bill(), bill({ fees: free })]) {
    const { best, lowest } = optimizeBasket({
      cart: [line(blinkit)],
      offers: [blinkit, amazonNow],
      connected: ["blinkit", "amazon-now"],
      unconfirmed: [],
      now,
      fees: rules("blinkit", read),
    });
    assert.equal(best?.provider, "amazon-now");
    assert.equal(lowest, said(2));
  }
});

test("the claim about a cart names the number of stores and what is left out, and needs two stores", () => {
  assert.equal(lowestSum(0), undefined);
  assert.equal(lowestSum(1), undefined);
  assert.equal(
    lowestSum(7),
    "Lowest item prices of the 7 stores checked. Delivery and fees not included.",
  );
});

const bread = (provider: Provider, priceInr: string) => ({
  ...at(provider, priceInr),
  id: `${provider}:2`,
  productId: "2",
  label: "Bread",
});
const everywhere = PROVIDERS.map((p, i) => at(p, String(60 + i)));
/** The claim and the stores left out, as the cart and the list show them. */
function verdict(
  offers: ReviewItem[],
  {
    cart = [line(at("amazon-now", "64"))],
    answered = [],
    ...options
  }: Partial<Parameters<typeof optimizeBasket>[0]> & {
    answered?: Provider[];
  } = {},
) {
  const { best, lowest, left } = optimizeBasket({
    cart,
    offers,
    connected: PROVIDERS,
    unconfirmed: [],
    now,
    ...options,
  });
  assert.ok(best, "there is a plan to speak about");
  return [lowest, leftOut(left, answered)];
}

test("every store with the whole cart is compared, whatever is known of its fees", () => {
  assert.deepEqual(verdict(everywhere), [said(7), ""]);
  assert.deepEqual(verdict(everywhere, { fees: rules("blinkit", bill()) }), [
    said(7),
    "",
  ]);
});

test("a store without every item is left out of the number and says how many it has", () => {
  const cart = [line(at("amazon-now", "64")), line(bread("amazon-now", "300"))];
  const breads = everywhere
    .filter(({ provider }) => provider !== "jiomart")
    .map(({ provider }) => bread(provider, "300"));
  const out = { ...bread("bigbasket", "300"), available: false };
  const offers = [
    ...everywhere,
    ...breads.filter(({ provider }) => provider !== "bigbasket"),
    out,
  ];
  const claimed = said(5);
  assert.deepEqual(
    verdict(offers, { cart, answered: ["bigbasket", "jiomart"] }),
    [claimed, "Left out: BigBasket (1 of 2 items), JioMart (1 of 2 items)."],
  );
  // JioMart gave a price for the milk, but no answer about the bread: that is no missing item.
  assert.deepEqual(verdict(offers, { cart, answered: ["bigbasket"] }), [
    claimed,
    "Left out: BigBasket (1 of 2 items). Not compared: JioMart.",
  ]);
});

test("an unconfirmed area, old prices and two branches each leave a store out for that reason", () => {
  const old = new Date(now.getTime() - 31 * 60_000).toISOString();
  const offers = everywhere.map((offer) =>
    offer.provider === "jiomart" ? { ...offer, observedAt: old } : offer,
  );
  offers.push({ ...at("bigbasket", "50"), storeId: "other" });
  assert.deepEqual(verdict(offers, { unconfirmed: ["instamart"] }), [
    said(4),
    "Left out: Instamart (location not confirmed), BigBasket (prices from two branches), JioMart (prices out of date).",
  ]);
});

test("a store is not compared only if it gave no answer; one that answered without the item has 0 of 1", () => {
  const offers = everywhere.filter(({ provider }) =>
    ["instamart", "amazon-now", "jiomart"].includes(provider),
  );
  const claimed = said(3);
  assert.deepEqual(verdict(offers, { answered: ["bigbasket"] }), [
    claimed,
    "Left out: BigBasket (0 of 1 item). Not compared: Blinkit, Zepto, Flipkart Minutes.",
  ]);
  // A store that was disconnected gives no answer, whatever it showed before.
  assert.deepEqual(
    verdict(everywhere, { connected: ["instamart", "amazon-now", "jiomart"] }),
    [claimed, "Not compared: Blinkit, Zepto, BigBasket, Flipkart Minutes."],
  );
});

test("with fewer than two stores compared there is no lowest claim", () => {
  const offers = [
    at("amazon-now", "64"),
    { ...at("blinkit", "60"), available: false },
  ];
  assert.deepEqual(verdict(offers, { answered: ["blinkit"] }), [
    undefined,
    "Left out: Blinkit (0 of 1 item). Not compared: Zepto, Instamart, BigBasket, Flipkart Minutes, JioMart.",
  ]);
});

test("a cart is never split over two stores, and a pin doesn't change which store is the lowest", () => {
  const cart = [
    line(at("amazon-now", "300")),
    line(bread("amazon-now", "400")),
  ];
  const offers = [
    at("amazon-now", "300"),
    bread("amazon-now", "400"),
    at("jiomart", "400"),
    bread("jiomart", "290"),
  ];
  const { best } = optimizeBasket({
    cart,
    offers,
    connected: PROVIDERS,
    unconfirmed: [],
    now,
  });
  assert.deepEqual([best?.provider, best?.itemsPaise], ["jiomart", 69000]);
  assert.equal(verdict(offers, { cart })[0], said(2));
  const pinned = [{ ...line(at("amazon-now", "64")), pinned: true as const }];
  assert.deepEqual(verdict(everywhere, { cart: pinned }), [said(7), ""]);
});

test("a plan is not called the lowest while the item's own store lists the same thing for less", () => {
  const amazonNow = at("amazon-now", "60");
  const twin = {
    ...at("amazon-now", "20"),
    id: "amazon-now:9",
    productId: "9",
  };
  const offers = [amazonNow, twin, at("jiomart", "66")];
  const cart = [line(amazonNow)];
  assert.equal(verdict(offers, { cart })[0], undefined);
  const { plan } = basketAdvice(cart, offers, PROVIDERS, [], now);
  // The plan keeps the chosen product, as before.
  assert.equal(plan?.best.itemsPaise, 6000);
  assert.equal(plan?.lowest, undefined);
  twin.priceInr = "70";
  assert.equal(verdict(offers, { cart })[0], said(2));
});

test("a store that refuses so small an order is left out of the number", () => {
  const fees = rules(
    "jiomart",
    bill({ itemsPaise: null, minimum: { state: "known", paise: 19900 } }),
  );
  assert.deepEqual(verdict(everywhere, { fees }), [
    said(6),
    "Left out: JioMart (order too small).",
  ]);
});

test("below a known minimum there is a subtotal, no total, and a proposed store keeps its unclear warning", () => {
  const known = { state: "known", paise: 19900 } as const;
  const { short, total, from } = cartSummary(
    [line(at("blinkit", "86"))],
    rules("blinkit", bill({ minimum: known })),
  );
  assert.deepEqual([short, total, from], [true, null, 11300]);
  const zepto = at("zepto", "60");
  const { best } = optimizeBasket({
    cart: [line(zepto)],
    offers: [zepto, at("jiomart", "36")],
    connected: ["jiomart", "zepto"],
    unconfirmed: [],
    now,
    fees: rules(
      "jiomart",
      bill({ itemsPaise: null, minimum: { state: "unclear", paise: 19900 } }),
    ),
  });
  assert.equal(
    best?.minimumNote,
    "JioMart mentions a minimum order of ₹199. It may refuse a smaller one.",
  );
});

test("JioMart's cart says the minimum the store names, below ₹199 only", () => {
  const said = (provider: Provider, price: string) =>
    cartSummary([line(at(provider, price))]).stores[0]?.minimumNote;
  const note =
    "JioMart mentions a minimum order of ₹199. It may refuse a smaller one.";
  assert.equal(said("jiomart", "32"), note);
  assert.equal(said("jiomart", "198.99"), note);
  assert.equal(said("jiomart", "199"), undefined);
  assert.equal(said("zepto", "32"), undefined);
  // What a read cart says goes before what was seen once.
  const read = rules(
    "jiomart",
    bill({ itemsPaise: null, minimum: { state: "known", paise: 9900 } }),
  );
  const { stores } = cartSummary([line(at("jiomart", "32"))], read);
  assert.equal(
    stores[0]?.minimumNote,
    "JioMart takes orders from ₹99. Add ₹67 more.",
  );
});

test("JioMart below the minimum it names still has a total, and still competes", () => {
  const jiomart = at("jiomart", "36");
  const amazonNow = at("amazon-now", "60");
  const { short, total } = cartSummary([line(jiomart)]);
  assert.deepEqual([short, total], [false, 6600]);
  const { best, left } = optimizeBasket({
    cart: [line(amazonNow)],
    offers: [jiomart, amazonNow],
    connected: ["jiomart", "amazon-now"],
    unconfirmed: [],
    now,
  });
  assert.deepEqual([best?.provider, best?.itemsPaise], ["jiomart", 3600]);
  assert.match(best?.minimumNote ?? "", /minimum order of ₹199/);
  assert.ok(!left.some(({ provider }) => provider === "jiomart"));
});

test("a total starts with only what is certain when one store's fees are unknown", () => {
  const { from, total } = cartSummary([
    line(at("blinkit", "45")),
    line(at("jiomart", "60")),
  ]);
  // JioMart's ₹30 is our estimate, so it is no part of the least to pay.
  assert.deepEqual([from, total], [10500, null]);
});

test("the line under the cart's total says which fees are known and which are estimates", () => {
  const said = (offers: ReviewItem[], fees?: ReturnType<typeof rules>) =>
    feesKnown(cartSummary(offers.map(line), fees));
  const blinkit = at("blinkit", "86");
  const bigbasket = at("bigbasket", "100");
  const jiomart = at("jiomart", "36");
  assert.equal(
    said([at("blinkit", "45"), bigbasket]),
    "₹145 items · about ₹17 estimated fees at BigBasket · fees not known at Blinkit",
  );
  // A guide's free delivery is still only our estimate.
  assert.equal(
    said([blinkit, at("amazon-now", "300")]),
    "₹386 items · ₹0 estimated fees at Amazon Now · fees not known at Blinkit",
  );
  const partly = bill({
    itemsPaise: 3600,
    fees: { ...bill().fees, other: null },
  });
  const read = rules("blinkit", bill());
  const both = {
    ...read,
    jiomart: { ...FEE_CONFIG.stores.jiomart, bill: partly },
  };
  // JioMart's cart showed ₹27, but not all of its fees.
  assert.equal(
    said([blinkit, jiomart], both),
    "₹122 items · ₹27 fees at Blinkit · fees not known at JioMart",
  );
  assert.equal(
    said([blinkit, bigbasket, jiomart], both),
    "₹222 items · ₹27 fees at Blinkit · about ₹17 estimated fees at BigBasket · fees not known at JioMart",
  );
  assert.equal(said([blinkit]), "₹86 items · fees not known");
  assert.equal(
    said([blinkit, jiomart], rules("jiomart", partly)),
    "₹122 items · fees not known",
  );
  // Known everywhere, read or estimated: one sum, as before.
  assert.equal(said([blinkit], read), "₹86 items · ₹27 delivery & fees");
  assert.equal(said([jiomart]), "₹36 items · ₹30 delivery & fees");
  assert.equal(
    said([blinkit, jiomart], read),
    "₹122 items · ₹57 delivery & fees",
  );
});

test("with many stores the line counts them, and an order too small gets no fee details", () => {
  const cart = PROVIDERS.map((provider) => line(at(provider, "100")));
  const nothing = { ...FEE_CONFIG.stores.blinkit };
  const fees = {
    ...FEE_CONFIG.stores,
    zepto: nothing,
    "amazon-now": nothing,
  };
  assert.equal(
    feesKnown(cartSummary(cart, fees)),
    "₹700 items · about ₹96.56 estimated fees at 4 stores · fees not known at 3 stores",
  );
  const minimum = { state: "known", paise: 19900 } as const;
  const small = cartSummary(
    [line(at("blinkit", "86")), line(at("jiomart", "36"))],
    rules("jiomart", bill({ itemsPaise: null, minimum })),
  );
  assert.equal(feesKnown(small), "₹122 items · fees not known");
});

test("a price is called lowest only among two stores or more, and names how many", () => {
  assert.equal(lowestOf(3, true)?.label, "Lowest");
  assert.equal(lowestOf(3, false)?.label, "Lowest of the 3 stores checked");
  assert.equal(lowestOf(3, false)?.short, "Lowest of 3");
  assert.equal(lowestOf(1, false), undefined);
  assert.equal(lowestSum(1), undefined);
});
