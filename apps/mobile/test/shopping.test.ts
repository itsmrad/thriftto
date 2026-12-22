import assert from "node:assert/strict";
import test from "node:test";
import { optimizeBasket } from "../basket/index.ts";
import type { ReviewItem } from "../capture.ts";
import { addToCart, MAX_QUANTITY, parseCart } from "../cart.ts";
import { storeCoverage } from "../prices.ts";
import {
  addError,
  addSelection,
  availableQuantity,
  basketAdvice,
  cartSummary,
  currentPrice,
  moveOffers,
  nextOrder,
  productsByName,
  repriceAtPin,
} from "../shopping.ts";

const milk: ReviewItem = {
  id: "milk",
  label: "Toned Milk",
  variant: "Toned Milk",
  pack: "500 ml",
  priceInr: "28",
  available: true,
  provider: "blinkit",
  productId: "101",
  productUrl: "https://blinkit.com/prn/milk/prid/101",
  storeId: "web",
  sku: "milk",
  needsSkuMapping: true,
  observedAt: "2026-12-15T10:00:00Z",
};

test("search prioritizes matching packs over cheaper sizes and excludes unrelated cards", () => {
  const toned = { ...milk, label: "Amul Taaza Toned Milk" };
  const products = productsByName(
    [
      {
        ...milk,
        label: "Let's Try Ragi Chocofill Cookies",
        variant: "Cookies",
        pack: "90 g",
      },
      { ...milk, label: "Amul Butter", variant: "Butter" },
      { ...milk, label: "Sponsored · Amul Milk" },
      { ...toned, pack: "200 ml", priceInr: "10" },
      { ...milk, label: "Amul Gold Milk", pack: "1 l" },
      { ...toned, pack: "0.5 l" },
    ],
    ["blinkit"],
    [],
    "AMUL milk 500ml",
  );
  assert.equal(products.length, 2);
  assert.deepEqual(
    products[0]?.packs.map((group) => group.pack),
    ["0.5 l", "200 ml"],
  );
  assert.equal(products[0]?.packs[0]?.items[0]?.label, toned.label);
  assert.deepEqual(
    productsByName([milk], ["blinkit"], [], "milkshake 500 ml"),
    [],
  );
});

test("milk searches keep named variants with separate packs and optional descriptors", () => {
  const items = [
    "Amul Gold",
    "Amul Taaza Fresh Pouch",
    "Amul Fresh Milk Pouch",
    "Amul Butter",
    "Chocolate Cookies",
  ].map((label, index) => ({
    ...milk,
    label,
    variant: label,
    id: String(index),
    priceInr: "38",
  }));
  const results = productsByName(items, ["blinkit"], [], "amul milk 500 ml");
  assert.deepEqual(results.map((row) => row.packs[0]?.items[0]?.label).sort(), [
    "Amul Fresh Milk Pouch",
    "Amul Gold",
    "Amul Taaza Fresh Pouch",
  ]);
  assert.equal(
    productsByName(items, ["blinkit"], [], "Amul fresh milk pouch 500 ml")
      .length,
    3,
  );
});

test("live store counts override empty API coverage and age without another search", () => {
  const observed = Date.parse(milk.observedAt);
  const result = {
    status: "found",
    items: [milk, { ...milk, id: "second" }],
  } as const;
  const gap = { provider: milk.provider, status: "no_data" } as const;
  const coverage = (age: number) =>
    storeCoverage(
      { ...result, items: [...result.items] },
      gap,
      [],
      new Date(observed + age * 60000),
    );
  assert.equal(coverage(2), "2 found");
  assert.equal(coverage(31), "Prices from 31 min ago");
});

test("picker compares matching variants and packs, keeps ties and excludes disconnected stores", () => {
  const products = productsByName(
    [
      milk,
      { ...milk, id: "other", provider: "zepto", priceInr: "28.00" },
      { ...milk, id: "unavailable", available: false, priceInr: "10" },
      { ...milk, id: "disconnected", provider: "jiomart", priceInr: "20" },
      { ...milk, id: "litre", pack: "1 l", priceInr: "50" },
      { ...milk, id: "different", variant: "Skimmed" },
    ],
    ["blinkit", "zepto"],
    [],
  );
  assert.equal(products.length, 2);
  assert.deepEqual(
    products[0]?.packs.map((pack) => pack.pack),
    ["500 ml", "1 l"],
  );
  assert.deepEqual(
    products[0]?.packs[0]?.items.map((item) => item.id),
    ["milk", "other", "unavailable"],
  );
});

test("saved carts keep one PIN and refuse cross-location and expired offers", () => {
  const now = new Date(milk.observedAt);
  const here = { ...milk, pin: "110001" };
  const away = { ...milk, pin: "400001", priceInr: "1" };
  const cart = addToCart([], here);
  assert.deepEqual(parseCart(JSON.stringify(cart)), cart);
  assert.equal(cart[0]?.pin, here.pin);
  assert.equal(cart[0]?.observedAt, here.observedAt);
  assert.deepEqual(addToCart(cart, away), cart);
  assert.deepEqual(addSelection(cart, away, 1), cart);
  assert.match(addError(cart, away, here.pin, now) ?? "", /Switch PIN/);
  assert.match(addError(cart, milk, here.pin, now) ?? "", /delivery PIN/);
  assert.equal(addError(cart, here, here.pin, now), undefined);
  assert.deepEqual(
    parseCart(JSON.stringify([...cart, ...addToCart([], away)])),
    [],
  );
  assert.equal(
    currentPrice(here, here.pin, new Date(now.getTime() + 1800000)),
    true,
  );
  assert.equal(
    currentPrice(here, here.pin, new Date(now.getTime() + 1800001)),
    false,
  );
  assert.equal(currentPrice(here, away.pin, now), false);
  const plans = optimizeBasket({
    cart,
    offers: [here, away, { ...away, provider: "zepto" }],
    connected: ["blinkit", "zepto"],
    unconfirmed: [],
    now,
  });
  assert.equal(plans.current?.assignments[0]?.offer.priceInr, here.priceInr);
  assert.equal(plans.savingsPaise, 0);
  assert.equal(
    optimizeBasket({
      cart,
      offers: [away],
      connected: ["blinkit"],
      unconfirmed: [],
      now,
    }).current,
    null,
  );
});

test("a PIN switch requires fresh in-stock quotes for the full original cart", () => {
  const now = new Date(milk.observedAt);
  const here = { ...milk, pin: "110001" };
  const other = {
    ...here,
    productId: "102",
    label: "Whole Milk",
    productUrl: "https://blinkit.com/prn/milk/prid/102",
  };
  const cart = addToCart(addSelection([], here, 2), other);
  const pin = "400001";
  const fresh = { ...here, pin, priceInr: "32" };
  const second = { ...other, pin };
  for (const invalid of [
    other,
    { ...second, available: false },
    { ...second, pack: "1 l" },
    { ...second, observedAt: "invalid" },
  ]) {
    assert.equal(repriceAtPin(cart, [fresh, invalid], pin, now), undefined);
  }
  assert.equal(repriceAtPin(cart, [fresh], pin, now), undefined);
  const switched = repriceAtPin(cart, [fresh, second], pin, now);
  assert.deepEqual(
    switched?.map((item) => item.pin),
    [pin, pin],
  );
  assert.equal(switched?.[0]?.quantity, 2);
  assert.equal(switched?.[0]?.priceInr, "32");
  assert.equal(cart[0]?.pin, here.pin);
});

test("a swap moves the entire quantity or leaves every line intact", () => {
  const cart = addSelection([], milk, 3);
  const item = cart[0];
  assert.ok(item);
  const productId = "2a231315-2b07-4de0-af4a-3a4f9c48ad0c";
  const offer: ReviewItem = {
    ...milk,
    provider: "zepto",
    productId,
    productUrl: `https://www.zepto.com/pn/milk/pvid/${productId}`,
  };
  const moved = moveOffers(cart, [{ item, offer }]);
  assert.equal(moved?.[0]?.provider, "zepto");
  assert.equal(moved?.[0]?.quantity, 3);
  assert.equal(
    moveOffers(cart, [{ item, offer: { ...offer, available: false } }]),
    undefined,
  );
  const pending = { ...item, added: 1 };
  assert.equal(moveOffers([pending], [{ item: pending, offer }]), undefined);
  const existing = addSelection([], offer, 9)[0];
  assert.ok(existing);
  assert.equal(
    moveOffers(
      [item, existing],
      [
        { item, offer },
        { item: existing, offer },
      ],
    ),
    undefined,
  );
  assert.equal(cart[0]?.provider, "blinkit");
  const now = new Date(milk.observedAt);
  const { suggestion } = basketAdvice(
    cart,
    [milk, offer],
    ["blinkit", "zepto"],
    [],
    now,
  );
  assert.ok(suggestion);
  const before = cartSummary(cart);
  const after = cartSummary(suggestion.next);
  assert.ok(before.total !== null && after.total !== null);
  assert.equal(before.total - after.total, suggestion.savingsPaise);
  assert.equal(after.items, before.items);
  assert.equal(
    basketAdvice(cart, [milk, offer], ["blinkit"], [], now).suggestion,
    undefined,
  );
  assert.equal(
    basketAdvice(
      cart,
      [milk, offer],
      ["blinkit", "zepto"],
      [],
      new Date(now.getTime() + 31 * 60_000),
    ).suggestion,
    undefined,
  );
  assert.equal(
    basketAdvice(
      cart,
      [{ ...milk, priceInr: "32" }, offer],
      ["blinkit", "zepto"],
      [],
      now,
    ).suggestion,
    undefined,
  );
});

test("picker only commits an available quantity and never exceeds cart capacity", () => {
  const cart = addSelection([], milk, 3);
  assert.equal(cart[0]?.quantity, 3);
  assert.equal(availableQuantity(cart, milk), MAX_QUANTITY - 3);
  assert.equal(addSelection(cart, milk, 2)[0]?.quantity, 5);
  for (const invalid of [-1, 0, 0.5, NaN, MAX_QUANTITY])
    assert.deepEqual(addSelection(cart, milk, invalid), cart);
  assert.deepEqual(addSelection(cart, { ...milk, available: false }, 1), cart);
});

test("order review skips removed stores and stops after the last store", () => {
  const cart = addSelection([], milk, 1);
  const next = nextOrder(
    { providers: ["zepto", "jiomart", "blinkit"], index: 0 },
    cart,
  );
  assert.ok(next);
  assert.equal(next.index, 2);
  assert.equal(nextOrder(next, cart), undefined);
  assert.equal(
    nextOrder({ providers: ["zepto", "blinkit"], index: 0 }, []),
    undefined,
  );
});
