import assert from "node:assert/strict";
import "./known-fees.ts";
import test from "node:test";
import {
  FEE_CONFIG,
  feeNote,
  feesFor,
  optimizeBasket,
  planRecheck,
  startRecheck,
} from "../basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import type { CartItem } from "../cart.ts";
import type { Job } from "../search.ts";

const now = new Date("2026-12-15T10:00:00.000Z");
const connected = PROVIDERS;
function offer(provider: Provider, price: number, label = "Milk"): ReviewItem {
  return {
    provider,
    productId: label,
    id: `${provider}:${label}`,
    storeId: "web",
    sku: `${provider}:${label}`,
    productUrl: "https://example.org/product",
    label,
    variant: label,
    pack: "500 ml",
    available: true,
    priceInr: String(price),
    observedAt: now.toISOString(),
    needsSkuMapping: true,
  };
}
function line(o: ReviewItem, quantity = 1): CartItem {
  return { ...o, key: o.id, quantity, added: 0 };
}

test("fee tiers are inclusive at the threshold", () => {
  const { stores } = FEE_CONFIG;
  for (const store of PROVIDERS) {
    const rule = stores[store];
    assert.equal(feesFor(rule, rule.freeAtPaise as number), rule.handlingPaise);
  }
  assert.equal(feesFor(stores.bigbasket, 9899), 4800);
  assert.equal(feesFor(stores.bigbasket, 9900), 1700);
  assert.equal(feesFor(stores.bigbasket, 19900), 800);
  assert.equal(feesFor(stores.blinkit, 9900), 3900);
});

test("only fresh, connected, in-stock, exact product and pack offers qualify", () => {
  const milk = offer("blinkit", 250);
  const other = offer("zepto", 210);
  const input = { cart: [line(milk)], connected, unconfirmed: [], now };
  const best = (change: Partial<Parameters<typeof optimizeBasket>[0]>) => {
    const { best } = optimizeBasket({
      ...input,
      offers: [milk, other],
      ...change,
    });
    return [best?.provider, best?.itemsPaise];
  };
  assert.deepEqual(best({}), ["zepto", 21000]);
  for (const invalid of [
    { available: false },
    { pack: "1 l" },
    { variant: "Sweetened" },
    { label: "Chocolate Milk" },
    { priceInr: "-1" },
    { priceInr: "0" },
    { observedAt: "invalid" },
    { observedAt: "2026-12-15T09:29:59Z" },
  ])
    assert.deepEqual(best({ offers: [milk, { ...other, ...invalid }] }), [
      "blinkit",
      25000,
    ]);
  assert.deepEqual(best({ connected: ["blinkit"] }), ["blinkit", 25000]);
  assert.deepEqual(best({ cart: [{ ...line(milk), added: 1 }] }), [
    "blinkit",
    25000,
  ]);
  const edge = { pack: "500ml", observedAt: "2026-12-15T09:30:00Z" };
  assert.deepEqual(best({ offers: [milk, { ...other, ...edge }] }), [
    "zepto",
    21000,
  ]);
  assert.deepEqual(best({ cart: [] }), [undefined, undefined]);
});

test("stale baseline or newer sold-out observation is no price to compare with", () => {
  const milk = offer("blinkit", 300);
  const input = { cart: [line(milk)], connected, unconfirmed: [], now };
  const stale = { ...milk, observedAt: "2026-12-15T08:00:00Z" };
  const result = optimizeBasket({
    ...input,
    offers: [stale, offer("zepto", 200)],
  });
  assert.deepEqual(result.stale, [milk.id]);
  assert.equal(result.current, null);
  assert.equal(result.best?.itemsPaise, 20000);
  assert.equal(
    optimizeBasket({ ...input, offers: [{ ...milk, available: false }, stale] })
      .best,
    undefined,
  );
});

test("30 lines across seven stores choose one store, whatever the order of the offers", () => {
  const cart = Array.from({ length: 30 }, (_, i) =>
    line(offer("blinkit", 60, `Item ${i}`)),
  );
  const offers = cart.flatMap((item, i) =>
    connected.map((p, j) =>
      offer(p, j === 1 + (i % 3) ? 50 : 60 - (j % 2), item.label),
    ),
  );
  const result = optimizeBasket({
    cart,
    offers,
    connected,
    unconfirmed: [],
    now,
  });
  // Ten items for 50 at each of three stores; Zepto and BigBasket sell the rest for 59.
  assert.equal(result.best?.provider, "zepto");
  assert.equal(result.best?.itemsPaise, 168000);
  assert.deepEqual(
    optimizeBasket({
      cart,
      offers: offers.reverse(),
      connected,
      unconfirmed: [],
      now,
    }),
    result,
  );
});

test("rechecks dedupe and cap products, search only connected stores, and cancel without retries", () => {
  const cart = Array.from({ length: 35 }, (_, i) =>
    line(offer("blinkit", 60, `Item ${i}`)),
  );
  const jobs = planRecheck([...cart, ...cart], ["zepto", "zepto", "blinkit"]);
  assert.equal(jobs.length, 14);
  assert.equal(new Set(jobs.map((j) => j.url)).size, 14);
  assert.ok(jobs.every((j) => j.kind === "search"));
  let mounted: readonly Job[] = [];
  let completed = 0;
  const run = startRecheck({
    cart: cart.slice(0, 1),
    connected: ["zepto"],
    mount: (active) => {
      mounted = active;
    },
    update: () => {},
    done: (items) => {
      assert.deepEqual(items, []);
      completed++;
    },
  });
  const job = mounted[0];
  assert.ok(job);
  run.event(job.id, { type: "error", url: job.url });
  assert.equal(completed, 1);
  assert.equal(mounted.length, 0);
  const cancelled = startRecheck({
    cart,
    connected,
    mount: (active) => {
      mounted = active;
    },
    update: () => {},
    done: () => assert.fail(),
  });
  assert.equal(mounted.length, 2);
  cancelled.cancel();
  assert.equal(mounted.length, 0);
});

const pantry = (
  zepto: number,
  blinkit: number,
  minutes: number,
  label: string,
) => [
  offer("zepto", zepto, label),
  offer("blinkit", blinkit, label),
  offer("flipkart-minutes", minutes, label),
];
const split = [
  ...pantry(196, 230, 230, "Ghee"),
  ...pantry(280, 210, 240, "Atta"),
  ...pantry(130, 130, 99, "Oil"),
];
const autoCart = () =>
  ["Ghee", "Atta", "Oil"].map((label) =>
    line(
      split.find(
        (o) => o.label === label && o.provider === "blinkit",
      ) as ReviewItem,
    ),
  );

test("stores missing an item or holding stale prices never win", () => {
  const old = new Date(now.getTime() - 31 * 60_000).toISOString();
  const offers = split
    .filter((o) => !(o.provider === "zepto" && o.label === "Atta"))
    .map((o) =>
      o.provider === "flipkart-minutes" ? { ...o, observedAt: old } : o,
    );
  const best = (
    offers: ReviewItem[],
    stores: readonly Provider[] = connected,
  ) =>
    optimizeBasket({
      cart: autoCart(),
      offers,
      connected: stores,
      unconfirmed: [],
      now,
    }).best?.provider;
  assert.equal(best(split), "flipkart-minutes");
  assert.equal(best(offers), "blinkit");
  assert.equal(best(offers, ["zepto"]), undefined);
});

test("a price from an unconfirmed store never decides the store", () => {
  const dear = offer("zepto", 250);
  const cheap = offer("blinkit", 200);
  const offers = [dear, cheap];
  const plan = (unconfirmed: Provider[], cart = [line(dear)]) =>
    optimizeBasket({ cart, offers, connected, unconfirmed, now });
  assert.equal(plan(["blinkit"]).best?.provider, "zepto");
  assert.equal(plan([]).best?.provider, "blinkit");
  assert.equal(plan([...PROVIDERS]).best, undefined);
  assert.equal(plan(["blinkit"], [line(cheap)]).current, null);
});

test("a cart line with an old price stops the plan and is named", () => {
  const old = new Date(now.getTime() - 31 * 60_000).toISOString();
  const pin = "560001";
  const milk = { ...offer("zepto", 40), pin };
  const { best, lowest, stale } = optimizeBasket({
    cart: [{ ...line(milk), observedAt: old }],
    offers: [milk, { ...offer("jiomart", 30), pin }],
    connected,
    unconfirmed: [],
    now,
  });
  assert.deepEqual(
    [best, lowest, stale],
    [undefined, undefined, ["zepto:Milk"]],
  );
});

test("the note under a total says whether its fees were read or are left to the store", () => {
  const read = { state: "read", paise: 900, observedAt: "" } as const;
  const unknown = { state: "unknown", paise: null } as const;
  assert.match(feeNote([read, read]), /^Fees read from your store cart/);
  assert.equal(
    feeNote([read, unknown]),
    "The store shows its fees and the final amount.",
  );
});
