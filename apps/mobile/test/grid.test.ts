import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { PROVIDERS, type Provider, type ReviewItem } from "../capture.ts";
import * as cart from "../cart.ts";
import * as grid from "../grid.ts";
import * as search from "../search.ts";
import { addSelection, type ProductPacks } from "../shopping.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { groupByPack } = search;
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
  packs: groupByPack(items, []),
});

test("the card price is the lowest fresh in-stock quote; stale and sold-out quotes never count", () => {
  const [pack] = groupByPack(
    [
      quote("blinkit", "25", { observedAt: old }),
      quote("zepto", "26", { available: false }),
      quote("flipkart-minutes", "29", { mrpInr: "32" }),
      quote("blinkit", "30"),
    ],
    [],
  );
  assert.ok(pack);
  const low = grid.lowest(pack, now, []);
  assert.equal(low?.item.provider, "flipkart-minutes");
  assert.equal(low?.pricePaise, 2900);
  assert.equal(low?.mrpPaise, 3200);
  assert.equal(low?.others, 1);
  assert.equal(low?.unit?.label, "₹5.80/100 ml");
  const [stale] = groupByPack(
    [quote("blinkit", "20", { observedAt: old })],
    [],
  );
  assert.equal(stale && grid.lowest(stale, now, []), undefined);
});

test("store options show deltas and grey out missing, sold-out, stale and blocked stores", () => {
  const [pack] = groupByPack(
    [
      quote("blinkit", "29"),
      quote("zepto", "25"),
      quote("flipkart-minutes", "27", { observedAt: old }),
      quote("instamart", "20", { available: false }),
    ],
    [],
  );
  assert.ok(pack);
  const options = grid.storeOptions(
    pack,
    ["blinkit", "zepto", "flipkart-minutes", "instamart", "jiomart"],
    [],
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
    grid.storeOptions(pack, ["zepto"], [], full, now)[0]?.reason ?? "",
    /Cart limit/,
  );
});

test("sorting by price, unit price and quantity keeps unpriced products last", () => {
  const make = (key: string, pack: string, price: string, fresh = true) => ({
    key,
    packs: groupByPack(
      [
        quote("zepto", price, {
          label: key,
          pack,
          ...(fresh ? {} : { observedAt: old }),
        }),
      ],
      [],
    ),
  });
  const items = [
    make("big", "1 l", "60"),
    make("small", "200 ml", "15"),
    make("stale", "100 ml", "5", false),
    make("mid", "500 ml", "28"),
  ];
  const order = (sort: grid.Sort) =>
    grid.sortProducts(items, sort, now, []).map((p) => p.key);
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

function load(
  component: string,
  window = { width: 390, height: 844, fontScale: 1 },
) {
  const source = readFileSync(
    new URL(
      component === "ProductSheet" ? "../Picker.tsx" : "../ProductGrid.tsx",
      import.meta.url,
    ),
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
      Modal: "Modal",
      Image: "Image",
      useWindowDimensions: () => window,
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "expo-haptics": {
      NotificationFeedbackType: { Success: "success" },
      notificationAsync: async (kind: string) => haptics.push(kind),
    },
    "./capture": require("../capture.ts"),
    "./cart": cart,
    "./grid": grid,
    "./tokens": require("../tokens.ts"),
    "./quotes": require("../quotes.ts"),
    "./search": search,
    "./shopping": require("../shopping.ts"),
    "./Stores": {
      connectionLabel: (provider: string, state: unknown) =>
        `${provider} ${typeof state === "object" ? "closed" : state}`,
    },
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
  return { exports: module.exports, haptics };
}

function render(
  component: string,
  props: Record<string, unknown>,
  window?: { width: number; height: number; fontScale: number },
) {
  const { exports, haptics } = load(component, window);
  const Component = exports[component];
  assert.ok(Component);
  props = {
    connected: [],
    unconfirmed: [],
    missing: [],
    results: {},
    counts: () => true,
    ...props,
  };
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

const flat = (style: unknown) => Object.assign({}, ...[style].flat());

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
    connected: ["blinkit", "zepto", "flipkart-minutes"],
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
    "· 2 options",
    "₹25",
    "₹28",
    "Amul Taaza Toned Milk",
    "Zepto",
    "ADD",
  ])
    assert.ok(shown.includes(text), text);
  assert.ok(!shown.includes("₹5.00/100 ml"), "only when sorted by it");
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

test("sorted by unit price a tile shows it, and the pack size stays", () => {
  for (const sort of grid.SORTS) {
    const { renderer, texts } = render("ProductTile", {
      product: product(quotes),
      cart: [],
      now,
      width: 120,
      sort,
    });
    assert.ok(texts().includes("500 ml"), sort);
    assert.equal(texts().includes("₹5.00/100 ml"), sort === "Unit price");
    act(() => renderer.unmount());
  }
});

test("an MRP stands whole beside the price or not at all, and is always spoken", () => {
  for (const [width, whole] of [
    [104, false],
    [160, true],
  ] as const) {
    const { renderer, label, texts } = render("ProductTile", {
      product: product([quote("zepto", "129.50", { mrpInr: "145.75" })]),
      cart: [],
      now,
      width,
    });
    assert.ok(texts().includes("₹129.50"));
    assert.equal(texts().includes("₹145.75"), whole, `${width}`);
    label(/^Amul Taaza.*, MRP ₹145.75/);
    act(() => renderer.unmount());
  }
});

test("the line on stores left out keeps its room once every store has answered", () => {
  const props = { sort: "Relevance", missing: ["jiomart"] };
  const { renderer } = render("FilterBar", props);
  const { type } = renderer.root;
  const line = () =>
    renderer.root.findAll(
      (node) =>
        String(node.type) === "Text" &&
        /^(Not compared.*| )$/.test(String(node.props.children)),
    );
  const [before] = line().map((node) => node.props);
  assert.equal(before?.children, "Not compared: JioMart");
  assert.equal(before?.["aria-hidden"], false);
  act(() => renderer.update(createElement(type, { ...props, missing: [] })));
  const [after] = line().map((node) => node.props);
  assert.equal(after?.children, " ");
  assert.equal(after?.["aria-hidden"], true);
  assert.equal(after?.style, before?.style);
  act(() => renderer.unmount());
  // A list that never had the line keeps no room for it.
  const full = render("FilterBar", { ...props, missing: [] });
  assert.ok(!full.texts().some((text) => !text));
  act(() => full.renderer.unmount());
});

test("three columns from a 360 pt phone on, two with larger text or on a 320 pt one", () => {
  const { gridColumns } = load("ProductTile").exports as unknown as {
    gridColumns: (width: number, text: number) => { columns: number };
  };
  for (const [width, text, columns] of [
    [320, 1, 2],
    [360, 1, 3],
    [390, 1, 3],
    [430, 1, 3],
    [390, 1.3, 2],
    [390, 2.35, 2],
  ] as const)
    assert.equal(gridColumns(width, text).columns, columns, `${width} ${text}`);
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
  // The bar covers the picture's foot, so the picture moves up.
  const picture = renderer.root.find((node) => String(node.type) === "image");
  assert.equal(picture.props.raised, true);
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

test("the add sheet offers auto-adjust, lists stores with deltas and pins a chosen store", () => {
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
  const auto = label(/^Auto-adjust, from ₹25/);
  assert.ok(!texts().includes("Recommended"));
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

test("auto-adjust promises nothing when the cheapest store is unsure or its fees are unknown", () => {
  for (const [cheapest, unconfirmed] of [
    ["blinkit", []],
    ["zepto", ["zepto", "jiomart"]],
  ] as const) {
    const { renderer, label, texts } = render("AddSheet", {
      product: product([quote(cheapest, "20"), quote("jiomart", "30")]),
      cart: [],
      connected: ["blinkit", "zepto", "jiomart"],
      unconfirmed,
      now,
      reduced: true,
      close: () => {},
      add: () => {},
    });
    label("Auto-adjust, from ₹20");
    assert.ok(!texts().some((text) => /Recommended|Cheapest/.test(text)));
    act(() => renderer.unmount());
  }
});

test("the add sheet never calls a store cheapest for the whole cart", () => {
  // The cart holds atta that only Zepto has; milk is cheapest at JioMart.
  const atta = quote("zepto", "250", { label: "Atta", pack: "5 kg" });
  const { renderer, label, texts } = render("AddSheet", {
    product: product([quote("jiomart", "20"), quote("zepto", "30")]),
    cart: addSelection([], atta, 1),
    connected: ["jiomart", "zepto"],
    now,
    reduced: true,
    close: () => {},
    add: () => {},
  });
  label("Auto-adjust, from ₹20");
  assert.ok(
    !texts().some((text) => /Recommended|Cheapest|whole cart/i.test(text)),
  );
  act(() => renderer.unmount());
});

test("the list says once which stores are left out, a tile never; the sheets name them all, uncut", () => {
  // The longest names, so the longest lines.
  const out: Provider[] = [
    "flipkart-minutes",
    "amazon-now",
    "bigbasket",
    "instamart",
    "jiomart",
  ];
  const names = [
    "Flipkart Minutes",
    "Amazon Now",
    "BigBasket",
    "Instamart",
    "JioMart",
  ];
  const short = [
    "Not compared: Flipkart Minutes",
    "Not compared: Flipkart Minutes, Amazon Now",
    "Not compared: 3 stores",
    undefined,
    "Not compared: 5 stores",
  ];
  for (const count of [1, 2, 3, 5]) {
    for (const [component, said] of [
      ["FilterBar", short[count - 1]],
      ["AddSheet", `Not compared: ${names.slice(0, count).join(", ")}.`],
      ["ProductSheet", `Not compared: ${names.slice(0, count).join(", ")}.`],
    ] as const) {
      const { renderer } = render(component, {
        product: product([quote("zepto", "30"), quote("blinkit", "31")]),
        cart: [],
        connected: ["zepto", "blinkit"],
        missing: out.slice(0, count),
        now,
        reduced: true,
        sort: "Relevance",
      });
      const line = renderer.root.find(
        (node) =>
          String(node.type) === "Text" &&
          String(node.props.children).startsWith("Not compared"),
      );
      assert.equal(line.props.children, said, component);
      // Nothing limits or replaces it: it wraps, and the screen reader reads what is shown.
      const style = Object.assign({}, ...[line.props.style].flat());
      for (const limit of [
        line.props.numberOfLines,
        line.props.ellipsizeMode,
        line.props.accessibilityLabel,
        style.height,
        style.maxHeight,
        style.width,
      ])
        assert.equal(limit, undefined, component);
      act(() => renderer.unmount());
    }
    const tile = render("ProductTile", {
      product: product([quote("zepto", "30"), quote("blinkit", "31")]),
      cart: [],
      connected: ["zepto", "blinkit"],
      missing: out.slice(0, count),
      now,
      width: 112,
    });
    assert.ok(!tile.texts().join().includes("Not compared"));
    act(() => tile.renderer.unmount());
  }
});

test("lowest is said plainly, with the number of stores compared, or not at all", () => {
  const all = PROVIDERS;
  const pack = (count: number, ...more: ReviewItem[]) => {
    const [group] = groupByPack(
      [...all.slice(0, count).map((p, i) => quote(p, `${30 + i}`)), ...more],
      [],
    );
    assert.ok(group);
    return group;
  };
  const claim = (count: number, unconfirmed: Provider[] = []) => {
    const missing = all.slice(count).filter((p) => !unconfirmed.includes(p));
    const found = grid.lowestClaim(pack(count), now, all, missing, unconfirmed);
    return [found?.label, found?.short];
  };
  assert.equal(all.length, 7);
  assert.deepEqual(claim(7), ["Lowest", "Lowest"]);
  assert.deepEqual(claim(3), ["Lowest of the 3 stores checked", "Lowest of 3"]);
  assert.deepEqual(claim(2), ["Lowest of the 2 stores checked", "Lowest of 2"]);
  assert.deepEqual(claim(1), [undefined, undefined]);
  // An unconfirmed store is never counted, cheaper or not.
  const last = all[6] as Provider;
  const count = (items: number) =>
    grid.lowestClaim(pack(items, quote(last, "10")), now, all, [], [last])
      ?.label;
  assert.equal(count(2), "Lowest of the 2 stores checked");
  assert.equal(count(1), undefined);
  // Nor is one that has the pack but no price to compare.
  const sold = quote(last, "10", { available: false });
  assert.equal(
    grid.lowestClaim(pack(1, sold), now, all, ["jiomart"], [])?.label,
    undefined,
  );
  // One store is no comparison; two that answered are, even if one has no price for the pack.
  const answered = (stores: number, ...more: ReviewItem[]) =>
    grid.lowestClaim(pack(1, ...more), now, all.slice(0, stores), [], [])
      ?.label;
  assert.equal(answered(1), undefined);
  assert.equal(answered(2), "Lowest");
  // A price that has just gone out of date may still be the lowest.
  const second = all[1] as Provider;
  assert.equal(
    answered(2, quote(second, "10", { observedAt: old })),
    undefined,
  );
  assert.equal(
    answered(3, quote(second, "35"), quote(last, "10", { observedAt: old })),
    "Lowest of the 2 stores checked",
  );
});

test("tile and sheets say how many stores were compared, and nothing with fewer than two", () => {
  const claims = (component: string, props: Record<string, unknown>) => {
    const { renderer, texts } = render(component, {
      cart: [],
      now,
      reduced: true,
      width: 160,
      ...props,
    });
    const spoken = renderer.root
      .findAll((node) => String(node.type) === "button")
      .map((node) => String(node.props.accessibilityLabel));
    const shown = texts();
    act(() => renderer.unmount());
    const said = /lowest|cheapest|recommended|only on|not found/i;
    return {
      shown: shown.filter((text) => said.test(text)),
      spoken: spoken.filter((text) => said.test(text)),
      texts: shown,
      labels: spoken,
    };
  };
  const two = [quote("zepto", "30"), quote("jiomart", "35")];
  const connected = ["zepto", "jiomart", "blinkit"];
  const sentence = "Lowest of the 2 stores checked";
  for (const left of [
    { missing: ["blinkit"], product: product(two) },
    { unconfirmed: ["blinkit"], product: product(two) },
    // Cheaper, but maybe for another area: its row keeps its label.
    {
      unconfirmed: ["blinkit"],
      product: product([...two, quote("blinkit", "20")]),
    },
  ]) {
    const props = { connected, ...left };
    const tile = claims("ProductTile", props);
    assert.deepEqual(tile.shown, ["Lowest of 2"]);
    assert.match(
      tile.spoken.join(),
      /, ₹30, lowest of the 2 stores checked on Zepto, 1 more store/,
    );
    for (const component of ["AddSheet", "ProductSheet"]) {
      const sheet = claims(component, props);
      assert.deepEqual(sheet.shown, [sentence], component);
      assert.equal(sheet.spoken.length, 1);
      assert.match(
        sheet.spoken[0] ?? "",
        /^Zepto, ₹30, .*lowest of the 2 stores checked/,
      );
      assert.equal(
        sheet.texts.includes("Not compared: Blinkit."),
        !!left.missing,
      );
    }
    const add = claims("AddSheet", props);
    assert.ok(
      add.labels.some((text) =>
        /^JioMart, ₹35, \+₹5 more than Zepto, in stock/.test(text),
      ),
    );
    assert.ok(
      add.labels.some((text) =>
        left.missing
          ? text === "Blinkit, Not compared"
          : /^Blinkit, .*Location not confirmed/.test(text),
      ),
    );
    const one = {
      ...props,
      product: product([quote("zepto", "30")]),
    };
    for (const component of ["ProductTile", "AddSheet", "ProductSheet"]) {
      const { shown, spoken } = claims(component, one);
      assert.ok(
        ![...shown, ...spoken].some((text) => /lowest|only on/i.test(text)),
        component,
      );
    }
    assert.ok(claims("AddSheet", one).texts.includes("From ₹30"));
  }
  const full = { connected: ["zepto", "jiomart"], product: product(two) };
  for (const component of ["ProductTile", "AddSheet", "ProductSheet"])
    assert.ok(claims(component, full).texts.includes("Lowest"), component);
  assert.ok(!claims("AddSheet", full).texts.join().includes("Not compared"));
  const single = { connected: ["zepto"], product: product(two.slice(0, 1)) };
  for (const component of ["ProductTile", "AddSheet", "ProductSheet"]) {
    const { shown, spoken, texts } = claims(component, single);
    assert.deepEqual([...shown, ...spoken], [], component);
    assert.match(texts.join(), /₹30/);
  }
});

test("the product page names the product once and compares stores before packs", () => {
  const { renderer, texts } = render("ProductSheet", {
    product: product([...quotes, quote("blinkit", "50", { pack: "1 l" })]),
    cart: [],
    connected: ["blinkit", "zepto", "flipkart-minutes"],
    now,
    reduced: true,
  });
  const shown = texts();
  const at = (text: string) => shown.indexOf(text);
  assert.equal(shown.filter((x) => x === "Amul Taaza Toned Milk").length, 1);
  assert.ok(at("1 l") > 0);
  assert.ok(at("1 l") < at("Prices at your stores"));
  assert.ok(at("Prices at your stores") < at("Zepto"));
  assert.ok(at("Zepto") < at("Compare packs by unit price"));
  act(() => renderer.unmount());
});

test("the product page's button is as wide in the cart as before, also with large text", () => {
  const props = { product: product(quotes), now, reduced: true };
  const width = (lines: cart.CartItem[], name: RegExp, ems: number) => {
    const { renderer, label } = render("ProductSheet", {
      ...props,
      cart: lines,
    });
    const button = label(name);
    const { minWidth, paddingHorizontal } = flat(button.props.style);
    const { style, maxFontSizeMultiplier = Infinity } = button.findByType(
      "Text" as unknown as ComponentType,
    ).props;
    act(() => renderer.unmount());
    return Math.max(
      minWidth,
      ems * style.fontSize * Math.min(2, maxFontSizeMultiplier) +
        2 * paddingHorizontal,
    );
  };
  // The words' widths in Helvetica Bold.
  assert.equal(
    width([], /^Add Amul.* from Zepto/, 5.28),
    width(cart.addToCart([], quote("zepto", "25")), /In cart from Zepto/, 3.35),
  );
});

test("the product page's button keeps its place in the cart, in a row of its own with large text or a narrow screen", () => {
  const bar = (
    lines: cart.CartItem[],
    size: { width: number; fontScale: number },
    observedAt = now.toISOString(),
  ) => {
    const { renderer } = render(
      "ProductSheet",
      {
        product: product([quote("zepto", "25", { observedAt })]),
        cart: lines,
        now,
        reduced: true,
      },
      { height: 844, ...size },
    );
    const area = renderer.root.find(
      (node) =>
        String(node.type) === "SafeArea" && node.props.edges.includes("bottom"),
    );
    const buttons = area.findAll((node) => String(node.type) === "button");
    const found = {
      wrap: flat(area.props.style).flexWrap,
      names: buttons.map((node) => String(node.props.accessibilityLabel)),
      width: flat(buttons.at(-1)?.props.style).width,
    };
    act(() => renderer.unmount());
    return found;
  };
  const added = cart.addToCart([], quote("zepto", "25"));
  for (const [width, fontScale, own] of [
    [390, 1, undefined],
    [360, 1.39, undefined],
    [390, 1.4, "100%"],
    [359, 1, "100%"],
  ] as const) {
    const size = { width, fontScale };
    assert.deepEqual(
      bar([], size),
      {
        wrap: "wrap",
        names: ["Add Amul Taaza Toned Milk from Zepto"],
        width: own,
      },
      `${width} ${fontScale}`,
    );
    assert.deepEqual(
      bar(added, size),
      {
        wrap: "wrap",
        names: [
          "Decrease quantity",
          "Increase quantity",
          "1 item · ₹25 · In cart from Zepto",
        ],
        width: own,
      },
      `${width} ${fontScale}`,
    );
    assert.deepEqual(
      bar([], size, old),
      { wrap: "wrap", names: ["Re-check prices"], width: own },
      `${width} ${fontScale}`,
    );
  }
});

test("the product page says why a store has no price, below every price", () => {
  const stopped = (reason: string) => ({
    status: "attention",
    reason,
    url: "https://example.org",
  });
  const page = (props: Record<string, unknown>) => {
    const { renderer, texts } = render("ProductSheet", {
      product: product([quote("zepto", "25"), quote("jiomart", "27")]),
      cart: [],
      connected: ["zepto", "jiomart", "bigbasket"],
      now,
      reduced: true,
      ...props,
    });
    const said = renderer.root
      .findAll((node) => String(node.type) === "View" && node.props.accessible)
      .map((node) => String(node.props.accessibilityLabel));
    const shown = texts();
    act(() => renderer.unmount());
    return { said, shown };
  };
  const { said, shown } = page({
    missing: ["blinkit", "instamart", "amazon-now", "flipkart-minutes"],
    unconfirmed: ["bigbasket"],
    results: {
      blinkit: stopped("blocked"),
      zepto: stopped("blocked"),
      instamart: stopped("blocked"),
      bigbasket: { status: "no_results" },
      "amazon-now": stopped("leftOut"),
      "flipkart-minutes": { status: "timed_out", url: "https://example.org" },
    },
  });
  assert.deepEqual([...said].sort(), [
    "Amazon Now: Not in these results, as its location may have changed",
    "BigBasket: Location not confirmed",
    "Blinkit: The store blocked this search",
    "Flipkart Minutes: Didn’t load in time",
    "Instamart doesn’t open inside thriftto right now",
  ]);
  const reason = shown.indexOf("The store blocked this search");
  assert.ok(reason > shown.indexOf("₹25"));
  assert.ok(reason > shown.indexOf("₹27"));

  // A store at another place says so, unless something stopped it.
  const away = (results: Record<string, unknown>) =>
    page({ elsewhere: ["bigbasket"], missing: ["bigbasket"], results }).said;
  assert.deepEqual(away({}), ["BigBasket showed another place, not your area"]);
  assert.deepEqual(away({ bigbasket: "loading" }), ["BigBasket: Searching…"]);
  assert.deepEqual(away({ bigbasket: stopped("captcha") }), [
    "BigBasket: The store wants you to complete a check",
  ]);
  assert.deepEqual(away({ bigbasket: stopped("location") }), [
    "BigBasket: bigbasket address",
  ]);
  // Nothing to say of a store that is still asked, or that has no such product.
  for (const result of ["loading", { status: "no_results" }])
    assert.deepEqual(page({ results: { bigbasket: result } }).said, []);
  // Its place may be confirmed by the time it answers.
  const unsure = { unconfirmed: ["bigbasket"], missing: ["bigbasket"] };
  const asked = page({ ...unsure, results: { bigbasket: "loading" } });
  assert.deepEqual(asked.said, []);
  assert.ok(asked.shown.includes("Not compared: BigBasket."));

  // No search asks a store that is closed or not set up to the end, so its state says why. Each is named once.
  const states = {
    blinkit: "login",
    instamart: "address",
    "amazon-now": "retry",
    "flipkart-minutes": { status: "closed", opens: "3:00 PM", until: 0 },
  };
  const missing = [...Object.keys(states), "bigbasket"];
  const ended = page({ missing, states, results: {} });
  assert.deepEqual([...ended.said].sort(), [
    "Amazon Now: Prices unverified",
    "Blinkit: blinkit login",
    "Flipkart Minutes: flipkart-minutes closed",
    "Instamart: Set location",
  ]);
  assert.deepEqual(
    ended.shown.filter((text) => text.startsWith("Not compared")),
    ["Not compared: BigBasket."],
  );
  const minutes = (state: string, more = {}) =>
    page({ states: { "flipkart-minutes": state }, results: {}, ...more }).said;
  assert.deepEqual(minutes("login"), ["Flipkart Minutes: Sign in to Flipkart"]);
  assert.deepEqual(minutes("address", { pending: ["flipkart-minutes"] }), [
    "Flipkart Minutes: Syncing…",
  ]);
});

test("the product page covers the tab bar, and its button stands below the scrolled prices, clear of the system bar", () => {
  const { renderer } = render("ProductSheet", {
    product: product(quotes),
    cart: [],
    now,
    reduced: true,
  });
  const only = (type: string) =>
    renderer.root.find((node) => String(node.type) === type);
  // Over the whole window, tab bar included.
  assert.equal(only("Modal").props.presentationStyle, "overFullScreen");
  const page = renderer.root.find(
    (node) => node.props.accessibilityViewIsModal,
  );
  assert.ok(!page.props.edges.includes("bottom"));
  const parts = page.children.filter((part) => typeof part !== "string");
  const bar = parts.at(-1);
  assert.equal(String(parts.at(-2)?.type), "scroll");
  assert.equal(String(bar?.type), "SafeArea");
  assert.deepEqual(Array.from(bar?.props.edges), ["bottom"]);
  assert.equal(flat(bar?.props.style).position, undefined);
  renderer.root.find(
    (node) =>
      node.parent === bar &&
      /^Add Amul/.test(node.props.accessibilityLabel ?? ""),
  );
  act(() => renderer.unmount());
});

test("a refused tap on the product page can be repeated", () => {
  const add = test.mock.fn(() => false);
  const { renderer, label } = render("ProductSheet", {
    product: product(quotes),
    cart: [],
    now,
    reduced: true,
    add,
  });
  const press = () =>
    act(() => label("Add Amul Taaza Toned Milk from Zepto").props.onPress());
  press();
  press();
  assert.equal(add.mock.callCount(), 2);
  act(() => renderer.unmount());
});

test("a shown card in the searched size keeps its pack when another pack of that size comes", () => {
  const packs = (...sizes: string[]) => [
    {
      key: "milk",
      packs: groupByPack(
        sizes.map((pack, i) => quote("zepto", `${50 - i}`, { pack })),
        [],
      ),
    },
  ];
  const shown = (query: string, ...before: string[]) =>
    grid.keepPlaces(
      packs("500 ml", "1 l", "2 x 500 ml"),
      packs(...before),
      query,
      [],
    )[0]?.packs[0]?.pack;
  assert.equal(shown("milk 1 l", "1 l"), "1 l");
  assert.equal(shown("milk 500ml", "1 l"), "500 ml");
  assert.equal(shown("milk 200 ml", "500 ml"), "500 ml");
  assert.equal(shown("milk", "500 ml"), "500 ml");
});

test("the chosen pack stays chosen when a late store changes the order", () => {
  const litre = quote("zepto", "50", { pack: "1 l" });
  const packs = (...items: ReviewItem[]) => ({
    product: { key: "milk", packs: groupByPack(items, []) },
    cart: [],
    connected: ["zepto", "blinkit"],
    missing: [],
    unconfirmed: [],
    results: {},
    counts: () => true,
    now,
    reduced: true,
  });
  const before = packs(quote("zepto", "30"), litre);
  const { renderer, label } = render("AddSheet", before);
  const { type } = renderer.root;
  const after = packs(
    quote("zepto", "30"),
    litre,
    quote("blinkit", "20", { pack: "1 l" }),
  );
  assert.equal(after.product.packs[0]?.pack, "1 l");
  act(() => renderer.update(createElement(type, after)));
  assert.equal(label("500 ml").props.accessibilityState.checked, true);
  act(() => label("1 l").props.onPress());
  act(() => renderer.update(createElement(type, before)));
  assert.equal(label("1 l").props.accessibilityState.checked, true);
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
      packs: groupByPack(
        [quote("zepto", "30", { label: "Mother Dairy Toned Milk" })],
        [],
      ),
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

test("an unconfirmed cheaper price stays listed last and wins only once its area is confirmed", () => {
  const items = [
    quote("blinkit", "20"),
    quote("zepto", "25"),
    quote("flipkart-minutes", "27"),
  ];
  const stores = ["blinkit", "zepto", "flipkart-minutes"] as const;
  const pack = (unconfirmed: Provider[]) => {
    const [group] = groupByPack(items, unconfirmed);
    assert.ok(group);
    return group;
  };
  const low = (unconfirmed: Provider[]) =>
    grid.lowest(pack(unconfirmed), now, unconfirmed)?.item.provider;
  assert.equal(low(["blinkit"]), "zepto");
  assert.equal(low([]), "blinkit");
  assert.equal(low([...stores]), undefined);
  const rows = (unconfirmed: Provider[]) =>
    grid
      .storeOptions(pack(unconfirmed), stores, unconfirmed, [], now)
      .map((o) => [o.provider, o.deltaPaise]);
  assert.deepEqual(rows(["blinkit"]), [
    ["zepto", 0],
    ["flipkart-minutes", 200],
    ["blinkit", undefined],
  ]);
  assert.deepEqual(rows([...stores]), [
    ["blinkit", undefined],
    ["zepto", undefined],
    ["flipkart-minutes", undefined],
  ]);
  assert.deepEqual(
    pack(["blinkit"]).items.map((item) => item.provider),
    ["zepto", "flipkart-minutes", "blinkit"],
  );
});

test("sorting by price puts unconfirmed products after confirmed ones, each by price", () => {
  const make = (provider: Provider, price: string) => ({
    key: `${provider}${price}`,
    packs: groupByPack([quote(provider, price)], []),
  });
  const items = [
    make("blinkit", "12"),
    make("zepto", "30"),
    make("blinkit", "10"),
    make("zepto", "20"),
  ];
  const order = (sort: grid.Sort, unconfirmed: Provider[]) =>
    grid.sortProducts(items, sort, now, unconfirmed).map((p) => p.key);
  const split = ["zepto20", "zepto30", "blinkit10", "blinkit12"];
  const byPrice = ["blinkit10", "blinkit12", "zepto20", "zepto30"];
  for (const sort of ["Price", "Unit price"] as const) {
    assert.deepEqual(order(sort, ["blinkit"]), split);
    assert.deepEqual(order(sort, []), byPrice);
    assert.deepEqual(order(sort, ["blinkit", "zepto"]), byPrice);
  }
});

test("tiles and sheets label an unconfirmed price, give it no badge and say it once if no store is confirmed", () => {
  const note = "Location not confirmed";
  const count = (texts: string[]) =>
    texts.filter((text) => text.includes(note)).length;
  const connected: Provider[] = ["blinkit", "zepto"];
  const show = (
    component: string,
    items: ReviewItem[],
    unconfirmed: Provider[],
  ) => {
    const view = render(component, {
      product: { key: "milk", packs: groupByPack(items, unconfirmed) },
      cart: [],
      connected,
      unconfirmed,
      now,
      width: 120,
    });
    const texts = view.texts();
    const labels = view.renderer.root
      .findAll((node) => String(node.type) === "button")
      .map((node) => String(node.props.accessibilityLabel));
    act(() => view.renderer.unmount());
    return { texts, labels };
  };
  const both = [quote("zepto", "25"), quote("blinkit", "20")];
  const only = [quote("blinkit", "20")];

  assert.equal(count(show("ProductTile", both, ["blinkit"]).texts), 0);
  assert.ok(show("ProductTile", both, ["blinkit"]).texts.includes("₹25"));
  const tile = show("ProductTile", only, ["blinkit"]);
  assert.ok(tile.texts.includes("₹20"));
  assert.equal(count(tile.texts), 1);
  assert.match(tile.labels[0] ?? "", /₹20, on Blinkit, Location not confirmed/);
  assert.equal(count(show("ProductTile", only, connected).texts), 0);

  const mixed = show("AddSheet", both, ["blinkit"]);
  assert.ok(mixed.texts.includes("From ₹25"));
  assert.equal(count(mixed.texts), 1);
  assert.ok(!mixed.texts.includes("Lowest"));
  assert.ok(
    mixed.labels.some((text) => text.startsWith(`Blinkit, ₹20, ${note}`)),
  );
  const none = show("AddSheet", both, connected);
  assert.ok(none.texts.includes("From ₹20"));
  assert.equal(count(none.texts), 1);
  assert.ok(!none.texts.includes("Lowest"));
  assert.ok(!none.texts.includes("Recommended"));

  const sheet = show(
    "ProductSheet",
    [
      ...both,
      quote("flipkart-minutes", "27"),
      quote("blinkit", "35", { pack: "1 l" }),
    ],
    ["blinkit"],
  );
  assert.ok(sheet.texts.includes("Save ₹2 vs the most expensive store"));
  assert.ok(!sheet.texts.includes("Lowest"));
  assert.equal(count(sheet.texts), 2, "one store row, one pack");
  assert.ok(sheet.labels.includes(`1 l, ₹35, ${note}`));
  const bare = show("ProductSheet", both, connected);
  assert.equal(count(bare.texts), 1);
  assert.ok(!bare.texts.some((text) => /Lowest|Save/.test(text)));
  const confirmed = show("ProductSheet", both, []);
  assert.ok(confirmed.texts.includes("Save ₹5 vs the most expensive store"));
  assert.equal(confirmed.texts.filter((text) => text === "Lowest").length, 1);
});
