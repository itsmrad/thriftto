import assert from "node:assert/strict";
import test from "node:test";
import { FEE_CONFIG, feesFor } from "../basket/fees.ts";
import { optimizeBasket } from "../basket/index.ts";
import type { Provider, ReviewItem } from "../capture.ts";
import { autoAdjust, basketAdvice, cartSummary } from "../shopping.ts";

const now = new Date("2026-12-22T10:00:00Z");
const at = (provider: Provider, priceInr: string): ReviewItem => ({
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
