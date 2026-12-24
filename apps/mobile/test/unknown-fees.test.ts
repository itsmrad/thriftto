import assert from "node:assert/strict";
import test from "node:test";
import { FEE_CONFIG, feeLines, feeNote, feesFor } from "../basket/fees.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import { basketAdvice, cartSummary, feesKnown } from "../shopping.ts";

const now = new Date("2026-12-24T10:00:00Z");
const milk = (provider: Provider, priceInr: string): ReviewItem => ({
  id: `${provider}:1`,
  provider,
  productId: "1",
  productUrl: `https://${provider}.example/1`,
  storeId: "web",
  label: "Milk",
  variant: "Toned",
  pack: "500 ml",
  priceInr,
  available: true,
  sku: "milk",
  needsSkuMapping: true,
  observedAt: now.toISOString(),
  pin: "122002",
});
const line = (item: ReviewItem) => ({
  ...item,
  key: item.id,
  quantity: 1,
  added: 0,
});

test("with the real settings no store's fee is known, at any amount", () => {
  for (const provider of PROVIDERS)
    for (const amount of [0, 5000, 9900, 25000, 1_000_000]) {
      const rule = FEE_CONFIG.stores[provider];
      assert.equal(feesFor(rule, amount), null, provider);
      const lines = Object.values(feeLines(rule, amount));
      assert.ok(lines.every(({ state }) => state === "unknown"));
      assert.equal(
        feeNote(lines),
        "The store shows its fees and the final amount.",
      );
    }
});

test("with the real settings a cart has no total, whatever store it is from", () => {
  const offers = PROVIDERS.map((p, i) => milk(p, String(90 - i)));
  for (const offer of offers) {
    const cart = [line(offer)];
    const summary = cartSummary(cart);
    assert.deepEqual([summary.total, summary.state], [null, "unknown"]);
    assert.equal(
      feesKnown(summary),
      `₹${offer.priceInr} items · fees not known`,
    );
    const [store] = summary.stores;
    assert.equal(store?.threshold, null);
    assert.equal(
      store?.minimumNote,
      offer.provider === "jiomart"
        ? "JioMart mentions a minimum order of ₹199. It may refuse a smaller one."
        : undefined,
    );
  }
});

test("with the real settings no basket is suggested", () => {
  const offers = PROVIDERS.map((p, i) => milk(p, String(90 - i)));
  for (const offer of offers) {
    const advice = basketAdvice([line(offer)], offers, PROVIDERS, [], now);
    assert.deepEqual(
      [advice.suggestion, advice.plan],
      [undefined, undefined],
      offer.provider,
    );
  }
});
