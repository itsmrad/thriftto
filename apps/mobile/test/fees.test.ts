import assert from "node:assert/strict";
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
import { autoAdjust, basketAdvice, cartSummary } from "../shopping.ts";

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

test("unknown Blinkit fees never count as nothing: it wins no plan and has no total", () => {
  for (const amount of [100, 9900, 1_000_000])
    assert.equal(feesFor(FEE_CONFIG.stores.blinkit, amount), null);
  const blinkit = at("blinkit", "1");
  const zepto = at("zepto", "60");
  const offers = [blinkit, zepto];
  const connected = ["blinkit", "zepto"] as const;
  const fromZepto = [line(zepto)];
  const { best, savingsPaise } = optimizeBasket({
    cart: fromZepto,
    offers,
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(best?.orders[0]?.provider, "zepto");
  assert.equal(savingsPaise, 0);
  assert.equal(
    autoAdjust(fromZepto, offers, connected, [], now).single?.provider,
    "zepto",
  );
  const fromBlinkit = [line(blinkit)];
  const summary = cartSummary(fromBlinkit);
  assert.deepEqual([summary.fees, summary.total], [null, null]);
  const advice = basketAdvice(fromBlinkit, offers, connected, [], now);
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
  const zepto = at("zepto", "60");
  const best = (minimum: Minimum, from = zepto) => {
    const read = bill({
      itemsPaise: null,
      fees: { delivery: null, handling: null, smallCart: null, other: null },
      minimum,
    });
    const result = optimizeBasket({
      cart: [line(from)],
      offers: [jiomart, zepto],
      connected: ["jiomart", "zepto"],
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
  assert.deepEqual(best(known), ["zepto", 9000, 0]);
  assert.deepEqual(best({ ...known, paise: 3600 }), wins);
  // A cart the store would refuse has no total to save on.
  assert.deepEqual(best(known, jiomart), ["zepto", 9000, null]);
});

test("a read bill replaces the guide's free-delivery limit", () => {
  const rule = { ...FEE_CONFIG.stores.jiomart, bill: bill() };
  assert.equal(freeAt(rule, 8600), null);
  assert.equal(freeAt(rule, 8700), 19900);
});

test("a store with read fees can win a plan, and loses it without its bill", () => {
  const blinkit = at("blinkit", "86");
  const zepto = at("zepto", "100");
  const cart = [line(zepto)];
  const offers = [blinkit, zepto];
  const connected = ["blinkit", "zepto"] as const;
  const advice = (read: CartBill) =>
    basketAdvice(cart, offers, connected, [], now, rules("blinkit", read));
  const { suggestion, plan } = advice(bill());
  assert.equal(suggestion?.savingsPaise, 1700);
  assert.equal(plan?.single?.provider, "blinkit");
  assert.equal(plan?.split?.totalPaise, 11300);
  const without = advice(bill({ itemsPaise: null }));
  assert.equal(without.suggestion, undefined);
  assert.equal(without.plan?.split?.orders[0]?.provider, "zepto");
});

test("a comparison names its limit unless every fee was read, and an unknown fee says nothing", () => {
  const limit = "on items and estimated fees. Other charges not known.";
  assert.equal(claim(["read", "unknown", "estimated"]), undefined);
  const partly = claim(["read", "estimated"]);
  assert.equal(partly?.plain, false);
  assert.equal(partly?.lowest, `Lowest ${limit}`);
  assert.equal(partly?.difference("₹5 less"), `₹5 less ${limit}`);
  const full = claim(["read", "read"]);
  assert.equal(full?.plain, true);
  assert.equal(full?.lowest, "Lowest in total.");
  // No store's guide covers other charges, so with the real settings nothing may be claimed plainly.
  for (const provider of PROVIDERS)
    for (const amount of [5000, 25000])
      assert.ok(
        !claim([feeState(FEE_CONFIG.stores[provider], amount)])?.plain,
        provider,
      );
});

test("a saving and the lowest plan from guide fees name their limit, against the cart and against one store", () => {
  const jiomart = at("jiomart", "60");
  const zepto = at("zepto", "36");
  const connected = ["jiomart", "zepto"] as const;
  const limit = "on items and estimated fees. Other charges not known.";
  const { difference, actions, lowest } = optimizeBasket({
    cart: [line(jiomart)],
    offers: [jiomart, zepto],
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(difference, `₹24 less than your cart now ${limit}`);
  assert.ok(actions[0]?.includes(difference));
  assert.equal(lowest, `Lowest ${limit}`);
  const pinned = basketAdvice(
    [{ ...line(jiomart), pinned: true }],
    [jiomart, zepto],
    connected,
    [],
    now,
  );
  assert.equal(
    pinned.plan?.pinned,
    `Pinned items cost ₹24 more than all from Zepto ${limit}`,
  );
  assert.equal(pinned.plan?.single?.feeState, "estimated");
});

test("a store with unknown fees that could be lower takes the lowest claim away and is named", () => {
  const zepto = at("zepto", "60");
  const plan = (blinkit: string) => {
    const { lowest, uncompared } = optimizeBasket({
      cart: [line(zepto)],
      offers: [zepto, at("blinkit", blinkit)],
      connected: ["blinkit", "zepto"],
      unconfirmed: [],
      now,
    });
    return [!!lowest, uncompared];
  };
  // Zepto costs ₹90 with its estimated fee.
  assert.deepEqual(plan("45"), [
    false,
    "Not compared, fees not known: Blinkit.",
  ]);
  assert.deepEqual(plan("90"), [true, undefined]);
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

test("a total starts with only what is certain when one store's fees are unknown", () => {
  const { from, total } = cartSummary([
    line(at("blinkit", "45")),
    line(at("jiomart", "60")),
  ]);
  // JioMart's ₹30 is our estimate, so it is no part of the least to pay.
  assert.deepEqual([from, total], [10500, null]);
});
