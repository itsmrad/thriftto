import assert from "node:assert/strict";
import test from "node:test";
import { packText } from "@thriftto/capture";
import { optimizeBasket } from "../basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import { addToCart } from "../cart.ts";
import { cartLines, keepPlaces, lowest, lowestClaim } from "../grid.ts";
import { packKey, packSize } from "../quotes.ts";
import { addSelection, productsByName, refreshPrices } from "../shopping.ts";

const now = new Date();
function quote(provider: Provider, written: string, price: string): ReviewItem {
  const pack = packText(written);
  assert.ok(pack);
  return {
    id: provider,
    provider,
    productId: {
      blinkit: "101",
      zepto: "11111111-1111-1111-1111-111111111111",
      instamart: "ABC123",
    }[provider as "zepto"],
    productUrl: {
      blinkit: "https://blinkit.com/prn/milk/prid/101",
      zepto:
        "https://www.zepto.com/pn/milk/pvid/11111111-1111-1111-1111-111111111111",
      instamart: "https://www.swiggy.com/instamart/item/ABC123",
    }[provider as "zepto"],
    storeId: "web",
    sku: provider,
    label: "Amul Taaza Toned Milk",
    variant: "Amul Taaza Toned Milk",
    pack,
    priceInr: price,
    available: true,
    observedAt: now.toISOString(),
    pin: "110001",
    needsSkuMapping: true,
  };
}

/** Every price that is called the lowest although the same product in the same amount costs less. */
function wronglyLowest(items: ReviewItem[]) {
  const packs = productsByName(items, PROVIDERS, []).flatMap(
    (product) => product.packs,
  );
  return packs.flatMap((pack) => {
    const low = lowest(pack, now, []);
    // All seven stores have answered for a confirmed area.
    const claim = lowestClaim(pack, now, PROVIDERS, [], []);
    const size = packSize(pack.pack);
    const cheaper = items.some((item) => {
      const other = packSize(item.pack);
      return (
        other?.basis === size?.basis &&
        other?.quantity === size?.quantity &&
        Number(item.priceInr) * 100 < (low?.pricePaise ?? 0)
      );
    });
    return claim && cheaper ? [`${pack.pack}: ${claim.label}`] : [];
  });
}

test("one way of writing the size: only the cheapest is the lowest", () => {
  assert.deepEqual(
    wronglyLowest([
      quote("zepto", "1 L", "62"),
      quote("blinkit", "1 ltr", "58"),
    ]),
    [],
  );
});

for (const [one, other] of [
  ["1 L", "1000 ml"],
  ["1 kg", "1000 g"],
  ["0.5 kg", "500 g"],
] as const)
  test(`${one} isn't called the lowest while ${other} of the same product costs less`, () => {
    assert.deepEqual(
      wronglyLowest([quote("zepto", one, "62"), quote("blinkit", other, "58")]),
      [],
    );
  });

const packs = (items: ReviewItem[]) =>
  productsByName(items, PROVIDERS, []).flatMap((product) => product.packs);

test("a count of packs, pieces, no size and another name stay apart", () => {
  const one = quote("zepto", "1 L", "62");
  for (const other of [
    quote("blinkit", "2 x 500 ml", "58"),
    quote("blinkit", "1 kg", "58"),
    { ...quote("blinkit", "1 L", "58"), label: "Nandini Toned Milk" },
    { ...quote("blinkit", "1 L", "58"), pack: "" },
    { ...quote("blinkit", "1 L", "58"), pack: "family pack" },
  ])
    assert.equal(packs([one, other]).length, 2, other.pack);
  const six = quote("zepto", "6 pcs", "62");
  assert.equal(packs([six, quote("blinkit", "12 pcs", "58")]).length, 2);
  assert.equal(
    packs([six, { ...quote("blinkit", "6 pcs", "58"), pack: "pack of 6" }])
      .length,
    1,
  );
});

test("in one group each row keeps its store's size, and the add gets that text", () => {
  const items = [
    quote("zepto", "1 L", "62"),
    quote("blinkit", "1000 ml", "58"),
  ];
  const [group, ...rest] = packs(items);
  assert.ok(group);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    group.items.map((item) => item.pack),
    ["1000 ml", "1 l"].map(
      (pack) => items.find((i) => i.pack.toLowerCase() === pack)?.pack,
    ),
  );
  const cart = addSelection([], group.items[0] as ReviewItem, 1);
  assert.equal(cart[0]?.pack, items[1]?.pack);
  // The card headed by either text finds the line, and so does one saved before.
  for (const item of items)
    assert.equal(cartLines(cart, item, item.pack).length, 1, item.pack);
  assert.equal(
    cartLines(
      addToCart([], items[0] as ReviewItem),
      items[1] as ReviewItem,
      group.pack,
    ).length,
    1,
  );
});

test("the basket compares and re-checks the same size in another unit", () => {
  const dear = quote("zepto", "1 L", "62");
  const cheap = quote("blinkit", "1000 ml", "58");
  const two = quote("instamart", "2 x 500 ml", "10");
  const cart = addToCart([], dear);
  const { next, offers } = refreshPrices(cart, [dear], [cheap, two], now);
  assert.equal(next[0]?.pack, dear.pack);
  assert.deepEqual(
    offers.map((offer) => offer.provider),
    ["zepto", "blinkit"],
  );
  const { best } = optimizeBasket({
    cart,
    offers: [dear, cheap, two],
    connected: ["zepto", "blinkit", "instamart"],
    unconfirmed: [],
    now,
  });
  assert.equal(best?.provider, "blinkit");
  assert.equal(best?.itemsPaise, 5800);
  assert.equal(best?.assignments[0]?.offer.pack, cheap.pack);
});

test("a store's own product in a new unit isn't re-priced under the old text", () => {
  const was = quote("zepto", "1 L", "62");
  const cart = addToCart([], was);
  const { next } = refreshPrices(
    cart,
    [was],
    [quote("zepto", "1000 ml", "70")],
    now,
  );
  assert.equal(next[0]?.priceInr, "62");
});

test("a card keeps its pack when a late store turns its heading into another unit", () => {
  const five = quote("zepto", "500 ml", "30");
  const late = quote("blinkit", "1000 ml", "58");
  const shown = productsByName(
    [quote("instamart", "1 L", "62"), five],
    PROVIDERS,
    [],
  );
  const heading = shown[0]?.packs[0]?.pack;
  const next = productsByName(
    [late, quote("instamart", "1 L", "62"), five],
    PROVIDERS,
    [],
  );
  const [kept] = keepPlaces(next, shown, "", []);
  assert.ok(heading && kept?.packs[0]);
  assert.equal(packKey(kept.packs[0].pack), packKey(heading));
});
