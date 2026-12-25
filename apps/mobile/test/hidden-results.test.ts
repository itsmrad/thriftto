import assert from "node:assert/strict";
import test from "node:test";
import { recheckQueue } from "../basket/recheck.ts";
import { bridge } from "../bridge.ts";
import type { Provider, ReviewItem } from "../capture.ts";
import { type CartItem, startCheckout } from "../cart.ts";
import { lowestClaim, suggest } from "../grid.ts";
import {
  emptyText,
  fitting,
  foundText,
  type StoreResult,
  saysNoList,
  searchText,
  settleSearch,
  startSearch,
} from "../search.ts";
import { matching, onlyClose, productsByName, relevance } from "../shopping.ts";

const LABEL = "Amul Lactose Free Milk (Tetra Pack)";
const now = new Date("2026-12-25T10:00:00Z");
/** Name, pack and price as six stores wrote them for "lactose free milk" on 25 December 2026. */
const REAL: Partial<Record<Provider, [string, string, string][]>> = {
  blinkit: [
    ["Amul Lactose Free Milk", "250 ml", "27"],
    ["1 ltr", "1 l", "243"],
    ["So Good Natural Unsweetened Almond Beverage", "200 ml", "70"],
    ["Sofit Chocolate Flavoured Soy Beverage", "1 l", "149"],
    ["1 ltr", "1 l", "333"],
    ["So Good Unsweetened Almond Beverage", "1 l", "248"],
    ["So Good Natural Unsweetened Soy Beverage", "1 l", "138"],
    ["Sofit Vanilla Flavoured Soy Beverage", "1 l", "148"],
    ["Epigamia Unsweetened Almond Beverage", "1 l", "289"],
    ["Only Earth Unsweetened Plant Based Almond Beverage", "1 l", "199"],
    ["137 Degrees Milk Drink", "1 l", "495"],
    ["Hommade Coconut Milk", "200 ml", "81"],
  ],
  zepto: [
    ["Amul Lactose Free Milk (Tetra Pack)", "250 ml", "27"],
    ["So Good High Protein Soy Plant Based Beverage - 1 L", "1 l", "146"],
    [
      "Only Earth Coffee Oat Shake | Cholesterol Free | Lactose Free Plant-Based Drink",
      "165 ml",
      "48",
    ],
    [
      "Only Earth Oat Milk | Unsweetened | Cholesterol Free | Lactose Free Plant-Based Drink",
      "1 l",
      "279",
    ],
    [
      "Only Earth Vanilla Oat Shake | Cholesterol Free | Lactose Free Plant-Based Drink",
      "165 ml",
      "48",
    ],
    [
      "Only Earth Chocolate Oat Shake | Cholesterol Free | Lactose Free Plant-Based Drink",
      "165 ml",
      "48",
    ],
    [
      "Only Earth Almond Milk | Unsweetened | Cholesterol Free | Lactose Free Plant-Based Drink",
      "1 l",
      "200",
    ],
    ["So Good Plant Based Soy Beverage", "1 l", "138"],
    ["So Good Plant Based Almond Milk", "1 l", "248"],
    [
      "RAW Pressery Almond Bevarage Plain Unsweetened Lactose Free Vegan Drink",
      "1 l",
      "246",
    ],
    [
      "Bagrry's Oats And Nut Drink Vegan No Added Sugar Combo",
      "2 x 1 l",
      "530",
    ],
    [
      "RAW Pressery Almond Bevarage Cacao Chocolate Flavoured Almond Drink Lactose Free Vegan Drink",
      "1 l",
      "246",
    ],
  ],
  "amazon-now": [
    ["Amul Lactose Free Milk", "250 ml", "26"],
    ["So Good Plant Based Almond Beverage", "1 l", "234"],
    ["Pride of Cows Lactose Free Milk", "250 ml", "40"],
    ["Raw Pressery Almond Beverage Plain", "1 l", "225"],
    ["Amul Taaza Pasteurized Toned Milky Milk", "1 l", "61"],
    ["Country Delight Pasteurised Natural Cow Milk", "450 ml", "54"],
    ["Country Delight Pasteurised Cow Milk", "450 ml", "47"],
    ["So Good Plant Based Almond Beverage", "4 x 1 l", "880"],
    ["So Good Plant Based Almond Beverage", "200 ml", "67"],
    ["Bagrry's Plant Based Almond Drink - Unsweetened", "1 l", "249"],
    ["Urban Platter Plant Based Almond Milk", "1 l", "220"],
    ["Raw Pressery Almond Beverage Plain", "200 ml", "49"],
  ],
  bigbasket: [
    ["Amul Lactose Free Milk 250 ml Tetra Pak", "250 ml", "26"],
    ["So Good Plant-Based Almond Beverage - Unsweetened 1 L", "1 l", "247"],
    ["Sun Village Cold Brew Classic Iced Latte 240 ml Can", "240 ml", "99"],
    ["Only Earth Belgian Chocolate Oats Shake 165 ml", "165 ml", "49"],
    ["Amul Taaza Milk 500 ml", "500 ml", "21.7"],
    ["Mother Dairy Full Cream Milk 500 ml", "500 ml", "26.6"],
    ["Mother Dairy Cow Milk 500 ml Pouch", "500 ml", "23.1"],
    ["Amul Cow Milk 500 ml Pouch", "500 ml", "23.1"],
    ["Mother Dairy Toned Milk 500 ml Pouch", "500 ml", "21.7"],
    ["Amul Buffalo Milk 500 ml Pouch", "500 ml", "43"],
    ["Amul Gold Homogenised Standardised Milk 1 L Tetra Pak", "1 l", "83"],
    [
      "Amul Buffalo Milk - UHT Treated, Calcium Rich, No Preservatives 1 L Tetra Pak",
      "1 l",
      "95",
    ],
  ],
  "flipkart-minutes": [["Amul Lactose Free Milk", "250 ml", "27"]],
  jiomart: [
    ["Amul Lactose Free Milk 250 ml", "250 ml", "27"],
    ["Sofit Chocolate Flavoured Soya Milk 1 L (Tetra Pak)", "1 l", "136"],
    ["Sofit Naturally Sugar Free Soya Drink 1 L", "1 l", "136"],
    ["Amul A2 Buffalo Milk 1 L", "1 l", "86"],
    ["Sofit Vanilla Flavoured Soya Drink 1 L (Tetra Pak)", "1 l", "136"],
    [
      "Sofit Naturally Sugar Free Soya Drink 190 ml (Tetra Pak)",
      "190 ml",
      "37",
    ],
    ["Amul Taaza Homogenised Toned Milk 1 L", "1 l", "80"],
    ["Mother Dairy Probiotic Buttermilk 300 ml", "300 ml", "10"],
    ["Sofit Unsweetened Almond Drink 1 L", "1 l", "265"],
    ["Amul Kool Kesar Flavoured Milk 180 ml", "180 ml", "25"],
    ["Amul Tru Litchi 150 ml", "150 ml", "10"],
    ["Amul Lassi 200 ml (Tetra Pak)", "200 ml", "20"],
  ],
};
const offer = (
  provider: Provider,
  [label, pack, priceInr]: [string, string, string],
  id: number,
): ReviewItem => ({
  id: `${provider}:${id}`,
  label,
  variant: label,
  pack,
  priceInr,
  available: true,
  provider,
  productId: String(id),
  productUrl: `https://example.test/${provider}/${id}`,
  storeId: "web",
  sku: "",
  needsSkuMapping: true,
  observedAt: now.toISOString(),
  pin: "110001",
});
const stores = Object.keys(REAL) as Provider[];
const items = stores.flatMap((provider) =>
  (REAL[provider] ?? []).map((row, id) => offer(provider, row, id)),
);
const at = (provider: Provider, query: string, list = items) => {
  const own = list.filter((item) => item.provider === provider);
  return own.filter(matching(query, own)).map((item) => item.label);
};

test("a store's own name with brackets and its container shows the product at all six stores", () => {
  assert.equal(stores.length, 6);
  for (const query of [
    LABEL,
    searchText(LABEL),
    "lactose free milk tetra pack",
    "lactose free milk tetra pack 250 ml",
  ])
    for (const provider of stores) {
      const shown = at(provider, query);
      assert.ok(
        shown.some((label) => label.startsWith("Amul Lactose Free Milk")),
        `${provider}: ${query}`,
      );
      // It is a full match, so nothing that lacks a word stands beside it.
      assert.ok(shown.every((label) => /lactose free/i.test(label)));
    }
});

test("a store without a full match shows its closest products of the same kind, below the full ones", () => {
  for (const provider of stores) {
    const shown = at(provider, "lactofree milk");
    assert.ok(shown.length, provider);
    assert.ok(
      shown.every((label) => /milk/i.test(label)),
      provider,
    );
  }
  const list = [
    offer("blinkit", ["Amul Slim Milk", "1 l", "70"], 1),
    offer("blinkit", ["Lactose Free Protein Bar", "40 g", "60"], 2),
    offer("blinkit", ["Sponsored · Amul Gold Milk", "1 l", "10"], 3),
    offer("blinkit", ["Amul Dairy Milk Chocolate", "40 g", "20"], 4),
    offer("zepto", [LABEL, "250 ml", "99"], 5),
    offer("zepto", ["Amul Slim Milk", "1 l", "65"], 6),
  ];
  const query = "amul lactose free milk";
  assert.deepEqual(at("blinkit", query, list), ["Amul Slim Milk"]);
  const products = productsByName(list, ["blinkit", "zepto"], [], query);
  assert.deepEqual(
    products.map(({ packs }) => packs[0]?.items[0]?.label),
    [LABEL, "Amul Slim Milk"],
  );
  assert.deepEqual(products.map(onlyClose(query)), [false, true]);
});

test("nothing unrelated is shown: another kind, or a search whose kind isn't known", () => {
  const list = [
    offer("blinkit", ["Sugar Free Biscuits", "100 g", "30"], 1),
    offer("blinkit", ["Amul Butter", "100 g", "60"], 2),
  ];
  assert.deepEqual(at("blinkit", "lactose free milk", list), []);
  assert.deepEqual(at("blinkit", "free zorblax", list), []);
  assert.deepEqual(at("blinkit", "constructor", list), []);
});

test("a close product is never called the lowest price", () => {
  const list = [
    offer("blinkit", ["Amul Slim Milk", "1 l", "70"], 1),
    offer("zepto", ["Amul Slim Milk", "1 l", "65"], 2),
  ];
  const [product] = productsByName(list, ["blinkit", "zepto"], [], "");
  const pack = product?.packs[0];
  assert.ok(product && pack);
  const both: Provider[] = ["blinkit", "zepto"];
  assert.ok(lowestClaim(pack, now, both, [], []));
  assert.equal(lowestClaim(pack, now, both, [], [], true), undefined);
});

test("a store whose products were read never says no matches", () => {
  const found: StoreResult = {
    status: "found",
    items: [offer("blinkit", ["Amul Butter", "100 g", "60"], 1)],
  };
  const none = fitting(found, () => 0);
  assert.ok(none.status === "no_results");
  assert.equal(emptyText(none), "Nothing with these words");
  assert.equal(emptyText({}), "No matches");
  assert.equal(foundText(found), "1 found");
  assert.equal(foundText({ ...found, close: true }), "1 close match");
});

test("only the search's own row says there is no list for the words", () => {
  const result = settleSearch(
    {
      id: "jiomart",
      kind: "search",
      provider: "jiomart",
      url: "https://www.jiomart.com/products?q=milk",
    },
    {
      type: "error",
      reason: "navigation",
      url: "https://www.jiomart.com/products?q=milk",
    },
    now,
  );
  // A set-up reads this one as before.
  assert.ok(result?.status === "attention" && result.reason === "error");
  const row = saysNoList(result);
  assert.ok(row.status === "attention" && row.reason === "noList");
  const { left: _, ...plain } = result;
  assert.deepEqual(saysNoList(plain), plain);
});

test("a store's name is searched without brackets, sizes and containers, each word once", () => {
  for (const [label, text] of [
    [LABEL, "Amul Lactose Free Milk"],
    ["Amul Lactose Free Milk 250 ml Tetra Pak", "Amul Lactose Free Milk"],
    ["Nestle A+ Toned Milk 6x1 L", "Nestle A+ Toned Milk"],
    ["Go Supremo Cow's Milk 1 L TetraPack", "Go Supremo Cow's Milk"],
    [
      "Only Earth Oat Milk | Unsweetened | Lactose Free Drink",
      "Only Earth Oat Milk Unsweetened Lactose Free Drink",
    ],
    ["Raw Almond Milk (Unsweetened)", "Raw Almond Milk Unsweetened"],
    ["Amul Milk, Milk - 1 L (Pack of 2)", "Amul Milk"],
    ["Bottle Gourd (Lauki) 500 g", "Bottle Gourd Lauki"],
    ["Milton Water Bottle 1 L", "Milton Water Bottle"],
    ["Tupperware Lunch Box", "Tupperware Lunch Box"],
    ["Himalaya Neem Face Pack 100 g", "Himalaya Neem Face Pack"],
    ["Tissue Box", "Tissue Box"],
    ["Amul Cow Milk 500 ml Pouch", "Amul Cow Milk"],
    ["Amul Taaza Milk (Pouch) Homogenised", "Amul Taaza Milk Homogenised"],
    ["(Pack)", "(Pack)"],
  ] as const)
    assert.equal(searchText(label), text);
});

test("the cart's refresh, an add and a suggestion ask the stores with the cleaned name", () => {
  const line: CartItem = {
    key: "jiomart:1",
    provider: "jiomart",
    productId: "1",
    productUrl: "https://www.jiomart.com/p/groceries/milk/1",
    label: LABEL,
    pack: "250 ml",
    priceInr: "27",
    quantity: 1,
    added: 0,
    pin: "110001",
    observedAt: now.toISOString(),
  };
  const asked = recheckQueue([line], ["jiomart", "amazon-now"], now);
  assert.equal(asked.length, 2);
  for (const { url, storefrontQuery } of asked)
    assert.doesNotMatch(`${url} ${storefrontQuery ?? ""}`, /tetra|\(|%28/i);
  for (const provider of ["jiomart", "amazon-now"] as const) {
    const urls: string[] = [];
    const labels: unknown[] = [];
    startCheckout({
      cart: [{ ...line, provider, key: `${provider}:1` }],
      provider,
      connected: [provider],
      mount: (jobs) => {
        for (const job of jobs) {
          urls.push(job.url);
          if (job.kind === "cart") labels.push(job.label);
        }
      },
      update: () => {},
      done: () => {},
    })?.cancel();
    assert.equal(urls.length, 1, provider);
    assert.match(urls[0] ?? "", /Amul/);
    assert.doesNotMatch(urls[0] ?? "", /tetra|\(|%28/i);
    // What it adds is still the one with the whole name.
    assert.deepEqual(labels, [LABEL]);
  }
  assert.deepEqual(
    suggest("lactose", [], [], [{ label: LABEL, provider: "zepto" }]).map(
      ({ text }) => text,
    ),
    ["Amul Lactose Free Milk"],
  );
});

test("for a product already chosen, a tetra pack stays one", () => {
  const [plain] = [
    offer("blinkit", ["Amul Lactose Free Milk", "250 ml", "27"], 1),
  ];
  assert.ok(plain);
  assert.ok(relevance(LABEL)(plain));
  assert.equal(relevance(LABEL, true)(plain), 0);
});

test("a card is a full match by any of its stores' names, and keeps them all", () => {
  const list = [
    offer("zepto", [LABEL, "250 ml", "27"], 1),
    offer("amazon-now", ["Amul Lactose Free Milk", "250 ml", "26"], 2),
    {
      ...offer("blinkit", ["Lactose Free Milk", "250 ml", "25"], 3),
      brand: "Amul",
    },
    offer("jiomart", ["Amul Slim Milk", "1 l", "9"], 4),
  ];
  const connected = list.map((item) => item.provider);
  const query = "amul lactose free milk tetra pack";
  const [card, close, ...rest] = productsByName(list, connected, [], query);
  assert.deepEqual(card?.packs[0]?.items.map((item) => item.provider).sort(), [
    "amazon-now",
    "blinkit",
    "zepto",
  ]);
  assert.ok(card && close);
  assert.equal(rest.length, 0);
  assert.deepEqual([card, close].map(onlyClose(query)), [false, true]);
});

test("an add of a name with brackets stays on its page where the store encodes the brackets, and wants the same product", () => {
  // As a store may write an address: the add's page may be at its one address only.
  const rewritten = (url: string) =>
    url.replaceAll("(", "%28").replaceAll(")", "%29");
  const stays = (url: string) =>
    bridge("operation", url, "product").commit(rewritten(url));
  assert.equal(stays(`https://www.jiomart.com/products?q=${LABEL}`), false);
  for (const provider of ["amazon-now", "jiomart"] as const) {
    const sent: string[] = [];
    // What the user typed is sent without brackets as well: an add uses that search's address again.
    startSearch({
      query: LABEL,
      connected: [provider],
      mount: (jobs) => {
        for (const job of jobs)
          if (job.kind === "search") sent.push(job.storefrontQuery ?? job.url);
      },
      update: () => {},
      done: () => {},
    }).cancel();
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0] ?? "", /[()]|%28/);
    assert.match(sent[0] ?? "", /Tetra/);
    const added: { url: string; label: unknown; pack: unknown }[] = [];
    startCheckout({
      cart: [
        {
          ...offer(provider, [LABEL, "250 ml", "27"], 1),
          key: `${provider}:1`,
          quantity: 1,
          added: 0,
        },
      ],
      provider,
      connected: [provider],
      mount: (jobs) => {
        for (const job of jobs)
          if (job.kind === "cart")
            added.push({ url: job.url, label: job.label, pack: job.pack });
      },
      update: () => {},
      done: () => {},
    })?.cancel();
    const [add] = added;
    assert.ok(add && stays(add.url), provider);
    // Both write the size in their search's words, so it is asked for.
    assert.match(add.url, /Milk%20250%20ml$/);
    assert.deepEqual([add.label, add.pack], [LABEL, "250 ml"]);
  }
});

test("a product that only shares the word is no close match", () => {
  for (const [query, close, others] of [
    [
      "lactofree milk",
      "Amul Slim Milk",
      ["Cadbury Dairy Milk Silk", "Dairy Milk Silk", "Amul Milk Powder"],
    ],
    ["amul gold milk", "Nandini Milk", ["Cadbury Dairy Milk Silk"]],
    [
      "dhara mustard oil",
      "Fortune Sunflower Oil",
      ["Johnsons Baby Oil", "Parachute Coconut Hair Oil"],
    ],
    ["harvest gold bread", "Britannia Brown Bread", ["Bread Knife"]],
    ["green tea", "Tata Tea Premium", ["Tea Tree Face Wash"]],
    ["president butter", "Amul Butter", ["Nivea Cocoa Butter Lotion"]],
    [
      "himalayan water",
      "Bisleri Water",
      ["Dabur Rose Water", "Milton Water Bottle"],
    ],
    [
      "nestle milk powder",
      undefined,
      ["Everest Chilli Powder", "Amul Slim Milk"],
    ],
  ] as const) {
    const names = [...others, ...(close ? [close] : [])];
    const list = names.map((name, id) =>
      offer("blinkit", [name, "100 g", "50"], id),
    );
    assert.deepEqual(at("blinkit", query, list), close ? [close] : [], query);
  }
});

test("tomatoes and potatoes are found by one of them", () => {
  const list = [
    offer("blinkit", ["Fresh Tomato", "500 g", "20"], 1),
    offer("blinkit", ["Potatoes", "1 kg", "30"], 2),
  ];
  assert.deepEqual(at("blinkit", "tomatoes", list), ["Fresh Tomato"]);
  assert.deepEqual(at("blinkit", "potato", list), ["Potatoes"]);
});
