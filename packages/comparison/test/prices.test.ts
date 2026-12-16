import assert from "node:assert/strict";
import test from "node:test";
import {
  createCatalogSearch,
  createPriceSearch,
  DataUnavailableError,
  InvalidSearchError,
} from "../dist/engine.js";
import { CATALOG_PROVIDERS, type Observation } from "../dist/types.js";
import { milkCatalog } from "./fixture.ts";

const input = { pin: "560001", query: "milk" };
const now = Date.UTC(2026, 0, 1);
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function row(changes: Partial<Observation> = {}): Observation {
  return {
    pin: input.pin,
    sku: "toned-500",
    label: "Dairy Milk",
    variant: "Toned",
    pack: "500 ml",
    provider: "blinkit",
    storeId: "a",
    available: true,
    pricePaise: 3000,
    observedAt: ago(1),
    ...changes,
  };
}

function prices(...observations: Observation[]) {
  return createPriceSearch({ mode: "catalog", observations }, () => now);
}

test("comparison group uses a priced store photo without leaking it into history", () => {
  const imageUrl = "https://cdn.grofers.com/milk.webp";
  const group = prices(
    row({ imageUrl: "https://cdn.grofers.com/stale.webp", available: false }),
    row({ storeId: "b", imageUrl }),
  )(input).groups[0];
  assert.equal(group?.imageUrl, imageUrl);
  assert.equal(JSON.stringify(group?.offers).includes("imageUrl"), false);
});

test("validates v2 before reporting a missing catalog", () => {
  const search = createPriceSearch(undefined);
  assert.throws(() => search({ ...input, extra: true }), InvalidSearchError);
  assert.throws(() => search({ ...input, query: "??" }), InvalidSearchError);
  assert.throws(() => search(input), DataUnavailableError);
});

test("v2 adds provider coverage without changing the v1 result", () => {
  const catalog = milkCatalog();
  const { coverage, ...result } = createPriceSearch(catalog)(input);
  assert.deepEqual(result, createCatalogSearch(catalog)(input));
  assert.deepEqual(
    coverage.map(({ provider }) => provider),
    CATALOG_PROVIDERS,
  );
  assert.equal(coverage.filter(({ status }) => status !== "no_data").length, 6);
});

test("coverage uses newest stock per store, then prefers fresh, available matches across stores", () => {
  const search = prices(
    row({ observedAt: ago(16) }),
    row({ storeId: "b", available: false }),
    row({ storeId: "c" }),
    row({ provider: "zepto", available: false }),
    row({ provider: "zepto", observedAt: ago(2) }),
    row({ provider: "zepto", storeId: "b", observedAt: ago(17) }),
    row({ provider: "instamart", observedAt: ago(16) }),
    row({ provider: "bigbasket", label: "Yogurt", sku: "yogurt" }),
    row({ provider: "amazon-now", pin: "110001" }),
  );
  assert.deepEqual(
    search(input).coverage.map(({ status }) => status),
    CATALOG_PROVIDERS.map((provider) => {
      switch (provider) {
        case "blinkit":
          return "in_stock";
        case "zepto":
          return "out_of_stock";
        case "instamart":
          return "stale";
        case "bigbasket":
          return "no_match";
        default:
          return "no_data";
      }
    }),
  );
  const absent = search({ ...input, query: "bread" });
  assert.deepEqual(absent.groups, []);
  assert.equal(absent.coverage[0]?.status, "no_match");
  assert.ok(
    search({ ...input, pin: "400001" }).coverage.every(
      ({ status }) => status === "no_data",
    ),
  );
});

test("v2 surfaces a fresh in-stock group ahead of earlier out-of-stock groups; v1 does not", () => {
  const observations = [
    ...Array.from({ length: 10 }, (_, i) =>
      row({ sku: `out-${i}`, available: false }),
    ),
    row({ sku: "in-stock" }),
  ];
  const catalog = { mode: "catalog" as const, observations };
  const v2 = createPriceSearch(catalog, () => now)(input);
  assert.equal(v2.groups[0]?.sku, "in-stock");
  assert.equal(v2.groups[0]?.lowestPricePaise, 3000);
  assert.equal(v2.truncated, true);
  const v1 = createCatalogSearch(catalog, () => now)(input);
  assert.deepEqual(
    v1.groups.map(({ sku }) => sku),
    Array.from({ length: 10 }, (_, i) => `out-${i}`),
  );
  assert.equal(v1.truncated, true);
});

test("coverage sees matches beyond both offer and group limits", () => {
  const result = prices(
    ...Array.from({ length: 48 }, (_, i) => row({ storeId: `store-${i}` })),
    row({ provider: "zepto", pricePaise: 5000 }),
    ...Array.from({ length: 9 }, (_, i) => row({ sku: `milk-${i}` })),
    row({ sku: "last", provider: "instamart", available: false }),
  )(input);
  assert.equal(result.groups.length, 10);
  assert.equal(result.truncated, true);
  assert.equal(result.groups[0]?.offers.length, 48);
  assert.equal(result.groups[0]?.truncated, true);
  assert.equal(result.coverage[1]?.status, "in_stock");
  assert.equal(result.coverage[2]?.status, "out_of_stock");
});

test("the prices route includes the thirteenth branch for basket matching", () => {
  const result = prices(
    ...Array.from({ length: 13 }, (_, i) => row({ storeId: `branch-${i}` })),
  )(input);
  assert.equal(result.groups[0]?.truncated, false);
  assert.equal(result.groups[0]?.offers[12]?.storeId, "branch-12");
});

test("intersects exact variant and pack postings in catalog order", () => {
  const search = prices(
    row({ sku: "other", provider: "zepto", label: "Milk 500ml", pack: "1 L" }),
    row({ sku: "z", variant: "Whole", provider: "instamart" }),
    row({ sku: "b" }),
    row({ sku: "a" }),
  );
  const result = search({ ...input, query: " MILK 500ml toned toned " });
  assert.deepEqual(
    result.groups.map(({ sku }) => sku),
    ["b", "a"],
  );
  assert.equal(result.coverage[1]?.status, "no_match");
  assert.equal(result.coverage[2]?.status, "no_match");
});

test("the same query re-evaluates coverage and the cheapest eligible store on expiry", () => {
  let time = now;
  const search = createPriceSearch(
    {
      mode: "catalog",
      observations: [
        row({ observedAt: ago(15) }),
        row({ provider: "zepto", pricePaise: 3100 }),
      ],
    },
    () => time,
  );
  const first = search(input);
  assert.equal(first.coverage[0]?.status, "in_stock");
  assert.equal(first.groups[0]?.lowestPricePaise, 3000);
  time++;
  const next = search(input);
  assert.equal(next.coverage[0]?.status, "stale");
  assert.equal(next.groups[0]?.offers[0]?.provider, "zepto");
  assert.equal(next.groups[0]?.lowestPricePaise, 3100);
});
