import assert from "node:assert/strict";
import test from "node:test";
import { basket, parseLines } from "../src/app/(old)/list/basket.ts";
import { changeList } from "../src/app/list.ts";
import {
  comparablePacks,
  type Group,
  prices,
  rank,
  seen,
  snapshotExpiry,
  stores,
} from "../src/app/prices.ts";
import { priceAge, unitPrice } from "../src/app/units.ts";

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

test("unit rates normalize common packs and multipacks but never guess bundles", () => {
  assert.equal(unitPrice("500 ml", 2700)?.text, "₹5.4 / 100 ml");
  assert.equal(unitPrice("1.5 L", 9000)?.text, "₹6 / 100 ml");
  assert.equal(unitPrice("2 × 200 g", 8400)?.text, "₹21 / 100 g");
  assert.equal(unitPrice("1 kg x 2", 5200)?.text, "₹2.6 / 100 g");
  assert.equal(unitPrice("12 pcs", 9600)?.text, "₹8 / piece");
  for (const pack of [
    "",
    "0 ml",
    "0.5 piece",
    "1 kg + 50 g",
    "2 x 4 x 5 g",
    "2 bags",
  ])
    assert.equal(unitPrice(pack, 2700), undefined);
  const rows = comparablePacks([
    group,
    { ...group, pack: "1 L", sku: "large" },
    { ...group, pack: "2 kg" },
    { ...group, pack: "3 L", variant: "Skimmed" },
    { ...group, label: "Other", pack: "2 L" },
  ]);
  assert.deepEqual(
    rows.map((rows) => rows.map((row) => row.group.sku)),
    [["large", "milk"]],
  );
});

test("list parsing keeps duplicates and pack sizes, rejects invalid quantities and long lists", () => {
  const parsed = parseLines("2 × Milk 500 ml\n• Bread x3\r\nMilk 500 ml");
  assert.ok(Array.isArray(parsed));
  assert.deepEqual(
    parsed.map((line) => [line.query, line.quantity]),
    [
      ["Milk 500 ml", 2],
      ["Bread", 3],
      ["Milk 500 ml", 1],
    ],
  );
  assert.equal(new Set(parsed.map((row) => row.id)).size, 3);
  for (const input of [
    "0 x Bread",
    "Bread x 100",
    "Bread\n?!",
    "milk\n".repeat(13),
  ])
    assert.equal(typeof parseLines(input), "string");
});

test("oversized pastes are rejected before matching, not clipped or partially accepted", () => {
  assert.match(String(parseLines(`milk${" ".repeat(20000)}bread`)), /1,200/);
  assert.match(String(parseLines(`milk\n${" ".repeat(96)}bread`)), /96/);
  assert.match(String(parseLines("milk\n".repeat(13))), /12 items/);
  const lines = parseLines("Milk   x 2");
  assert.ok(Array.isArray(lines));
  assert.equal(lines[0]?.quantity, 2);
  assert.equal(lines[0]?.query, "Milk");
});

test("snapshot expiry retires exact and cross-pack winners even if API fresh flags persist", () => {
  const cutoff = Date.parse(observedAt) + 900_001;
  const later = {
    ...offer,
    observedAt: new Date(now).toISOString(),
    pricePaise: 3000,
  };
  const quoted = { ...group, offers: [offer, later] };
  const large = { ...group, pack: "1 L", offers: [later] };
  assert.equal(snapshotExpiry([quoted, large]), cutoff);
  assert.equal(rank(quoted, cutoff - 1).savings, 300);
  assert.equal(rank(quoted, cutoff).savings, 0);
  assert.equal(rank(quoted, cutoff).lowest, 3000);
  assert.equal(rank(group, cutoff).lowest, undefined);
  assert.equal(comparablePacks([group, large], cutoff - 1).length, 1);
  assert.deepEqual(comparablePacks([group, large], cutoff), []);
  assert.equal(
    snapshotExpiry([{ ...group, offers: [{ ...offer, fresh: false }] }]),
    null,
  );
});

test("different branches cannot fulfil a basket; a truncated branch is not a confirmed gap", () => {
  const milk = { id: "milk", query: "milk", quantity: 1, pin, group };
  const eggs = {
    id: "eggs",
    query: "eggs",
    quantity: 1,
    pin,
    group: { ...group, sku: "eggs", offers: [{ ...offer, storeId: "b" }] },
  };
  const [split] = basket(pin, [milk, eggs], now);
  assert.equal(split?.total, null);
  assert.equal(split?.count, 1);
  assert.equal(split?.partial, false);
  const truncated = { ...eggs, group: { ...eggs.group, truncated: true } };
  const [unknown] = basket(pin, [milk, truncated], now);
  assert.equal(unknown?.total, null);
  assert.equal(unknown?.partial, true);
  assert.deepEqual(unknown?.amounts, [2700, null]);
  const [reverse] = basket(pin, [truncated, milk], now);
  assert.equal(reverse?.partial, true);
  assert.equal(reverse?.total, null);
  const confirmed = {
    ...truncated,
    group: { ...truncated.group, offers: [...eggs.group.offers, offer] },
  };
  assert.equal(basket(pin, [milk, confirmed], now)[0]?.total, 5400);
  assert.equal(
    basket(pin, [{ ...milk, group: undefined, unchecked: true }], now)[0]
      ?.partial,
    true,
  );
});

test("a store may win a list only when it has every item", () => {
  type Provider = Group["offers"][number]["provider"];
  // Ten lines; each store has the first `lines` of them at one price.
  const totals = (...shops: [Provider, lines: number, paise: number][]) =>
    basket(
      pin,
      Array.from({ length: 10 }, (_, index) => ({
        id: `${index}`,
        query: "milk",
        quantity: 1,
        pin,
        group: {
          ...group,
          offers: shops
            .filter(([, lines]) => index < lines)
            .map(([provider, , pricePaise]) => ({
              ...offer,
              provider,
              pricePaise,
            })),
        },
      })),
      now,
    ).map((row) => `${row.provider} ${row.count} ${row.total}`);

  // The one cheap item never beats a whole list; whole lists go by total.
  assert.deepEqual(
    totals(
      ["blinkit", 1, 100],
      ["zepto", 10, 3000],
      ["instamart", 10, 2000],
    ).slice(0, 3),
    ["instamart 10 20000", "zepto 10 30000", "blinkit 1 null"],
  );
  const short = totals(["blinkit", 1, 100], ["zepto", 9, 3000]);
  assert.deepEqual(short.slice(0, 2), ["zepto 9 null", "blinkit 1 null"]);
  assert.ok(short.every((row) => row.endsWith(" null")));
});

test("basket totals require every line at one store, PIN and fresh timestamp", () => {
  const line = { id: "a", query: "milk", quantity: 2, pin, group };
  const second = { ...line, id: "b", quantity: 1 };
  const rows = basket(pin, [line, second], now);
  assert.equal(rows.length, 7);
  assert.equal(rows[0]?.total, 8100);
  assert.deepEqual(rows[0]?.amounts, [5400, 2700]);
  assert.equal(rows[1]?.total, null);
  for (const invalid of [
    { ...second, pin: "110001" },
    { ...second, group: undefined },
    ...[
      { available: false },
      { fresh: false },
      { storeId: "b" },
      { observedAt: new Date(now - 901000).toISOString() },
    ].map((change) => ({
      ...second,
      group: { ...group, offers: [{ ...offer, ...change }] },
    })),
  ]) {
    const [first] = basket(pin, [line, invalid], now);
    assert.equal(first?.total, null);
    assert.equal(first?.count, 1);
    assert.deepEqual(first?.amounts, [5400, undefined]);
  }
});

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

test("a shopping list price says it is old 1 ms after its fifteenth minute", () => {
  const at = Date.parse(observedAt);
  assert.equal(priceAge(observedAt, at + 900_000), "Seen 15 min ago");
  assert.equal(
    priceAge(observedAt, at + 900_001),
    "Price is old, seen 15 min ago",
  );
  assert.equal(priceAge(observedAt, at, false), "Price is old, seen just now");
});

test("a store with an old or sold-out offer is not missing the item, and gets no total", () => {
  const old = new Date(now - 3 * 86_400_000).toISOString();
  const offers: Group["offers"] = [
    offer,
    { ...offer, provider: "zepto", observedAt: old, fresh: false },
    { ...offer, provider: "instamart", available: false },
  ];
  const line = { id: "a", query: "milk", quantity: 1, pin };
  const rows = basket(pin, [{ ...line, group: { ...group, offers } }], now);
  const row = (provider: string) => rows.find((r) => r.provider === provider);
  assert.deepEqual(row("zepto")?.notes, [{ old }]);
  assert.equal(row("zepto")?.total, null);
  assert.deepEqual(row("instamart")?.notes, ["out"]);
  assert.deepEqual(row("jiomart")?.notes, [undefined]);
  // A price that ages while the page is open turns old too.
  const blinkit = basket(
    pin,
    [{ ...line, group: { ...group, offers: [offer] } }],
    now + 4 * 60_000,
  ).find((r) => r.provider === "blinkit");
  assert.equal(blinkit?.total, null);
  assert.deepEqual(blinkit?.notes, [{ old: observedAt }]);
});
