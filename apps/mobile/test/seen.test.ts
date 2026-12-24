import assert from "node:assert/strict";
import test from "node:test";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import type { CartItem } from "../cart.ts";
import { lowest } from "../grid.ts";
import type { Area } from "../location.ts";
import type { StoreResult } from "../search.ts";
import {
  inPlace,
  MAX_SEEN_AGE,
  MAX_SEEN_CHARS,
  SEEN_KEY,
  type SeenPrice,
  type SeenProduct,
  seenAgo,
  seenPrices,
  seenProducts,
} from "../seen.ts";
import {
  addError,
  addSelection,
  type ProductPacks,
  productsByName,
} from "../shopping.ts";

const start = Date.parse("2026-12-23T10:00:00.000Z");
const home: Area = { pin: "560001", scope: "home", locality: "Indiranagar" };
const office: Area = { pin: "560001", scope: "office", locality: "Domlur" };
const stores: readonly Provider[] = PROVIDERS;

function item(
  provider: Provider,
  productId: string,
  more: Partial<ReviewItem> = {},
): ReviewItem {
  return {
    id: productId,
    needsSkuMapping: true,
    provider,
    productUrl: `https://blinkit.com/prn/x/prid/${productId}`,
    productId,
    storeId: "1",
    sku: productId,
    label: `Milk ${productId}`,
    variant: "",
    pack: "500 ml",
    priceInr: "30",
    available: true,
    observedAt: new Date(start).toISOString(),
    ...more,
  };
}
const found = (...items: ReviewItem[]): StoreResult => ({
  status: "found",
  items,
});

function phone() {
  const data = new Map<string, string>();
  const clock = { at: start };
  const fail = { get: false, set: false };
  const storage = {
    async getItem(key: string) {
      if (fail.get) throw new Error("read");
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      if (fail.set) throw new Error("write");
      data.set(key, value);
    },
    async removeItem(key: string) {
      data.delete(key);
    },
  };
  const seen = seenPrices(storage, () => new Date(clock.at));
  const ids = async (words = "milk", area: Area | undefined = home) =>
    (await seen.read(words, area, stores))
      .map((price) => `${price.provider}:${price.label.replace("Milk ", "")}`)
      .sort();
  return { data, clock, fail, seen, ids };
}

test("gives back a store's last prices with the time and the place they were read for", async () => {
  const { seen, ids } = phone();
  await seen.keep(
    "  Milk ",
    home,
    stores,
    "blinkit",
    found(item("blinkit", "1", { mrpInr: "32", brand: "Amul" })),
  );
  assert.deepEqual(await seen.read("MILK", home, stores), [
    {
      provider: "blinkit",
      label: "Milk 1",
      variant: "",
      pack: "500 ml",
      lastPriceInr: "30",
      seenAt: "2026-12-23T10:00:00.000Z",
      place: "Indiranagar",
    },
  ]);
  assert.deepEqual(await ids("bread"), []);
  assert.deepEqual(await ids(""), []);
});

test("another place, or a place that isn't confirmed, gives nothing", async () => {
  const { seen, data, ids } = phone();
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  assert.deepEqual(await ids("milk", office), []);
  assert.deepEqual(await ids("milk", { pin: "560001" }), []);
  assert.deepEqual(await seen.read("milk", undefined, stores), []);
  // A store whose place isn't confirmed shows nothing and saves nothing.
  assert.deepEqual(await seen.read("milk", home, ["zepto"]), []);
  const before = data.get(SEEN_KEY);
  await seen.keep(
    "milk",
    home,
    ["zepto"],
    "blinkit",
    found(item("blinkit", "2")),
  );
  await seen.keep(
    "milk",
    { pin: "560001" },
    stores,
    "blinkit",
    found(item("blinkit", "2")),
  );
  assert.equal(data.get(SEEN_KEY), before);
});

test("a new answer replaces only that store; a failed or refused store keeps its prices", async () => {
  const { seen, ids } = phone();
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  await seen.keep("milk", home, stores, "zepto", found(item("zepto", "2")));
  await seen.keep(
    "bread",
    home,
    stores,
    "blinkit",
    found(item("blinkit", "9")),
  );
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "3")));
  assert.deepEqual(await ids(), ["blinkit:3", "zepto:2"]);
  assert.deepEqual(await ids("bread"), ["blinkit:9"]);

  const url = "https://blinkit.com/";
  for (const failed of [
    { status: "timed_out", url },
    { status: "attention", reason: "blocked", url },
    { status: "attention", reason: "captcha", url },
    { status: "attention", reason: "error", url },
    { status: "closed", opens: "6 AM", until: start + 1 },
  ] as StoreResult[]) {
    await seen.keep("milk", home, stores, "blinkit", failed);
    assert.deepEqual(await ids(), ["blinkit:3", "zepto:2"]);
  }

  // Out of stock is no price to show.
  await seen.keep(
    "milk",
    home,
    stores,
    "zepto",
    found(item("zepto", "2", { available: false })),
  );
  assert.deepEqual(await ids(), ["blinkit:3"]);
  await seen.keep("milk", home, stores, "blinkit", { status: "no_results" });
  assert.deepEqual(await ids(), []);
});

test("a price drops out after the fixed age", async () => {
  const { seen, clock, data, ids } = phone();
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  clock.at = start + MAX_SEEN_AGE;
  assert.deepEqual(await ids(), ["blinkit:1"]);
  clock.at = start + MAX_SEEN_AGE + 1;
  assert.deepEqual(await ids(), []);
  // The next write removes it from the phone.
  await seen.keep("bread", home, stores, "zepto", { status: "no_results" });
  assert.equal(data.get(SEEN_KEY), "[]");
  // A time in the future (the clock was moved back) can't be trusted.
  clock.at = start - 1;
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  assert.deepEqual(await ids(), []);
});

test("the size has an upper limit, and the oldest go first", async () => {
  const { seen, data, ids } = phone();
  const many = (words: number) =>
    found(
      ...Array.from({ length: 40 }, (_, i) =>
        item("blinkit", `${words}-${i}`, { variant: "x".repeat(300) }),
      ),
    );
  for (let words = 0; words < 60; words++)
    await seen.keep(`milk ${words}`, home, stores, "blinkit", many(words));
  assert.ok((data.get(SEEN_KEY)?.length ?? 0) <= MAX_SEEN_CHARS);
  assert.equal((await ids("milk 59")).length, 40);
  assert.deepEqual(await ids("milk 0"), []);
});

test("damaged saved data gives nothing, and no crash", async () => {
  const { seen, data, ids } = phone();
  for (const raw of [
    "{",
    "null",
    "{}",
    '"x"',
    "[null,1,{}]",
    '[{"words":"milk","scope":"home","provider":"blinkit","items":null}]',
    '[{"words":"milk","scope":"home","provider":"blinkit","items":[null,{}]}]',
  ]) {
    data.set(SEEN_KEY, raw);
    assert.deepEqual(await ids(), [], raw);
  }
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  const [entry] = JSON.parse(data.get(SEEN_KEY) ?? "");
  const [good] = entry.items;
  entry.items = [
    good,
    { ...good, label: "2", lastPriceInr: "free" },
    { ...good, label: "3", lastPriceInr: 30 },
    { ...good, label: "4", seenAt: "yesterday" },
    { ...good, label: 7 },
    { ...good, label: "6", imageUrl: "https://evil.example/a.png" },
  ];
  data.set(SEEN_KEY, JSON.stringify([entry, { ...entry, provider: "shop" }]));
  const prices = await seen.read("milk", home, stores);
  assert.deepEqual(
    prices.map((price) => price.label),
    ["Milk 1", "6"],
  );
  assert.ok(!("imageUrl" in (prices[1] as SeenPrice)));
});

test("storage that fails never throws, and a failed read overwrites nothing", async () => {
  const { seen, data, fail, ids } = phone();
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  const before = data.get(SEEN_KEY);
  fail.get = true;
  assert.deepEqual(await ids(), []);
  assert.equal(
    await seen.keep("milk", home, stores, "zepto", found(item("zepto", "2"))),
    false,
  );
  assert.equal(data.get(SEEN_KEY), before);
  fail.get = false;
  fail.set = true;
  assert.equal(
    await seen.keep("milk", home, stores, "zepto", found(item("zepto", "2"))),
    false,
  );
  fail.set = false;
  // One failure doesn't stop later writes.
  assert.equal(
    await seen.keep("milk", home, stores, "zepto", found(item("zepto", "2"))),
    true,
  );
  assert.deepEqual(await ids(), ["blinkit:1", "zepto:2"]);
});

test("stores answering at the same moment lose nothing", async () => {
  const { seen, ids } = phone();
  await Promise.all(
    PROVIDERS.map((provider) =>
      seen.keep("milk", home, stores, provider, found(item(provider, "1"))),
    ),
  );
  assert.equal((await ids()).length, PROVIDERS.length);
});

test("forgetting a store deletes its prices for every search and place", async () => {
  const { seen, data, fail, ids } = phone();
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  await seen.keep(
    "bread",
    office,
    stores,
    "blinkit",
    found(item("blinkit", "2")),
  );
  await seen.keep("milk", home, stores, "zepto", found(item("zepto", "3")));
  await seen.forgetStore("blinkit");
  assert.deepEqual(await ids(), ["zepto:3"]);
  assert.doesNotMatch(data.get(SEEN_KEY) ?? "", /blinkit/);
  // What can't be read or rewritten goes whole.
  for (const broken of ["get", "set"] as const) {
    await seen.keep("milk", home, stores, "zepto", found(item("zepto", "3")));
    fail[broken] = true;
    assert.equal(await seen.forgetStore("blinkit"), true);
    fail[broken] = false;
    assert.equal(data.has(SEEN_KEY), false);
  }
});

test("a new area deletes everything, also what was still being written", async () => {
  const { seen, data } = phone();
  const writing = seen.keep(
    "milk",
    home,
    stores,
    "blinkit",
    found(item("blinkit", "1")),
  );
  assert.equal(await seen.forgetAll(), true);
  await writing;
  assert.equal(data.has(SEEN_KEY), false);
});

test("search words and places are never logged", async (t) => {
  const logged = (["log", "info", "warn", "error", "debug"] as const).map(
    (name) => t.mock.method(console, name, () => {}),
  );
  const { seen, data, fail } = phone();
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  await seen.read("milk", home, stores);
  data.set(SEEN_KEY, "{");
  await seen.read("milk", home, stores);
  fail.get = fail.set = true;
  await seen.keep("milk", home, stores, "blinkit", found(item("blinkit", "1")));
  await seen.read("milk", home, stores);
  await seen.forgetStore("blinkit");
  await seen.forgetAll();
  for (const method of logged) assert.equal(method.mock.callCount(), 0);
});

const price = (
  provider: Provider,
  label: string,
  lastPriceInr: string,
  more: Partial<SeenPrice> = {},
): SeenPrice => ({
  provider,
  label,
  variant: "",
  pack: "500 ml",
  lastPriceInr,
  seenAt: new Date(start).toISOString(),
  place: "Indiranagar",
  ...more,
});

test("one tile per product, under the key its current price will have", () => {
  const prices = [
    price("zepto", "Amul  Milk", "31"),
    price("blinkit", "amul milk", "30.50"),
    price("blinkit", "Oat Milk Barista", "210", { variant: "Vegan" }),
  ];
  const tiles = seenProducts(prices, "milk", []);
  assert.deepEqual(
    tiles.map(({ last, gone }) => [last.provider, last.lastPriceInr, gone]),
    [
      ["blinkit", "30.50", false],
      ["blinkit", "210", false],
    ],
  );
  const current = productsByName(
    prices.map(({ provider, label, variant }, id) =>
      item(provider, `${id}`, { label, variant }),
    ),
    stores,
    [],
    "milk",
  );
  assert.deepEqual(
    tiles.map(({ key }) => key),
    current.map(({ key }) => key),
  );
});

test("a store that answered takes its last price away; the others' stay", () => {
  const prices = [
    price("blinkit", "Amul Milk", "30"),
    price("zepto", "Amul Milk", "31"),
  ];
  const state = (answered: Provider[]) =>
    seenProducts(prices, "milk", answered).map(({ last, gone }) =>
      gone ? "gone" : last.provider,
    );
  assert.deepEqual(state([]), ["blinkit"]);
  assert.deepEqual(state(["blinkit"]), ["zepto"]);
  assert.deepEqual(state(["blinkit", "zepto"]), ["gone"]);
});

test("a current price takes the place of the last one, and nothing on screen moves", () => {
  const seen = (key: string, gone = false): SeenProduct => ({
    key,
    last: price("blinkit", key, "30"),
    gone,
  });
  const card = (key: string): ProductPacks => ({ key, packs: [] });
  const keys = (rows: { key: string }[]) => rows.map(({ key }) => key);
  const first = inPlace([], [seen("a"), seen("b"), seen("c")], []);
  assert.deepEqual(keys(first), ["a", "b", "c"]);
  // b answered first and brings a new product; a isn't sold any more.
  const next = inPlace(
    [card("new"), card("b")],
    [seen("a", true), seen("b", true), seen("c")],
    keys(first),
  );
  assert.deepEqual(keys(next), ["a", "b", "c", "new"]);
  assert.ok(next[1] && "packs" in next[1]);
  // A product that was never on screen doesn't appear only to say it is gone.
  assert.deepEqual(keys(inPlace([card("b")], [seen("a", true)], [])), ["b"]);
});

test("the age is said in minutes, then in hours", () => {
  const ago = (minutes: number) =>
    seenAgo(new Date(start - minutes * 60_000).toISOString(), new Date(start));
  assert.deepEqual([-1, 0, 1, 59, 60, 179, 1440].map(ago), [
    "Seen just now",
    "Seen just now",
    "Seen 1 min ago",
    "Seen 59 min ago",
    "Seen 1 h ago",
    "Seen 2 h ago",
    "Seen 24 h ago",
  ]);
});

// Checked by `tsc --noEmit`, never run. If a saved price could pass for a
// quote, the expected errors disappear and the type check fails.
function _neverCurrent(price: SeenPrice, cart: CartItem[], now: Date) {
  // @ts-expect-error a saved price is not a quote
  const quote: ReviewItem = price;
  // @ts-expect-error nor a cart line, which totals are made of
  const line: CartItem = price;
  // @ts-expect-error never "Lowest"
  lowest({ pack: price.pack, items: [price] }, now, []);
  // @ts-expect-error never added to a cart
  addSelection(cart, price, 1);
  // @ts-expect-error nor checked for adding
  addError(cart, price, "560001", now);
  return [quote, line];
}
