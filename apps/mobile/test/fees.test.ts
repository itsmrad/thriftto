import assert from "node:assert/strict";
import "./some-known-fees.ts";
import test from "node:test";
import {
  type CartBill,
  claim,
  FEE_CONFIG,
  feeLines,
  feeState,
  feesFor,
  freeAt,
  type Minimum,
} from "../basket/fees.ts";
import { optimizeBasket } from "../basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import {
  autoAdjust,
  basketAdvice,
  cartSummary,
  feesKnown,
  leftOut,
} from "../shopping.ts";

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
const line = (item: ReviewItem) => ({
  ...item,
  key: item.id,
  quantity: 1,
  added: 0,
});

for (const store of ["blinkit", "zepto"] as const)
  test(`unknown ${store} fees never count as nothing: it wins no plan and has no total`, () => {
    for (const amount of [100, 9900, 1_000_000])
      assert.equal(feesFor(FEE_CONFIG.stores[store], amount), null);
    const unknown = at(store, "1");
    const known = at("amazon-now", "60");
    const offers = [unknown, known];
    const connected = [store, "amazon-now"] as const;
    const fromKnown = [line(known)];
    const { best, savingsPaise } = optimizeBasket({
      cart: fromKnown,
      offers,
      connected,
      unconfirmed: [],
      now,
    });
    assert.equal(best?.orders[0]?.provider, "amazon-now");
    assert.equal(savingsPaise, 0);
    assert.equal(
      autoAdjust(fromKnown, offers, connected, [], now).single?.provider,
      "amazon-now",
    );
    const fromUnknown = [line(unknown)];
    const summary = cartSummary(fromUnknown);
    assert.deepEqual([summary.fees, summary.total], [null, null]);
    const advice = basketAdvice(fromUnknown, offers, connected, [], now);
    assert.equal(advice.suggestion, undefined);
    assert.equal(advice.plan, undefined);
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
    const result = optimizeBasket({
      cart: [line(from)],
      offers: [jiomart, amazonNow],
      connected: ["jiomart", "amazon-now"],
      unconfirmed: [],
      now,
      fees: rules("jiomart", read),
    });
    const { best, savingsPaise } = result;
    return [best?.orders[0]?.provider, best?.totalPaise, savingsPaise];
  };
  const wins = ["jiomart", 6600, 2400];
  // The page showed "Minimum order value ₹199" next to "To Pay ₹66.00" and no bill, so the estimate stays.
  assert.deepEqual(best({ state: "unclear", paise: 19900 }), wins);
  assert.deepEqual(best({ state: "unknown" }), wins);
  const known = { state: "known", paise: 19900 } as const;
  assert.deepEqual(best(known), ["amazon-now", 9000, 0]);
  assert.deepEqual(best({ ...known, paise: 3600 }), wins);
  // A cart the store would refuse has no total to save on.
  assert.deepEqual(best(known, jiomart), ["amazon-now", 9000, null]);
});

test("a read bill replaces the guide's free-delivery limit", () => {
  const rule = { ...FEE_CONFIG.stores.jiomart, bill: bill() };
  assert.equal(freeAt(rule, 8600), null);
  assert.equal(freeAt(rule, 8700), 19900);
});

test("a store with read fees can win a plan, and loses it without its bill", () => {
  const blinkit = at("blinkit", "86");
  const amazonNow = at("amazon-now", "100");
  const cart = [line(amazonNow)];
  const offers = [blinkit, amazonNow];
  const connected = ["blinkit", "amazon-now"] as const;
  const advice = (read: CartBill) =>
    basketAdvice(cart, offers, connected, [], now, rules("blinkit", read));
  const { suggestion, plan } = advice(bill());
  assert.equal(suggestion?.savingsPaise, 1700);
  assert.equal(plan?.single?.provider, "blinkit");
  assert.equal(plan?.split?.totalPaise, 11300);
  const without = advice(bill({ itemsPaise: null }));
  assert.equal(without.suggestion, undefined);
  assert.equal(without.plan?.split?.orders[0]?.provider, "amazon-now");
});

test("a comparison names its limit unless every fee was read, and an unknown fee says nothing", () => {
  const limit = "on items and estimated fees. Other charges not known.";
  assert.equal(claim(["read", "unknown", "estimated"]), undefined);
  const partly = claim(["read", "estimated"]);
  assert.equal(partly?.lowest, `Lowest of the 2 stores checked, ${limit}`);
  assert.equal(partly?.difference("₹5 less"), `₹5 less ${limit}`);
  const full = claim(["read", "read"]);
  assert.equal(full?.lowest, "Lowest of the 2 stores checked, in total.");
  assert.equal(claim(["read"])?.lowest, undefined);
  assert.equal(
    claim(PROVIDERS.map(() => "read" as const))?.lowest,
    "Lowest in total.",
  );
  // No store's guide covers other charges, so with the real settings nothing may be claimed plainly.
  for (const provider of PROVIDERS)
    for (const amount of [5000, 25000])
      assert.notEqual(
        feeState(FEE_CONFIG.stores[provider], amount),
        "read",
        provider,
      );
});

test("a saving and the lowest plan from guide fees name their limit, against the cart and against one store", () => {
  const jiomart = at("jiomart", "60");
  const amazonNow = at("amazon-now", "36");
  const connected = ["jiomart", "amazon-now"] as const;
  const limit = "on items and estimated fees. Other charges not known.";
  const { difference, actions, lowest } = optimizeBasket({
    cart: [line(jiomart)],
    offers: [jiomart, amazonNow],
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(difference, `₹24 less than your cart now ${limit}`);
  assert.ok(actions[0]?.includes(difference));
  assert.equal(lowest, `Lowest of the 2 stores checked, ${limit}`);
  const pinned = basketAdvice(
    [{ ...line(jiomart), pinned: true }],
    [jiomart, amazonNow],
    connected,
    [],
    now,
  );
  assert.equal(
    pinned.plan?.pinned,
    `Pinned items cost ₹24 more than all from Amazon Now ${limit}`,
  );
  assert.equal(pinned.plan?.single?.feeState, "estimated");
});

const LIMIT = "on items and estimated fees. Other charges not known.";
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
  assert.ok(best?.totalPaise, "there is a plan to speak about");
  return [lowest, leftOut(left, answered)];
}

test("a basket is plainly the lowest only when all seven stores were compared", () => {
  const fees = {
    ...FEE_CONFIG.stores,
    blinkit: FEE_CONFIG.stores.jiomart,
    zepto: FEE_CONFIG.stores.jiomart,
  };
  assert.deepEqual(verdict(everywhere, { fees }), [`Lowest ${LIMIT}`, ""]);
});

test("the unknown fees of Blinkit and Zepto leave them out of the number, with the reason, even where their items cost least", () => {
  assert.deepEqual(verdict(everywhere), [
    `Lowest of the 5 stores checked, ${LIMIT}`,
    "Left out: Blinkit (fees not known), Zepto (fees not known).",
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
  const claimed = `Lowest of the 3 stores checked, ${LIMIT}`;
  assert.deepEqual(
    verdict(offers, { cart, answered: ["bigbasket", "jiomart"] }),
    [
      claimed,
      "Left out: Blinkit (fees not known), Zepto (fees not known), BigBasket (1 of 2 items), JioMart (1 of 2 items).",
    ],
  );
  // JioMart gave a price for the milk, but no answer about the bread: that is no missing item.
  assert.deepEqual(verdict(offers, { cart, answered: ["bigbasket"] }), [
    claimed,
    "Left out: Blinkit (fees not known), Zepto (fees not known), BigBasket (1 of 2 items). Not compared: JioMart.",
  ]);
});

test("an unconfirmed area, old prices and two branches each leave a store out for that reason", () => {
  const old = new Date(now.getTime() - 31 * 60_000).toISOString();
  const offers = everywhere.map((offer) =>
    offer.provider === "jiomart" ? { ...offer, observedAt: old } : offer,
  );
  offers.push({ ...at("bigbasket", "50"), storeId: "other" });
  assert.deepEqual(verdict(offers, { unconfirmed: ["instamart"] }), [
    `Lowest of the 2 stores checked, ${LIMIT}`,
    "Left out: Blinkit (fees not known), Zepto (fees not known), Instamart (location not confirmed), BigBasket (prices from two branches), JioMart (prices out of date).",
  ]);
});

test("a store is not compared only if it gave no answer; one that answered without the item has 0 of 1", () => {
  const offers = everywhere.filter(({ provider }) =>
    ["instamart", "amazon-now", "jiomart"].includes(provider),
  );
  const claimed = `Lowest of the 3 stores checked, ${LIMIT}`;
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
  const offers = [at("amazon-now", "64"), at("blinkit", "60")];
  assert.deepEqual(verdict(offers), [
    undefined,
    "Left out: Blinkit (fees not known). Not compared: Zepto, Instamart, BigBasket, Flipkart Minutes, JioMart.",
  ]);
});

test("a plan split over two stores, or held by a pin, is never called the lowest", () => {
  const cart = [
    line(at("amazon-now", "300")),
    line(bread("amazon-now", "400")),
  ];
  const offers = [
    at("amazon-now", "300"),
    bread("amazon-now", "400"),
    at("jiomart", "400"),
    bread("jiomart", "300"),
  ];
  assert.equal(verdict(offers, { cart })[0], undefined);
  const pinned = [{ ...line(at("amazon-now", "64")), pinned: true as const }];
  const [claimed, left] = verdict(everywhere, { cart: pinned });
  assert.equal(claimed, undefined);
  assert.equal(
    left,
    "Left out: Blinkit (fees not known), Zepto (fees not known).",
  );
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
  assert.equal(plan?.split?.totalPaise, 9000);
  assert.equal(plan?.lowest, undefined);
  twin.priceInr = "70";
  assert.equal(
    verdict(offers, { cart })[0],
    `Lowest of the 2 stores checked, ${LIMIT}`,
  );
});

test("a store that refuses so small an order is left out of the number", () => {
  const fees = rules(
    "jiomart",
    bill({ itemsPaise: null, minimum: { state: "known", paise: 19900 } }),
  );
  assert.deepEqual(verdict(everywhere, { fees }), [
    `Lowest of the 4 stores checked, ${LIMIT}`,
    "Left out: Blinkit (fees not known), Zepto (fees not known), JioMart (order too small).",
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
  const { split } = autoAdjust(
    [line(zepto)],
    [zepto, at("jiomart", "36")],
    ["jiomart", "zepto"],
    [],
    now,
    rules(
      "jiomart",
      bill({ itemsPaise: null, minimum: { state: "unclear", paise: 19900 } }),
    ),
  );
  assert.equal(
    split?.orders[0]?.minimumNote,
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
  const { best, savingsPaise, left } = optimizeBasket({
    cart: [line(amazonNow)],
    offers: [jiomart, amazonNow],
    connected: ["jiomart", "amazon-now"],
    unconfirmed: [],
    now,
  });
  assert.equal(best?.orders[0]?.provider, "jiomart");
  assert.deepEqual([best?.totalPaise, savingsPaise], [6600, 2400]);
  assert.match(best?.orders[0]?.minimumNote ?? "", /minimum order of ₹199/);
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
