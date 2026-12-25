import assert from "node:assert/strict";
import test from "node:test";
import { packText } from "@thriftto/capture";
import { optimizeBasket } from "../basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import type { CartItem } from "../cart.ts";
import { cartLines, keepPlaces, packLines, productLines } from "../grid.ts";
import { packKey } from "../quotes.ts";
import { productsByName, refreshPrices } from "../shopping.ts";

const now = new Date("2026-12-25T10:00:00Z");
type Row = [Provider, string, string, number?, Partial<ReviewItem>?];
let count = 0;
function offer([provider, label, size, price = 27, more]: Row): ReviewItem {
  const pack = packText(size) ?? size;
  const productId = String(++count);
  return {
    id: `${provider}:${productId}`,
    provider,
    productId,
    productUrl: `https://blinkit.com/prn/milk/prid/${productId}`,
    storeId: "web",
    sku: productId,
    label,
    variant: label,
    pack,
    priceInr: String(price),
    available: true,
    observedAt: now.toISOString(),
    pin: "110001",
    needsSkuMapping: true,
    ...more,
  };
}
const cards = (items: ReviewItem[]) => productsByName(items, PROVIDERS, []);
/** The offers' names, in the groups whose prices stand side by side. */
const groups = (items: ReviewItem[]) =>
  cards(items)
    .flatMap(({ packs }) => packs)
    .map(({ items }) => items.map((i) => `${i.provider} ${i.label}`).sort())
    .sort((a, b) => String(a).localeCompare(String(b)));
/** Every order for up to four offers, else each turn of the list and of its mirror image. */
function orders<T>(items: T[]): T[][] {
  if (items.length < 5)
    return items.length < 2
      ? [items]
      : items.flatMap((item, i) =>
          orders(items.filter((_, j) => j !== i)).map((rest) => [
            item,
            ...rest,
          ]),
        );
  return [items, [...items].reverse()].flatMap((list) =>
    list.map((_, i) => [...list.slice(i), ...list.slice(0, i)]),
  );
}
function same(rows: Row[], expected: number, why = "") {
  const items = rows.map(offer);
  const first = groups(items);
  assert.equal(first.length, expected, `${why} ${JSON.stringify(first)}`);
  for (const order of orders(items)) assert.deepEqual(groups(order), first);
}

const inCart = (item: ReviewItem): CartItem[] => {
  const { brand: _, ...line } = item;
  return [
    {
      ...line,
      key: `${item.provider}:${item.productId}`,
      quantity: 1,
      added: 0,
    },
  ];
};

const lactoseFree: Row[] = [
  ["blinkit", "Amul Lactose Free Milk", "250 ml", 27],
  ["zepto", "Amul Lactose Free Milk (Tetra Pack)", "250 ml", 27],
  ["amazon-now", "Amul Lactose Free Milk", "250 ml", 26],
  ["bigbasket", "Amul Lactose Free Milk 250 ml Tetra Pak", "250 ml", 26],
  ["flipkart-minutes", "Amul Lactose Free Milk", "250 ml", 27],
  ["jiomart", "Amul Lactose Free Milk 250 ml", "250 ml", 27],
];

test("Amul Lactose Free Milk 250 ml is one card with six stores, whoever answers first", () => {
  same(lactoseFree, 1);
  const items = lactoseFree.map(offer);
  for (const order of orders(items)) {
    const [card, ...others] = cards(order);
    assert.equal(others.length, 0);
    assert.equal(card?.packs.length, 1);
    assert.equal(card?.packs[0]?.items.length, 6);
    assert.equal(card?.packs[0]?.items[0]?.priceInr, "26");
  }
});

/** One product at two stores. The first six pairs were read on the phone. */
const ONE: [string, string, string, string?][] = [
  [
    "Amul Taaza Homogenised Toned Milk 1 L Tetra Pak",
    "Amul Taaza Homogenised Toned Milk 1 L",
    "1 L",
  ],
  [
    "Akshayakalpa Organic Cow Milk",
    "Akshayakalpa Organic Cow Milk 1 L Tetra Pak",
    "1 L",
  ],
  [
    "Mother Dairy Full Cream Milk 500 ml",
    "Mother Dairy Full Cream Milk",
    "500 ml",
  ],
  [
    "Mother Dairy Full Cream Milk 1 L (Pouch)",
    "Mother Dairy Full Cream Milk",
    "1 L",
    "1000 ml",
  ],
  [
    "So Good Plant Based Almond Beverage",
    "So Good Plant-Based Almond Beverage 1 L",
    "1 L",
  ],
  [
    "Nestle A+ Toned Milk 6x1 L (Multipack)",
    "Nestle A+ Toned Milk (Multipack)",
    "6 x 1 l",
  ],
  [
    "Amul Gold Homogenized Standardized Milk",
    "Amul Gold Homogenised Standardised Milk (Tetrapak)",
    "1 L",
  ],
  ["Amul Amul Gold Milk", "Amul Gold Milk Pouch Pack", "500 ml"],
  ["Alt Co. Oat Milk", "Alt Co Oat Milk", "180 ml"],
  ["Go Supremo Cow's Milk", "Go Supremo Cow’s Milk 1 Ltr", "1 L"],
];
for (const [a, b, size, other] of ONE)
  test(`one card: ${a} = ${b}`, () =>
    same(
      [
        ["zepto", a, size],
        ["jiomart", b, other ?? size],
      ],
      1,
    ));

/** Two products, or a pair that nobody can be sure of ("?"): these stay apart too. */
const APART: [string, string, string, string?][] = [
  ["Amul Lactose Free Milk", "Pride of Cows Lactose Free Milk", "250 ml"],
  ["Amul Lactose Free Milk", "Amul Milk", "250 ml"],
  ["Amul Gold Milk", "Amul Taaza Milk", "500 ml"],
  ["Amul Gold Milk", "Amul Milk", "500 ml"],
  ["Amul Taaza Toned Milk", "Amul Taaza Double Toned Milk", "500 ml"],
  [
    "Amul Taaza Toned Milk 500 ml",
    "Amul Taaza Toned Milky Milk 500 ml",
    "500 ml",
  ],
  ["Amul Taaza Milk", "Amul Taaza Toned Milk", "500 ml", "?"],
  ["Amul Taaza Homogenised Toned Milk", "Amul Taaza Toned Milk", "1 L", "?"],
  [
    "Amul Cow Milk 500 ml Pouch",
    "Mother Dairy Cow Milk 500 ml Pouch",
    "500 ml",
  ],
  ["Amul Cow Milk 500 ml Pouch", "Amul Buffalo Milk 500 ml Pouch", "500 ml"],
  ["Amul Buffalo Milk 1 L", "Amul A2 Buffalo Milk 1 L", "1 L"],
  ["Mother Dairy Full Cream Milk", "Mother Dairy Milk", "1 L"],
  [
    "Amul Calci+ High Calcium Milk",
    "Amul Calci+ Milk 1 L Tetra Pak",
    "1 L",
    "?",
  ],
  ["Amul Calci+ Milk", "Amul Calci Milk", "1 L", "?"],
  ["Nestle A+ Toned Milk", "Nestle A Toned Milk", "1 L", "?"],
  ["Akshayakalpa Organic Slim Milk", "Akshayakalpa Organic Cow Milk", "1 L"],
  ["Akshayakalpa Organic Cow Milk", "Akshayakalpa Cow Milk", "1 L"],
  [
    "Country Delight Pasteurised Natural Cow Milk",
    "Country Delight Pasteurised Cow Milk",
    "450 ml",
  ],
  [
    "Raw Pressery Almond Beverage Plain",
    "Raw Pressery Almond Beverage Unsweetened",
    "1 L",
  ],
  [
    "So Good Plant Based Almond Beverage",
    "So Good Plant Based Almond Beverage Unsweetened",
    "1 L",
  ],
  [
    "So Good Plant Based Almond Beverage",
    "So Good Plant Based Oat Beverage",
    "1 L",
  ],
  [
    "So Good Plant Based Almond Beverage",
    "So Good High Protein Almond Beverage",
    "1 L",
  ],
  [
    "So Good Plant Based Almond Beverage",
    "So Good Plant Based Almond Milk",
    "1 L",
    "?",
  ],
  [
    "So Good High Protein Soy Plant Based Beverage - 1 L",
    "So Good High Protein Plant Based Soy Beverage",
    "1 L",
    "?",
  ],
  [
    "Sofit Chocolate Flavoured Soy Beverage",
    "Sofit Vanilla Flavoured Soy Beverage",
    "1 L",
  ],
  [
    "Sofit Chocolate Flavoured Soy Beverage",
    "Sofit Chocolate Flavoured Soya Beverage",
    "1 L",
    "?",
  ],
  ["Alt Co Oat Beverage", "Alt Co. Oat Milk", "180 ml", "?"],
  ["Raw Pressery Almond Bevarage", "Raw Pressery Almond Beverage", "1 L", "?"],
  [
    "Mother Dairy Misthi Doi 400 g (Cup)",
    "Mother Dairy Misthi Doi",
    "400 g",
    "?",
  ],
  ["Sun Village Cold Brew 240 ml Can", "Sun Village Cold Brew", "240 ml", "?"],
  ["XLR8 Milk 250 ml PET Bottle", "XLR8 Milk", "250 ml", "?"],
  ["Milk Chocolate Drink", "Chocolate Milk Drink", "200 ml"],
  ["Amul Milk 3.5% Fat", "Amul Milk 3% Fat", "500 ml"],
  ["Amul Milk 3.5% Fat", "Amul Milk", "500 ml"],
  ["Amul Milk 1 L", "Amul Milk", "500 ml", "?"],
  ["Farm Eggs Brown", "Farm Eggs White", "6 pcs"],
  ["Farm Brown 6 Eggs", "Farm Brown", "6 pcs", "?"],
  ["Doms Pencil", "Doms Pencil Pouch", "1 pc"],
  ["Doms Pencil", "Doms Pencil Box", "1 pc"],
  ["Fresho Bottle Gourd", "Fresho Gourd", "500 g"],
  ["Daawat Basmati Rice Brown", "Daawat Basmati Rice", "1 kg"],
  ["No Sugar No Salt Peanut Butter", "No Sugar Salt Peanut Butter", "1 kg"],
  ["Lactose Free Milk", "Amul Lactose Free Milk", "250 ml"],
  ["1 ltr", "1 ltr", "1 L"],
  ["Amul Milk Pouch", "Amul Milk Tetra Pack", "500 ml"],
  ["Amul Milk Bottle", "Amul Milk Carton", "500 ml"],
];
for (const [a, b, size, unsure] of APART)
  test(`apart${unsure ? ", as nobody can be sure" : ""}: ${a} / ${b}`, () =>
    same(
      [
        ["zepto", a, size],
        ["jiomart", b, size],
      ],
      2,
    ));

test("another size, a multipack and another PIN are never compared", () => {
  const name = "Amul Lactose Free Milk";
  same(
    [
      ["zepto", name, "250 ml"],
      ["blinkit", name, "2 x 250 ml"],
      ["jiomart", name, "500 ml"],
    ],
    3,
  );
  same(
    [
      ["zepto", `${name} 6 pcs`, "500 g"],
      ["blinkit", `${name} 10 pcs`, "500 g"],
    ],
    2,
  );
  same(
    [
      ["zepto", name, "250 ml"],
      ["blinkit", name, "250 ml", 20, { pin: "110002" }],
    ],
    2,
  );
  same(
    [
      ["zepto", `${name} Pouch`, "family size"],
      ["blinkit", name, "family size"],
    ],
    2,
  );
});

test("the brand's own field counts as part of the name, and only if the name lacks it", () => {
  const amul = { brand: "Amul" };
  same(
    [
      ["zepto", "Lactose Free Milk", "250 ml", 27, amul],
      ["jiomart", "Amul Lactose Free Milk", "250 ml"],
    ],
    1,
  );
  same(
    [
      ["zepto", "Amul Lactose Free Milk", "250 ml", 27, amul],
      ["jiomart", "Amul Lactose Free Milk", "250 ml"],
    ],
    1,
  );
  same(
    [
      ["zepto", "Lactose Free Milk", "250 ml", 27, amul],
      ["jiomart", "Lactose Free Milk", "250 ml", 20, { brand: "Nandini" }],
    ],
    2,
  );
  same(
    [
      ["zepto", "Gold Milk", "250 ml", 27, { brand: "Amul Gold" }],
      ["jiomart", "Gold Milk", "250 ml", 20, { brand: "Nandini Gold" }],
    ],
    2,
  );
  const gold = { brand: "Amul Gold" };
  same(
    [
      ["zepto", "Amul Milk", "500 ml", 27, gold],
      ["jiomart", "Amul Milk 500 ml", "500 ml"],
    ],
    2,
  );
  same(
    [
      ["zepto", "Amul Milk", "500 ml", 27, gold],
      ["jiomart", "Amul Milk", "500 ml", 20, { brand: "Amul Taaza" }],
    ],
    2,
  );
});

test("a container named by one store joins only while there is one choice", () => {
  const pouch: Row = ["bigbasket", "Amul Milk 500 ml Pouch", "500 ml"];
  const tetra: Row = ["zepto", "Amul Milk (Tetra Pack)", "500 ml"];
  const none: Row = ["blinkit", "Amul Milk", "500 ml"];
  same([pouch, none], 1);
  same([tetra, none], 1);
  same([pouch, tetra, none], 3);
  // One store that sells both: the other store's plain name is the plain one.
  same([["zepto", "Amul Milk", "500 ml"], tetra, none], 2);
  same(
    [
      ["zepto", "Amul Milk", "500 ml"],
      tetra,
      none,
      ["jiomart", "Amul Milk 500 ml (Tetra Pak)", "500 ml"],
    ],
    2,
  );
});

test("of a store's two names only the one written as elsewhere joins", () => {
  const plain: Row = ["zepto", "Amul Gold Milk", "500 ml"];
  const pack: Row = ["zepto", "Amul Gold Milk Pack", "500 ml"];
  same([plain, pack], 2);
  same([plain, pack, ["blinkit", "Amul Gold Milk", "500 ml"]], 2);
  same([plain, pack, ["blinkit", "Amul Gold Milk.", "500 ml"]], 3);
  same(
    [
      plain,
      pack,
      ["blinkit", "Amul Gold Milk", "500 ml"],
      ["jiomart", "Amul Gold Milk Pack", "500 ml"],
    ],
    2,
  );
  // Listed twice under the very same name: one card, as before.
  same([plain, ["zepto", "Amul Gold Milk", "500 ml", 20]], 1);
});

test("the sizes of one product are one card, a pouch and a tetra pack never", () => {
  const taaza = "Amul Taaza Homogenised Toned Milk";
  const items = (
    [
      ["zepto", taaza, "200 ml"],
      ["zepto", taaza, "1 L"],
      ["bigbasket", `${taaza} 1 L Tetra Pak`, "1 L"],
      ["jiomart", `${taaza} 1 L`, "1 L"],
      ["bigbasket", `${taaza} 500 ml Pouch`, "500 ml"],
    ] as Row[]
  ).map(offer);
  for (const order of orders(items)) {
    const sizes = cards(order).map(({ packs }) =>
      packs.map(({ pack, items }) => `${items.length} ${packKey(pack)}`).sort(),
    );
    assert.deepEqual(
      sizes.sort((a, b) => b.length - a.length),
      [["1 1:200:100 ml", "3 1:1000:100 ml"], ["1 1:500:100 ml"]],
    );
  }
});

test("a late store joins a card without moving it, its size or its key", () => {
  const all = lactoseFree.map(offer);
  const litre = offer(["blinkit", "Amul Lactose Free Milk", "1 L", 20]);
  const other = offer([
    "zepto",
    "Pride of Cows Lactose Free Milk",
    "250 ml",
    40,
  ]);
  let shown = keepPlaces(cards([all[1] as ReviewItem, other]), [], "", []);
  const keys = shown.map(({ key }) => key);
  for (const late of [litre, ...all]) {
    const items = shown.flatMap(({ packs }) => packs.flatMap((p) => p.items));
    if (items.includes(late)) continue;
    shown = keepPlaces(cards([late, ...items]), shown, "", []);
    assert.deepEqual(
      shown.map(({ key }) => key),
      keys,
    );
    assert.equal(packKey(shown[0]?.packs[0]?.pack ?? ""), packKey("250 ml"));
  }
  assert.equal(shown[0]?.packs[0]?.items.length, 6);
});

test("a late doubt parts a card: the offer on show stays where it was", () => {
  const plain = offer(["blinkit", "Amul Milk", "500 ml", 20]);
  const tetra = offer(["zepto", "Amul Milk (Tetra Pack)", "500 ml", 25]);
  const pouch = offer(["bigbasket", "Amul Milk 500 ml Pouch", "500 ml", 10]);
  const other = offer(["zepto", "Amul Gold Milk", "500 ml", 30]);
  const before = keepPlaces(cards([plain, tetra, other]), [], "", []);
  assert.equal(before.length, 2);
  const after = keepPlaces(cards([pouch, tetra, other, plain]), before, "", []);
  assert.deepEqual(
    after.slice(0, 2).map(({ key }) => key),
    before.map(({ key }) => key),
  );
  assert.equal(after[0]?.packs[0]?.items[0], plain);
  assert.equal(new Set(after.map(({ key }) => key)).size, 4);
  // And drawn once more, nothing moves.
  assert.deepEqual(
    keepPlaces(cards([plain, tetra, other, pouch]), after, "", []).map(
      ({ key }) => key,
    ),
    after.map(({ key }) => key),
  );
});

test("a line is found on the one card, from every store and from an old cart", () => {
  const items = lactoseFree.map(offer);
  const [card] = cards(items);
  const pack = card?.packs[0];
  assert.ok(card && pack);
  for (const item of items) {
    const cart = inCart(item);
    assert.equal(cart[0]?.label, item.label);
    assert.equal(cart[0]?.pack, item.pack);
    assert.equal(packLines(cart, pack).length, 1, item.label);
    assert.equal(productLines(cart, card).length, 1, item.label);
    const { variant: _, ...old } = cart[0] as CartItem;
    assert.equal(packLines([old], pack).length, 1, `old ${item.label}`);
  }
  const pride = offer(["zepto", "Pride of Cows Lactose Free Milk", "250 ml"]);
  assert.equal(packLines(inCart(pride), pack).length, 0);
  const tetra = items[1] as ReviewItem;
  const pouch = offer(["bigbasket", "Amul Lactose Free Milk Pouch", "250 ml"]);
  assert.equal(cartLines(inCart(tetra), pouch, pouch.pack).length, 0);
});

test("a line counts only on the card of its own brand, also one from an old cart", () => {
  const toned = (provider: Provider, brand: string) =>
    offer([provider, "Toned Milk", "500 ml", 27, { brand }]);
  const amul = toned("bigbasket", "Amul");
  const items = [
    amul,
    toned("bigbasket", "Mother Dairy"),
    toned("blinkit", "Nandini"),
    toned("zepto", "Amul"),
  ];
  const [line] = inCart(amul);
  assert.ok(line);
  const { variant: _, ...old } = line;
  for (const saved of [line, old]) {
    const having = cards(items).filter(
      (card) => productLines([saved], card).length,
    );
    assert.equal(cards(items).length, 3);
    assert.equal(having.length, 1);
    assert.ok(having[0]?.packs[0]?.items.includes(amul));
    for (const { packs } of cards(items))
      assert.equal(
        packLines([saved], packs[0] as (typeof packs)[0]).length,
        Number(!!packs[0]?.items.includes(amul)),
      );
  }
});

const basket = (cart: CartItem[], offers: ReviewItem[]) =>
  optimizeBasket({ cart, offers, connected: PROVIDERS, unconfirmed: [], now });

test("the basket compares every store's own name and moves to that store's own offer", () => {
  const items = lactoseFree.map(offer);
  const cheap = { ...(items[5] as ReviewItem), priceInr: "20" };
  const own = items[1] as ReviewItem;
  const cart = inCart(own);
  const { next, offers } = refreshPrices(
    cart,
    [own],
    [...items.slice(0, 5), cheap],
    now,
  );
  assert.equal(offers.length, 6);
  assert.equal(next[0]?.label, own.label);
  const { best } = basket(next, offers);
  assert.equal(best?.provider, "jiomart");
  assert.equal(best?.assignments[0]?.offer, cheap);
});

test("the basket never moves to another product, or to one in doubt", () => {
  const own = offer(["blinkit", "Amul Milk", "500 ml", 30]);
  const tetra = offer(["zepto", "Amul Milk (Tetra Pack)", "500 ml", 10]);
  const pouch = offer(["bigbasket", "Amul Milk 500 ml Pouch", "500 ml", 12]);
  const gold = offer(["jiomart", "Amul Gold Milk 500 ml", "500 ml", 5]);
  const cart = inCart(own);
  assert.equal(basket(cart, [own, tetra, gold]).best?.provider, "zepto");
  assert.equal(
    basket(cart, [own, tetra, pouch, gold]).best?.provider,
    "blinkit",
  );
  // The doubt is kept with the refreshed prices, and holds from a store that isn't compared too.
  const { offers } = refreshPrices(cart, [own, tetra], [pouch, gold], now);
  assert.deepEqual(offers.map((o) => o.provider).sort(), [
    "bigbasket",
    "blinkit",
    "zepto",
  ]);
  assert.equal(
    optimizeBasket({
      cart,
      offers,
      connected: PROVIDERS,
      unconfirmed: ["bigbasket"],
      now,
    }).best?.provider,
    "blinkit",
  );
});
