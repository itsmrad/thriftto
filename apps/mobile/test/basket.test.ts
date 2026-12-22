import assert from "node:assert/strict";
import "./known-fees.ts";
import test from "node:test";
import { splitRequest } from "../assist.ts";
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
import { autoAdjust } from "../shopping.ts";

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

test("all fee estimates cite the store guide; tiers are inclusive at the threshold", () => {
  const { stores } = FEE_CONFIG;
  for (const store of PROVIDERS) {
    const rule = stores[store];
    assert.ok(
      rule.estimated && rule.source.startsWith("https://") && rule.asOf,
    );
    assert.equal(feesFor(rule, rule.freeAtPaise as number), rule.handlingPaise);
  }
  assert.equal(feesFor(stores.bigbasket, 9899), 4800);
  assert.equal(feesFor(stores.bigbasket, 9900), 1700);
  assert.equal(feesFor(stores.bigbasket, 19900), 800);
  assert.equal(feesFor(stores.blinkit, 9900), 3900);
});

test("a higher observed item price can reduce the total at exactly free delivery", () => {
  const milk = offer("blinkit", 12);
  const bread = offer("zepto", 169, "Bread");
  const flour = offer("blinkit", 250, "Flour");
  const result = optimizeBasket({
    cart: [line(milk, 2), line(bread), line(flour)],
    offers: [milk, offer("zepto", 15), bread, flour],
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(result.current?.totalPaise, 48200);
  assert.equal(result.best?.totalPaise, 45800);
  assert.equal(result.savingsPaise, 2400);
  assert.deepEqual(result.actions, [
    "Move Milk 500 ml ×2 from Blinkit to Zepto. ₹24 less than your cart now on items and estimated fees. Other charges not known. Estimated free delivery on Zepto.",
  ]);
  assert.equal(result.exact, true);
});

test("two moves share a single fee saving, never a per-line promise", () => {
  const a = offer("blinkit", 25);
  const b = offer("blinkit", 25, "Bread");
  const c = offer("zepto", 139, "Rice");
  const d = offer("blinkit", 250, "Flour");
  const result = optimizeBasket({
    cart: [a, b, c, d].map((o) => line(o)),
    offers: [a, b, c, d, offer("zepto", 30), offer("zepto", 30, "Bread")],
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(result.savingsPaise, 2000);
  assert.deepEqual(result.actions, [
    "Move Milk 500 ml ×1 from Blinkit to Zepto; Move Bread 500 ml ×1 from Blinkit to Zepto. ₹20 less than your cart now on items and estimated fees. Other charges not known. Estimated free delivery on Zepto.",
  ]);
});

test("only fresh, connected, in-stock, exact product and pack offers qualify", () => {
  const milk = offer("blinkit", 250);
  const other = offer("zepto", 210);
  const input = { cart: [line(milk)], connected, unconfirmed: [], now };
  for (const invalid of [
    { available: false },
    { pack: "1 l" },
    { variant: "Sweetened" },
    { label: "Chocolate Milk" },
    { priceInr: "-1" },
    { observedAt: "invalid" },
    { observedAt: "2026-12-15T09:29:59Z" },
  ]) {
    const result = optimizeBasket({
      ...input,
      offers: [milk, { ...other, ...invalid }],
    });
    assert.equal(result.savingsPaise, 0);
    assert.deepEqual(result.actions, []);
  }
  assert.equal(
    optimizeBasket({ ...input, connected: ["blinkit"], offers: [milk, other] })
      .best?.totalPaise,
    25900,
  );
  assert.equal(
    optimizeBasket({
      ...input,
      offers: [milk, other],
      cart: [{ ...line(milk), added: 1 }],
    }).savingsPaise,
    0,
  );
  assert.equal(
    optimizeBasket({
      ...input,
      offers: [
        milk,
        { ...other, pack: "500ml", observedAt: "2026-12-15T09:30:00Z" },
      ],
    }).savingsPaise,
    4900,
  );
});

test("stale baseline or newer sold-out observation cannot generate savings", () => {
  const milk = offer("blinkit", 300);
  const input = { cart: [line(milk)], connected, unconfirmed: [], now };
  const stale = { ...milk, observedAt: "2026-12-15T08:00:00Z" };
  const result = optimizeBasket({
    ...input,
    offers: [stale, offer("zepto", 200)],
  });
  assert.deepEqual(result.stale, [milk.id]);
  assert.equal(result.savingsPaise, null);
  assert.equal(result.best?.totalPaise, 20000);
  assert.equal(
    optimizeBasket({ ...input, offers: [{ ...milk, available: false }, stale] })
      .best,
    null,
  );
});

test("unknown fees are not free and do not produce invented savings", () => {
  const milk = offer("blinkit", 200);
  const fees = {
    ...FEE_CONFIG.stores,
    blinkit: { ...FEE_CONFIG.stores.blinkit, handlingPaise: null },
  };
  const input = {
    cart: [line(milk)],
    connected,
    unconfirmed: [],
    now,
    fees,
  };
  const result = optimizeBasket({
    ...input,
    offers: [milk, offer("zepto", 240)],
  });
  assert.equal(result.best?.totalPaise, 24000);
  assert.equal(result.current?.totalPaise, null);
  assert.equal(result.savingsPaise, null);
  assert.equal(
    optimizeBasket({ ...input, offers: [milk] }).best?.totalPaise,
    null,
  );
});

test("ties keep current store; single-store nudges require a strict net benefit", () => {
  const milk = offer("zepto", 199);
  assert.equal(
    optimizeBasket({
      cart: [line(milk)],
      connected,
      unconfirmed: [],
      now,
      offers: [offer("jiomart", 199), milk],
    }).best?.orders[0]?.provider,
    "zepto",
  );
  for (const price of [169, 169.01, 199]) {
    const o = offer("zepto", price);
    assert.deepEqual(
      optimizeBasket({
        cart: [line(o)],
        connected: ["zepto"],
        unconfirmed: [],
        now,
        offers: [o],
      }).nudges,
      price === 169.01
        ? ["Add ₹29.99 more on Zepto for free delivery, by our estimate."]
        : [],
    );
  }
});

test("default three orders; no partial plan if impossible", () => {
  const offers = connected.slice(0, 4).map((p) => offer(p, 300, p));
  const input = {
    cart: offers.map((o) => line(o)),
    connected,
    unconfirmed: [],
    now,
    offers,
  };
  assert.equal(optimizeBasket(input).best, null);
  assert.equal(
    optimizeBasket({ ...input, maxOrders: 4 }).best?.orders.length,
    4,
  );
  assert.equal(
    optimizeBasket({
      ...input,
      maxOrders: 1,
      offers: [...offers, ...offers.map((o) => offer("zepto", 350, o.label))],
    }).best?.orders.length,
    1,
  );
  assert.equal(optimizeBasket({ ...input, cart: [] }).best?.totalPaise, 0);
});

test("pruned search agrees with exhaustive assignment across delivery tiers and order limits", () => {
  const stores = ["blinkit", "zepto", "bigbasket"] as const;
  for (let seed = 1; seed <= 32; seed++) {
    const maxOrders = 1 + (seed % 3);
    const rows = Array.from({ length: 6 }, (_, i) =>
      stores.map((provider, j) =>
        offer(
          provider,
          10 + ((seed * 17 + i * 23 + j * 37 + i * j * seed) % 85),
          `Item ${i}`,
        ),
      ),
    );
    const cart = rows.map(([o]) => line(o as ReviewItem));
    // Every other round, Blinkit's fees are known only from a bill for some of these items.
    const { blinkit } = FEE_CONFIG.stores;
    const some = rows.filter((_, i) => (seed >> 1) & (1 << (i % 3)));
    const rules = {
      ...FEE_CONFIG.stores,
      blinkit:
        seed % 2
          ? blinkit
          : {
              ...blinkit,
              ...(seed % 4 ? { freeAtPaise: null, handlingPaise: null } : {}),
              bill: {
                observedAt: now.toISOString(),
                itemsPaise: some.reduce(
                  (sum, [o]) => sum + Number(o?.priceInr) * 100,
                  0,
                ),
                fees: { delivery: 100, handling: 0, smallCart: 0, other: 0 },
                minimum:
                  seed % 8
                    ? { state: "unclear" as const, paise: 99900 }
                    : { state: "known" as const, paise: 15000 },
              },
            },
    };
    let minimum = Infinity;
    for (let code = 0; code < 3 ** rows.length; code++) {
      const totals = new Map<Provider, number>();
      rows.forEach((row, i) => {
        const o = row[Math.floor(code / 3 ** i) % 3] as ReviewItem;
        totals.set(
          o.provider,
          (totals.get(o.provider) ?? 0) + Number(o.priceInr) * 100,
        );
      });
      if (totals.size > maxOrders) continue;
      if (seed % 8 === 0 && (totals.get("blinkit") ?? 15000) < 15000) continue;
      let total = 0;
      for (const [p, subtotal] of totals)
        total += subtotal + (feesFor(rules[p], subtotal) ?? Infinity);
      minimum = Math.min(minimum, total);
    }
    const result = optimizeBasket({
      cart,
      offers: rows.flat(),
      connected: stores,
      unconfirmed: [],
      now,
      maxOrders,
      fees: rules,
    });
    assert.equal(result.best?.totalPaise, minimum);
    assert.ok(result.exact);
  }
});

test("a dearer offer of the same store wins when it reaches free delivery", () => {
  const jiomart = offer("jiomart", 210);
  const cheap = offer("zepto", 198);
  const dear = {
    ...cheap,
    id: "zepto:dear",
    productId: "dear",
    priceInr: "199",
  };
  const best = (offers: ReviewItem[]) => {
    const { best, exact } = optimizeBasket({
      cart: [line(jiomart)],
      offers: [jiomart, ...offers],
      connected,
      unconfirmed: [],
      now,
    });
    return [best?.assignments[0]?.offer.productId, best?.totalPaise, exact];
  };
  assert.deepEqual(best([cheap, dear]), ["dear", 19900, true]);
  assert.deepEqual(best([dear, cheap]), ["dear", 19900, true]);
  assert.deepEqual(best([cheap]), ["Milk", 21000, true]);
});

test("pruned search agrees with every assignment when a store sells a line at two prices", () => {
  for (let seed = 1; seed <= 24; seed++) {
    const items = Array.from({ length: 5 }, (_, i) =>
      (["zepto", "bigbasket"] as const).flatMap((provider, j) =>
        [0, 1].map((k) => ({
          ...offer(
            provider,
            20 + ((seed * 13 + i * 29 + j * 31 + k * 11 * seed) % 60),
            `Item ${i}`,
          ),
          productId: `${i}-${k}`,
        })),
      ),
    );
    const start = Array.from({ length: 5 }, (_, i) =>
      offer("jiomart", 95, `Item ${i}`),
    );
    let lowest = Infinity;
    for (let code = 0; code < 5 ** items.length; code++) {
      const totals = new Map<Provider, number>();
      items.forEach((row, i) => {
        const o = row[Math.floor(code / 5 ** i) % 5] ?? start[i];
        if (o)
          totals.set(
            o.provider,
            (totals.get(o.provider) ?? 0) + Number(o.priceInr) * 100,
          );
      });
      let total = 0;
      for (const [p, subtotal] of totals)
        total +=
          subtotal + (feesFor(FEE_CONFIG.stores[p], subtotal) ?? Infinity);
      lowest = Math.min(lowest, total);
    }
    const { best, exact } = optimizeBasket({
      cart: start.map((o) => line(o)),
      offers: [...start, ...items.flat()],
      connected,
      unconfirmed: [],
      now,
    });
    assert.deepEqual([best?.totalPaise, exact], [lowest, true], `seed ${seed}`);
  }
});

test("30 lines across seven stores choose three cheapest stores deterministically", () => {
  const cart = Array.from({ length: 30 }, (_, i) =>
    line(offer("blinkit", 60, `Item ${i}`)),
  );
  const offers = cart.flatMap((item, i) =>
    connected.map((p, j) => offer(p, j === 1 + (i % 3) ? 50 : 60, item.label)),
  );
  const result = optimizeBasket({
    cart,
    offers,
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(result.best?.totalPaise, 152216);
  assert.equal(result.exact, true);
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

test("Ask thriftto serializes actual split assignments, delivery and cheapest complete baseline only", () => {
  const plan = autoAdjust(autoCart(), split, connected, [], now);
  const payload = splitRequest(plan);
  assert.ok(payload);
  assert.deepEqual(payload.single, {
    provider: "flipkart-minutes",
    totalPaise: 56900,
  });
  assert.deepEqual(
    payload.split.map((o) => [o.provider, o.items, o.freeDelivery]),
    [
      ["zepto", ["Ghee"], false],
      ["blinkit", ["Atta"], true],
      ["flipkart-minutes", ["Oil"], true],
    ],
  );
  assert.equal(
    payload.split.reduce((sum, o) => sum + o.itemsPaise + o.feesPaise, 0),
    plan.split?.totalPaise,
  );
  assert.doesNotMatch(
    JSON.stringify(payload),
    /productId|productUrl|storeId|observedAt|pin/,
  );
  assert.equal(splitRequest(undefined), undefined);
});

test("a ₹500 cart split across Zepto, Blinkit and Flipkart Minutes beats the cheapest single store", () => {
  const plan = autoAdjust(autoCart(), split, connected, [], now);
  assert.deepEqual(plan.single, {
    provider: "flipkart-minutes",
    totalPaise: 56900,
    feeState: "estimated",
  });
  assert.equal(plan.split?.totalPaise, 54400);
  assert.equal(plan.savesPaise, 2500);
  assert.deepEqual(
    plan.split?.orders.map((o) => [o.provider, o.itemsPaise, o.feesPaise]),
    [
      ["zepto", 19600, 3000],
      ["blinkit", 21000, 900],
      ["flipkart-minutes", 9900, 0],
    ],
  );
  assert.deepEqual(plan.nudges, [
    "Add ₹3 more on Zepto for free delivery, by our estimate.",
  ]);
});

test("pinned lines stay put while auto lines move around them", () => {
  const cart = autoCart().map((item) =>
    item.label === "Oil" ? { ...item, pinned: true as const } : item,
  );
  const result = optimizeBasket({
    cart,
    offers: split,
    connected,
    unconfirmed: [],
    now,
  });
  const where = Object.fromEntries(
    result.best?.assignments.map(({ item, offer }) => [
      item.label,
      offer.provider,
    ]) ?? [],
  );
  assert.equal(where.Oil, "blinkit");
  assert.notEqual(where.Ghee, undefined);
  assert.ok((result.best?.totalPaise ?? 0) > 54400);
  const allPinned = autoCart().map((item) => ({
    ...item,
    pinned: true as const,
  }));
  const fixed = optimizeBasket({
    cart: allPinned,
    offers: split,
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(fixed.savingsPaise, 0);
  assert.ok(
    fixed.best?.assignments.every(({ offer }) => offer.provider === "blinkit"),
  );
  assert.equal(
    autoAdjust(allPinned, split, connected, [], now).single?.provider,
    "flipkart-minutes",
  );
});

test("stores missing an item or holding stale prices never win the split", () => {
  const old = new Date(now.getTime() - 31 * 60_000).toISOString();
  const offers = split
    .filter((o) => !(o.provider === "zepto" && o.label === "Atta"))
    .map((o) =>
      o.provider === "flipkart-minutes" ? { ...o, observedAt: old } : o,
    );
  const plan = autoAdjust(autoCart(), offers, connected, [], now);
  assert.equal(plan.single?.provider, "blinkit");
  assert.ok(plan.split);
  assert.ok(plan.split.orders.every((o) => o.provider !== "flipkart-minutes"));
  const only = autoAdjust(autoCart(), offers, ["zepto"], [], now);
  assert.equal(only.single, undefined);
  assert.equal(only.split, undefined);
});

test("a nudge names the store and the amount to reach free delivery", () => {
  const curd = offer("zepto", 180, "Curd");
  const plan = autoAdjust([line(curd)], [curd], ["zepto"], [], now);
  assert.deepEqual(plan.nudges, [
    "Add ₹19 more on Zepto for free delivery, by our estimate.",
  ]);
  assert.equal(plan.split?.totalPaise, 21000);
});

test("a price from an unconfirmed store never decides the cheapest basket or its savings", () => {
  const dear = offer("zepto", 250);
  const cheap = offer("blinkit", 200);
  const offers = [dear, cheap];
  const plan = (unconfirmed: Provider[], cart = [line(dear)]) =>
    optimizeBasket({ cart, offers, connected, unconfirmed, now });
  assert.equal(plan(["blinkit"]).best?.orders[0]?.provider, "zepto");
  assert.equal(plan(["blinkit"]).savingsPaise, 0);
  assert.equal(plan([]).best?.orders[0]?.provider, "blinkit");
  assert.ok((plan([]).savingsPaise ?? 0) > 0);
  assert.equal(plan([...PROVIDERS]).best, null);
  assert.equal(plan(["blinkit"], [line(cheap)]).savingsPaise, null);
  const adjust = (unconfirmed: Provider[]) =>
    autoAdjust([line(dear)], offers, connected, unconfirmed, now);
  assert.equal(adjust(["blinkit"]).single?.provider, "zepto");
  assert.equal(splitRequest(adjust(["blinkit"]))?.split[0]?.provider, "zepto");
  assert.equal(splitRequest(adjust([]))?.split[0]?.provider, "blinkit");
  assert.equal(adjust([...PROVIDERS]).single, undefined);
  assert.equal(splitRequest(adjust([...PROVIDERS])), undefined);
});

test("a search that ran out of steps may have missed a cheaper plan, so it claims and proposes nothing", () => {
  const offers = Array.from({ length: 20 }, (_, i) =>
    connected.map((provider, j) =>
      offer(provider, 5 + ((i * 7 + j * 5) % 11), `Item ${i}`),
    ),
  ).flat();
  const cart = offers
    .filter(({ provider }) => provider === "zepto")
    .map((o) => line(o));
  const { exact, lowest } = optimizeBasket({
    cart,
    offers,
    connected,
    unconfirmed: [],
    now,
  });
  assert.equal(exact, false);
  assert.equal(lowest, undefined);
  assert.equal(autoAdjust(cart, offers, connected, [], now).split, undefined);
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
  assert.deepEqual([best, lowest, stale], [null, undefined, ["zepto:Milk"]]);
});

test("the note under a total says whether its fees were read, estimated or are left to the store", () => {
  const read = { state: "read", paise: 900, observedAt: "" } as const;
  const unknown = { state: "unknown", paise: null } as const;
  assert.match(feeNote([read, read]), /^Fees read from your store cart/);
  assert.match(
    feeNote([read, unknown, { state: "estimated", paise: 900 }]),
    /fee estimates; other fees unknown/,
  );
  assert.equal(
    feeNote([read, unknown]),
    "The store shows its fees and the final amount.",
  );
});
