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
import { groupByPack } from "../search.ts";
import { addSelection, type ProductPacks } from "../shopping.ts";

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

function render(component: string, props: Record<string, unknown>) {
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
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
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

test("a marked card shows its price and says so in the line that is held for it, with nothing lowest", () => {
  const open = test.mock.fn();
  const props = {
    product: product([quotes[0] as ReviewItem]),
    cart: [],
    connected: ["blinkit", "zepto"],
    unconfirmed: ["blinkit"],
    now,
    width: 120,
    open,
    details: open,
    step: open,
    refresh: () => assert.fail("fresh prices need no re-check"),
  };
  const lines = (marked: boolean, unconfirmed: string[]) => {
    const { renderer, texts } = render("ProductTile", {
      ...props,
      marked,
      unconfirmed,
    });
    const count = texts().length;
    act(() => renderer.unmount());
    return count;
  };
  const { renderer, label, texts } = render("ProductTile", {
    ...props,
    marked: true,
  });
  assert.ok(texts().includes("₹29"));
  assert.ok(texts().includes("Checking your area…"));
  assert.doesNotMatch(texts().join(" | "), /lowest|not confirmed/i);
  label(/^Amul Taaza.*₹29, on Blinkit.*, Checking your area…$/);
  act(() => label(/^Add Amul.*, Checking your area…$/).props.onPress());
  assert.equal(open.mock.callCount(), 1);
  act(() => renderer.unmount());
  // The card keeps its lines once the mark goes.
  assert.equal(lines(true, ["blinkit"]), lines(false, []));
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
    label(/^Auto-adjust, from ₹20(, Location not confirmed)?$/);
    assert.ok(!texts().some((text) => /Recommended|Cheapest/.test(text)));
    act(() => renderer.unmount());
  }
});

test("an unconfirmed price is never added up on the add button or the product page", () => {
  const item = "Amul Taaza Toned Milk";
  const sheet = render("AddSheet", {
    product: product([quote("zepto", "20"), quote("jiomart", "30")]),
    cart: [],
    connected: ["zepto", "jiomart"],
    unconfirmed: ["zepto"],
    now,
    reduced: true,
    close: () => {},
    add: () => {},
  });
  // Auto-adjust goes by the store of the price it shows, here the confirmed one.
  assert.ok(sheet.texts().includes("Add · ₹30"));
  act(() => sheet.label(/^Zepto, ₹20/).props.onPress());
  assert.ok(sheet.texts().includes("Add · ₹20"));
  sheet.label(`Add 1 ${item}, 500 ml, Zepto, ₹20`);
  act(() => sheet.label("Increase quantity").props.onPress());
  assert.ok(sheet.texts().includes("Add 2 · ₹20 each"));
  sheet.label(`Add 2 ${item}, 500 ml, Zepto, ₹20 each`);
  assert.ok(!sheet.texts().join().includes("₹40"));
  assert.ok(sheet.texts().includes("Location not confirmed"));
  act(() => sheet.label(/^JioMart, ₹30/).props.onPress());
  assert.ok(sheet.texts().includes("Add · ₹60"));
  sheet.label(`Add 2 ${item}, 500 ml, JioMart, ₹60`);
  act(() => sheet.renderer.unmount());

  const auto = render("AddSheet", {
    product: product([quote("zepto", "20"), quote("blinkit", "25")]),
    cart: [],
    connected: ["zepto", "blinkit"],
    unconfirmed: ["zepto", "blinkit"],
    now,
    reduced: true,
    close: () => {},
    add: () => {},
  });
  act(() => auto.label("Increase quantity").props.onPress());
  auto.label(`Add 2 ${item}, 500 ml, auto-adjust, ₹20 each`);
  assert.ok(auto.texts().includes("Add 2 · ₹20 each"));
  act(() => auto.renderer.unmount());

  for (const [quantity, unconfirmed, amount, spoken] of [
    [2, ["zepto"], "₹20 each", "2 items · ₹20 each · In cart from Zepto"],
    [1, ["zepto"], "₹20", "1 item · ₹20 · In cart from Zepto"],
    [2, [], "₹40", "2 items · ₹40 · In cart from Zepto"],
  ] as const) {
    const page = render("ProductSheet", {
      product: product([quote("zepto", "20")]),
      cart: addSelection([], quote("zepto", "20"), quantity),
      connected: ["zepto"],
      unconfirmed,
      now,
      reduced: true,
    });
    page.label(spoken);
    assert.ok(page.texts().includes(amount));
    act(() => page.renderer.unmount());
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

test("a tile counts the stores left out and reads out up to two names; the sheets name them all, uncut", () => {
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
  const aloud = [
    "Not compared: Flipkart Minutes",
    "Not compared: Flipkart Minutes, Amazon Now",
    "Not compared: 3 stores",
    undefined,
    "Not compared: 5 stores",
  ];
  for (const count of [1, 2, 3, 5]) {
    for (const [component, said] of [
      ["ProductTile", `${count} not compared`],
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
        width: 112,
      });
      const line = renderer.root.find(
        (node) =>
          String(node.type) === "Text" &&
          /not compared/i.test(String(node.props.children)),
      );
      assert.equal(line.props.children, said, component);
      assert.equal(
        line.props.accessibilityLabel,
        component === "ProductTile" ? aloud[count - 1] : undefined,
      );
      // Nothing limits it: it wraps with large text.
      const style = Object.assign({}, ...[line.props.style].flat());
      for (const limit of [
        line.props.numberOfLines,
        line.props.ellipsizeMode,
        style.height,
        style.maxHeight,
        style.width,
      ])
        assert.equal(limit, undefined, component);
      act(() => renderer.unmount());
    }
  }
});

test("when the last store answers, no card on show changes its height or place", () => {
  const card = (name: string, provider: Provider, price: string) => ({
    ...product([quote(provider, price, { label: name })]),
    key: name,
  });
  const before = [
    card("Milk B", "blinkit", "30"),
    card("Milk A", "zepto", "31"),
  ];
  const after = grid.keepPlaces(
    [card("Milk C", "jiomart", "20"), ...before.toReversed()],
    before,
    "milk",
    [],
  );
  const cards = (
    products: readonly ReturnType<typeof product>[],
    missing: Provider[],
  ) =>
    products.map((shown) => {
      const { renderer, texts } = render("ProductTile", {
        product: shown,
        cart: [],
        connected: ["blinkit", "zepto", "jiomart"],
        missing,
        now,
        width: 112,
      });
      const [tile] = renderer.root.findAll(
        (node) => String(node.type) === "View",
      );
      assert.ok(tile);
      // What each row of the card holds for itself: photo, buttons and lines.
      const rows = tile.children.map((row) => {
        assert.ok(typeof row !== "string");
        const style = Object.assign({}, ...[row.props.style].flat());
        return style.height ?? style.minHeight;
      });
      const said = texts().filter((text) => /not compared/i.test(text));
      act(() => renderer.unmount());
      return { key: shown.key, rows, said };
    });
  const waiting = cards(before, ["jiomart"]);
  const done = cards(after, []);
  const places = (list: typeof waiting) =>
    list.map(({ key, rows }) => ({ key, rows }));
  assert.deepEqual(places(done).slice(0, before.length), places(waiting));
  assert.deepEqual(
    waiting.map(({ said }) => said),
    [["1 not compared"], ["1 not compared"]],
  );
  assert.deepEqual(
    done.map(({ said }) => said),
    [[], [], []],
  );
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

test("the product page's button is as wide in the cart as before, also with large text", () => {
  const props = { product: product(quotes), now, reduced: true };
  const width = (lines: cart.CartItem[], name: RegExp, ems: number) => {
    const { renderer, label } = render("ProductSheet", {
      ...props,
      cart: lines,
    });
    const button = label(name);
    const { minWidth, paddingHorizontal } = button.props.style;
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

test("tiles and sheets say at every unconfirmed price that it is one, also if no store is confirmed, and give it no badge", () => {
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
  // The line above the results scrolls away, so a tile says it itself.
  const alone = show("ProductTile", only, connected).texts;
  assert.equal(count(alone), 1);
  assert.ok(!alone.some((text) => /Lowest/.test(text)));

  const mixed = show("AddSheet", both, ["blinkit"]);
  assert.ok(mixed.texts.includes("From ₹25"));
  assert.equal(count(mixed.texts), 1);
  assert.ok(!mixed.texts.includes("Lowest"));
  assert.ok(
    mixed.labels.some((text) => text.startsWith(`Blinkit, ₹20, ${note}`)),
  );
  const none = show("AddSheet", both, connected);
  assert.ok(none.texts.includes("From ₹20"));
  assert.equal(count(none.texts), 4, "the price on top, auto, both stores");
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
  assert.equal(count(bare.texts), 3, "the price on top, both stores");
  const packs = show(
    "ProductSheet",
    [...both, quote("blinkit", "35", { pack: "1 l" })],
    connected,
  );
  assert.equal(count(packs.texts), 5, "also both packs");
  assert.ok(!bare.texts.some((text) => /Lowest|Save/.test(text)));
  const confirmed = show("ProductSheet", both, []);
  assert.ok(confirmed.texts.includes("Save ₹5 vs the most expensive store"));
  assert.equal(confirmed.texts.filter((text) => text === "Lowest").length, 1);
});
