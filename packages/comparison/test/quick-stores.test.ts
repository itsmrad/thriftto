import assert from "node:assert/strict";
import test from "node:test";
import { importOffers } from "../dist/feed.js";
import { isProductId, productId } from "../dist/product-id.js";

const bigbasket = {
  provider: "bigbasket",
  productUrl: "https://www.bigbasket.com/pd/40090894/amul-taaza-500-ml-pouch/",
} as const;
const jiomart = {
  provider: "jiomart",
  productUrl:
    "https://www.jiomart.com/product/amul-taaza-toned-milk-1-l-pouch-mffmrj-7502329",
} as const;

function line(fields: object) {
  return JSON.stringify({
    pin: "560001",
    storeId: "fixture",
    sku: "milk-500",
    label: "Sample Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr: "10.99",
    observedAt: "2025-03-01T12:00:00.000Z",
    available: true,
    quickDeliveryConfirmed: true,
    ...fields,
  });
}

test("BigBasket and JioMart use provider-scoped path IDs, not tracking or article IDs", () => {
  const feed = [
    line({ ...bigbasket, productUrl: `${bigbasket.productUrl}?nc=l2category` }),
    line({ ...jiomart, sku: "milk-1000", pack: "1 L" }),
  ];
  const file = importOffers(feed.join("\n"), "fixture");
  assert.deepEqual(file.productIds, ["40090894", "7502329"]);
  assert.doesNotMatch(JSON.stringify(file), /https|quickDeliveryConfirmed/);
  assert.equal(
    productId(
      "jiomart",
      "https://www.jiomart.com/product/amul-taaza-toned-milky-milk-500-ml-mffn43-7529366?article=590000538",
    ),
    "7529366",
  );
  const other = line({
    ...jiomart,
    sku: "other",
    productUrl: jiomart.productUrl.replace("7502329", "40090894"),
  });
  const next = importOffers(other, "fixture", file);
  assert.throws(() =>
    importOffers(line({ ...bigbasket, sku: "other" }), "fixture", next),
  );
});

test("quick delivery requires an operator confirmation, never a URL marker", () => {
  for (const store of [bigbasket, jiomart]) {
    for (const quickDeliveryConfirmed of [undefined, false, "true"]) {
      const input = line({
        ...store,
        productUrl: `${store.productUrl}?quick=true`,
        quickDeliveryConfirmed,
      });
      assert.throws(() => importOffers(input, "fixture"));
    }
  }
  assert.throws(() =>
    importOffers(
      line({
        provider: "blinkit",
        productUrl: "https://blinkit.com/prn/x/prid/1",
      }),
      "fixture",
    ),
  );
});

test("rejects host confusion, malformed paths and noncanonical IDs", () => {
  for (const { provider, productUrl } of [bigbasket, jiomart]) {
    const { hostname, pathname } = new URL(productUrl);
    for (const url of [
      productUrl.replace("https:", "http:"),
      productUrl.replace(hostname, `${hostname}.invalid`),
      productUrl.replace(hostname, `user@${hostname}`),
      productUrl.replace(hostname, `${hostname}:443`),
      productUrl.replace("www.", "seller."),
      `https://${hostname}/search?next=${pathname}`,
      `https://${hostname}/a/..${pathname}`,
      productUrl.replace("amul", "%2f"),
      `${productUrl}/extra`,
      bigbasket.provider === provider
        ? jiomart.productUrl
        : bigbasket.productUrl,
    ]) {
      assert.throws(() => productId(provider, url));
    }
    for (const id of ["", "0", "001", "1234567890123", "12a"]) {
      assert.equal(isProductId(provider, id), false);
      assert.throws(() =>
        productId(provider, productUrl.replace(/40090894|7502329/, id)),
      );
    }
  }
  assert.throws(() =>
    productId("bigbasket", "https://www.bigbasket.com/pd/123/"),
  );
  assert.throws(() =>
    productId("jiomart", "https://www.jiomart.com/product/milk-7502329"),
  );
});
