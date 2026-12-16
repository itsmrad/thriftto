import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { type ComponentType, createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { ReviewItem } from "../capture.ts";
import * as cart from "../cart.ts";
import type { startSearch } from "../search.ts";
import * as shopping from "../shopping.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const offer: ReviewItem = {
  id: "a",
  provider: "blinkit",
  label: "Milk",
  pack: "500 ml",
  variant: "Toned",
  storeId: "branch-a",
  priceInr: "30",
  productId: "123",
  productUrl: "https://blinkit.com/prn/milk/prid/123",
  pin: "110001",
  observedAt: new Date().toISOString(),
  sku: "milk",
  needsSkuMapping: true,
  available: true,
};
const lines = cart.addToCart(cart.addToCart([], offer), {
  ...offer,
  id: "b",
  pack: "1 l",
  productId: "456",
  productUrl: "https://blinkit.com/prn/milk/prid/456",
});
const stores = ["blinkit", "zepto"];

function renderScreen(
  name: "App" | "Cart",
  props: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  const source = readFileSync(
    new URL(`../${name}.tsx`, import.meta.url),
    "utf8",
  );
  const { code } = transformSync(source, {
    loader: "tsx",
    jsx: "automatic",
    format: "cjs",
  });
  const module = { exports: {} as Record<string, ComponentType> };
  const deps: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      View: "View",
      Text: "Text",
      TextInput: "TextInput",
      StatusBar: "StatusBar",
      Keyboard: { dismiss() {} },
      AccessibilityInfo: { announceForAccessibility() {} },
      FlatList: ({
        ListHeaderComponent,
        ListFooterComponent,
        data,
      }: {
        ListHeaderComponent: ReactNode;
        ListFooterComponent: ReactNode;
        data: unknown[];
      }) =>
        createElement(
          "list",
          { count: data.length },
          ListHeaderComponent,
          ListFooterComponent,
        ),
    },
    "react-native-safe-area-context": {
      SafeAreaProvider: "Provider",
      SafeAreaView: "SafeArea",
    },
    "./Cart": {
      useCart: () => ({ cart: lines, ready: true }),
      CartSheet: "Cart",
    },
    "./cart": cart,
    "./capture": require("../capture.ts"),
    "./shopping": shopping,
    "./quotes": require("../quotes.ts"),
    "./products": {
      useFavorites: () => ({}),
      Discovery: "Discovery",
      price: String,
    },
    "./ui": {
      palette: {},
      design: {},
      Button: "button",
      Icon: "icon",
      Mark: "mark",
      Material: "material",
      Sheet: "sheet",
      Skeleton: "skeleton",
      StoreMark: "store",
      useQuoteTime: () => new Date(),
      useReducedMotion: () => true,
    },
    "./Assistant": { Assistant: "assistant" },
    "./prices": { pricesEndpoint: () => undefined },
    "./useAssistant": {
      useAssistant: () => undefined,
      useExplanation: () => ({}),
      useProducts: (items: ReviewItem[]) => ({ products: items }),
    },
    "./Stores": {
      useConnected: () => ({ connected: stores }),
      HiddenPages: "jobs",
      Results: "results",
    },
    "./SwitchPin": { PinConfirmation: "approval" },
    "./search": require("../search.ts"),
    ...overrides,
  };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (id: string) =>
      id.startsWith("react/") || id === "react"
        ? require(id)
        : (deps[id] ?? {}),
  });
  const Component = module.exports[name === "App" ? "default" : "CartSheet"];
  assert.ok(Component);
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Component, props));
  });
  const find = (type: string) =>
    renderer.root.find((node) => String(node.type) === type);
  const press = (accessibilityLabel: string) =>
    act(() => {
      renderer.root.findByProps({ accessibilityLabel }).props.onPress();
    });
  return { renderer, find, press };
}

test("L16: two rendered packs announce separate store, pack and live quantity labels", () => {
  const { renderer } = renderScreen("Cart", {
    cart: lines,
    offers: [],
    connected: stores,
  });
  for (const pack of ["500 ml", "1 l"]) {
    for (const verb of ["Add", "Remove"])
      assert.ok(
        renderer.root.findByProps({
          accessibilityLabel: `${verb} one Milk, ${pack}, Blinkit`,
        }),
      );
    const quantity = renderer.root.findByProps({
      accessibilityLabel: `Milk, ${pack}, Blinkit, quantity 1`,
    });
    assert.equal(quantity.props.accessibilityLiveRegion, "polite");
  }
  act(() => renderer.unmount());
});

test("a store report cannot start another cart line or mark an item as added", async () => {
  let current = lines;
  let job!: Parameters<typeof cart.startCheckout>[0];
  const { renderer, find, press } = renderScreen(
    "Cart",
    {
      cart: current,
      connected: stores,
      offers: [],
      update: async (change: (previous: typeof lines) => typeof lines) => {
        current = change(current);
        return true;
      },
      open: () => assert.fail("A report cannot open checkout"),
    },
    {
      "./cart": {
        ...cart,
        startCheckout: (options: typeof job) => {
          job = options;
          const first = options.cart[0];
          assert.ok(first);
          options.mount([
            {
              kind: "cart",
              id: first.key,
              url: first.productUrl,
              provider: first.provider,
              productId: first.productId,
              quantity: first.quantity,
              priceInr: first.priceInr,
            },
          ]);
          return { cancel() {} };
        },
      },
    },
  );
  press("Checkout on Blinkit");
  await act(async () => find("approval").props.onConfirm());
  assert.equal(job.cart.length, 1);
  const item = job.cart[0];
  assert.ok(item);
  assert.equal(current[0]?.uncertain, true);
  const result = { status: "added" as const, added: 1 };
  act(() => {
    job.update(item, result);
    job.done([{ item, result }]);
  });
  assert.equal(current[0]?.uncertain, true);
  assert.equal(current[0]?.added, 0);
  assert.equal(current[1]?.uncertain, undefined);
  assert.equal(find("sheet").props.title, "Before Blinkit");
  act(() => renderer.unmount());
});

test("dismissing a new query and opening the cart never leave unrelated results or loading chips", () => {
  let search!: Parameters<typeof startSearch>[0];
  const { renderer, find, press } = renderScreen(
    "App",
    {},
    {
      "./search": {
        startSearch: (options: typeof search) => {
          search = options;
          return {
            cancel() {
              options.mount([]);
            },
          };
        },
      },
    },
  );
  press("Compare prices");
  act(() => {
    find("approval").props.onConfirm();
  });
  act(() => {
    search.update("blinkit", { status: "found", items: [offer] });
  });
  assert.equal(find("list").props.count, 1);
  act(() => {
    find("TextInput").props.onChangeText("bread");
  });
  press("Compare prices");
  act(() => {
    find("sheet").props.close();
  });
  assert.equal(find("list").props.count, 0);
  press("Compare prices");
  act(() => {
    find("approval").props.onConfirm();
  });
  act(() => {
    search.update("blinkit", { status: "no_results" });
  });
  press("View cart, 2 items");
  act(() => {
    find("Cart").props.close();
  });
  assert.ok(!Object.values(find("results").props.results).includes("loading"));
  act(() => renderer.unmount());
});

test("refresh refuses an otherwise identical price from another branch or variant", () => {
  for (const change of [{ storeId: "branch-b" }, { variant: "Whole" }]) {
    let updated = false;
    let refreshed!: (items: ReviewItem[]) => void;
    const { renderer, find, press } = renderScreen(
      "Cart",
      {
        cart: lines,
        offers: [],
        connected: stores,
        update: () => {
          updated = true;
        },
        setOffers: () => {},
      },
      {
        "./basket": {
          startRecheck: ({ done }: { done: typeof refreshed }) => {
            refreshed = done;
            return { cancel() {} };
          },
        },
      },
    );
    press("Refresh prices for Milk, 500 ml, once per connected store");
    act(() => {
      find("approval").props.onConfirm();
    });
    act(() => refreshed([{ ...offer, priceInr: "1", ...change }]));
    assert.equal(updated, false);
    act(() => renderer.unmount());
  }
});
