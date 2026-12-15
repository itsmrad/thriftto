import assert from "node:assert/strict";
import test from "node:test";
import {
  createDemoSearch,
  DEMO_AREAS,
  InvalidSearchError,
  PROVIDERS,
  type Provider,
  type SearchResult,
} from "@thriftto/comparison/demo";
import { loadCatalog } from "../dist/catalog.js";
import { createSearch } from "../dist/index.js";

const search: (input: unknown) => SearchResult = createDemoSearch();

test("client demo is PIN-scoped and separates all ten sample packs", () => {
  assert.deepEqual(
    DEMO_AREAS.map(({ pin, city }) => [pin, city]),
    [
      ["560001", "Bengaluru"],
      ["400001", "Mumbai"],
      ["500001", "Hyderabad"],
    ],
  );
  for (const { pin, area } of DEMO_AREAS) {
    assert.ok(area);
    const result = search({ pin, query: "sample" });
    assert.equal(result.mode, "demo");
    assert.equal(result.pin, pin);
    assert.equal(result.currency, "INR");
    assert.equal(result.fees, "unknown");
    assert.equal(result.comparison, "item-price-only");
    assert.equal(result.truncated, false);
    assert.equal(new Set(result.groups.map(({ sku }) => sku)).size, 10);
    for (const [query, packs] of Object.entries({
      milk: ["500 ml", "1 L"],
      eggs: ["6 pcs", "12 pcs"],
      atta: ["5 kg"],
      rice: ["1 kg", "5 kg"],
      bread: ["400 g"],
      "cooking oil": ["1 L"],
      paneer: ["200 g"],
    })) {
      assert.deepEqual(
        search({ pin, query }).groups.map(({ pack }) => pack),
        packs,
      );
    }
  }
  assert.deepEqual(search({ pin: "110001", query: "milk" }).groups, []);
});

test("only available offers win and histories include the newest point", () => {
  const result = search({ pin: "560001", query: "  Toned milk " });
  assert.equal(result.query, "Toned milk");
  const winners: Provider[] = [];
  for (const group of result.groups) {
    assert.equal(group.label, "Sample Dairy Milk");
    assert.equal(group.variant, "Toned");
    assert.equal(group.truncated, false);
    assert.deepEqual(
      new Set(group.offers.map(({ provider }) => provider)),
      new Set(PROVIDERS),
    );
    assert.equal(group.offers.length, 6);
    for (const offer of group.offers) {
      const { provider, pricePaise, available, observedAt, history } = offer;
      assert.equal(available, provider !== "flipkart-minutes");
      assert.equal(offer.fresh, true);
      assert.equal(history.length, 3);
      assert.deepEqual(history[0], { pricePaise, available, observedAt });
      const times = history.map((point) => Date.parse(point.observedAt));
      assert.equal(new Set(times).size, 3);
      assert.deepEqual(
        times,
        [...times].sort((a, b) => b - a),
      );
      if (offer.lowest) {
        assert.equal(group.lowestPricePaise, pricePaise);
        winners.push(provider);
      }
    }
  }
  assert.deepEqual(winners, ["blinkit", "zepto"]);
});

test("client and Node milk samples agree at the same snapshot time", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const catalog = loadCatalog({ THRIFTTO_DEMO: "1" });
  assert.ok(catalog);
  const result = createDemoSearch()({ pin: "560001", query: "milk 500ml" });
  const [group] = result.groups;
  assert.ok(group);
  for (const offer of group.offers) {
    assert.ok(
      catalog.observations.some(
        (row) =>
          row.sku === group.sku &&
          row.provider === offer.provider &&
          row.observedAt === offer.observedAt &&
          row.pricePaise === offer.pricePaise,
      ),
    );
  }
});

test("only client demo comparisons stay frozen after the freshness window", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const client = createDemoSearch();
  const server = createSearch({ THRIFTTO_DEMO: "1" });
  const input = { pin: "560001", query: "milk" };
  const initial = client(input);
  assert.deepEqual(
    initial.groups.map((group) => group.lowestPricePaise),
    [2900, 5500],
  );
  t.mock.timers.tick(16 * 60_000);
  assert.deepEqual(client(input), initial);
  assert.deepEqual(
    server(input).groups.map((group) => group.lowestPricePaise),
    [null, null],
  );
});

test("a server-provided demo time survives hydration and product changes", () => {
  const timestamp = "2025-03-01T12:00:00.000Z";
  const client = createDemoSearch(Date.parse(timestamp));
  for (const [pin, query] of [
    ["560001", "milk"],
    ["400001", "eggs"],
  ]) {
    const offer = client({ pin, query }).groups[0]?.offers[0];
    assert.equal(offer?.observedAt, timestamp);
    assert.equal(offer.fresh, true);
  }
});

test("rejects malformed client requests with the exported error class", () => {
  const input = { pin: "560001", query: "milk" };
  for (const bad of [
    null,
    { ...input, pin: 560001 },
    { ...input, query: " " },
    { ...input, query: "?!" },
    { ...input, provider: "zepto" },
  ]) {
    assert.throws(() => search(bad), InvalidSearchError);
  }
});
