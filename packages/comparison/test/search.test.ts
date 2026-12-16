import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createSearch,
  DataUnavailableError,
  InvalidSearchError,
} from "../dist/index.js";
import type { Observation } from "../dist/types.js";
import { milkCatalog } from "./fixture.ts";

const input = { pin: "560001", query: "milk" };
const now = Date.now();
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function row(changes: Partial<Observation> = {}): Observation {
  return {
    pin: input.pin,
    sku: "milk-500",
    label: "Sample Dairy Milk",
    variant: "Toned",
    pack: "500 ml",
    provider: "blinkit",
    storeId: "store-a",
    pricePaise: 3050,
    available: true,
    observedAt: ago(1),
    ...changes,
  };
}

function load(...observations: Observation[]) {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-"));
  try {
    const path = join(dir, "catalog.json");
    writeFileSync(
      path,
      JSON.stringify({ authorizationRef: "private", observations }),
    );
    return createSearch({ THRIFTTO_CATALOG_PATH: path });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("validates the entire request before checking configuration", () => {
  const search = createSearch({});
  for (const bad of [
    null,
    [],
    {},
    { ...input, extra: true },
    ...[560001, "056000", "56000", "560001 ", "56000a"].map((pin) => ({
      ...input,
      pin,
    })),
    ...[
      42,
      " ",
      " a ",
      "a".repeat(81),
      "milk\n",
      "mi\0lk",
      "mi\u202elk",
      "milk\u2066",
      "?!",
      "💡",
      "\u0301\u0301",
    ].map((query) => ({ ...input, query })),
  ]) {
    assert.throws(() => search(bad), InvalidSearchError);
  }
  assert.throws(() => search(input), DataUnavailableError);
});

test("search is PIN-scoped, and uses all query tokens, not substrings", () => {
  const search = load(...milkCatalog().observations);
  const result = search({ ...input, query: "  MiLk 500ml toned " });
  assert.equal(result.mode, "catalog");
  assert.equal(result.query, "MiLk 500ml toned");
  assert.equal(result.groups.length, 1);
  assert.ok(result.groups[0]);
  assert.equal(
    new Set(result.groups[0].offers.map((offer) => offer.provider)).size,
    6,
  );
  assert.equal(search(input).groups.length, 2);
  assert.deepEqual(search({ ...input, query: "mil" }).groups, []);
  assert.deepEqual(search({ ...input, query: "milk bread" }).groups, []);
  assert.deepEqual(search({ ...input, pin: "110001" }).groups, []);
});

test("decimal quantities stay atomic and explicit units must match the pack", () => {
  const search = load(
    row({ label: "Milk 1 L", pack: "500 ml" }),
    row({ sku: "litre", pack: "1 L" }),
    row({ sku: "large", pack: "1.5 L" }),
    row({ sku: "combo", pack: "1 L + 5 ml" }),
  );
  const skus = (query: string) =>
    search({ ...input, query }).groups.map((group) => group.sku);
  assert.deepEqual(skus("milk 1.1 L"), []);
  assert.deepEqual(skus("milk 1 L"), ["litre", "combo"]);
  assert.deepEqual(skus("milk 5 L"), []);
  assert.deepEqual(skus("milk 1.5l"), ["large"]);
  assert.deepEqual(skus("milk 500ml"), ["milk-500"]);
});

test("only exact products and eligible stores compete; ties are preserved", () => {
  const result = load(
    row(),
    row({ provider: "zepto" }),
    row({ storeId: "store-b", pricePaise: 3051 }),
    row({ pin: "110001", pricePaise: 100 }),
    row({ sku: "milk-1000", pack: "1 L", pricePaise: 6000 }),
    row({ sku: "milk-whole", variant: "Whole" }),
    row({ sku: "different-sku" }),
  )(input);
  assert.equal(result.mode, "catalog");
  assert.equal(result.currency, "INR");
  assert.equal(result.fees, "unknown");
  assert.equal(result.comparison, "item-price-only");
  assert.equal(result.groups.length, 4);
  assert.ok(result.groups[0]);
  assert.equal(result.groups[0].lowestPricePaise, 3050);
  assert.deepEqual(
    result.groups[0].offers.map((offer) => offer.lowest),
    [true, true, false],
  );
  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("newest stock wins regardless of file order; stale and unavailable never win", () => {
  const search = load(
    row({ available: false }),
    row({ observedAt: ago(3), pricePaise: 100 }),
    row({ observedAt: ago(2), pricePaise: 200 }),
    row({ provider: "zepto", observedAt: ago(16), pricePaise: 50 }),
  );
  const group = search(input).groups[0];
  assert.ok(group);
  assert.equal(group.lowestPricePaise, null);
  assert.ok(group.offers.every((offer) => !offer.lowest));
  assert.ok(group.offers[0]);
  assert.equal(group.offers[0].available, false);
  assert.equal(group.offers[1]?.fresh, false);
  assert.deepEqual(
    group.offers[0].history.map((point) => point.pricePaise),
    [3050, 200, 100],
  );
});

test("freshness is rechecked on every search", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const search = load(row({ observedAt: ago(15) }));
  assert.equal(search(input).groups[0]?.lowestPricePaise, 3050);
  t.mock.timers.tick(1);
  assert.equal(search(input).groups[0]?.lowestPricePaise, null);
});

test("bounds products, stores and history after ranking", () => {
  const search = load(
    ...Array.from({ length: 12 }, (_, i) => row({ storeId: `other-${i}` })),
    ...Array.from({ length: 6 }, (_, i) =>
      row({ observedAt: ago(6 - i), pricePaise: 1005 - i }),
    ),
    ...Array.from({ length: 10 }, (_, i) => row({ sku: `other-${i}` })),
  );
  const result = search(input);
  assert.equal(result.groups.length, 10);
  assert.equal(result.truncated, true);
  const group = result.groups[0];
  assert.ok(group);
  assert.equal(group.truncated, true);
  assert.equal(group.offers.length, 12);
  const best = group.offers[0];
  assert.ok(best);
  assert.equal(best.pricePaise, 1000);
  assert.equal(best.history.length, 5);
  assert.deepEqual(
    best.history.map((point) => point.pricePaise),
    [1000, 1001, 1002, 1003, 1004],
  );
});
