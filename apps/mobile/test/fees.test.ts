import assert from "node:assert/strict";
import test from "node:test";
import {
  type CartBill,
  FEE_CONFIG,
  feeLines,
  feesFor,
  freeAt,
  type Minimum,
} from "../basket/fees.ts";
import { optimizeBasket } from "../basket/index.ts";
import type { Provider, ReviewItem } from "../capture.ts";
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
