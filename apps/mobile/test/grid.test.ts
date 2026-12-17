import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Provider, ReviewItem } from "../capture.ts";
import * as cart from "../cart.ts";
import * as grid from "../grid.ts";
import { groupByPack } from "../search.ts";
import type { ProductPacks } from "../shopping.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const now = new Date();
const old = new Date(now.getTime() - 31 * 60_000).toISOString();
const urls: Record<string, (id: string) => string> = {
  blinkit: (id) => `https://blinkit.com/prn/milk/prid/${id}`,
  zepto: (id) =>
    `https://www.zepto.com/pn/milk/pvid/0a1b2c3d-1111-2222-3333-${id.padStart(12, "0")}`,
  "flipkart-minutes": (id) =>
    `https://www.flipkart.com/milk/p/itm${id.padStart(13, "0")}?pid=MLK${id.padStart(13, "0")}&marketplace=HYPERLOCAL`,
};
function quote(
  provider: Provider,
  price: string,
  extra: Partial<ReviewItem> = {},
): ReviewItem {
  const productId = `${provider.length}${price.replace(".", "")}`;
  return {
    id: `${provider}:${productId}`,
    provider,
    productId,
    productUrl: urls[provider]?.(productId) ?? "https://example.org",
    storeId: "branch",
    sku: "milk",
    label: "Amul Taaza Toned Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr: price,
    available: true,
    observedAt: now.toISOString(),
    pin: "110001",
    needsSkuMapping: true,
    imageUrl: "https://cdn.zeptonow.com/milk.jpg",
    ...extra,
  };
}
const product = (items: ReviewItem[]): ProductPacks => ({
  key: "milk",
  packs: groupByPack(items),
});

test("the card price is the lowest fresh in-stock quote; stale and sold-out quotes never count", () => {
  const [pack] = groupByPack([
    quote("blinkit", "25", { observedAt: old }),
    quote("zepto", "26", { available: false }),
    quote("flipkart-minutes", "29", { mrpInr: "32" }),
    quote("blinkit", "30"),
  ]);
  assert.ok(pack);
  const low = grid.lowest(pack, now);
  assert.equal(low?.item.provider, "flipkart-minutes");
  assert.equal(low?.pricePaise, 2900);
  assert.equal(low?.mrpPaise, 3200);
  assert.equal(low?.others, 1);
  assert.equal(low?.unit?.label, "₹5.80/100 ml");
  const [stale] = groupByPack([quote("blinkit", "20", { observedAt: old })]);
  assert.equal(stale && grid.lowest(stale, now), undefined);
});

test("store options show deltas and grey out missing, sold-out, stale and blocked stores", () => {
  const [pack] = groupByPack([
    quote("blinkit", "29"),
    quote("zepto", "25"),
    quote("flipkart-minutes", "27", { observedAt: old }),
    quote("instamart", "20", { available: false }),
  ]);
  assert.ok(pack);
  const options = grid.storeOptions(
    pack,
    ["blinkit", "zepto", "flipkart-minutes", "instamart", "jiomart"],
    [],
    now,
  );
  assert.deepEqual(
    options.map((o) => [o.provider, o.deltaPaise, o.reason]),
    [
      ["zepto", 0, undefined],
      ["blinkit", 400, undefined],
      ["flipkart-minutes", undefined, "Price outdated"],
      ["instamart", undefined, "Out of stock"],
      ["jiomart", undefined, "Not found for this pack"],
    ],
  );
  const full = cart.setQuantity(
    cart.addToCart([], quote("zepto", "25")),
    "zepto:525",
    cart.MAX_QUANTITY,
  );
  assert.match(
    grid.storeOptions(pack, ["zepto"], full, now)[0]?.reason ?? "",
    /Cart limit/,
  );
});

test("sorting by price, unit price and quantity keeps unpriced products last", () => {
  const make = (key: string, pack: string, price: string, fresh = true) => ({
    key,
    packs: groupByPack([
      quote("zepto", price, {
        label: key,
        pack,
        ...(fresh ? {} : { observedAt: old }),
      }),
    ]),
  });
  const items = [
    make("big", "1 l", "60"),
    make("small", "200 ml", "15"),
    make("stale", "100 ml", "5", false),
    make("mid", "500 ml", "28"),
  ];
  const order = (sort: grid.Sort) =>
    grid.sortProducts(items, sort, now).map((p) => p.key);
  assert.deepEqual(order("Relevance"), ["big", "small", "stale", "mid"]);
  assert.deepEqual(order("Price"), ["small", "mid", "big", "stale"]);
  assert.deepEqual(order("Unit price"), ["mid", "big", "small", "stale"]);
  assert.deepEqual(order("Quantity"), ["small", "mid", "big", "stale"]);
});

test("saved carts keep pins, load legacy lines as auto and reject forged pins", () => {
  const line = cart.addToCart([], quote("zepto", "25"));
  const pinned = cart.setPinned(line, "zepto:525", true);
  assert.equal(pinned[0]?.pinned, true);
  assert.deepEqual(cart.parseCart(JSON.stringify(pinned)), pinned);
  assert.equal(cart.parseCart(JSON.stringify(line))[0]?.pinned, undefined);
  assert.deepEqual(
    cart.parseCart(JSON.stringify([{ ...line[0], pinned: "yes" }])),
    [],
  );
  assert.deepEqual(cart.setPinned(pinned, "zepto:525", false), line);
  assert.equal(
    grid.cartLines(pinned, quote("blinkit", "29"), "500 ML").length,
    1,
  );
  assert.equal(grid.cartLines(pinned, quote("blinkit", "29"), "1 l").length, 0);
});

function render(component: string, props: Record<string, unknown>) {
  const source = readFileSync(
    new URL("../ProductGrid.tsx", import.meta.url),
    "utf8",
  );
  const { code } = transformSync(source, {
    loader: "tsx",
    jsx: "automatic",
    format: "cjs",
  });
  const module = { exports: {} as Record<string, ComponentType> };
  const haptics: string[] = [];
  const deps: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      View: "View",
      Text: "Text",
      ScrollView: "scroll",
      Image: "Image",
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    },
    "expo-haptics": {
      NotificationFeedbackType: { Success: "success" },
      notificationAsync: async (kind: string) => haptics.push(kind),
    },
    "./capture": require("../capture.ts"),
    "./cart": cart,
    "./grid": grid,
    "./tokens": require("../tokens.ts"),
    "./quotes": require("../quotes.ts"),
    "./shopping": require("../shopping.ts"),
    "./products": {
      price: (p: number) => `₹${(p / 100).toFixed(p % 100 ? 2 : 0)}`,
    },
    "./ProductImage": { ProductImage: "image" },
    "./ui": {
      palette: {},
      design: {},
      Button: "button",
      Icon: "icon",
      StoreMark: "store",
      StoreDot: "dot",
      Sheet: ({
        children,
        footer,
      }: {
        children: ReactNode;
        footer: ReactNode;
      }) => createElement("sheet", null, children, footer),
    },
  };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (id: string) =>
      id.startsWith("react/") || id === "react" ? require(id) : deps[id],
  });
  const Component = module.exports[component];
  assert.ok(Component);
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Component, props));
  });
  const label = (text: string | RegExp) =>
    renderer.root.find(
      (node) =>
        String(node.type) === "button" &&
        (typeof text === "string"
          ? node.props.accessibilityLabel === text
          : text.test(node.props.accessibilityLabel ?? "")),
    );
  const texts = () =>
    renderer.root
      .findAll((node) => String(node.type) === "Text")
      .map((node) => [node.props.children].flat().join("").trim());
  return { renderer, label, texts, haptics };
}

const quotes = [
  quote("blinkit", "29", { mrpInr: "31" }),
  quote("zepto", "25", { mrpInr: "28" }),
  quote("flipkart-minutes", "27"),
  quote("zepto", "48", { pack: "1 l" }),
];

test("a grid card leads with the photo, lowest price, store and an ADD that opens the chooser", () => {
  const open = test.mock.fn();
  const details = test.mock.fn();
  const { renderer, label, texts } = render("ProductTile", {
    product: product(quotes),
    cart: [],
    now,
    width: 120,
    open,
    details,
    step: () => assert.fail("ADD must open the chooser"),
    refresh: () => assert.fail("fresh prices need no re-check"),
  });
  const shown = texts();
  for (const text of [
    "500 ml",
    "2 options",
    "₹25",
    "₹28",
    "Amul Taaza Toned Milk",
    "Zepto",
    "₹5.00/100 ml",
    "ADD",
  ])
    assert.ok(shown.includes(text), text);
  assert.equal(
    label(/^Amul Taaza/).props.accessibilityLabel,
    "Amul Taaza Toned Milk, 500 ml, ₹25, lowest on Zepto, 2 more stores, MRP ₹28, ₹5.00/100 ml",
  );
  act(() =>
    label("Add Amul Taaza Toned Milk, 500 ml, 2 options").props.onPress(),
  );
  assert.equal(open.mock.callCount(), 1);
  act(() => renderer.unmount());
});

test("an added card becomes a stepper that repeats the last choice", () => {
  const step = test.mock.fn();
  const line = cart.setPinned(
    cart.addToCart([], quotes[2] as ReviewItem),
    "flipkart-minutes:1627",
    true,
  );
  const { renderer, label, texts } = render("ProductTile", {
    product: product(quotes),
    cart: line,
    now,
    width: 120,
    open: () => assert.fail("in-cart cards step instead"),
    details: () => {},
    step,
    refresh: () => {},
  });
  assert.ok(texts().includes("1"));
  act(() =>
    label(
      "Add one more Amul Taaza Toned Milk, 500 ml, Flipkart Minutes",
    ).props.onPress(),
  );
  act(() => label("Remove one Amul Taaza Toned Milk, 500 ml").props.onPress());
  assert.deepEqual(
    step.mock.calls.map((call) => [call.arguments[0].key, call.arguments[1]]),
    [
      ["flipkart-minutes:1627", 2],
      ["flipkart-minutes:1627", 0],
    ],
  );
  act(() => renderer.unmount());
});

test("a card with only stale prices offers a re-check instead of a price", () => {
  const refresh = test.mock.fn();
  const { renderer, label, texts } = render("ProductTile", {
    product: product([quote("zepto", "25", { observedAt: old })]),
    cart: [],
    now,
    width: 120,
    open: () => assert.fail("stale prices cannot be added"),
    details: () => {},
    step: () => {},
    refresh,
  });
  assert.ok(texts().includes("Price outdated"));
  assert.ok(!texts().includes("—"));
  act(() => label("Check prices for Amul Taaza Toned Milk").props.onPress());
  assert.equal(refresh.mock.callCount(), 1);
  act(() => renderer.unmount());
});

test("the add sheet recommends auto-adjust, lists stores with deltas and pins a chosen store", () => {
  const add = test.mock.fn();
  const close = test.mock.fn();
  const { renderer, label, texts, haptics } = render("AddSheet", {
    product: product(quotes),
    cart: [],
    connected: ["blinkit", "zepto", "flipkart-minutes", "jiomart"],
    now,
    reduced: true,
    close,
    add,
  });
  const auto = label(/^Auto-adjust, recommended/);
  assert.equal(auto.props.accessibilityState.checked, true);
  assert.ok(texts().includes("+₹4"));
  assert.ok(texts().includes("Lowest"));
  assert.equal(label(/^JioMart/).props.disabled, true);
  assert.equal(
    label(/^JioMart/).props.accessibilityLabel,
    "JioMart, Not found for this pack",
  );
  act(() => label("Increase quantity").props.onPress());
  act(() =>
    label(
      "Add 2 Amul Taaza Toned Milk, 500 ml, auto-adjust, ₹50",
    ).props.onPress(),
  );
  assert.equal(add.mock.calls[0]?.arguments[0].provider, "zepto");
  assert.deepEqual(Array.from(add.mock.calls[0]?.arguments.slice(1) ?? []), [
    2,
    false,
  ]);
  act(() => label(/^Blinkit, ₹29/).props.onPress());
  act(() =>
    label("Add 2 Amul Taaza Toned Milk, 500 ml, Blinkit, ₹58").props.onPress(),
  );
  assert.equal(add.mock.calls[1]?.arguments[0].provider, "blinkit");
  assert.deepEqual(Array.from(add.mock.calls[1]?.arguments.slice(1) ?? []), [
    2,
    true,
  ]);
  act(() => label("1 l").props.onPress());
  assert.ok(texts().includes("Add · ₹96"));
  assert.equal(close.mock.callCount(), 2);
  assert.deepEqual(haptics, ["success", "success"]);
  act(() => renderer.unmount());
});

test("a product sold by one store hides auto-adjust and names the store", () => {
  const add = test.mock.fn();
  const { renderer, label, texts } = render("AddSheet", {
    product: product([
      quote("zepto", "25"),
      quote("blinkit", "24", { available: false }),
    ]),
    cart: [],
    connected: ["blinkit", "zepto"],
    now,
    reduced: true,
    close: () => {},
    add,
  });
  assert.ok(texts().includes("Only on Zepto"));
  assert.equal(
    renderer.root.findAll(
      (node) =>
        String(node.type) === "button" &&
        /^Auto-adjust/.test(node.props.accessibilityLabel ?? ""),
    ).length,
    0,
  );
  assert.equal(label(/^Zepto, ₹25/).props.accessibilityState.checked, true);
  act(() =>
    label("Add 1 Amul Taaza Toned Milk, 500 ml, Zepto, ₹25").props.onPress(),
  );
  assert.equal(add.mock.calls[0]?.arguments[0].provider, "zepto");
  assert.equal(add.mock.calls[0]?.arguments[2], false);
  act(() => renderer.unmount());
});

test("suggestions mix recent searches, local groceries and seen products; brands filter results", () => {
  const seen = [
    quote("zepto", "25"),
    quote("zepto", "60", { label: "Amul Gold Milk" }),
  ];
  assert.deepEqual(
    grid.suggest("", ["milk", "atta"], [], seen).map((s) => s.text),
    ["milk", "atta"],
  );
  const hits = grid.suggest(
    "mil",
    ["milk"],
    [{ name: "Milk", image: 1 }],
    seen,
  );
  assert.deepEqual(
    hits.map((s) => [s.kind, s.text]),
    [
      ["recent", "milk"],
      ["product", "Amul Taaza Toned Milk"],
      ["product", "Amul Gold Milk"],
    ],
  );
  assert.equal(hits[1]?.image, "https://cdn.zeptonow.com/milk.jpg");
  assert.deepEqual(
    grid.suggest("am go", [], [], seen).map((s) => s.text),
    ["Amul Gold Milk"],
  );
  const items = [
    product([quote("zepto", "25")]),
    {
      key: "md",
      packs: groupByPack([
        quote("zepto", "30", { label: "Mother Dairy Toned Milk" }),
      ]),
    },
  ];
  assert.deepEqual(grid.brands(items), [
    { name: "Amul", count: 1 },
    { name: "Mother Dairy", count: 1 },
  ]);
  assert.deepEqual(
    grid.byBrand(items, "Mother Dairy").map((p) => p.key),
    ["md"],
  );
  assert.equal(grid.byBrand(items, undefined).length, 2);
});
