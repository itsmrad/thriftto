import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { optimizeBasket } from "../basket/index.ts";
import { captureScript } from "../capture.bundle.ts";
import {
  acceptCapture,
  type Provider,
  type ReviewItem,
  toJsonl,
  unsentObservations,
} from "../capture.ts";
import { noteLater, parseCart, unconfirmPrices } from "../cart.ts";
import * as grid from "../grid.ts";
import { compareList, type Line } from "../list.ts";
import { alternative, rankedPacks } from "../quotes.ts";
import {
  connectionState,
  fitting,
  lateText,
  missingStores,
  type StoreResult,
  searchUrl,
  settleSearch,
} from "../search.ts";
import {
  addError,
  addSelection,
  availableQuantity,
  basketAdvice,
  currentPrice,
  notInTotal,
  productsByName,
  refreshPrices,
  relevance,
} from "../shopping.ts";

const {
  keepPlaces,
  lowest,
  lowestClaim,
  shownPrice,
  sortProducts,
  storeOptions,
} = grid;
const now = new Date("2026-12-24T15:00:00.000Z");
const pin = "122002";
const goods = {
  milk: { label: "Sample Toned Milk", pack: "500 ml" },
  eggs: { label: "Sample Farm Eggs", pack: "6 pcs" },
};
type Query = keyof typeof goods;

// Made-up pages: BigBasket's badge as seen on 22 December, JioMart's line as seen over its list.
const pages = {
  bigbasket: (query: Query, price: string, time: string, id = 40175764) => {
    const { label, pack } = goods[query];
    const href = `/pd/${id}/sample-item/`;
    return `<li><div><a href="${href}"><img alt="${label}"></a></div><div><h3><a href="${href}"><div><div>${time}</div></div><div>${label}</div></a><div><p>${pack}</p></div></h3></div><div><span>₹${price}</span></div><div role="group"><button><p>Add</p></button></div></li>`;
  },
  jiomart: (query: Query, price: string, quick = false, id = 590000001) => {
    const { label, pack } = goods[query];
    return `<div data-product-slug="sample-item-abc123-${id}"><div class="productCard__cardWrapper${quick ? " quickDelivery" : ""}"><h3 class="productCard__productTitle">${label}</h3><span class="productCard__sizeSpan">${pack}</span><span class="PriceContainer__currentPrice">₹${price}</span><button aria-label="Add to cart">Add</button></div></div>`;
  },
};
const jioLine = "<p>Delivery in 2 days or more</p>";
const jioGrid = (cards: string) =>
  `<div class="product-listing__searchResultGrid">${cards}</div>`;

/** One store's page, read by the script that runs in it, as the search takes it. */
async function search(
  provider: "bigbasket" | "jiomart",
  query: Query,
  html: string,
) {
  const url = searchUrl(provider, query);
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const data = await new Promise<string>((resolve) => {
    runInNewContext(captureScript, {
      URL,
      URLSearchParams,
      Date,
      setTimeout,
      document,
      location: { href: url },
      addEventListener: (_: string, fn: () => void) => setTimeout(fn, 0),
      window: {
        __thrifttoSettle: 300,
        ReactNativeWebView: { postMessage: resolve },
      },
    });
  });
  return settle(provider, query, data);
}
function settle(provider: Provider, query: Query, data: string): StoreResult {
  const url = searchUrl(provider, query);
  const result = settleSearch(
    { id: provider, kind: "search", provider, url },
    { type: "message", url, data },
    now,
    0,
    pin,
  );
  assert.ok(result);
  return result;
}
const itemsOf = (result: StoreResult) =>
  result.status === "found" ? result.items : [];
function quick(query: Query, priceInr: string): ReviewItem {
  const [item] = itemsOf(
    settle(
      "blinkit",
      query,
      JSON.stringify({
        type: "thriftto-capture",
        candidates: [
          {
            productUrl: "https://blinkit.com/prn/sample/prid/123",
            productId: "123",
            ...goods[query],
            variant: goods[query].label,
            priceInr,
            available: true,
          },
        ],
      }),
    ),
  );
  assert.ok(item);
  return item;
}
const slowPage = {
  bigbasket: (query: Query, price: string) =>
    `<ul>${pages.bigbasket(query, price, "<svg></svg>10 hrs")}</ul>`,
  jiomart: (query: Query, price: string) =>
    jioLine + jioGrid(pages.jiomart(query, price)),
};
const marks = { bigbasket: "in about 10 hours", jiomart: "in 2 days or more" };

for (const query of ["milk", "eggs"] as const)
  for (const store of ["bigbasket", "jiomart"] as const) {
    test(`${query}: ${store}'s later price stands beside the quick one with its time, and the quick one is picked`, async () => {
      const result = await search(store, query, slowPage[store](query, "20"));
      const [slow] = itemsOf(result);
      assert.ok(slow, JSON.stringify(result));
      assert.deepEqual([slow.priceInr, slow.later], ["20", marks[store]]);
      const fast = quick(query, "30");
      const connected: Provider[] = ["blinkit", store];
      const [product, ...rest] = productsByName(
        [slow, fast],
        connected,
        [],
        query,
      );
      assert.equal(rest.length, 0);
      const pack = product?.packs[0];
      assert.ok(pack);
      // Both are there, the quick one first although it costs more.
      assert.deepEqual(
        pack.items.map(({ priceInr, later }) => [priceInr, later]),
        [
          ["30", undefined],
          ["20", marks[store]],
        ],
      );
      const low = lowest(pack, now, []);
      assert.deepEqual([low?.item.provider, low?.others], ["blinkit", 0]);
      assert.equal(shownPrice(pack, now, [])?.item, fast);
      const options = storeOptions(pack, connected, [], [], now);
      assert.deepEqual(
        options.map(({ provider, item, reason, deltaPaise }) => [
          provider,
          item?.priceInr,
          reason,
          deltaPaise,
        ]),
        [
          ["blinkit", "30", undefined, 0],
          [store, "20", `Comes ${marks[store]}`, undefined],
        ],
      );
      // A cheaper price stands on the same sheet, so the label says what it is the lowest of.
      assert.equal(
        lowestClaim(pack, now, connected, [], [])?.label,
        "Lowest quick price",
      );
    });

    test(`${query}: with only ${store}'s later price it is shown with the mark, and nothing is lowest or picked`, async () => {
      const [slow] = itemsOf(
        await search(store, query, slowPage[store](query, "20")),
      );
      assert.ok(slow);
      const [product] = productsByName([slow], [store], [], query);
      const pack = product?.packs[0];
      assert.ok(pack);
      assert.equal(lowest(pack, now, []), undefined);
      assert.equal(lowestClaim(pack, now, [store], [], []), undefined);
      assert.equal(shownPrice(pack, now, [])?.item, slow);
      assert.equal(
        storeOptions(pack, [store], [], [], now)[0]?.reason,
        `Comes ${marks[store]}`,
      );
    });
  }

test("without a time on the page none is made up", async () => {
  // No time on the card: not known to come later, so no price, as before.
  const silent = await search(
    "bigbasket",
    "milk",
    `<ul>${pages.bigbasket("milk", "20", "")}</ul>`,
  );
  assert.deepEqual(itemsOf(silent), []);
  assert.equal(silent.status === "attention" && silent.reason, "quickService");
  const jio = await search(
    "jiomart",
    "milk",
    jioGrid(pages.jiomart("milk", "20")),
  );
  assert.deepEqual(itemsOf(jio), []);
  assert.equal(jio.status === "attention" && jio.reason, "quickService");
  // Two times on one card: which of them holds isn't known.
  const [two] = itemsOf(
    await search(
      "bigbasket",
      "milk",
      `<ul>${pages.bigbasket("milk", "20", "<i>5 hrs</i><i>10 hrs</i>")}</ul>`,
    ),
  );
  assert.equal(two?.later, "later");
});

test("a card with a quick mark and hours comes later", async () => {
  const [item] = itemsOf(
    await search(
      "bigbasket",
      "milk",
      `<ul>${pages.bigbasket("milk", "20", "<i>10 mins</i><i>10 hrs</i>")}</ul>`,
    ),
  );
  assert.equal(item?.later, "in about 10 hours");
});

test("JioMart's quick card is read before a later one of the same product", async () => {
  const items = itemsOf(
    await search(
      "jiomart",
      "milk",
      `<section>${jioLine}${jioGrid(pages.jiomart("milk", "20"))}</section><section><h2>Quick</h2>${jioGrid(pages.jiomart("milk", "30", true))}</section>`,
    ),
  );
  assert.deepEqual(
    items.map(({ priceInr, later }) => [priceInr, later]),
    [["30", undefined]],
  );
});

const slowItem = (change: Partial<ReviewItem> = {}): ReviewItem => ({
  ...quick("milk", "20"),
  id: "slow",
  provider: "bigbasket",
  productId: "40175764",
  productUrl: "https://www.bigbasket.com/pd/40175764/sample-item",
  later: "in about 10 hours",
  ...change,
});

test("only BigBasket and JioMart can mark a price, in fixed words, and never a quick one", () => {
  const read = (provider: Provider, change: Record<string, unknown>) => {
    const urls: Partial<Record<Provider, [string, string]>> = {
      bigbasket: ["40175764", "https://www.bigbasket.com/pd/40175764/item"],
      jiomart: ["999", "https://www.jiomart.com/product/item-abc123-999"],
      "amazon-now": ["SAMPLE1234", "https://www.amazon.in/dp/SAMPLE1234"],
      blinkit: ["123", "https://blinkit.com/prn/item/prid/123"],
    };
    const [productId, productUrl] = urls[provider] ?? [];
    const result = acceptCapture(
      {
        type: "thriftto-capture",
        candidates: [
          {
            productId,
            productUrl,
            ...goods.milk,
            variant: "Milk",
            priceInr: "20",
            available: true,
            ...change,
          },
        ],
      },
      provider,
      now,
    );
    assert.ok(!("error" in result));
    return result.items.map((item) => item.later);
  };
  const later = "in about 10 hours";
  for (const store of ["bigbasket", "jiomart"] as const) {
    for (const words of ["later", later, "in about 1 hour", marks.jiomart])
      assert.deepEqual(read(store, { quickService: false, later: words }), [
        words,
      ]);
    // An older reader sends no mark: no price, as before, and never a quick one.
    assert.deepEqual(read(store, { quickService: false }), []);
    assert.deepEqual(read(store, {}), []);
    for (const words of ["", "soon", "in 5 minutes", "in about 0 hours", 5])
      assert.deepEqual(read(store, { quickService: false, later: words }), []);
    assert.deepEqual(read(store, { quickService: true, later }), []);
    assert.deepEqual(read(store, { later }), []);
  }
  for (const store of ["blinkit", "amazon-now"] as const)
    assert.deepEqual(read(store, { quickService: false, later }), []);
});

test("a later price proves no more of a store than before, and its row keeps the store's words", async () => {
  const html = slowPage.bigbasket("milk", "20");
  const result = await search("bigbasket", "milk", html);
  assert.equal(connectionState(result), "connected");
  assert.equal(
    lateText("bigbasket", result),
    "BigBasket delivers in about 10 hours here",
  );
  const other = fitting(result, relevance("eggs"));
  assert.equal(other.status, "no_results");
  assert.equal(
    lateText("bigbasket", other),
    "BigBasket delivers in about 10 hours here",
  );
  assert.deepEqual(
    missingStores({ bigbasket: result }, ["bigbasket"]).includes("bigbasket"),
    false,
  );
  // Beside a card that says nothing the store hasn't answered for its quick prices.
  const unsure = await search(
    "bigbasket",
    "milk",
    `<ul>${pages.bigbasket("milk", "20", "10 hrs")}${pages.bigbasket("milk", "15", "", 40175765)}</ul>`,
  );
  assert.deepEqual(
    itemsOf(unsure).map(({ priceInr, later }) => [priceInr, later]),
    [["20", "in about 10 hours"]],
  );
  assert.ok(
    missingStores({ bigbasket: unsure }, ["bigbasket"]).includes("bigbasket"),
  );
  assert.equal(
    lateText("bigbasket", unsure),
    "Couldn’t confirm quick delivery at BigBasket",
  );
  // A quick card beside it: the store does deliver quickly.
  const mixed = await search(
    "bigbasket",
    "milk",
    `<ul>${pages.bigbasket("milk", "20", "10 hrs")}${pages.bigbasket("milk", "30", "10 mins", 40175765)}</ul>`,
  );
  assert.equal(itemsOf(mixed).length, 2);
  assert.equal(lateText("bigbasket", mixed), undefined);
});

test("an unproven area stays unproven: its later price is never the lowest and stands last", () => {
  const fast = quick("milk", "30");
  const slow = slowItem();
  const [product] = productsByName(
    [slow, fast],
    ["blinkit", "bigbasket"],
    ["blinkit"],
    "milk",
  );
  const pack = product?.packs[0];
  assert.ok(pack);
  // Even a quick price of an unproven area goes before a later one.
  assert.equal(pack.items[0], fast);
  assert.equal(shownPrice(pack, now, ["blinkit"])?.item, fast);
  assert.equal(lowest(pack, now, ["blinkit"]), undefined);
  assert.equal(lowestClaim(pack, now, ["blinkit"], [], ["blinkit"]), undefined);
});

test("sorting, sizes, unit prices and alternatives put quick prices first", () => {
  const fast = quick("milk", "30");
  const other = { label: "Other Milk", variant: "Other Milk" };
  const products = productsByName(
    [slowItem(other), fast],
    ["blinkit", "bigbasket"],
    [],
    "milk",
  );
  for (const sort of ["Price", "Unit price"] as const)
    assert.deepEqual(
      sortProducts([...products].reverse(), sort, now, []).map(
        ({ packs }) => packs[0]?.items[0]?.provider,
      ),
      ["blinkit", "bigbasket"],
      sort,
    );
  // The later pack came first and stood on the card. The quick one takes its place.
  const connected: Provider[] = ["blinkit", "bigbasket"];
  const litre = slowItem({ id: "litre", pack: "1 l" });
  const shown = productsByName([litre], connected, [], "milk");
  const both = productsByName([litre, fast], connected, [], "milk");
  const [kept] = keepPlaces(both, shown, "milk", []);
  assert.equal(kept?.packs[0]?.items[0], fast);
  assert.deepEqual(rankedPacks(both[0]?.packs ?? [], now, []), []);
  const sold = { ...fast, available: false };
  assert.equal(
    alternative([{ pack: "1 l", items: [litre, sold] }], sold, now, []),
    undefined,
  );
});

test("no total ever holds a later price", () => {
  const fast = quick("milk", "30");
  const slow = slowItem();
  const connected: Provider[] = ["blinkit", "bigbasket"];
  assert.equal(availableQuantity([], slow), 0);
  assert.deepEqual(addSelection([], slow, 1), []);
  assert.equal(
    addError([], slow, pin, now),
    "BigBasket brings this in about 10 hours. thriftto adds quick delivery only, so buy it on BigBasket.",
  );
  assert.match(
    addError([], slowItem({ later: "later" }), pin, now) ?? "",
    /^BigBasket brings this later\. /,
  );
  const cart = addSelection([], fast, 2);
  assert.equal(cart.length, 1);
  const offers = [fast, slow];
  const plan = optimizeBasket({
    cart,
    offers,
    connected,
    unconfirmed: [],
    now,
  });
  assert.deepEqual(
    [plan.best?.provider, plan.best?.itemsPaise, plan.lowest],
    ["blinkit", 6000, undefined],
  );
  assert.equal(
    plan.left.find(({ provider }) => provider === "bigbasket")?.reason,
    "later delivery",
  );
  assert.equal(
    basketAdvice(cart, offers, connected, [], now).suggestion,
    undefined,
  );
  const lines: Line[] = [
    {
      id: "0",
      source: "milk",
      intent: { query: "milk", qty: 1, packHint: null },
      items: offers,
      answered: connected,
      chosen: fast,
    },
  ];
  assert.deepEqual(
    compareList(lines, connected, [], now, pin).stores.map((store) => [
      store.provider,
      store.itemsPaise,
    ]),
    [
      ["blinkit", 3000],
      ["bigbasket", null],
    ],
  );
});

const before = new Date(now.getTime() - 10 * 60_000).toISOString();
const wasQuick = (change: Partial<ReviewItem> = {}) => {
  const { later: _, ...item } = slowItem({ observedAt: before, ...change });
  return item;
};

test("a refresh that finds a price later takes its old quick one out of the comparison", () => {
  const connected: Provider[] = ["blinkit", "bigbasket"];
  const fast = quick("milk", "30");
  const cart = addSelection([], fast, 1);
  const offers = [fast, wasQuick()];
  const advice = (from: readonly ReviewItem[]) =>
    basketAdvice(cart, from, connected, [], now);
  assert.equal(advice(offers).suggestion?.moves[0]?.to, "bigbasket");
  const { next, offers: read } = refreshPrices(cart, offers, [slowItem()], now);
  assert.deepEqual(next, cart);
  assert.deepEqual(
    read.map(({ provider, later }) => [provider, later]),
    [
      ["blinkit", undefined],
      ["bigbasket", "in about 10 hours"],
    ],
  );
  assert.equal(advice(read).suggestion, undefined);
  assert.notEqual(advice(read).plan?.best.provider, "bigbasket");
  assert.equal(
    advice(read).plan?.left.find(({ provider }) => provider === "bigbasket")
      ?.reason,
    "later delivery",
  );
  // An older later reading takes nothing from a newer quick one.
  const turned = refreshPrices(
    cart,
    [fast, wasQuick({ observedAt: now.toISOString() })],
    [slowItem({ observedAt: before })],
    now,
  );
  assert.equal(advice(turned.offers).suggestion?.moves[0]?.to, "bigbasket");
});

test("a cart line that comes later now says so, holds no price, and is quick again once its store says so", () => {
  const cart = addSelection([], wasQuick(), 2);
  assert.equal(cart.length, 1);
  const refreshed = refreshPrices(cart, [], [slowItem()], now).next;
  const searched = noteLater(cart, [slowItem()]);
  for (const next of [refreshed, searched]) {
    assert.deepEqual(
      [next[0]?.later, next[0]?.quantity],
      ["in about 10 hours", 2],
    );
    // When it was read, but not as the time of a price.
    assert.equal(next[0]?.laterAt, now.toISOString());
    assert.equal(next[0]?.observedAt, undefined);
    assert.equal(currentPrice(next[0] ?? {}, pin, now), false);
    // It outlives a restart.
    assert.deepEqual(parseCart(JSON.stringify(next)), next);
    const fast = wasQuick({ observedAt: now.toISOString(), priceInr: "22" });
    for (const again of [
      refreshPrices(next, [], [fast], now).next,
      addSelection(next, fast, 1),
    ]) {
      assert.equal(again[0]?.later, undefined);
      assert.equal(again[0]?.laterAt, undefined);
      assert.equal(again[0]?.priceInr, "22");
      assert.ok(currentPrice(again[0] ?? {}, pin, now));
    }
    // A search says it is quick, but only a refresh or an add takes the new price.
    const [heard] = noteLater(next, [fast]);
    assert.equal(heard?.later, undefined);
    assert.equal(currentPrice(heard ?? {}, pin, now), false);
    // What a store said of one area says nothing of the next.
    assert.equal(unconfirmPrices(next, { pin: "400001" })[0]?.later, undefined);
  }
  assert.deepEqual(
    parseCart(JSON.stringify([{ ...searched[0], later: 5 }])),
    [],
  );
  // The same words read again are new; read before, they change nothing.
  const at = new Date(now.getTime() + 60_000).toISOString();
  const again = [slowItem({ observedAt: at })];
  assert.equal(noteLater(searched, again)[0]?.laterAt, at);
  assert.equal(refreshPrices(searched, [], again, now).next[0]?.laterAt, at);
  // A quick price from before that reading doesn't end it.
  const older = [wasQuick()];
  assert.equal(refreshPrices(searched, [], older, now).next[0], searched[0]);
  for (const other of [
    slowItem({ pin: "400001" }),
    slowItem({ storeId: "other-branch" }),
    slowItem({ productId: "1" }),
    quick("milk", "30"),
  ])
    assert.equal(noteLater(cart, [other]), cart);
  assert.equal(noteLater(searched, [slowItem()]), searched);
});

test("the total says how many goods it leaves out because they come later", () => {
  const line = addSelection([], wasQuick(), 1);
  const late = noteLater(line, [slowItem()]);
  const fast = addSelection([], quick("milk", "30"), 2);
  assert.equal(notInTotal(line, [], now), undefined);
  assert.equal(
    notInTotal(late, [], now),
    "1 item not counted: no quick delivery now",
  );
  assert.equal(
    notInTotal([...fast, ...late], ["blinkit"], now),
    "Without Blinkit: 2 items not counted. 1 item not counted: no quick delivery now",
  );
  // Counted once, by the bigger reason.
  assert.equal(
    notInTotal(late, ["bigbasket"], now),
    "Without BigBasket: 1 item not counted",
  );
  // Read too long ago, it is a price to refresh, as any other.
  const next = new Date(now.getTime() + 31 * 60_000);
  assert.equal(notInTotal(late, [], next), undefined);
});

test("a later price is never sent as a quick one", () => {
  const fast = { ...slowItem({ id: "fast" }) };
  delete fast.later;
  const items = [slowItem(), fast];
  const sent = toJsonl(items, pin);
  assert.equal(sent?.split("\n").length, 1);
  assert.equal(toJsonl([slowItem()], pin), undefined);
  // Line 1 was the quick one.
  assert.deepEqual(
    unsentObservations(items, { accepted: 0, rejected: [1] }).map((i) => i.id),
    ["slow", "fast"],
  );
});
