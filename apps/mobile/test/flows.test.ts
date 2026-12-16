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
  name: "App" | "Cart" | "Stores",
  props: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
  component?: string,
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
      Modal: "Modal",
      ScrollView: "scroll",
      useWindowDimensions: () => ({ width: 360, height: 720 }),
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
    "./Cart.tsx": {
      useCart: () => ({ cart: lines, ready: true }),
      CartSheet: "Cart",
    },
    "./cart": cart,
    "./bridge": require("../bridge.ts"),
    "expo-crypto": { randomUUID: () => "job" },
    "react-native-webview": { WebView: "web" },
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
      Bar: "bar",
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
      useConnected: () => ({ connected: stores, states: {}, record: () => {} }),
      HiddenPages: "jobs",
      Results: "results",
    },
    "./SwitchPin": { PinConfirmation: "approval" },
    "./search": require("../search.ts"),
    ...overrides,
  };
  runInNewContext(code, {
    URL,
    module,
    exports: module.exports,
    require: (id: string) =>
      id.startsWith("react/") || id === "react"
        ? require(id)
        : (deps[id] ?? {}),
  });
  const Component =
    module.exports[
      component ??
        (name === "App"
          ? "default"
          : name === "Stores"
            ? "StorePage"
            : "CartSheet")
    ];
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

test("duplicate WKWebView history finishes preserve the pending capture but a new navigation fails", () => {
  const url = "https://www.zepto.com/search?query=milk";
  const report = test.mock.fn();
  const { find, renderer } = renderScreen(
    "Stores",
    { jobs: [{ kind: "search", id: "z", provider: "zepto", url }], report },
    { "./ui": { design: { ios: true }, palette: {} } },
    "HiddenPages",
  );
  const web = find("web").props;
  assert.match(web.injectedJavaScript, /__thrifttoSettle/);
  const event = { nativeEvent: { url } };
  web.onLoadStart(event);
  web.onLoad(event);
  web.onLoad(event);
  assert.equal(report.mock.callCount(), 1);
  web.onMessage({
    nativeEvent: {
      url,
      data: JSON.stringify({ operation: "job", href: url, data: "result" }),
    },
  });
  assert.equal(report.mock.calls[1]?.arguments[1].data, "result");
  assert.equal(
    web.onShouldStartLoadWithRequest({ url, isTopFrame: true }),
    false,
  );
  assert.equal(report.mock.calls[2]?.arguments[1].reason, "navigation");
  act(() => renderer.unmount());
});

test("an address-gated chip opens the store chooser directly", () => {
  const fix = test.mock.fn();
  const connected = ["amazon-now", "flipkart-minutes"];
  const { renderer, press } = renderScreen(
    "Stores",
    {
      connected,
      states: Object.fromEntries(
        connected.map((provider) => [provider, "address"]),
      ),
      results: Object.fromEntries(
        connected.map((provider) => [
          provider,
          {
            status: "attention",
            reason: "location",
            url: "https://example.org/",
          },
        ]),
      ),
      fix,
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  press("Set your delivery address on Amazon Now");
  press("Set your delivery address on Flipkart Minutes");
  assert.deepEqual(
    fix.mock.calls.map((c) => [...c.arguments]),
    [
      ["amazon-now", "https://www.amazon.in/tez/browse/home", "address"],
      [
        "flipkart-minutes",
        "https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL",
        "address",
      ],
    ],
  );
  act(() => renderer.unmount());
});

test("Instamart opens first-party sign-in popups in the visible sheet only", () => {
  const start = "https://www.swiggy.com/instamart";
  const confirmExternal = test.mock.fn();
  const modal = renderScreen(
    "Stores",
    { page: { provider: "instamart", uri: start, mode: "connect" } },
    {
      "./ui": {
        palette: {},
        design: {},
        Button: "button",
        Icon: "icon",
        Bar: "bar",
        confirmExternal,
      },
    },
  );
  const web = () => modal.find("web").props;
  assert.equal(web().setSupportMultipleWindows, true);
  for (const host of [
    "swiggy.in",
    "www.swiggy.in",
    "swiggy.com",
    "www.swiggy.com",
  ]) {
    const url = `https://${host}/auth/login`;
    assert.equal(
      web().onShouldStartLoadWithRequest({ url, isTopFrame: false }),
      false,
    );
    act(() => web().onOpenWindow({ nativeEvent: { targetUrl: url } }));
    assert.equal(web().source.uri, url);
  }
  assert.equal(confirmExternal.mock.callCount(), 0);
  const last = web().source.uri;
  act(() =>
    web().onOpenWindow({ nativeEvent: { targetUrl: "https://example.org/" } }),
  );
  assert.equal(confirmExternal.mock.callCount(), 1);
  assert.equal(web().source.uri, last);
  act(() => modal.renderer.unmount());
});

test("Done verifies only the selected store, rejects unpriced pages and offers an explicit retry", () => {
  const { STORES } = require("../capture.ts");
  for (const provider of [
    "instamart",
    "bigbasket",
    "zepto",
    "blinkit",
    "jiomart",
  ] as const) {
    const { name, start } = STORES[provider];
    const done = test.mock.fn();
    const unverified = test.mock.fn();
    const attempts: Parameters<typeof startSearch>[0][] = [];
    const cancel = test.mock.fn();
    const modal = renderScreen(
      "Stores",
      {
        page: { provider, uri: start, mode: "connect" },
        done,
        unverified,
      },
      {
        "./search": {
          ...require("../search.ts"),
          startSearch: (options: Parameters<typeof startSearch>[0]) => {
            attempts.push(options);
            return { cancel };
          },
        },
      },
    );
    const web = modal.find("web");
    assert.equal(web.props.onMessage, undefined);
    if (provider === "instamart") {
      assert.equal(
        web.props.onShouldStartLoadWithRequest({
          url: "https://www.swiggy.com/login",
          isTopFrame: true,
        }),
        true,
      );
      act(() =>
        web.props.onOpenWindow({
          nativeEvent: { targetUrl: "https://swiggy.com/my-account" },
        }),
      );
      assert.equal(
        modal.find("web").props.source.uri,
        "https://swiggy.com/my-account",
      );
    }
    act(() => web.props.onLoad());
    modal.press(`Done with ${name}`);
    modal.press(`Done with ${name}`);
    assert.equal(done.mock.callCount(), 0);
    assert.equal(attempts.length, 1);
    const first = attempts[0];
    assert.ok(first);
    assert.deepEqual([...first.connected], [provider]);
    act(() => {
      first.update(
        provider,
        provider === "instamart"
          ? { status: "attention", reason: "login", url: start }
          : provider === "zepto"
            ? {
                status: "timed_out",
                url: start,
                diagnostic:
                  "www.zepto.com/search · timeout · 15000 ms · 0 cards · no response",
              }
            : { status: "no_results" },
      );
      first.done([]);
    });
    assert.equal(unverified.mock.callCount(), 1);
    assert.equal(done.mock.callCount(), 0);
    assert.ok(
      modal.renderer.root.findByProps({
        children:
          provider === "instamart"
            ? `Sign in to ${name}`
            : "Couldn’t verify prices. Check the store and retry.",
      }),
    );
    if (provider === "zepto")
      assert.ok(
        modal.renderer.root.findByProps({
          children:
            "www.zepto.com/search · timeout · 15000 ms · 0 cards · no response",
        }),
      );
    modal.press(`Retry ${name} sign-in check`);
    assert.equal(attempts.length, 2);
    act(() => attempts[1]?.done([{ ...offer, provider }]));
    assert.equal(done.mock.callCount(), 1);
    act(() => modal.renderer.unmount());
  }
});

test("address setup is visible and script-free, then verifies just that store before connecting", () => {
  for (const provider of ["amazon-now", "flipkart-minutes"] as const) {
    const { ADDRESS_PAGES } = require("../search.ts");
    const { STORES } = require("../capture.ts");
    const connect = test.mock.fn();
    const record = test.mock.fn();
    const app = renderScreen(
      "App",
      {},
      {
        "./Stores": {
          useConnected: () => ({ connected: stores, connect, record }),
          HiddenPages: "jobs",
          ConnectStores: "stores",
          Results: "results",
          StorePage: "page",
        },
      },
    );
    app.press("Connect your stores. 2 of 7 connected");
    act(() =>
      app
        .find("stores")
        .props.open({ provider, mode: "connect", uri: STORES[provider].start }),
    );
    act(() => app.find("page").props.done());
    assert.equal(connect.mock.callCount(), 0);
    const page = app.find("page").props.page;
    assert.equal(page.mode, "address");
    assert.equal(page.uri, ADDRESS_PAGES[provider]);
    let search!: Parameters<typeof startSearch>[0];
    const modal = renderScreen("Stores", app.find("page").props, {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel() {} };
        },
      },
    });
    const web = modal.find("web");
    assert.equal(web.props.onMessage, undefined);
    assert.equal(web.props.injectedJavaScript, undefined);
    act(() => web.props.onLoad());
    modal.press(`Done with ${STORES[provider].name}`);
    assert.equal(search.query, "milk");
    assert.deepEqual([...search.connected], [provider]);
    act(() => {
      search.update(provider, {
        status: "attention",
        reason: "location",
        url: page.uri,
      });
      search.done([]);
    });
    assert.equal(record.mock.calls[0]?.arguments[1], "address");
    assert.equal(connect.mock.callCount(), 0);
    modal.press(`Done with ${STORES[provider].name}`);
    act(() => search.done([{ ...offer, provider }]));
    assert.equal(connect.mock.callCount(), 1);
    assert.equal(connect.mock.calls[0]?.arguments[0], provider);
    act(() => {
      modal.renderer.unmount();
      app.renderer.unmount();
    });
  }
});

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

test("a stale uncertain line never blocks a fresh sibling or gets replayed", async () => {
  let current = lines.map((item, index) =>
    index === 0
      ? {
          ...item,
          uncertain: true as const,
          observedAt: "2020-01-01T00:00:00.000Z",
        }
      : item,
  );
  const { renderer, find, press } = renderScreen("Cart", {
    cart: current,
    connected: stores,
    offers: [],
    update: async (change: (previous: typeof lines) => typeof lines) => {
      current = change(current);
      return true;
    },
    open: () => assert.fail("Must not skip straight to the store"),
  });
  assert.ok(
    renderer.root.findByProps({
      accessibilityLabel:
        "Refresh prices for Milk, 500 ml, once per connected store",
    }),
  );
  press("Checkout on Blinkit");
  await act(async () => find("approval").props.onConfirm());
  const { jobs } = find("sheet").props.background.props;
  assert.deepEqual(
    Array.from(jobs, (job: { id: string }) => job.id),
    [lines[1]?.key],
  );
  assert.equal(current[0]?.uncertain, true);
  act(() => renderer.unmount());
});

test("mark as added resolves just the selected line without replaying it", () => {
  let current: typeof lines = lines.map((item) => ({
    ...item,
    uncertain: true,
  }));
  const { renderer, press } = renderScreen("Cart", {
    cart: current,
    connected: stores,
    offers: [],
    update: async (change: (previous: typeof lines) => typeof lines) => {
      current = change(current);
      return true;
    },
  });
  press("Mark Milk, 500 ml, as added on Blinkit");
  assert.equal(current[0]?.added, 1);
  assert.equal(current[0]?.uncertain, undefined);
  assert.equal(current[1]?.uncertain, true);
  assert.ok(current[0] && cart.needsReview(current[0]));
  act(() => renderer.unmount());
});

test("a scoped quantity readback confirms just the reserved item without another checkout", async () => {
  let current = lines;
  const { renderer, find, press } = renderScreen("Cart", {
    cart: current,
    connected: stores,
    offers: [],
    update: async (change: (previous: typeof lines) => typeof lines) => {
      current = change(current);
      return true;
    },
    open: () => assert.fail("Readback must not open checkout"),
  });
  press("Checkout on Blinkit");
  await act(async () => find("approval").props.onConfirm());
  const { jobs, report } = find("sheet").props.background.props;
  assert.equal(jobs.length, 1);
  const [job] = jobs;
  assert.ok(current[0]?.uncertain);
  await act(async () =>
    report(job.id, {
      type: "message",
      url: job.url,
      readback: true,
      data: JSON.stringify({
        type: "thriftto-cart",
        status: "added",
        added: job.quantity,
        priceInr: job.priceInr,
      }),
    }),
  );
  assert.equal(current[0]?.added, 1);
  assert.equal(current[0]?.uncertain, undefined);
  assert.equal(current[1]?.added, 0);
  assert.equal(find("sheet").props.background.props.jobs.length, 0);
  act(() => renderer.unmount());
});

test("dismissing a new query and opening the cart never leave unrelated results or loading chips", () => {
  let search!: Parameters<typeof startSearch>[0];
  const { renderer, find, press } = renderScreen(
    "App",
    {},
    {
      "./search": {
        ...require("../search.ts"),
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
