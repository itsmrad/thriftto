import assert from "node:assert/strict";
import test from "node:test";
import { changeList } from "../src/app/list.ts";
import { type Group, prices, rank, seen, stores } from "../src/app/prices.ts";

const now = Date.now();
const observedAt = new Date(now - 12 * 60_000).toISOString();
const pin = "560001";
const item = {
  pin,
  sku: "milk",
  name: "Milk",
  observedAt,
  offer: "Blinkit · ₹27",
};
const offer: Group["offers"][number] = {
  provider: "blinkit",
  storeId: "a",
  observedAt,
  pricePaise: 2700,
  available: true,
  fresh: true,
  history: [],
};
const group: Group = {
  sku: item.sku,
  label: item.name,
  variant: "Toned",
  pack: "500 ml",
  truncated: false,
  offers: [offer],
};

test("only fresh in-stock offers can win or affect savings", () => {
  const ranked = rank({
    ...group,
    offers: [
      { ...offer, pricePaise: 5500, fresh: false },
      { ...offer, pricePaise: 2950 },
      { ...offer, pricePaise: 2000, available: false },
      offer,
    ],
  });
  assert.equal(ranked.lowest, 2700);
  assert.equal(ranked.offers[0], offer);
  assert.equal(ranked.savings, 250);
  assert.equal(rank(group).savings, 0);
  assert.equal(
    rank({ ...group, offers: [{ ...offer, fresh: false }] }).lowest,
    undefined,
  );
  assert.equal(seen(observedAt, now), "Seen 12 min ago");
});

test("the list rejects a different PIN or expired price but allows removals", () => {
  const items = changeList([], item, 1, now);
  assert.ok(Array.isArray(items));
  assert.deepEqual(items, [{ ...item, quantity: 1 }]);
  assert.match(
    String(changeList(items, { ...item, pin: "110001" }, 1, now)),
    /560001.*110001/,
  );
  const later = now + 4 * 60_000;
  assert.match(String(changeList(items, item, 1, later)), /out of date/);
  assert.deepEqual(changeList(items, item, -1, later), []);
  assert.deepEqual(changeList(items, item, 1, now), [{ ...item, quantity: 2 }]);
});

test("search sends only PIN and query to the local prices route and fails closed", async (t) => {
  const query = "milk";
  const data = {
    pin,
    query,
    mode: "catalog",
    currency: "INR",
    groups: [group],
    truncated: false,
    coverage: Object.keys(stores).map((provider) => ({
      provider,
      status: "in_stock",
    })),
  };
  let body: unknown = data;
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json(body),
  );
  await prices("000000", query);
  await prices(pin, "?!");
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await prices(pin, query), data);
  const [url, options] = request.mock.calls[0]?.arguments ?? [];
  assert.equal(
    url,
    `http://127.0.0.1:${process.env.THRIFTTO_API_PORT ?? "3000"}/v2/prices`,
  );
  assert.equal(options?.method, "POST");
  assert.equal(options?.redirect, "error");
  assert.equal(options?.cache, "no-store");
  assert.equal(options?.body, JSON.stringify({ pin, query }));
  for (body of [
    { ...data, pin: "110001" },
    { ...data, query: "bread" },
    { ...data, coverage: [] },
    { ...data, groups: [{}] },
    null,
  ]) {
    assert.match(String(await prices(pin, query)), /unavailable/);
  }
});
