import assert from "node:assert/strict";
import "./known-fees.ts";
import test from "node:test";
import { assistantEndpoint, matchProducts, withConsent } from "../assist.ts";
import { FEE_CONFIG } from "../basket/index.ts";
import type { ReviewItem } from "../capture.ts";
import {
  compareList,
  parseLine,
  parseList,
  resolveLine,
  selection,
  unresolvedQuery,
} from "../list.ts";
import { productsByName } from "../shopping.ts";

const now = new Date("2026-12-15T10:00:00Z");
const milk: ReviewItem = {
  id: "milk",
  label: "Amul Taaza Milk",
  variant: "Toned",
  pack: "500 ml",
  priceInr: "30",
  available: true,
  provider: "blinkit",
  productId: "101",
  productUrl: "https://blinkit.com/prn/milk/prid/101",
  storeId: "web",
  sku: "milk",
  needsSkuMapping: true,
  observedAt: now.toISOString(),
  pin: "560001",
};
const connected = ["blinkit", "zepto"] as const;

test("list defaults to auto; only an explicitly named store locks the selection", () => {
  function pick(source: string) {
    return selection(
      parseList(source).map((line) => ({
        ...line,
        chosen: milk,
        items: [milk],
      })),
      [],
      milk.pin,
      now,
    );
  }
  assert.equal(pick("milk")?.[0]?.pinned, undefined);
  assert.equal(pick("milk on Blinkit")?.[0]?.pinned, true);
  assert.equal(pick("milk from Zepto"), undefined);
  assert.equal(pick("milk not Blinkit"), undefined);
  assert.equal(pick("milk, Blinkit: milk")?.[0]?.quantity, 2);
  assert.equal(pick("milk, Blinkit: milk")?.[0]?.pinned, true);
  assert.deepEqual(
    parseList("Zepto se doodh, bread, eggs via Flipkart Minutes").map(
      (line) => [line.intent?.query, line.store],
    ),
    [
      ["milk", "zepto"],
      ["bread", undefined],
      ["eggs", "flipkart-minutes"],
    ],
  );
  const line = parseList("milk for two days from Zepto")[0];
  assert.ok(line && !line.intent);
  assert.equal(unresolvedQuery(line), "milk for two days");
  assert.equal(
    resolveLine(line, { intents: [parseLine("milk")] })[0]?.store,
    "zepto",
  );
  assert.equal(
    resolveLine(line, {
      intents: [{ ...parseLine("milk"), store: "blinkit" }],
    })[0]?.intent,
    undefined,
  );
});

test("consent is required for every kind of payload and remembered only after acceptance", async () => {
  const sent: string[] = [];
  let prompts = 0;
  const ask = withConsent(
    async (input) => {
      sent.push(input.task);
    },
    async () => ++prompts > 2,
  );
  const signal = new AbortController().signal;
  await ask({ task: "status" }, signal);
  const offer = { title: milk.label, pack: milk.pack };
  await ask({ task: "match", offers: [offer, offer] }, signal);
  await ask(
    { task: "savings", totalPaise: 100, savingsPaise: 10, orders: 1 },
    signal,
  );
  assert.deepEqual(sent, ["status"]);
  await ask({ task: "basket", query: "milk" }, signal);
  await ask({ task: "match", offers: [offer, offer] }, signal);
  assert.deepEqual(sent, ["status", "basket", "match"]);
  assert.equal(prompts, 3);
});

test("cancelling while the consent sheet is open neither sends nor grants access", async () => {
  const controller = new AbortController();
  const send = test.mock.fn(async () => {});
  const ask = withConsent(send, async (task, signal) => {
    assert.equal(task, "savings");
    if (signal === controller.signal) {
      controller.abort();
      return true;
    }
    return false;
  });
  const plan = {
    task: "savings",
    totalPaise: 100,
    savingsPaise: 10,
    orders: 1,
  } as const;
  await ask(plan, controller.signal);
  await ask(plan, new AbortController().signal);
  assert.equal(send.mock.callCount(), 0);
});

test("AI cannot override hard conflicts in brand, variant, size or multipack", async () => {
  for (const change of [
    { label: "Mother Dairy Milk" },
    { variant: "Full Cream" },
    { variant: "Double Toned" },
    { variant: "Skimmed" },
    { pack: "500 ml x 2" },
    { label: "Amul Taaza Milk pack of 2" },
    { pack: "1 L" },
  ]) {
    const candidate = {
      ...milk,
      provider: "zepto" as const,
      id: "other",
      label: "Amul Taaza Homogenised Milk",
      ...change,
    };
    let calls = 0;
    const groups = await matchProducts(
      productsByName([milk, candidate], connected, []),
      [],
      async () => {
        calls++;
        return { same: true };
      },
    );
    assert.equal(groups.length, 2);
    assert.equal(calls, 0);
  }
});

test("branch and variant conflicts never produce a complete basket or merge into the cart", () => {
  const bread = {
    ...milk,
    label: "Bread",
    variant: "Brown",
    productId: "102",
    storeId: "south",
    productUrl: "https://blinkit.com/prn/bread/prid/102",
  };
  const lines = parseList("milk,bread").map((line, i) => {
    const chosen = i ? bread : milk;
    return { ...line, chosen, items: [chosen] };
  });
  const result = compareList(lines, connected, [], now, milk.pin);
  assert.equal(result.stores[0]?.total, null);
  assert.equal(result.stores[0]?.missing.length, 1);
  assert.equal(result.plan, undefined);
  assert.equal(selection(lines, [], milk.pin, now), undefined);
  const variants = parseList("milk,milk").map((line, i) => {
    const chosen = i ? { ...milk, variant: "Full cream" } : milk;
    return { ...line, chosen, items: [chosen] };
  });
  assert.equal(
    compareList(variants, connected, [], now, milk.pin).stores[0]?.total,
    null,
  );
  assert.equal(selection(variants, [], milk.pin, now), undefined);
});

test("newest quote wins regardless of list order, including later stock-outs", () => {
  const old = {
    ...milk,
    observedAt: new Date(now.getTime() - 1000).toISOString(),
  };
  const fresh = { ...milk, priceInr: "40" };
  for (const quotes of [
    [old, fresh],
    [fresh, old],
  ]) {
    const lines = parseList("milk,milk").map((line, index) => {
      const chosen = quotes[index] ?? milk;
      return { ...line, chosen, items: [chosen] };
    });
    const { stores, plan } = compareList(lines, connected, [], now, milk.pin);
    assert.equal(stores[0]?.total, 14900);
    assert.equal(plan?.best?.totalPaise, 14900);
    const cart = selection(lines, [], milk.pin, now);
    assert.equal(cart?.length, 1);
    assert.equal(cart?.[0]?.quantity, 2);
    assert.equal(cart?.[0]?.priceInr, "40");
    const unavailable = lines.map((line) => ({
      ...line,
      items: [...line.items, { ...fresh, available: false }],
    }));
    assert.equal(
      compareList(unavailable, connected, [], now, milk.pin).stores[0]?.total,
      null,
    );
    assert.equal(selection(unavailable, [], milk.pin, now), undefined);
    assert.equal(
      selection(
        lines.map((line) => ({
          ...line,
          intent: { query: "milk", qty: 6, packHint: null },
        })),
        [],
        milk.pin,
        now,
      ),
      undefined,
    );
  }
});
const other: ReviewItem = {
  ...milk,
  id: "other",
  provider: "zepto",
  priceInr: "29",
  pack: "500ml",
};

test("local lists handle Hindi, Hinglish, packs, counts and line separators", () => {
  for (const [raw, query, packHint, qty] of [
    ["2 L milk", "milk", "2 l", 1],
    ["1 dozen eggs", "eggs", "12 pcs", 1],
    ["atta 5kg", "atta", "5 kg", 1],
    ["bread", "bread", null, 1],
    ["500ml doodh", "milk", "500 ml", 1],
    ["6 pcs anda", "eggs", "6 pcs", 1],
    ["2 aata", "atta", null, 2],
    ["pyaaz 250g", "onion", "250 g", 1],
    ["दूध 1.5 L", "milk", "1.5 l", 1],
    ["आटा", "atta", null, 1],
  ] as const)
    assert.deepEqual(parseLine(raw), { query, packHint, qty });
  const list = parseList(
    "2 L milk, 1 dozen eggs, atta 5kg, bread\npyaaz aur aloo",
  );
  assert.equal(list.length, 6);
  assert.ok(list.every((line) => line.intent));
  for (const raw of [
    "0 eggs",
    "1.2 dozen eggs",
    "1 day for 2 people",
    "<html>",
    "9".repeat(10),
  ])
    assert.equal(parseLine(raw), undefined);
});

test("a size and a count together are one line; a second number is never guessed", () => {
  const two = { query: "milk", packHint: "500 ml", qty: 2 };
  for (const raw of [
    "500 ml x 2 milk",
    "milk 500 ml x 2",
    "2 x 500 ml milk",
    "milk 2 x 500 ml",
    "milk 2x500ml",
    "milk 500ml X 2",
    "2 × 500 ml milk",
    "milk 500 ml*2",
  ])
    assert.deepEqual(parseLine(raw), two, raw);
  for (const [raw, query, packHint, qty] of [
    ["milk x 2", "milk", null, 2],
    ["2 x milk", "milk", null, 2],
    ["doodh x10", "milk", null, 10],
    ["1 dozen x 2 eggs", "eggs", "12 pcs", 2],
    ["7 up", "7 up", null, 1],
    ["7 up 2 l", "7 up", "2 l", 1],
    ["5 star", "5 star", null, 1],
    ["5 star x 3", "5 star", null, 3],
    ["2 5 star", "5 star", null, 2],
    ["maxo", "maxo", null, 1],
    ["maxo x 2", "maxo", null, 2],
    ["tex mex", "tex mex", null, 1],
    ["2 kg atta", "atta", "2 kg", 1],
    ["2 milk", "milk", null, 2],
  ] as const)
    assert.deepEqual(parseLine(raw), { query, packHint, qty }, raw);
  for (const raw of [
    "milk x 0",
    "milk x 11",
    "milk x 2.5",
    "500 ml x 2.5 milk",
    "2.5 x 500 ml milk",
    "0 ml x 2 milk",
    "500 ml x 2 l milk",
    "2 x 500 ml x 2 milk",
    "2 x 5 milk",
    "500 x 2 milk",
    "milk 500 ml x",
    "2 kg",
    "dozen eggs",
    "milk under 200",
  ])
    assert.equal(parseLine(raw), undefined, raw);
});

test("natural language stays together and invalid AI output never drops a line", () => {
  const list = parseList(
    "milk, bread and eggs for 2 people for 3 days under ₹400",
  );
  assert.equal(list.length, 1);
  const line = list[0];
  assert.ok(line && !line.intent);
  assert.deepEqual(resolveLine(line, { intents: [] }), list);
  assert.deepEqual(
    resolveLine(line, {
      intents: [{ query: "milk", packHint: null, qty: 1, price: 300 }],
    }),
    list,
  );
  assert.equal(
    resolveLine(line, { intents: [parseLine("milk"), parseLine("bread")] })
      .length,
    2,
  );
});

test("no incomplete totals or splits; full baskets count quantities, fees and exact packs", () => {
  const bread = {
    ...milk,
    label: "Bread",
    variant: "Brown",
    pack: "400g",
    priceInr: "150",
    productId: "102",
    id: "bread",
    productUrl: "https://blinkit.com/prn/bread/prid/102",
  };
  const lines = parseList("2 milk,bread");
  const missing = compareList(lines, connected, [], now, milk.pin);
  assert.equal(missing.plan, undefined);
  assert.deepEqual(missing.stores[0]?.missing, ["2 milk", "bread"]);
  const complete = lines.map((line) =>
    line.source === "bread"
      ? {
          ...line,
          chosen: bread,
          items: [
            bread,
            { ...bread, provider: "zepto" as const, pack: "200g" },
          ],
        }
      : { ...line, chosen: milk, items: [milk, other] },
  );
  const { stores, plan } = compareList(complete, connected, [], now, milk.pin);
  assert.equal(stores[0]?.total, 21900);
  assert.deepEqual(stores[1], {
    provider: "zepto",
    missing: ["bread"],
    total: null,
  });
  assert.equal(plan?.best?.totalPaise, 21900);
  assert.equal(selection(complete, [], milk.pin, now)?.[0]?.quantity, 2);
  assert.equal(selection(complete, [], "110001", now), undefined);
  assert.equal(
    compareList(
      complete,
      connected,
      [],
      new Date(now.getTime() + 31 * 60000),
      milk.pin,
    ).stores[0]?.total,
    null,
  );
});

test("a digit in a name is never read as a count", () => {
  for (const raw of [
    "buldak 2x spicy 140 g",
    "surf excel 2x power 1 kg",
    "cheese x 2 slices",
    "7 up 5 star",
    "5 star 7 up",
    "7 up 7 up",
  ])
    assert.equal(parseLine(raw), undefined, raw);
  for (const [raw, query, packHint, qty] of [
    ["5 star anise", "star anise", null, 5],
    ["5 star fruit", "star fruit", null, 5],
    // The same form as "2x milk": accepted.
    ["2x spicy noodles", "spicy noodles", null, 2],
    ["2x milk", "milk", null, 2],
    ["milk 2x", "milk", null, 2],
    ["milk 2x500ml", "milk", "500 ml", 2],
    ["500 ml x 2 milk", "milk", "500 ml", 2],
  ] as const)
    assert.deepEqual(parseLine(raw), { query, packHint, qty }, raw);
});

test("a complete store comes first also with unknown fees or unconfirmed, then the fullest", (t) => {
  const zepto = { ...other, priceInr: "95" };
  // Blinkit, connected first, lacks the second item.
  const lines = parseList("milk,bread").map((line, i) => ({
    ...line,
    chosen: zepto,
    items: i ? [zepto] : [milk, zepto],
  }));
  const order = (
    list: typeof lines,
    stores: readonly ReviewItem["provider"][] = connected,
    unconfirmed: ReviewItem["provider"][] = [],
  ) =>
    compareList(list, stores, unconfirmed, now, milk.pin).stores.map(
      (store) => store.provider,
    );
  assert.deepEqual(order(lines, connected, ["zepto"]), ["zepto", "blinkit"]);
  // Nobody has everything: Zepto lacks one item of three, Blinkit two, Instamart all.
  const three = parseList("milk,bread,eggs").map((line, i) => ({
    ...line,
    chosen: zepto,
    items: i === 0 ? [milk, zepto] : i === 1 ? [zepto] : [],
  }));
  assert.deepEqual(order(three, ["instamart", "blinkit", "zepto"]), [
    "zepto",
    "blinkit",
    "instamart",
  ]);
  const fee = FEE_CONFIG.stores.zepto.handlingPaise;
  Object.assign(FEE_CONFIG.stores.zepto, { handlingPaise: null });
  t.after(() => {
    Object.assign(FEE_CONFIG.stores.zepto, { handlingPaise: fee });
  });
  assert.deepEqual(order(lines), ["zepto", "blinkit"]);
});

test("the pasted list puts complete stores first, by total, never an unconfirmed one ahead", (t) => {
  const zepto = { ...other, priceInr: "95" };
  const order = (
    lines: ReturnType<typeof parseList>,
    unconfirmed: ReviewItem["provider"][] = [],
    stores: readonly ReviewItem["provider"][] = connected,
  ) =>
    compareList(lines, stores, unconfirmed, now, milk.pin).stores.map(
      (store) => [store.provider, store.missing.length, store.total !== null],
    );
  const ten = parseList("a,b,c,d,e,f,g,h,i,j").map((line) => ({
    ...line,
    chosen: zepto,
    items: [zepto],
  }));
  // Blinkit is connected first and is cheaper, with 3 of the 10 items.
  const three = ten.map((line, i) =>
    i < 3 ? { ...line, items: [milk, zepto] } : line,
  );
  assert.deepEqual(order(three), [
    ["zepto", 0, true],
    ["blinkit", 7, false],
  ]);

  const both = parseList("milk").map((line) => ({
    ...line,
    chosen: zepto,
    items: [milk, zepto],
  }));
  assert.deepEqual(order(both), [
    ["blinkit", 0, true],
    ["zepto", 0, true],
  ]);
  assert.deepEqual(order(both, ["blinkit"]), [
    ["zepto", 0, true],
    ["blinkit", 0, true],
  ]);
  // Nobody confirmed: the total still decides.
  assert.deepEqual(order(both, [...connected], ["zepto", "blinkit"]), [
    ["blinkit", 0, true],
    ["zepto", 0, true],
  ]);

  const none = parseList("milk,bread").map((line, i) =>
    i ? line : { ...line, chosen: zepto, items: [zepto] },
  );
  assert.deepEqual(order(none), [
    ["zepto", 1, false],
    ["blinkit", 2, false],
  ]);

  const fee = FEE_CONFIG.stores.blinkit.handlingPaise;
  FEE_CONFIG.stores.blinkit.handlingPaise = null;
  t.after(() => {
    FEE_CONFIG.stores.blinkit.handlingPaise = fee;
  });
  assert.deepEqual(order(both), [
    ["zepto", 0, true],
    ["blinkit", 0, false],
  ]);
});

test("fallback compares only ambiguous same-size offers and sends only product descriptions", async () => {
  const candidate = { ...other, label: "Amul Taaza Homogenised Milk" };
  const groups = productsByName([milk, candidate], connected, []);
  const result = await matchProducts(groups, [], async (input) => {
    assert.deepEqual(input, {
      task: "match",
      offers: [
        { title: "Amul Taaza Milk Toned", pack: "500 ml" },
        { title: "Amul Taaza Homogenised Milk Toned", pack: "500ml" },
      ],
    });
    return { same: true };
  });
  assert.equal(result.length, 1);
  assert.equal(result[0]?.packs[0]?.items[0], candidate);
  assert.equal(
    (await matchProducts(groups, [], async () => undefined)).length,
    2,
  );
  await matchProducts(
    productsByName([milk, { ...candidate, pack: "1 l" }], connected, []),
    [],
    async () => assert.fail("different pack"),
  );
  assert.equal(
    assistantEndpoint("https://example.org/v2/prices?pin=560001"),
    "https://example.org/v2/assist",
  );
  assert.equal(assistantEndpoint("http://example.org/v2/prices"), undefined);
});

test("the assistant shows an unconfirmed store's basket but never suggests it", async () => {
  const dear: ReviewItem = {
    ...milk,
    id: "z",
    provider: "zepto",
    productId: "0a1b2c3d-1111-2222-3333-000000000009",
    productUrl:
      "https://www.zepto.com/pn/milk/pvid/0a1b2c3d-1111-2222-3333-000000000009",
    priceInr: "95",
  };
  const lines = parseList("milk").map((line) => ({
    ...line,
    chosen: dear,
    items: [milk, dear],
  }));
  const compare = (unconfirmed: ReviewItem["provider"][]) =>
    compareList(lines, connected, unconfirmed, now, milk.pin);
  const { stores, plan } = compare(["blinkit"]);
  assert.ok(stores.every((store) => store.total !== null));
  assert.equal(plan?.best?.orders[0]?.provider, "zepto");
  assert.equal(compare([]).plan?.best?.orders[0]?.provider, "blinkit");
  assert.equal(compare([...connected]).plan?.best, null);
  const candidate = { ...dear, label: "Amul Taaza Homogenised Milk" };
  const matched = async (unconfirmed: ReviewItem["provider"][]) =>
    (
      await matchProducts(
        productsByName([milk, candidate], connected, unconfirmed),
        unconfirmed,
        async () => ({ same: true }),
      )
    )[0]?.packs[0]?.items.map((item) => item.provider);
  assert.deepEqual(await matched(["blinkit"]), ["zepto", "blinkit"]);
  assert.deepEqual(await matched([]), ["blinkit", "zepto"]);
});
