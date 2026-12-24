import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement } from "react";
import { act, create, type ReactTestInstance } from "react-test-renderer";
import type { Provider, ReviewItem } from "../capture.ts";
import type { Area } from "../location.ts";
import type { StoreResult } from "../search.ts";
import type { SeenProduct } from "../seen.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const now = new Date();
const hoursAgo = (hours: number) =>
  new Date(now.getTime() - hours * 3_600_000).toISOString();

const alerts: string[][] = [];
const data = new Map<string, string>();
const stubs: Record<string, unknown> = {
  "react-native": {
    Alert: { alert: (...said: string[]) => alerts.push(said) },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    View: "View",
    Text: "Text",
    useWindowDimensions: () => ({ fontScale: 1 }),
  },
  "@react-native-async-storage/async-storage": {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => void data.set(key, value),
    removeItem: async (key: string) => void data.delete(key),
  },
  "expo-haptics": {},
  "./products": { price: (paise: number) => `₹${paise / 100}` },
  "./ProductImage": { ProductImage: "image" },
  "./ui": { palette: {}, Button: "button", Icon: "icon", StoreDot: "dot" },
};
function load(file: string) {
  const { code } = transformSync(
    readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
    { loader: "tsx", jsx: "automatic", format: "cjs" },
  );
  const module = { exports: {} as Record<string, unknown> };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (id: string) =>
      stubs[id] ?? require(id.startsWith("./") ? `.${id}.ts` : id),
  });
  return module.exports;
}
const { SeenTile, seen, useSeen } = load(
  "SeenTile.tsx",
) as unknown as typeof import("../SeenTile.tsx");

function render(component: unknown, props: object) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(component as ComponentType, props));
  });
  return renderer;
}
const texts = (root: ReactTestInstance) =>
  root
    .findAll(({ type }) => String(type) === "Text")
    .map(({ props }) => props.children)
    .filter((child) => typeof child === "string" && child);

const milk = (gone = false): SeenProduct => ({
  key: "milk",
  gone,
  last: {
    provider: "zepto",
    label: "Amul Milk",
    variant: "",
    pack: "500 ml",
    lastPriceInr: "30",
    seenAt: hoursAgo(3),
    place: "Indiranagar",
  },
});
const url = "https://www.zepto.com/";

test("a last price shows its age and store, has no Add, and says why if tapped", () => {
  for (const [product, answer, shown, why] of [
    [
      milk(),
      "loading",
      ["500 ml", "₹30", "Amul Milk", "Seen 3 h ago", "Zepto"],
      "Zepto showed ₹30 in Indiranagar. Seen 3 h ago. You can add it once its current price is here.",
    ],
    [
      milk(),
      { status: "attention", reason: "blocked", url },
      [
        "500 ml",
        "₹30",
        "Amul Milk",
        "Seen 3 h ago",
        "Zepto",
        "The store blocked this search",
      ],
      "Zepto showed ₹30 in Indiranagar. Seen 3 h ago. The store blocked this search. Search again for its current price.",
    ],
    [
      milk(true),
      { status: "no_results" },
      ["500 ml", "No price now", "Amul Milk"],
      "Your stores answered without this product, so there is no price to add.",
    ],
  ] as const) {
    alerts.length = 0;
    const { root } = render(SeenTile, { product, answer, now, width: 120 });
    assert.deepEqual(texts(root), shown);
    // The whole tile is the only button.
    const button = root.find(({ type }) => String(type) === "button");
    const said = button.props.accessibilityLabel;
    assert.doesNotMatch(`${said} ${shown.join()}`, /lowest|in stock|\badd\b/i);
    act(() => button.props.onPress());
    assert.deepEqual(alerts, [["Amul Milk", why]]);
  }
});

test("the current price's tile is exactly as high, so nothing below it moves", () => {
  type Style = Record<string, number> | Style[] | false | undefined;
  const flat = (style: Style): Record<string, number> =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style || {};
  const height = (tile: ReactTestInstance) =>
    tile.children.reduce((sum, child) => {
      assert.ok(typeof child === "object");
      const style = flat(child.props.style);
      const bar = child.findAll(
        ({ props }) => flat(props.style).height === 36,
      ).length;
      const own = style.height ?? style.minHeight ?? (bar ? 36 : undefined);
      assert.ok(own !== undefined, "a part without a fixed height");
      return sum + own + (style.marginTop ?? 0);
    }, 0);
  const item: ReviewItem = {
    id: "1",
    needsSkuMapping: true,
    provider: "zepto",
    productUrl: url,
    productId: "1",
    storeId: "1",
    sku: "1",
    label: "Amul Milk",
    variant: "",
    pack: "500 ml",
    priceInr: "31",
    available: true,
    observedAt: now.toISOString(),
  };
  const current = render(load("ProductGrid.tsx").ProductTile, {
    product: { key: "milk", packs: [{ pack: "500 ml", items: [item] }] },
    cart: [],
    connected: ["zepto", "blinkit"],
    unconfirmed: [],
    missing: ["blinkit"],
    now,
    width: 120,
  }).root.find(({ type }) => String(type) === "View");
  const last = render(SeenTile, {
    product: milk(),
    answer: "loading",
    now,
    width: 120,
  }).root.find(({ type }) => String(type) === "button");
  assert.equal(height(last), height(current));
});

let hook!: ReturnType<typeof useSeen>;
function Probe(props: { with: Parameters<typeof useSeen> }) {
  hook = useSeen(...props.with);
  return null;
}

test("a search shows the last prices of confirmed stores only, until each has answered", async () => {
  const home: Area = { pin: "560001", scope: "home", locality: "Indiranagar" };
  const office: Area = { pin: "560001", scope: "office", locality: "Domlur" };
  const answer = (provider: Provider, label: string): StoreResult => ({
    status: "found",
    items: [
      {
        provider,
        label,
        variant: "",
        pack: "500 ml",
        priceInr: label.startsWith("A") ? "30" : "31",
        available: true,
        observedAt: hoursAgo(1),
      } as ReviewItem,
    ],
  });
  const both: Provider[] = ["blinkit", "zepto"];
  await seen.keep("milk", home, both, "blinkit", answer("blinkit", "A milk"));
  await seen.keep("milk", home, both, "zepto", answer("zepto", "B milk"));

  const search = (
    area: Area,
    confirmed: Provider[],
    results: Parameters<typeof useSeen>[3],
  ) => createElement(Probe, { with: ["milk", area, confirmed, results] });
  const loading = { blinkit: "loading", zepto: "loading" } as const;
  const shown = () =>
    hook.products.map(
      ({ last, gone }) => `${last.label}${gone ? " gone" : ""}`,
    );
  let renderer!: ReturnType<typeof create>;

  await act(async () => {
    renderer = create(search(home, ["blinkit"], loading));
  });
  assert.deepEqual(shown(), ["A milk"]);
  // Its place is confirmed while the search runs.
  await act(async () => renderer.update(search(home, both, loading)));
  assert.deepEqual(shown(), ["A milk", "B milk"]);
  // Its place is in doubt again: gone at once, before anything is read.
  act(() => renderer.update(search(home, ["zepto"], loading)));
  assert.deepEqual(shown(), ["B milk"]);
  await act(async () =>
    renderer.update(
      search(home, both, {
        blinkit: { status: "no_results" },
        zepto: { status: "timed_out", url },
      }),
    ),
  );
  assert.deepEqual(shown(), ["A milk gone", "B milk"]);
  act(() => renderer.update(search(office, both, loading)));
  assert.deepEqual(shown(), []);
  await act(async () => {});
  assert.deepEqual(shown(), []);

  // An answer is kept for the place that counts when it comes, not when the search began.
  const { keep } = hook;
  await act(async () => renderer.update(search(home, ["zepto"], loading)));
  keep("milk", "blinkit", answer("blinkit", "C milk"));
  keep("milk", "zepto", answer("zepto", "D milk"));
  assert.deepEqual(
    (await seen.read("milk", office, both)).map(({ label }) => label),
    [],
  );
  await seen.forgetStore("instamart");
  assert.deepEqual(
    (await seen.read("milk", home, both)).map(({ label }) => label).sort(),
    ["A milk", "D milk"],
  );
  act(() => renderer.unmount());
});
