import assert from "node:assert/strict";
import "./known-fees.ts";
import test from "node:test";
import { optimizeBasket, startRecheck } from "../basket/index.ts";
import { PROVIDERS, type ReviewItem } from "../capture.ts";
import type { Job } from "../search.ts";
import {
  autoAdjust,
  basketAdvice,
  currentPrice,
  recheckQueue,
  refreshPrices,
} from "../shopping.ts";

const now = new Date("2026-12-15T10:00:00Z");
const milk: ReviewItem = {
  id: "blinkit:123",
  provider: "blinkit",
  productId: "123",
  storeId: "branch-a",
  label: "Milk",
  pack: "500 ml",
  variant: "Toned",
  priceInr: "150",
  available: true,
  observedAt: new Date(now.getTime() - 1000).toISOString(),
  pin: "110001",
  productUrl: "https://blinkit.com/prn/milk/prid/123",
  needsSkuMapping: true,
  sku: "milk",
};
const line = { ...milk, key: milk.id, quantity: 1, added: 0 };

test("stock-out supersedes a refresh regardless of result order, but a miss leaves the cart alone", () => {
  const sold = { ...milk, available: false, observedAt: now.toISOString() };
  for (const items of [
    [milk, sold],
    [sold, milk],
    [milk, { ...sold, observedAt: milk.observedAt }],
  ]) {
    const result = refreshPrices([line], [milk], items, now);
    assert.equal(result.offers.length, 1);
    assert.equal(result.offers[0]?.available, false);
    assert.deepEqual(result.unavailable, ["Milk"]);
    assert.ok(result.next[0]);
    assert.equal(currentPrice(result.next[0], milk.pin, now), false);
  }
  assert.equal(refreshPrices([line], [milk], [], now).next[0], line);
  assert.equal(
    refreshPrices([line], [milk], [{ ...sold, storeId: "other" }], now).next[0],
    line,
  );
});

test("refresh prioritizes expired lines, dedupes equivalent Zepto targets and bounds every continuation", () => {
  const cart = Array.from({ length: 31 }, (_, i) => ({
    ...line,
    label: `Item ${i}`,
    key: `blinkit:${i}`,
    observedAt: i === 30 ? "2020-01-01T00:00:00Z" : milk.observedAt,
  }));
  const queue = recheckQueue(cart, PROVIDERS, now);
  assert.deepEqual(queue[0]?.keys, ["blinkit:30"]);
  const packs = recheckQueue(
    [line, { ...line, pack: "1 l", key: "blinkit:456" }],
    ["zepto"],
    now,
  );
  assert.equal(packs.length, 1);
  assert.equal(packs[0]?.keys.length, 2);
  const completed = new Set<string>();
  while (queue.length) {
    let mounted: readonly Job[] = [];
    let count = 0;
    const run = startRecheck({
      cart,
      connected: PROVIDERS,
      parallel: 100,
      jobs: queue,
      mount: (jobs) => {
        mounted = jobs;
        assert.ok(jobs.length <= 2);
      },
      update: (job) => {
        completed.add(job.id);
        count++;
      },
      done: () => {},
    });
    while (mounted[0])
      run.event(mounted[0].id, { type: "error", url: mounted[0].url });
    assert.equal(count, Math.min(queue.length, 14));
    queue.splice(0, count);
  }
  assert.equal(completed.size, 31 * PROVIDERS.length);
});

test("a store that shows another place loses its waiting searches at once; the others go on", () => {
  const cart = [line, { ...line, key: "blinkit:456", label: "Bread" }];
  const seen: string[] = [];
  const away: string[] = [];
  let mounted: readonly Job[] = [];
  const run = startRecheck({
    cart,
    connected: ["blinkit", "zepto"],
    mount: (jobs) => {
      mounted = jobs;
      for (const { id } of jobs) if (!seen.includes(id)) seen.push(id);
    },
    update: () => {},
    away: (job) => away.push(job.provider),
    done: () => {},
  });
  const first = mounted.find((job) => job.provider === "blinkit");
  assert.ok(first);
  run.event(first.id, {
    type: "message",
    url: first.url,
    data: "",
    away: true,
  });
  while (mounted[0])
    run.event(mounted[0].id, { type: "error", url: mounted[0].url });
  assert.deepEqual(away, ["blinkit"]);
  assert.equal(seen.length, 3);
});

test("uncertain lines stay fixed; unresolved or inapplicable plans have no price card", () => {
  const uncertain = { ...line, uncertain: true as const };
  const offers = [
    milk,
    { ...milk, provider: "zepto" as const, priceInr: "50" },
  ];
  const connected = PROVIDERS;
  assert.equal(
    optimizeBasket({
      cart: [uncertain],
      offers,
      connected,
      unconfirmed: [],
      now,
    }).best?.orders[0]?.provider,
    "blinkit",
  );
  assert.equal(
    autoAdjust([uncertain], offers, connected, [], now).split,
    undefined,
  );
  for (const item of [
    uncertain,
    { ...line, added: 1 },
    line,
    { ...line, priceInr: "1" },
  ]) {
    const advice = basketAdvice([item], offers, connected, [], now);
    assert.equal(advice.suggestion, undefined);
    assert.equal(advice.plan, undefined);
  }
  assert.equal(
    basketAdvice([line], [milk], connected, [], now).plan?.split?.totalPaise,
    18900,
  );
});

test("a rechecked price from an unconfirmed store is kept but suggests no move", () => {
  const cheap: ReviewItem = {
    ...milk,
    id: "zepto:9",
    productId: "0a1b2c3d-1111-2222-3333-000000000009",
    productUrl:
      "https://www.zepto.com/pn/milk/pvid/0a1b2c3d-1111-2222-3333-000000000009",
    provider: "zepto",
    priceInr: "100",
  };
  const { next, offers } = refreshPrices([line], [milk], [milk, cheap], now);
  assert.equal(offers.length, 2);
  const advice = (unconfirmed: ReviewItem["provider"][]) =>
    basketAdvice(next, offers, PROVIDERS, unconfirmed, now);
  assert.equal(advice(["zepto"]).suggestion, undefined);
  assert.equal(advice(["zepto"]).plan?.split?.orders[0]?.provider, "blinkit");
  assert.equal(advice([]).suggestion?.moves[0]?.to, "zepto");
  assert.equal(advice(["blinkit", "zepto"]).plan, undefined);
});
