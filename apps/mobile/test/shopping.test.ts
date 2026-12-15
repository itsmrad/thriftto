import assert from "node:assert/strict";
import test from "node:test";
import type { ReviewItem } from "../capture.ts";
import { MAX_QUANTITY } from "../cart.ts";
import {
  addSelection,
  availableQuantity,
  basketAdvice,
  cartSummary,
  moveOffers,
  nextOrder,
  productsByName,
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
  assert.deepEqual(products[0]?.packs[0]?.best, new Set(["milk", "other"]));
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
    now,
  );
  assert.ok(suggestion);
  const before = cartSummary(cart);
  const after = cartSummary(suggestion.next);
  assert.ok(before.total !== null && after.total !== null);
  assert.equal(before.total - after.total, suggestion.savingsPaise);
  assert.equal(after.items, before.items);
  assert.equal(
    basketAdvice(cart, [milk, offer], ["blinkit"], now).suggestion,
    undefined,
  );
  assert.equal(
    basketAdvice(
      cart,
      [milk, offer],
      ["blinkit", "zepto"],
      new Date(now.getTime() + 31 * 60_000),
    ).suggestion,
    undefined,
  );
  assert.equal(
    basketAdvice(
      cart,
      [{ ...milk, priceInr: "32" }, offer],
      ["blinkit", "zepto"],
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
