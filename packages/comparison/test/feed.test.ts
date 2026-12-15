import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BYTES, MAX_ROWS } from "../dist/catalog.js";
import { classifyOffers, importOffers } from "../dist/feed.js";

const ref = "fixture-license";
const offer = {
  provider: "blinkit",
  productUrl: "https://blinkit.com/prn/sample/prid/123?tracking=discard",
  pin: "560001",
  storeId: "sample-store",
  sku: "sample-500",
  label: "Sample Milk",
  variant: "Toned",
  pack: "500 ml",
  priceInr: "19.99",
  available: false,
  observedAt: "2025-03-01T12:00:00.000Z",
};

function line(change: object = {}) {
  return JSON.stringify({ ...offer, ...change });
}

test("joins all five providers on the curated SKU without retaining URLs", () => {
  const lines = [
    line(),
    line({
      provider: "zepto",
      productUrl:
        "https://www.zepto.com/pn/sample/pvid/12345678-abcd-4123-8abc-123456789abc",
      priceInr: "1",
    }),
    line({
      provider: "instamart",
      productUrl: "https://www.swiggy.com/instamart/item/SAMPLE1234",
      priceInr: "0.1",
    }),
    line({
      provider: "amazon-now",
      productUrl: "https://www.amazon.in/dp/SAMPLE1234",
      priceInr: "0.01",
    }),
    line({
      provider: "flipkart-minutes",
      productUrl:
        "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
      priceInr: "90071992547409.91",
    }),
  ];
  const file = importOffers(`${lines.join("\r\n")}\r\n`, ref);
  assert.equal(file.authorizationRef, ref);
  assert.deepEqual(
    file.observations.map((row) => row.pricePaise),
    [1999, 100, 10, 1, Number.MAX_SAFE_INTEGER],
  );
  assert.ok(
    file.observations.every((row) => !row.available && row.sku === offer.sku),
  );
  assert.doesNotMatch(
    JSON.stringify(file),
    /https|tracking|priceInr|productUrl/,
  );
});

test("preserves history and imports legacy catalogs without mutating them", () => {
  const first = importOffers(`${line()}\n${line()}`, ref);
  assert.equal(first.observations.length, 1);
  const legacy = { observations: first.observations, authorizationRef: ref };
  assert.deepEqual(importOffers(line(), ref, legacy), first);
  const next = line({
    observedAt: "2025-03-02T12:00:00.000Z",
    available: true,
    priceInr: "25",
  });
  const second = importOffers(next, ref, first);
  assert.equal(first.observations.length, 1);
  assert.deepEqual(second.observations[0], first.observations[0]);
  assert.equal(second.observations[1]?.pricePaise, 2500);
  assert.deepEqual(importOffers(next, ref, second), second);
});

test("rejects conflicting observations, packs and product remaps within and across batches", () => {
  const first = importOffers(line(), ref);
  for (const change of [
    { available: true },
    { priceInr: "20" },
    { productUrl: "https://blinkit.com/prn/sample/prid/456" },
    { pin: "110001", pack: "1 L" },
    { storeId: "another", sku: "another" },
  ]) {
    assert.throws(() => importOffers(`${line()}\n${line(change)}`, ref));
    assert.throws(() => importOffers(line(change), ref, first));
  }
  for (const existing of [
    null,
    { ...first, authorizationRef: "different" },
    { ...first, productIds: [] },
    { ...first, productIds: ["SAMPLE1234"] },
    { ...first, productIds: [offer.productUrl] },
    {
      ...first,
      productIds: undefined,
      observations: first.observations.concat(first.observations),
    },
  ]) {
    assert.throws(() => importOffers(line(), ref, existing));
  }
});

test("a store's SKU history cannot switch known product IDs", () => {
  const first = importOffers(line(), ref);
  const later = {
    productUrl: "https://blinkit.com/prn/sample/prid/456",
    observedAt: "2025-03-02T12:00:00.000Z",
  };
  assert.throws(() => importOffers(line(later), ref, first));
  assert.deepEqual(
    importOffers(line({ ...later, storeId: "another" }), ref, first).productIds,
    ["123", "456"],
  );
  assert.deepEqual(
    importOffers(line(later), ref, { ...first, productIds: [null] }).productIds,
    [null, "456"],
  );
});

test("rejects malformed JSONL, invalid offers and unsafe prices without echoing input", () => {
  assert.throws(() => importOffers(line(), " "));
  for (const input of [
    "",
    `${line()}\n\n`,
    `${line()}\n{`,
    line({ provider: "bigbasket" }),
    line({ provider: "zepto" }),
    line({ available: "true" }),
    line({ available: undefined }),
    line({ pricePaise: 100 }),
    line({ observedAt: "2025-03-01T12:00:00Z" }),
    line({ observedAt: "2025-03-01T12:00:00.000+00:00" }),
    ...[1, "0", "-1", "1.", "1e2", "1.999", "90071992547409.92"].map(
      (priceInr) => line({ priceInr }),
    ),
  ]) {
    assert.throws(() => importOffers(input, ref), {
      message: "Invalid offer feed or catalog",
    });
  }
});

test("bounds bytes and input rows even for repeated offers", () => {
  assert.throws(() => importOffers(" ".repeat(MAX_BYTES) + line(), ref));
  assert.throws(() => importOffers(`${line()}\n`.repeat(MAX_ROWS + 1), ref));
});

test("partial ingest skips conflicts without reserving IDs and counts replays at capacity", () => {
  const first = importOffers(line(), ref);
  const existing = {
    authorizationRef: ref,
    observations: Array.from({ length: MAX_ROWS - 1 }, (_, i) => ({
      ...first.observations[0],
      storeId: `store-${i}`,
    })),
    productIds: Array<string>(MAX_ROWS - 1).fill("123"),
  };
  const other = {
    sku: "other",
    productUrl: "https://blinkit.com/prn/sample/prid/456",
  };
  const { report, catalog } = classifyOffers(
    [
      line({
        storeId: "store-0",
        productUrl: other.productUrl,
        observedAt: "2025-03-02T12:00:00.000Z",
      }),
      line(other),
      line(),
      line(other),
      "{",
    ].join("\n"),
    ref,
    existing,
  );
  assert.deepEqual(report, {
    accepted: 2,
    rejected: [
      { line: 1, reason: "invalid observation" },
      { line: 3, reason: "invalid observation" },
      { line: 5, reason: "invalid json" },
    ],
  });
  assert.equal(catalog.observations.length, MAX_ROWS);
  assert.equal(catalog.productIds.at(-1), "456");
  assert.equal(existing.observations.length, MAX_ROWS - 1);
});
