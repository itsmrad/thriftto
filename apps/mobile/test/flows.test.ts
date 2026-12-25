import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import {
  type ComponentType,
  createElement,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import * as basket from "../basket/index.ts";
import {
  COMPARED,
  PROVIDERS,
  type Provider,
  type ReviewItem,
  STORES,
} from "../capture.ts";
import * as cart from "../cart.ts";
import { BY_HAND } from "../confirm-area.ts";
import { lowest } from "../grid.ts";
import type { Area } from "../location.ts";
import * as placeWatch from "../place-watch.ts";
import { ADDRESS_PAGES, type startSearch } from "../search.ts";
import * as shopping from "../shopping.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
function loadUi(native: Record<string, unknown>) {
  const source = readFileSync(new URL("../ui.tsx", import.meta.url), "utf8");
  const { code } = transformSync(source, {
    loader: "tsx",
    jsx: "automatic",
    format: "cjs",
  });
  const module = {
    exports: {} as { Button: ComponentType; palette: Record<string, string> },
  };
  runInNewContext(code, {
    URL,
    module,
    exports: module.exports,
    require: (id: string) =>
      id.startsWith("react/") || id === "react"
        ? require(id)
        : id === "react-native"
          ? native
          : id === "./tokens"
            ? require("../tokens.ts")
            : id === "expo-haptics"
              ? { selectionAsync: async () => {} }
              : id === "expo-glass-effect"
                ? {
                    GlassView: "GlassView",
                    isGlassEffectAPIAvailable: () => false,
                    isLiquidGlassAvailable: () => false,
                  }
                : id === "expo-system-ui"
                  ? { setBackgroundColorAsync: async () => {} }
                  : id === "react-native-safe-area-context"
                    ? { SafeAreaView: "SafeArea" }
                    : id === "react-native-svg"
                      ? { default: "Svg", Path: "Path" }
                      : {},
  });
  return module.exports;
}
const loadUiButton = (native: Record<string, unknown>) => loadUi(native).Button;
const iosNative = {
  Pressable: "Pressable",
  Platform: { OS: "ios" },
  PlatformColor: () => "accent",
  Appearance: { getColorScheme: () => "light" },
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) =>
      Object.assign({}, ...[style].flat(Number.POSITIVE_INFINITY)),
  },
  View: "View",
  Text: "Text",
  Easing: { out: () => undefined, bezier: () => undefined },
  AccessibilityInfo: {
    announceForAccessibility() {},
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove() {} }),
  },
  AppState: { addEventListener: () => ({ remove() {} }) },
};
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

/** Instamart as one of the compared stores, with OUTSIDE in capture.ts empty. */
const withInstamart = {
  "./capture": {
    ...require("../capture.ts"),
    OUTSIDE: [],
    COMPARED: PROVIDERS,
  },
};

type ScreenName =
  | "App"
  | "Cart"
  | "ConfirmArea"
  | "Home"
  | "Stores"
  | "Shop"
  | "ProductImage"
  | "MapPicker"
  | "SwitchPin"
  | "WebView";

function loadScreen(
  name: ScreenName,
  overrides: Record<string, unknown>,
  dev = false,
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
  const realButton = overrides.realButton ? loadUiButton(iosNative) : undefined;
  const deps: Record<string, unknown> = {
    "react-native": {
      AppState: overrides.AppState ?? {
        ...iosNative.AppState,
        currentState: "active",
      },
      Linking: overrides.Linking,
      StyleSheet: { create: (styles: unknown) => styles },
      View: "View",
      Image: "Image",
      Text: "Text",
      TextInput: "TextInput",
      Switch: "Switch",
      StatusBar: "StatusBar",
      Modal: "Modal",
      ScrollView: "scroll",
      Pressable: "Pressable",
      Platform: { OS: "ios" },
      Appearance: { getColorScheme: () => "light" },
      Easing: { out: () => undefined, bezier: () => undefined },
      KeyboardAvoidingView: "keyboard",
      useWindowDimensions: () => ({
        width: 360,
        height: 720,
        fontScale: overrides.fontScale ?? 1,
      }),
      Keyboard: { dismiss() {} },
      AccessibilityInfo: {
        announceForAccessibility() {},
        sendAccessibilityEvent: overrides.sendAccessibilityEvent,
      },
      Alert: { alert: overrides.alert ?? (() => {}) },
      FlatList: ({
        ListHeaderComponent,
        ListFooterComponent,
        data,
        renderItem,
      }: {
        ListHeaderComponent: ReactNode;
        ListFooterComponent: ReactNode;
        data: unknown[];
        renderItem: (row: { item: unknown }) => ReactNode;
      }) =>
        createElement(
          "list",
          {
            count: data.length,
            tile: (index: number) => renderItem({ item: data[index] }),
          },
          ListHeaderComponent,
          ListFooterComponent,
        ),
    },
    "react-native-safe-area-context": {
      SafeAreaProvider: "Provider",
      SafeAreaView: "SafeArea",
    },
    "./Cart.tsx": {
      useCart: () => ({ cart: lines, ready: true, update() {} }),
      CartSheet: "Cart",
    },
    "./cart": cart,
    "./basket": basket,
    "./location": require("../location.ts"),
    "./MapPicker": { MapPicker: "map-picker" },
    "./map-geo": require("../map-geo.ts"),
    "./map-page": require("../map-page.ts"),
    "./amazon-press": require("../amazon-press.ts"),
    "./bridge": require("../bridge.ts"),
    "@react-native-async-storage/async-storage": { setItem: async () => {} },
    "expo-crypto": { randomUUID: () => "job" },
    "react-native-webview": { WebView: "web" },
    "./capture": require("../capture.ts"),
    "./place-watch": placeWatch,
    "./shopping": shopping,
    "./quotes": require("../quotes.ts"),
    "./same-product": require("../same-product.ts"),
    "./products": {
      useFavorites: () => ({}),
      useRecentSearches: () => ({ recent: [], remember() {} }),
      useRecentItems: () => ({ items: [], remember() {} }),
      groceries: [],
      price: String,
    },
    "./ui": {
      palette: {},
      scheme: "light",
      design: { target: 44, ios: overrides.ios },
      Button: realButton ?? "button",
      Bar: "bar",
      Icon: "icon",
      Material: "material",
      Sheet: "sheet",
      Skeleton: "skeleton",
      StoreMark: "store",
      useQuoteTime: () => new Date(),
      useReducedMotion: () => true,
    },
    "./Assistant": { Assistant: "assistant" },
    "./back": { useBack() {} },
    "./confirm-area": require("../confirm-area.ts"),
    "./ConfirmArea": { ConfirmArea: "confirm-area" },
    "./Home": { Home: "home" },
    "./prices": { pricesEndpoint: () => undefined },
    "./useAssistant": {
      useAssistant: () => undefined,
      useExplanation: () => ({}),
      useProducts: (items: ReviewItem[]) => ({
        products: items.map((item) => ({
          key: item.id,
          packs: require("../search.ts").groupByPack([item], []),
        })),
      }),
    },
    "./Stores": {
      useConnected: () => ({ connected: stores, states: {}, record: () => {} }),
      HiddenPages: "jobs",
      Results: "results",
      instamartBusy: () => false,
    },
    "./SwitchPin": { PinConfirmation: "approval" },
    // No lookup, so no screen test can reach a map service.
    "./store-point": {
      pointStores: [],
      storePoint: async () => {},
      ownPosition: require("../store-point.ts").ownPosition,
    },
    "./location-trace": require("../location-trace.ts"),
    // Nothing of an earlier set-up is saved. test/setup-restart.test.mjs has the real one.
    "./saved-setup": {
      useSavedSetup: () => ({ cut: [], setCut() {}, gone: () => false }),
    },
    "./search": require("../search.ts"),
    "./pin-state": require("../pin-state.ts"),
    "./grid": require("../grid.ts"),
    "./tokens": require("../tokens.ts"),
    "./ProductImage": { ProductImage: "image" },
    "./ProductGrid": {
      gridColumns: () => ({ columns: 2, tile: 160 }),
      FilterBar: "filters",
      BrandSheet: "brands",
      Suggestions: "suggestions",
      AddSheet: "add-sheet",
      GridSkeleton: "grid-skeleton",
      ProductTile: "tile",
    },
    ...overrides,
  };
  runInNewContext(code, {
    __DEV__: dev,
    AbortController,
    Date,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (run: () => void) => setTimeout(run),
    URL,
    console,
    module,
    exports: module.exports,
    require: (id: string) =>
      id.startsWith("react/") || id === "react"
        ? require(id)
        : id === "./WebView"
          ? loadScreen("WebView", overrides)
          : (deps[id] ?? {}),
  });
  return module.exports;
}

function renderScreen(
  name: ScreenName,
  props: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
  component?: string,
  dev = false,
  web?: object,
) {
  const module = { exports: loadScreen(name, overrides, dev) };
  const Component =
    component === "useCart"
      ? () => {
          const useCart = module.exports
            .useCart as unknown as typeof import("../Cart.tsx").useCart;
          return createElement("cart-state", useCart());
        }
      : component === "useConnected"
        ? () => {
            const useConnected = module.exports
              .useConnected as unknown as typeof import("../Stores.tsx").useConnected;
            return createElement(
              "store-state",
              useConnected(true, props.area as Area | undefined),
            );
          }
        : module.exports[
            component ??
              (name === "App"
                ? "default"
                : name === "Stores"
                  ? "StorePage"
                  : "CartSheet")
          ];
  assert.ok(Component);
  props = { unconfirmed: [], heard: [], hear: () => {}, ...props };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Component, props), {
      createNodeMock: (node) =>
        node.type === "web" || name === "ConfirmArea"
          ? (web ?? null)
          : node.type === "TextInput"
            ? (overrides.textInput ?? null)
            : null,
    });
  });
  const find = (type: string) =>
    renderer.root.find((node) => String(node.type) === type);
  const press = (accessibilityLabel: string) =>
    act(() => {
      renderer.root.findByProps({ accessibilityLabel }).props.onPress();
    });
  return { renderer, find, press };
}

test("location migrates to device-only storage before plaintext removal and can be forgotten", async () => {
  const saved = { pin: "400001", locality: "Sample Area", unit: "Display" };
  let legacy: string | null = JSON.stringify(saved);
  let secure: string | null = null;
  const { renderer, find } = renderScreen(
    "Cart",
    {},
    {
      "@react-native-async-storage/async-storage": {
        getAllKeys: async () => [cart.PIN_KEY],
        getItem: async (key: string) => (key === cart.PIN_KEY ? legacy : null),
        setItem: async () => {},
        removeItem: async () => {
          assert.ok(secure);
          legacy = null;
        },
      },
      "expo-secure-store": {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7,
        getItemAsync: async () => secure,
        setItemAsync: async (
          key: string,
          value: string,
          options: { keychainAccessible: number },
        ) => {
          assert.equal(key, cart.PIN_KEY);
          assert.equal(options.keychainAccessible, 7);
          secure = value;
        },
        deleteItemAsync: async () => {
          secure = null;
        },
      },
    },
    "useCart",
  );
  await act(async () => {});
  assert.equal(legacy, null);
  assert.equal(secure, JSON.stringify(saved));
  assert.deepEqual(find("cart-state").props.savedArea, saved);
  await act(async () => {
    assert.ok(await find("cart-state").props.savePin(undefined));
  });
  assert.equal(secure, null);
  assert.equal(find("cart-state").props.savedArea, undefined);
  act(() => renderer.unmount());
});

/** One app start on a phone: the address it ends with, and what it did to the Keychain. */
async function launch(
  disk: Map<string, string>,
  keychain: Map<string, string>,
  broken?: "keys" | "delete" | "delete address" | "delete and save",
  save?: object,
) {
  const calls: string[] = [];
  const { renderer, find } = renderScreen(
    "Cart",
    {},
    {
      "@react-native-async-storage/async-storage": {
        getAllKeys: async () => {
          if (broken === "keys") throw new Error("unreadable");
          return [...disk.keys()];
        },
        getItem: async (key: string) => disk.get(key) ?? null,
        setItem: async (key: string, value: string) => {
          disk.set(key, value);
        },
        removeItem: async (key: string) => {
          disk.delete(key);
        },
      },
      "expo-secure-store": {
        getItemAsync: async (key: string) => {
          calls.push(`read ${key}`);
          return keychain.get(key) ?? null;
        },
        setItemAsync: async (key: string, value: string) => {
          if (broken === "delete and save") throw new Error("locked");
          keychain.set(key, value);
        },
        deleteItemAsync: async (key: string) => {
          calls.push(`delete ${key}`);
          if (
            broken === "delete" ||
            broken === "delete and save" ||
            (broken === "delete address" && key === cart.PIN_KEY)
          )
            throw new Error("locked");
          keychain.delete(key);
        },
      },
    },
    "useCart",
  );
  await act(async () => {});
  const area = find("cart-state").props.savedArea;
  if (save)
    await act(async () => {
      await find("cart-state").props.savePin(save);
    });
  act(() => renderer.unmount());
  return { area, calls };
}

const oldArea = { pin: "400001", locality: "Sample Area", unit: "Flat 0" };
const oldKeychain = () =>
  new Map([
    [cart.PIN_KEY, JSON.stringify(oldArea)],
    ["thriftto.ingestToken", "made-up-token"],
  ]);

test("a new install deletes the old Keychain address before it can be read", async () => {
  const disk = new Map<string, string>();
  const keychain = oldKeychain();
  const first = await launch(disk, keychain);
  assert.equal(first.area, undefined);
  assert.equal(keychain.size, 0);
  assert.deepEqual(first.calls, [
    `delete ${cart.PIN_KEY}`,
    "delete thriftto.ingestToken",
    `read ${cart.PIN_KEY}`,
  ]);
  // The address saved after that stays, even if no other key was written.
  keychain.set(cart.PIN_KEY, JSON.stringify(oldArea));
  const second = await launch(disk, keychain);
  assert.deepEqual(second.area, oldArea);
  assert.deepEqual(second.calls, [`read ${cart.PIN_KEY}`]);
});

test("an update from a build without the install mark keeps the address", async () => {
  for (const key of [
    "thriftto.cart",
    "thriftto.confirmedPin",
    "thriftto.storeAccess",
    "thriftto.verifiedStores",
    "thriftto.connectedStores",
    "thriftto.keptObservations",
    "thriftto.recentSearches",
    "thriftto.recentItems",
    "thriftto.assistId",
    "swiftto:saved",
  ]) {
    const disk = new Map([[key, "[]"]]);
    const keychain = oldKeychain();
    const { area } = await launch(disk, keychain);
    assert.deepEqual(area, oldArea, key);
    assert.equal(keychain.size, 2, key);
    assert.ok(disk.has("thriftto.installed"), key);
  }
});

test("unreadable storage is not a new install", async () => {
  const disk = new Map<string, string>();
  const keychain = oldKeychain();
  const { area, calls } = await launch(disk, keychain, "keys");
  assert.equal(area, undefined);
  assert.deepEqual(calls, []);
  assert.equal(keychain.size, 2);
  assert.equal(disk.size, 0);
});

test("a delete that fails hides the old address and is tried again", async () => {
  const disk = new Map<string, string>();
  const keychain = oldKeychain();
  const failed = await launch(disk, keychain, "delete");
  assert.equal(failed.area, undefined);
  assert.ok(!failed.calls.includes(`read ${cart.PIN_KEY}`));
  assert.ok(!disk.has("thriftto.installed"));
  // The app goes on writing its own keys, which must not pass for an update.
  disk.set("thriftto.storeAccess", "{}");
  const next = await launch(disk, keychain);
  assert.equal(next.area, undefined);
  assert.equal(keychain.size, 0);
  assert.ok(disk.has("thriftto.installed"));
});

test("only the address's delete failing still hides it and keeps it due", async () => {
  const disk = new Map<string, string>();
  const keychain = oldKeychain();
  const failed = await launch(disk, keychain, "delete address");
  assert.equal(failed.area, undefined);
  assert.ok(!disk.has("thriftto.installed"));
  const next = await launch(disk, keychain);
  assert.equal(next.area, undefined);
  assert.equal(keychain.size, 0);
});

test("an address saved after a failed delete survives the next start", async () => {
  const newArea = { pin: "400002", locality: "Test City", unit: "Flat 1" };
  const disk = new Map<string, string>();
  const keychain = oldKeychain();
  await launch(disk, keychain, "delete address", newArea);
  assert.ok(!keychain.has("thriftto.ingestToken"));
  const next = await launch(disk, keychain);
  assert.deepEqual(next.area, newArea);
  assert.ok(disk.has("thriftto.installed"));
  assert.ok(!disk.has("thriftto.eraseEarlierInstall"));
});

test("a save that fails leaves the old address still to be deleted", async () => {
  const disk = new Map<string, string>();
  const keychain = oldKeychain();
  await launch(disk, keychain, "delete and save", { pin: "400002" });
  const next = await launch(disk, keychain);
  assert.equal(next.area, undefined);
  assert.equal(keychain.size, 0);
});

const homeScope = "0f0e0d0c-0000-4000-8000-000000000001";
const home = { pin: "110001", scope: homeScope, locality: "Sample Area" };
const elsewhere = { pin: "400001", locality: "Test Nagar" };
const storeList = JSON.stringify({
  blinkit: "connected",
  zepto: "connected",
  scope: homeScope,
  unshown: ["zepto"],
  placeRule: 3,
});
const lockedLines = lines.map((line, i) =>
  i ? line : { ...line, uncertain: true as const },
);

/** The whole app on a phone whose saved data can be unreadable. `fail` counts the reads that go wrong. */
async function startApp(
  fail: { cart?: number; area?: number; list?: number; save?: number } = {},
  saved: {
    cart?: string;
    copy?: string;
    area?: string;
    oldArea?: string;
    list?: string;
  } = {
    cart: JSON.stringify(lockedLines),
    area: JSON.stringify(home),
    list: storeList,
  },
) {
  const disk = new Map([["thriftto.installed", "1"]]);
  if (saved.cart) disk.set(cart.CART_KEY, saved.cart);
  if (saved.copy) disk.set("thriftto.cartUnreadable", saved.copy);
  if (saved.list) disk.set("thriftto.storeAccess", saved.list);
  if (saved.oldArea) disk.set(cart.PIN_KEY, saved.oldArea);
  const keychain = new Map<string, string>();
  if (saved.area) keychain.set(cart.PIN_KEY, saved.area);
  const before = new Map([...disk, ...keychain]);
  const broken = (what: keyof typeof fail) => {
    if (!fail[what]) return;
    fail[what]--;
    throw new Error("unreadable");
  };
  const alerts: {
    title: string;
    buttons: { text: string; onPress?: () => void }[];
  }[] = [];
  const phone = {
    alert: (
      title: string,
      _: string,
      buttons: (typeof alerts)[0]["buttons"] = [],
    ) => alerts.push({ title, buttons }),
    "@react-native-async-storage/async-storage": {
      getAllKeys: async () => [...disk.keys()],
      getItem: async (key: string) => {
        if (key === cart.CART_KEY) broken("cart");
        return disk.get(key) ?? null;
      },
      multiGet: async (keys: string[]) => {
        broken("list");
        return keys.map((key) => [key, disk.get(key) ?? null]);
      },
      setItem: async (key: string, value: string) => {
        // What is written anew can be read again.
        if (key === cart.CART_KEY) fail.cart = 0;
        disk.set(key, value);
      },
      removeItem: async (key: string) => {
        disk.delete(key);
      },
    },
    "expo-secure-store": {
      getItemAsync: async (key: string) => {
        broken("area");
        return keychain.get(key) ?? null;
      },
      setItemAsync: async (key: string, value: string) => {
        broken("save");
        keychain.set(key, value);
      },
      deleteItemAsync: async (key: string) => {
        keychain.delete(key);
      },
    },
  };
  let state!: ReturnType<typeof import("../Cart.tsx").useCart>;
  let access!: ReturnType<typeof import("../Stores.tsx").useConnected>;
  const { useCart } = loadScreen(
    "Cart",
    phone,
    false,
  ) as unknown as typeof import("../Cart.tsx");
  const { useConnected } = loadScreen(
    "Stores",
    phone,
    false,
  ) as unknown as typeof import("../Stores.tsx");
  const app = renderScreen(
    "App",
    {},
    {
      ...phone,
      "./Cart.tsx": {
        useCart: () => {
          state = useCart();
          return state;
        },
        CartSheet: "Cart",
      },
      "./Stores": {
        useConnected: (...args: Parameters<typeof useConnected>) => {
          access = useConnected(...args);
          return access;
        },
        HiddenPages: "jobs",
        ConnectStores: "stores",
        StorePage: "page",
        Results: "results",
      },
    },
  );
  const settle = () => act(async () => {});
  await settle();
  const openPicker = () =>
    act(() => {
      app.renderer.root
        .find(
          (node) =>
            /^(Set delivery PIN|Delivery PIN)/.test(
              node.props.accessibilityLabel,
            ) && String(node.type) === "button",
        )
        .props.onPress();
    });
  return {
    disk,
    keychain,
    alerts,
    cart: () => state,
    access: () => access,
    /** What is on the phone, less what was there at the start. */
    changed: () =>
      [...new Map([...disk, ...keychain])].filter(
        ([key, value]) => before.get(key) !== value,
      ).length +
      [...before.keys()].filter((key) => !disk.has(key) && !keychain.has(key))
        .length,
    list: () => JSON.parse(disk.get("thriftto.storeAccess") ?? "null"),
    unread: () =>
      app.renderer.root.findAll(
        (node) =>
          String(node.type) === "Text" &&
          /^Couldn’t read what’s saved/.test(String(node.props.children)),
      ).length > 0,
    broken: () =>
      app.renderer.root.findAll(
        (node) =>
          String(node.type) === "Text" &&
          /^Some items in your saved cart/.test(String(node.props.children)),
      ).length > 0,
    retry: async () => {
      app.press("Try again to read saved data");
      await settle();
    },
    canStartNew: () =>
      app.renderer.root.findAllByProps({
        accessibilityLabel: "Start a new cart",
      }).length > 0,
    startNew: () => app.press("Start a new cart"),
    answer: async (text: string) => {
      await act(async () => {
        const button = alerts.at(-1)?.buttons.find((b) => b.text === text);
        assert.ok(button);
        button.onPress?.();
      });
      await settle();
    },
    choose: async (area: object) => {
      openPicker();
      act(() => app.find("map-picker").props.select(area));
      await settle();
    },
    forget: async () => {
      openPicker();
      act(() => app.find("map-picker").props.manual());
      app.press("Forget saved location");
      await act(async () => {
        alerts
          .at(-1)
          ?.buttons.find(({ text }) => text === "Forget")
          ?.onPress?.();
      });
      await settle();
    },
    end: () => act(() => app.renderer.unmount()),
  };
}

/** The stores that were in doubt before the start, too. The others that don't count were only not read yet since. */
const doubtful = (list: {
  unshown?: readonly string[];
  waking?: readonly string[];
  inDoubt?: readonly string[];
}) =>
  (list.unshown ?? []).filter(
    (store) => !list.waking?.includes(store) || list.inDoubt?.includes(store),
  );

test("saved data: a list from before the place rule that can't be read is neither written nor doubted yet", async () => {
  const { placeRule: _, ...old } = JSON.parse(storeList);
  const list = JSON.stringify({
    ...old,
    "flipkart-minutes": "connected",
    unshown: ["blinkit"],
  });
  const saved = { area: JSON.stringify(home), list };
  const app = await startApp({ list: 4 }, saved);
  await app.retry();
  assert.equal(app.unread(), true);
  assert.equal(app.disk.get("thriftto.storeAccess"), list);
  assert.deepEqual(doubtful(app.access()), []);
  await app.retry();
  assert.equal(app.unread(), false);
  // Read at last: what was unconfirmed stays so, and the two are doubted now.
  const doubted = ["blinkit", "zepto", "flipkart-minutes"];
  assert.deepEqual(doubtful(app.access()), doubted);
  assert.deepEqual([...app.access().connected], doubted);
  assert.equal(app.list().placeRule, 3);
  act(() => app.access().connect("zepto"));
  const later = JSON.stringify(app.list());
  app.end();
  // Only once, also when the next start needs a second read.
  const next = await startApp({ list: 1 }, { ...saved, list: later });
  assert.deepEqual([...next.access().waking], doubted);
  assert.deepEqual(doubtful(next.access()), ["blinkit", "flipkart-minutes"]);
  next.end();
});

const allThree = {
  blinkit: "connected",
  zepto: "connected",
  "flipkart-minutes": "connected",
  scope: homeScope,
  unshown: [],
  placeRule: 3,
};

test("saved data: a list that was read but is cut off stays on the phone until a store or area is set, and works after that", async () => {
  const area = JSON.stringify(home);
  const restart = async (from: Awaited<ReturnType<typeof startApp>>) => {
    from.end();
    // The harness's "job" is no scope id, and a restart would drop it.
    const real = (saved = "") =>
      saved.replaceAll('"job"', '"0f0e0d0c-0000-4000-8000-000000000002"');
    return startApp(
      {},
      {
        area: real(from.keychain.get(cart.PIN_KEY)),
        list: real(from.disk.get("thriftto.storeAccess")),
      },
    );
  };
  for (const list of [
    "{",
    JSON.stringify(allThree).slice(0, -9),
    "null",
    "[]",
  ]) {
    const app = await startApp({}, { area, list });
    assert.equal(app.disk.get("thriftto.storeAccess"), list);
    assert.equal(app.access().connected.length, 0);
    await act(async () => app.access().connect("zepto"));
    const next = await restart(app);
    assert.deepEqual([...next.access().connected], ["zepto"], list);
    assert.deepEqual(doubtful(next.access()), [], list);
    next.end();
  }
  // A new area is the other way out.
  const app = await startApp({}, { area, list: "{" });
  await app.choose(elsewhere);
  assert.equal(app.list().placeRule, 3);
  const next = await restart(app);
  assert.equal(next.unread(), false);
  await act(async () => next.access().connect("zepto"));
  const last = await restart(next);
  assert.deepEqual([...last.access().connected], ["zepto"]);
  last.end();
});

const five = { ...allThree, bigbasket: "connected", jiomart: "connected" };

test("saved data: only the place rule with a list of unconfirmed stores confirms a store that its area's name was once enough for", async () => {
  const byHand = ["blinkit", "zepto", "flipkart-minutes"];
  const four = ["blinkit", "zepto", "bigbasket", "flipkart-minutes"];
  // With the list broken or gone, no store's warning is known: all of them are unconfirmed.
  const all = ["blinkit", "zepto", "bigbasket", "flipkart-minutes", "jiomart"];
  for (const [damage, doubted] of [
    [{}, []],
    // An older version took the PIN for proof where the user is asked now.
    [{ placeRule: 2 }, byHand],
    [{ placeRule: 2, unshown: ["jiomart"] }, [...byHand, "jiomart"]],
    [{ placeRule: 1 }, four],
    [{ placeRule: 1, unshown: ["jiomart"] }, [...four, "jiomart"]],
    [{ placeRule: "invalid" }, four],
    [{ placeRule: 4 }, four],
    // The old form, which never had to have a list.
    [{ placeRule: undefined }, four],
    [{ placeRule: undefined, unshown: undefined }, four],
    [{ unshown: "zepto" }, all],
    [{ unshown: undefined }, all],
    [{ placeRule: 1, unshown: "zepto" }, all],
    [{ placeRule: 1, unshown: undefined }, all],
    [{ placeRule: undefined, unshown: "zepto" }, all],
  ] as const) {
    const list = JSON.stringify({ ...five, ...damage });
    const app = await startApp({}, { area: JSON.stringify(home), list });
    assert.deepEqual(doubtful(app.access()), doubted, list);
    assert.deepEqual(app.list().unshown, doubted, list);
    assert.deepEqual([...app.access().connected], all, "no store is lost");
    assert.equal(app.list().placeRule, 3);
    app.end();
  }
});

test("saved data: a store is doubted for the place rule once, until its own place is confirmed again", async () => {
  const area = JSON.stringify(home);
  const blinkit = { blinkit: "connected", scope: homeScope };
  for (const [saved, doubted] of [
    [blinkit, ["blinkit"]],
    [{ ...blinkit, unshown: [], placeRule: 1 }, ["blinkit"]],
    [
      { ...five, placeRule: 1 },
      ["blinkit", "zepto", "bigbasket", "flipkart-minutes"],
    ],
    [{ ...five, placeRule: 2 }, ["blinkit", "zepto", "flipkart-minutes"]],
  ] as const) {
    const left: string[] = [...doubted];
    let list = JSON.stringify(saved);
    // A restart alone confirms nothing, and one store's place nothing of the other.
    for (const next of [undefined, ...doubted, undefined]) {
      const app = await startApp({}, { area, list });
      assert.deepEqual(doubtful(app.access()), left, list);
      assert.ok(app.access().connected.includes("blinkit"));
      if (next) {
        act(() => app.access().connect(next));
        left.shift();
      }
      list = JSON.stringify(app.list());
      app.end();
    }
    assert.deepEqual(left, []);
  }
});

for (const what of ["cart", "area", "list"] as const) {
  test(`saved data: one failed read of the ${what} changes nothing`, async () => {
    const app = await startApp({ [what]: 1 });
    assert.equal(app.list().blinkit, "connected");
    assert.equal(app.changed(), 0);
    assert.deepEqual([...app.access().connected], ["blinkit", "zepto"]);
    assert.deepEqual(doubtful(app.access()), ["zepto"]);
    assert.deepEqual([...app.access().waking], ["blinkit", "zepto"]);
    assert.equal(app.cart().cart[0]?.uncertain, true);
    assert.equal(app.cart().savedArea?.locality, home.locality);
    assert.equal(app.unread(), false);
    app.end();
  });

  test(`saved data: an unreadable ${what} is left alone, said, and read again on request`, async () => {
    const app = await startApp({ [what]: 4 });
    assert.equal(app.changed(), 0);
    assert.equal(app.access().connected.length, 0);
    assert.equal(app.unread(), true);
    await app.retry();
    assert.equal(app.unread(), true);
    assert.equal(app.changed(), 0);
    await app.retry();
    assert.equal(app.unread(), false);
    assert.equal(app.changed(), 0);
    assert.deepEqual([...app.access().connected], ["blinkit", "zepto"]);
    assert.equal(app.cart().cart.length, lines.length);
    assert.equal(app.cart().savedArea?.locality, home.locality);
    app.end();
  });
}

test("saved data: an add before the cart is read is not saved over it, and joins it afterwards", async () => {
  const app = await startApp({ cart: 2 });
  const added = {
    ...offer,
    productId: "789",
    productUrl: "https://blinkit.com/prn/milk/prid/789",
  };
  await act(async () => {
    assert.equal(
      await app.cart().update((current) => cart.addToCart(current, added)),
      false,
    );
  });
  assert.equal(app.changed(), 0);
  await app.retry();
  const kept = JSON.parse(app.disk.get(cart.CART_KEY) ?? "");
  assert.deepEqual(
    kept.map((line: { productId: string }) => line.productId),
    ["123", "456", "789"],
  );
  assert.equal(kept[0].uncertain, true);
  app.end();
});

test("saved data: broken cart data is kept under a second key before an add", async () => {
  const good = JSON.stringify(lines[1]);
  for (const [raw, whole] of [
    ["{not json", 0],
    ['{"lines":1}', 0],
    [`[{"key":"?","uncertain":true},${good}]`, 1],
  ] as const) {
    const app = await startApp({}, { cart: raw, area: JSON.stringify(home) });
    assert.equal(app.disk.get(cart.CART_KEY), raw);
    assert.equal(app.cart().cart.length, whole);
    await act(async () => {
      await app.cart().update((current) => cart.addToCart(current, offer));
    });
    assert.equal(
      JSON.parse(app.disk.get(cart.CART_KEY) ?? "").length,
      whole + 1,
    );
    assert.equal(app.disk.get("thriftto.cartUnreadable"), raw);
    assert.equal(app.broken(), true);
    // The same cart again adds nothing, another one goes beside it.
    for (const [next, kept] of [
      [raw, raw],
      ["[broken again", `${raw}\n[broken again`],
    ] as const) {
      const later = await startApp({}, { cart: next, copy: raw });
      assert.equal(later.disk.get("thriftto.cartUnreadable"), kept);
      later.end();
    }
    // Emptying the cart takes the copy and the message with it.
    await act(async () => {
      assert.equal(await app.cart().update(() => []), true);
    });
    assert.equal(app.disk.get("thriftto.cartUnreadable"), undefined);
    assert.equal(app.broken(), false);
    app.end();
  }
  // An add that is turned down on an empty cart empties nothing.
  const app = await startApp({}, { cart: "{not json" });
  await act(async () => {
    await app.cart().update((current) => [...current]);
  });
  assert.equal(app.disk.get("thriftto.cartUnreadable"), "{not json");
  app.end();
});

test("saved data: a new area waits for the cart, and replaces an address that can't be read", async () => {
  const waiting = await startApp({ cart: 2 });
  await waiting.choose(elsewhere);
  assert.equal(waiting.alerts.at(-1)?.title, "Couldn’t save location");
  assert.equal(waiting.changed(), 0);
  waiting.end();

  const saved = { area: JSON.stringify(home), list: storeList };
  const locked = await startApp({ area: 2, save: 1 }, saved);
  await locked.choose(elsewhere);
  assert.equal(locked.alerts.at(-1)?.title, "Couldn’t save location");
  assert.equal(locked.changed(), 0);
  assert.equal(locked.unread(), true);
  await locked.choose(elsewhere);
  assert.equal(
    JSON.parse(locked.keychain.get(cart.PIN_KEY) ?? "").pin,
    elsewhere.pin,
  );
  assert.equal(locked.unread(), false);
  assert.equal(locked.cart().savedArea?.locality, elsewhere.locality);
  assert.equal(locked.list().scope, "job");
  assert.equal(locked.list().blinkit, "address");
  assert.equal(locked.access().connected.length, 0);
  locked.end();

  // A store set up for the old area meanwhile isn't confirmed for the new one, also after a restart.
  const moved = await startApp({ area: 2 }, saved);
  await act(async () => moved.access().connect("jiomart"));
  assert.equal(moved.changed(), 0);
  await moved.choose(elsewhere);
  assert.equal(moved.access().connected.length, 0);
  assert.equal(moved.list().jiomart, "address");
  moved.end();
  const restarted = await startApp(
    {},
    {
      area: moved.keychain.get(cart.PIN_KEY) ?? "",
      list: moved.disk.get("thriftto.storeAccess") ?? "",
    },
  );
  assert.equal(restarted.access().connected.length, 0);
  assert.equal(restarted.cart().savedArea?.pin, elsewhere.pin);
  restarted.end();
});

test("saved data: a new area keeps the stores of a list or address that couldn't be read", async () => {
  for (const what of ["list", "area"] as const) {
    const app = await startApp(
      { [what]: 2 },
      { area: JSON.stringify(home), list: storeList },
    );
    await app.choose(elsewhere);
    assert.equal(app.list().blinkit, "address", what);
    assert.equal(app.list().zepto, "address", what);
    assert.notEqual(app.list().scope, homeScope);
    assert.equal(app.access().connected.length, 0);
    assert.equal(app.unread(), false);
    app.end();
  }
  // Still unreadable: nothing is written over it until it is read.
  const app = await startApp(
    { list: 4 },
    { area: JSON.stringify(home), list: storeList },
  );
  await app.choose(elsewhere);
  assert.equal(app.unread(), true);
  assert.equal(app.disk.get("thriftto.storeAccess"), storeList);
  await app.retry();
  assert.equal(app.list().blinkit, "address");
  app.end();
});

test("saved data: Try again tapped twice on a broken cart opens it once", async () => {
  const app = await startApp(
    { cart: 2 },
    { cart: "[broken", area: JSON.stringify(home) },
  );
  await act(async () => {
    await Promise.all([app.cart().readSaved(), app.cart().readSaved()]);
  });
  assert.equal(app.unread(), false);
  assert.equal(app.broken(), true);
  assert.equal(app.disk.get("thriftto.cartUnreadable"), "[broken");
  app.end();
});

test("saved data: a broken address of the old format goes once a new one is saved", async () => {
  const app = await startApp({}, { oldArea: '{"pin":"11"}' });
  assert.equal(app.unread(), true);
  assert.ok(app.disk.has(cart.PIN_KEY));
  await app.choose(elsewhere);
  assert.ok(!app.disk.has(cart.PIN_KEY));
  assert.equal(
    JSON.parse(app.keychain.get(cart.PIN_KEY) ?? "").pin,
    elsewhere.pin,
  );
  app.end();
});

test("saved data: a new cart is offered after a failed retry, asked for, and leaves the stores alone", async () => {
  const saved = {
    cart: JSON.stringify(lockedLines),
    copy: "[broken",
    area: JSON.stringify(home),
    list: storeList,
  };
  const app = await startApp({ cart: Number.POSITIVE_INFINITY }, saved);
  assert.equal(app.canStartNew(), false);
  await app.retry();
  app.startNew();
  assert.equal(app.alerts.at(-1)?.title, "Start a new cart?");
  assert.equal(app.changed(), 0);
  await app.answer("Cancel");
  assert.equal(app.changed(), 0);
  assert.equal(app.unread(), true);

  app.startNew();
  await app.answer("Start a new cart");
  assert.equal(app.unread(), false);
  assert.equal(app.canStartNew(), false);
  assert.equal(app.cart().cart.length, 0);
  assert.equal(app.disk.get("thriftto.cartUnreadable"), saved.copy);
  await act(async () => {
    assert.equal(
      await app.cart().update((current) => cart.addToCart(current, offer)),
      true,
    );
  });
  const kept = {
    cart: app.disk.get(cart.CART_KEY) ?? "",
    area: app.keychain.get(cart.PIN_KEY) ?? "",
    list: app.disk.get("thriftto.storeAccess") ?? "",
  };
  assert.equal(kept.area, saved.area);
  assert.equal(kept.list, saved.list);
  app.end();
  const restarted = await startApp({}, kept);
  assert.equal(restarted.cart().cart.length, 1);
  assert.deepEqual([...restarted.access().connected], ["blinkit", "zepto"]);
  restarted.end();

  // The old cart came back while the question was open: it stays.
  const late = await startApp({ cart: 4 }, saved);
  await late.retry();
  late.startNew();
  await late.retry();
  await late.answer("Start a new cart");
  assert.equal(late.cart().cart.length, lines.length);
  assert.equal(late.changed(), 0);
  late.end();
});

test("saved data: an address that is saved but broken is not taken for none", async () => {
  const app = await startApp({}, { area: '{"pin":"11"}', list: storeList });
  assert.equal(app.changed(), 0);
  assert.equal(app.unread(), true);
  app.end();
});

test("saved data: a first start with nothing saved works as before", async () => {
  const app = await startApp({}, {});
  assert.equal(app.unread(), false);
  assert.equal(app.access().firstRun, true);
  assert.deepEqual(app.list(), { unshown: [], placeRule: 3 });
  await app.choose(elsewhere);
  assert.equal(
    JSON.parse(app.keychain.get(cart.PIN_KEY) ?? "").pin,
    elsewhere.pin,
  );
  assert.equal(app.alerts.length, 0);
  app.end();
});

test("saved data: Disconnect and Forget still delete after a failed read", async () => {
  const later = await startApp({ area: 2 });
  await later.retry();
  await act(async () => later.access().disconnect("zepto"));
  assert.equal(later.list().zepto, undefined);
  assert.equal(later.list().blinkit, "connected");
  await later.forget();
  assert.equal(later.keychain.size, 0);
  assert.equal(later.list().blinkit, undefined);
  later.end();

  // Without the address on screen it can still be deleted.
  const now = await startApp({ area: 2 });
  await now.forget();
  assert.equal(now.keychain.size, 0);
  assert.equal(now.list().blinkit, undefined);
  assert.equal(now.unread(), false);
  now.end();

  // A store set up and disconnected before the list could be read stays off.
  const early = await startApp({ list: 2 });
  await act(async () => early.access().connect("zepto"));
  await act(async () => early.access().disconnect("zepto"));
  await act(async () => early.access().connect("jiomart"));
  assert.equal(early.changed(), 0);
  await early.retry();
  assert.equal(early.list().zepto, undefined);
  assert.equal(early.list().blinkit, "connected");
  assert.equal(early.list().jiomart, "connected");
  early.end();
});

test("map opens on first run, accepts a corrected PIN, and saves the settled point before sync", async () => {
  const savePin = test.mock.fn(async (_area: unknown) => true);
  const app = renderScreen(
    "App",
    {},
    {
      "./Cart.tsx": {
        useCart: () => ({ cart: [], ready: true, savePin, update() {} }),
      },
      "./Stores": {
        useConnected: () => ({
          connected: [],
          states: {},
          firstRun: true,
          reset() {},
        }),
        HiddenPages: "jobs",
        ConnectStores: "stores",
        StorePage: "page",
      },
    },
  );
  const map = renderScreen(
    "MapPicker",
    app.find("map-picker").props,
    {
      "./locationPermission": { permit: async () => false },
      "./map-geo": {
        ...require("../map-geo.ts"),
        geocode: async () => [
          {
            locality: "Sample Area, Sample City",
            pin: "400001",
            point: { latitude: 21, longitude: 80 },
          },
        ],
      },
    },
    "MapPicker",
  );
  const web = map.find("web");
  assert.equal(web.props.geolocationEnabled, false);
  assert.equal(
    web.props.onShouldStartLoadWithRequest({ url: "https://example.org/" }),
    false,
  );
  assert.equal(
    map.renderer.root.findByProps({ accessibilityLabel: "Confirm location" })
      .props.disabled,
    true,
  );
  await act(async () => {
    map.press("Use current location");
  });
  assert.ok(
    map.renderer.root.findByProps({
      children: "Location permission denied. Search or move the map instead.",
    }),
  );
  act(() =>
    web.props.onMessage({
      nativeEvent: {
        url: "about:blank",
        data: JSON.stringify({ lat: 20, lng: 80 }),
      },
    }),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 450));
  });
  const edit = (accessibilityLabel: string, text: string) =>
    act(() =>
      map.renderer.root
        .findByProps({ accessibilityLabel })
        .props.onChangeText(text),
    );
  edit("Delivery PIN", "560001");
  edit("Location label", "Home");
  map.press("Confirm location");
  assert.equal(savePin.mock.callCount(), 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(savePin.mock.calls[0]?.arguments[0])),
    {
      locality: "Sample Area, Sample City",
      pin: "560001",
      point: { latitude: 20, longitude: 80 },
      label: "Home",
      scope: "job",
    },
  );
  const jobs = app.renderer.root.findAll(
    (node) => String(node.type) === "page",
  );
  assert.ok(jobs.length);
  assert.equal(jobs[0]?.props.displayArea.point.latitude, 20);
  act(() => {
    map.renderer.unmount();
    app.renderer.unmount();
  });
});

test("in large text, Use current location lies in the scrolling part, not over the map and the search box", async () => {
  const phone = {
    fontScale: 1,
    "./locationPermission": { permit: async () => false },
  };
  const map = renderScreen(
    "MapPicker",
    { close() {}, select() {}, manual() {} },
    phone,
    "MapPicker",
  );
  const { type, props } = map.renderer.root;
  // The text size changes while the map is open.
  for (const [fontScale, floats] of [
    [1, true],
    [1.4, true],
    [1.41, false],
    [3.5, false],
    [1, true],
  ] as const) {
    phone.fontScale = fontScale;
    act(() => map.renderer.update(createElement(type, { ...props })));
    const [button, second] = map.renderer.root.findAll(
      (node) =>
        String(node.type) === "button" &&
        node.props.accessibilityLabel === "Use current location",
    );
    assert.ok(button);
    assert.equal(second, undefined);
    const style = Object.assign(
      {},
      ...[button.props.style].flat().filter(Boolean),
    );
    assert.equal(style.position === "absolute", floats, String(fontScale));
    let above = button.parent;
    while (above && String(above.type) !== "scroll") above = above.parent;
    assert.equal(!!above, !floats);
    // It still works there.
    await act(async () => map.press("Use current location"));
    assert.ok(
      map.renderer.root.findByProps({
        children: "Location permission denied. Search or move the map instead.",
      }),
    );
  }
  act(() => map.renderer.unmount());
});

/** The store list of a saved area, with the real map point lookup behind fake map services. */
function setupWithLookup(
  saved: object,
  found: () => object[],
  connected: string[] = [],
  overrides: object = {},
) {
  const asked: string[] = [];
  const storePoint = require("../store-point.ts");
  const device = {
    geocodeAsync: async (key: string) => {
      asked.push(key);
      return found();
    },
    reverseGeocodeAsync: async () => [
      { postalCode: "400001", isoCountryCode: "IN" },
    ],
  };
  const app = renderScreen(
    "App",
    {},
    {
      "expo-location": device,
      "./store-point": storePoint,
      "./Cart.tsx": {
        useCart: () => ({
          cart: [],
          ready: true,
          savedArea: saved,
          update() {},
          savePin() {},
        }),
      },
      "./Stores": {
        useConnected: () => ({
          connected,
          states: {},
          firstRun: true,
          record() {},
          connect() {},
          reset() {},
        }),
        HiddenPages: "jobs",
        ConnectStores: "chooser",
        StorePage: "page",
      },
      ...overrides,
    },
  );
  const settle = () => act(async () => {});
  const pages = () =>
    app.renderer.root.findAll((node) => String(node.type) === "page");
  return { ...app, asked, device, storePoint, settle, pages };
}

test("a setup starts one lookup of a typed area's point, before a store that needs it", async () => {
  const saved = { pin: "400001", locality: "Setup Area" };
  const app = setupWithLookup(saved, () => [{ latitude: 19, longitude: 73 }]);
  await app.settle();
  assert.equal(app.asked.length, 0);
  act(() => app.find("chooser").props.syncAll());
  const first = app.pages().map((node) => node.props.page.provider);
  assert.ok(first.length);
  assert.ok(!first.some((store) => app.storePoint.pointStores.includes(store)));
  await app.settle();
  assert.deepEqual(app.asked, ["Setup Area, 400001, India"]);
  for (const _store of app.storePoint.pointStores)
    await app.storePoint.storePoint(saved, app.device);
  assert.equal(app.asked.length, 1);
  act(() => app.renderer.unmount());
});

test("only the set-up that follows the user's own choice of a place may answer a location question", async () => {
  const point = { latitude: 19, longitude: 73 };
  const app = setupWithLookup(
    { pin: "400001", locality: "Mapped Area", point },
    () => assert.fail("the point is known"),
  );
  const placed = () => app.pages().map((node) => !!node.props.page.placed);
  await app.settle();
  act(() => app.find("chooser").props.syncAll());
  await app.settle();
  assert.ok(placed().length && !placed().includes(true));
  app.press("Delivery PIN 400001. Change PIN");
  act(() =>
    app
      .find("map-picker")
      .props.select({ pin: "400002", locality: "New Area", point }),
  );
  await app.settle();
  assert.ok(placed().length && !placed().includes(false));
  act(() => app.find("chooser").props.syncAll());
  await app.settle();
  assert.ok(placed().length && !placed().includes(true));
  act(() => app.renderer.unmount());
});

test("a setup of an area set on the map or by GPS looks nothing up", async () => {
  const app = setupWithLookup(
    {
      pin: "400001",
      locality: "Mapped Area",
      point: { latitude: 19, longitude: 73 },
    },
    () => assert.fail("the point is known"),
  );
  await app.settle();
  act(() => app.find("chooser").props.syncAll());
  await app.settle();
  assert.ok(app.pages().length);
  assert.equal(app.asked.length, 0);
  act(() => app.renderer.unmount());
});

test("after an empty lookup only a second try asks once more", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ features: [] }),
  );
  const app = setupWithLookup(
    { pin: "400001", locality: "Unfound Area" },
    () => [],
    ["instamart"],
    withInstamart,
  );
  await app.settle();
  act(() => app.find("chooser").props.syncAll());
  await app.settle();
  const failed: string[] = [];
  const counts: [string, number][] = [];
  while (app.pages().length) {
    const [page] = app.pages();
    assert.ok(page);
    const store: string = page.props.page.provider;
    const again = failed.includes(store);
    // Instamart is past its location page here, so it never asks for the point again.
    if (store === "instamart" && !again) act(() => page.props.accepted(false));
    await act(async () => {
      if (again || !app.storePoint.pointStores.includes(store))
        page.props.done();
      else {
        failed.push(store);
        page.props.unverified("retry", {
          status: "timed_out",
          url: page.props.page.uri,
        });
      }
    });
    if (!again && app.storePoint.pointStores.includes(store))
      counts.push([store, app.asked.length]);
  }
  assert.deepEqual(counts, [
    ["bigbasket", 2],
    ["jiomart", 2],
    ["instamart", 2],
  ]);
  act(() => app.renderer.unmount());
});

test("a store's own setup page asks once more after an empty lookup, never twice", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ features: [] }),
  );
  const app = setupWithLookup(
    { pin: "400001", locality: "Visited Area" },
    () => [],
  );
  await app.settle();
  act(() => app.find("chooser").props.syncAll());
  await app.settle();
  const open = async (provider: string, mode: string) => {
    await act(async () => {
      app.find("chooser").props.open({
        provider,
        uri: "https://example.org/",
        mode,
      });
    });
    await act(async () => app.find("page").props.close());
    return app.asked.length;
  };
  assert.equal(await open("blinkit", "address"), 1);
  assert.equal(await open("jiomart", "session"), 1);
  assert.equal(await open("jiomart", "address"), 2);
  assert.equal(await open("bigbasket", "address"), 2);
  act(() => app.renderer.unmount());
});

test("default location saves area, display fields and PIN before store sync", () => {
  const select = test.mock.fn();
  const { renderer, press } = renderScreen(
    "App",
    { select, reduced: true },
    { "./location": require("../location.ts") },
    "Locations",
  );
  press("Sync to stores");
  assert.equal(select.mock.callCount(), 0);
  const fill = (accessibilityLabel: string, value: string) =>
    act(() =>
      renderer.root
        .findByProps({ accessibilityLabel })
        .props.onChangeText(value),
    );
  fill("Area or locality", " Sample Area ");
  fill("Six-digit Indian PIN", "400001");
  fill("Label (optional, e.g. Home)", "Home");
  fill("House or flat (display only)", "Test");
  press("Sync to stores");
  assert.deepEqual(
    { ...select.mock.calls[0]?.arguments[0] },
    { locality: "Sample Area", pin: "400001", label: "Home", unit: "Test" },
  );
  act(() => renderer.unmount());
});

/** The address form on a made-up phone. Both look-ups end at `answer`. */
function addressForm(answer: () => unknown) {
  const select = test.mock.fn();
  const point = { latitude: 28, longitude: 77 };
  const { renderer, press } = renderScreen(
    "App",
    { select, reduced: true },
    {
      "./locationPermission": { permit: async () => true },
      "expo-location": {
        Accuracy: {},
        hasServicesEnabledAsync: async () => true,
        getCurrentPositionAsync: async () => ({ coords: point }),
        geocodeAsync: async () => [point],
        reverseGeocodeAsync: async () => answer(),
      },
    },
    "Locations",
  );
  const box = (accessibilityLabel: string) =>
    renderer.root.findByProps({ accessibilityLabel }).props;
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve));
    });
  return {
    settle,
    press,
    type: (label: string, text: string) =>
      act(() => box(label).onChangeText(text)),
    async lookUp(button: string) {
      press(button);
      await settle();
    },
    area: () => box("Area or locality").value,
    pin: () => box("Six-digit Indian PIN").value,
    says: (text: string) =>
      renderer.root.findAll(
        (node) => String(node.type) === "Text" && node.props.children === text,
      ).length > 0,
    saved() {
      press("Sync to stores");
      const { locality, pin } = select.mock.calls.at(-1)?.arguments[0] ?? {};
      return `${locality} / ${pin}`;
    },
    end: () => act(() => renderer.unmount()),
  };
}
const lookUps = ["Search area for PIN", "Use current location"];
const cityHint = "Add the city, for example: DLF Phase 5, Gurugram";
const inCity = (city: string | null) => [
  { isoCountryCode: "IN", postalCode: "122002", city },
];

test("both look-ups add the missing city to the typed area, in sight before it is saved", async () => {
  for (const button of lookUps) {
    const form = addressForm(() => inCity("Gurugram"));
    assert.ok(!form.says(cityHint), "nothing typed yet");
    form.type("Area or locality", "DLF Phase 5");
    assert.ok(form.says(cityHint));
    await form.lookUp(button);
    assert.equal(form.area(), "DLF Phase 5, Gurugram");
    assert.equal(form.pin(), "122002");
    assert.ok(
      form.says(
        "Suggested PIN: 122002, city: Gurugram. Check both before syncing.",
      ),
    );
    assert.ok(!form.says(cityHint));
    assert.equal(form.saved(), "DLF Phase 5, Gurugram / 122002");
    form.end();
  }
});

test("an area with its city stays as typed after a look-up, also under the city's other name", async () => {
  for (const button of lookUps)
    for (const [typed, city] of [
      ["DLF Phase 5, Gurugram", "Gurugram"],
      ["DLF Phase 5, Gurgaon", "Gurugram"],
      ["DLF Phase 5, gurugram", "Gurgaon"],
      ["Main Market, Smalltown", "Smalltown"],
    ] as const) {
      const form = addressForm(() => inCity(city));
      form.type("Area or locality", typed);
      await form.lookUp(button);
      assert.equal(form.area(), typed);
      assert.equal(form.pin(), "122002");
      assert.ok(!form.says(cityHint), typed);
      form.end();
    }
});

test("a look-up without a city, or one that fails, changes no text and blocks nothing", async () => {
  for (const button of lookUps)
    for (const answer of [
      () => inCity(null),
      () => [...inCity("Gurugram"), ...inCity("Delhi")],
      () => [],
      () => {
        throw Error();
      },
    ]) {
      const form = addressForm(answer);
      form.type("Area or locality", "DLF Phase 5");
      form.type("Six-digit Indian PIN", "122009");
      await form.lookUp(button);
      assert.equal(form.area(), "DLF Phase 5");
      assert.ok(form.says(cityHint));
      const pin = form.pin();
      assert.equal(
        pin,
        form.says("Suggested PIN: 122002. Check it before syncing.")
          ? "122002"
          : "122009",
      );
      assert.equal(form.saved(), `DLF Phase 5 / ${pin}`);
      form.end();
    }
});

test("a late look-up answer changes nothing the user typed meanwhile", async () => {
  for (const button of lookUps)
    for (const [label, text, area, pin] of [
      ["Area or locality", "Sector 43", "Sector 43", ""],
      ["Six-digit Indian PIN", "122009", "DLF Phase 5", "122009"],
    ] as const) {
      const late = Promise.withResolvers<unknown>();
      const form = addressForm(() => late.promise);
      form.type("Area or locality", "DLF Phase 5");
      await form.lookUp(button);
      assert.ok(!form.says(cityHint), "no hint while it looks");
      form.type(label, text);
      late.resolve(inCity("Gurugram"));
      await form.settle();
      assert.equal(form.area(), area);
      assert.equal(form.pin(), pin);
      form.end();
    }
});

test("for an area typed for elsewhere, the current location's PIN is named with its own city", async () => {
  for (const [typed, after] of [
    ["Andheri West", "Andheri West, Gurugram"],
    ["Andheri West, Mumbai", "Andheri West, Mumbai"],
  ] as const) {
    const form = addressForm(() => inCity("Gurugram"));
    form.type("Area or locality", typed);
    await form.lookUp("Use current location");
    assert.equal(form.area(), after);
    assert.equal(form.pin(), "122002");
    assert.ok(
      form.says(
        "Suggested PIN: 122002, city: Gurugram. Check both before syncing.",
      ),
    );
    form.end();
  }
});

test("a looked-up city does not outlive the PIN it came with", async () => {
  let at = ["560001", "Bengaluru"];
  const form = addressForm(() => [
    { isoCountryCode: "IN", postalCode: at[0], city: at[1] },
  ]);
  form.type("Area or locality", "DLF Phase 5");
  await form.lookUp("Use current location");
  form.type("Six-digit Indian PIN", "122009");
  assert.equal(form.saved(), "DLF Phase 5 / 122009");
  await form.lookUp("Use current location");
  at = ["122002", "Gurugram"];
  await form.lookUp("Use current location");
  assert.equal(form.saved(), "DLF Phase 5, Gurugram / 122002");
  form.end();
});

test("a typed second part gets no city behind it", async () => {
  const form = addressForm(() => inCity("New Delhi"));
  form.type("Area or locality", "Sector 5, Dwarka");
  await form.lookUp("Use current location");
  assert.equal(form.area(), "Sector 5, Dwarka");
  form.end();
});

test("a city typed by hand stays when the PIN is changed, also the one a look-up had added", async () => {
  const form = addressForm(() => inCity("Gurugram"));
  form.type("Area or locality", "DLF Phase 5");
  await form.lookUp("Use current location");
  form.type("Area or locality", "DLF Phase 5, ");
  form.type("Area or locality", "DLF Phase 5, Gurugram");
  form.type("Six-digit Indian PIN", "122009");
  assert.equal(form.saved(), "DLF Phase 5, Gurugram / 122009");
  form.end();
});

test("a city the user takes out again stays out", async () => {
  const form = addressForm(() => inCity("Gurugram"));
  form.type("Area or locality", "DLF Phase 5");
  await form.lookUp("Search area for PIN");
  form.type("Area or locality", "DLF Phase 5");
  assert.equal(form.saved(), "DLF Phase 5 / 122002");
  form.end();
});

test("a verified visible location starts one PIN-bound price check and never sends display fields", () => {
  const startSearch = test.mock.fn(
    (_options: Parameters<typeof import("../search.ts").startSearch>[0]) => ({
      cancel() {},
    }),
  );
  const injectJavaScript = test.mock.fn();
  const done = test.mock.fn();
  const page = {
    provider: "blinkit",
    uri: "https://blinkit.com/",
    mode: "address",
  };
  const { renderer, find } = renderScreen(
    "Stores",
    {
      page,
      done,
      pin: "400001",
      locality: "Sample Area",
      label: "PrivateLabel",
      unit: "PrivateUnit",
    },
    {
      "./search": { ...require("../search.ts"), startSearch },
      "./capture.bundle": require("../capture.bundle.ts"),
    },
    "StorePage",
    false,
    { injectJavaScript },
  );
  const web = find("web");
  act(() => web.props.onLoad({ nativeEvent: { url: page.uri } }));
  const script = injectJavaScript.mock.calls[0]?.arguments[0];
  assert.match(script, /Sample Area/);
  assert.doesNotMatch(script, /PrivateLabel|PrivateUnit/);
  const send = (url: string, token: string) =>
    act(() =>
      web.props.onMessage({
        nativeEvent: { url, data: `thriftto-location:${token}:synced` },
      }),
    );
  send("https://example.org/", "job");
  send(page.uri, "stale");
  assert.equal(startSearch.mock.callCount(), 0);
  send(page.uri, "job");
  send(page.uri, "job");
  assert.equal(startSearch.mock.callCount(), 1);
  assert.equal(done.mock.callCount(), 0);
  const options = startSearch.mock.calls[0]?.arguments[0];
  assert.ok(options);
  assert.equal(options.pin, "400001");
  assert.deepEqual([...options.connected], ["blinkit"]);
  act(() => options.done([{ ...offer, pin: "400001" }]));
  assert.equal(done.mock.callCount(), 1);
  act(() => renderer.unmount());
});

/** Another document answers the question that Android's "load started" sets off. */
function answerAsNewPage(
  code: string,
  url: string,
  props: () => Record<string, (event: object) => void>,
) {
  const question = /thriftto-document:(\w+):/.exec(code)?.[0];
  if (question)
    props().onMessage?.({
      nativeEvent: { url, data: `${question}new-${question}` },
    });
  return !!question;
}

test("Android location replies carry only the origin and still need the live page's one-time code", () => {
  const uri = "https://www.swiggy.com/instamart";
  const origin = "https://www.swiggy.com";
  function open(ios: boolean) {
    const startSearch = test.mock.fn((_options: unknown) => ({
      cancel() {},
      end() {},
    }));
    let jobs = 0;
    let token = "";
    const { renderer, find } = renderScreen(
      "Stores",
      {
        background: true,
        page: { provider: "instamart", uri, mode: "address" },
        unverified() {},
        pin: offer.pin,
        locality: "Sample Area",
      },
      {
        "./search": { ...require("../search.ts"), startSearch },
        "./capture.bundle": require("../capture.bundle.ts"),
        "./ui": { design: { ios }, palette: {} },
        "expo-crypto": { randomUUID: () => `job${++jobs}` },
      },
      "StorePage",
      false,
      {
        injectJavaScript(code: string) {
          token = /"token":"(\w+)"/.exec(code)?.[1] ?? token;
          answerAsNewPage(code, origin, () => props);
        },
      },
    );
    const { props } = find("web");
    return {
      token: () => token,
      load() {
        act(() => props.onLoadStart({ nativeEvent: { url: uri } }));
        act(() => props.onLoad({ nativeEvent: { url: uri } }));
      },
      leave: () => act(() => props.onLoadStart({ nativeEvent: { url: uri } })),
      reply: (url: string, token: string) =>
        act(() =>
          props.onMessage({
            nativeEvent: { url, data: `thriftto-location:${token}:synced` },
          }),
        ),
      checks: () => startSearch.mock.callCount(),
      close: () => act(() => renderer.unmount()),
    };
  }
  const android = open(false);
  android.load();
  for (const other of [
    "https://swiggy.com",
    "http://www.swiggy.com",
    "https://www.swiggy.com:8443",
    `${origin}/`,
    `${origin}/restaurants`,
    "https://blinkit.com",
    "null",
    "",
  ])
    android.reply(other, android.token());
  android.reply(origin, "another-job");
  assert.equal(android.checks(), 0);
  // The old page answers while the next one loads, then again once it is up.
  const old = android.token();
  android.leave();
  android.reply(origin, old);
  android.load();
  android.reply(origin, old);
  assert.equal(android.checks(), 0);
  assert.notEqual(android.token(), old);
  android.reply(origin, android.token());
  android.reply(origin, android.token());
  assert.equal(android.checks(), 1);
  android.close();

  const iphone = open(true);
  iphone.load();
  iphone.reply(origin, "job1");
  assert.equal(iphone.checks(), 0);
  iphone.reply(uri, "job1");
  assert.equal(iphone.checks(), 1);
  iphone.close();
});

/**
 * An Android tab as the emulator showed it: "load started" also for a page that changes its own address, and only
 * the origin on messages. What the page and the app tell each other waits until `flush`, so tests decide the order.
 */
function androidTab(
  kind: "location" | "search" | "cart",
  { ios = false, loaded = true, fullSender = false } = {},
) {
  const url = {
    location: "https://www.swiggy.com/instamart",
    search: "https://www.swiggy.com/instamart/search?query=milk",
    cart: "https://blinkit.com/prn/milk/prid/123",
  }[kind];
  const answer = kind === "location" ? "synced" : "answer";
  type Page = {
    location: { href: string; origin: string };
    /** What the app's own script in this document says and did. */
    reply?: (data: string) => void;
    scripts?: number;
    /** Every code the page could listen to, and every message it sent. */
    heard: unknown[];
    sent: string[];
    listeners: unknown[];
  };
  let page!: Page;
  let ids = 0;
  const toApp: (() => void)[] = [];
  const toPage: (() => void)[] = [];
  const report = test.mock.fn();
  const startSearch = test.mock.fn((_options: unknown) => ({
    cancel() {},
    end() {},
  }));
  const script =
    "globalThis.scripts=(globalThis.scripts??0)+1;globalThis.reply=data=>window.ReactNativeWebView.postMessage(data);";
  const { renderer, find } = renderScreen(
    "Stores",
    kind === "location"
      ? {
          background: true,
          page: { provider: "instamart", uri: url, mode: "address" },
          unverified: report,
          pin: offer.pin,
          locality: "Sample Area",
        }
      : {
          jobs: [
            kind === "search"
              ? { kind, id: "i", provider: "instamart", url }
              : {
                  kind,
                  id: "c",
                  provider: "blinkit",
                  url,
                  productId: "123",
                  quantity: 1,
                  priceInr: "30",
                },
          ],
          report,
        },
    {
      "./search": { ...require("../search.ts"), startSearch },
      "./capture.bundle": {
        captureScript: script,
        cartScript: script,
        listingScript: "",
        locationScript:
          'globalThis.scripts=(globalThis.scripts??0)+1;globalThis.reply=state=>target.say?target.say(state):window.ReactNativeWebView.postMessage("thriftto-location:"+target.token+":"+state);',
      },
      "./ui": { design: { ios }, palette: {} },
      "expo-crypto": { randomUUID: () => `id${++ids}` },
    },
    kind === "location" ? "StorePage" : "HiddenPages",
    false,
    {
      injectJavaScript: (code: string) =>
        toPage.push(() => runInNewContext(code, page)),
    },
  );
  const tell = (name: string, event: object) =>
    toApp.push(() =>
      act(() => find("web").props[name]?.({ nativeEvent: event })),
    );
  const send = (from: Page, data: string) =>
    tell("onMessage", {
      url: ios || fullSender ? from.location.href : from.location.origin,
      data,
    });
  const at = (href: string) => ({ href, origin: new URL(href).origin });
  const tab = {
    url,
    answer,
    page: () => page,
    /** A real load: a new document. `id`: one the page made up or copied. */
    open(href = url, id?: string) {
      const listeners: ((event: object) => void)[] = [];
      const sent: string[] = [];
      const heard: unknown[] = [];
      const window = {
        location: at(href),
        heard,
        sent,
        listeners,
        document: {},
        CustomEvent: class {
          detail: unknown;
          constructor(_: string, { detail }: { detail: unknown }) {
            this.detail = detail;
          }
        },
        addEventListener: (_: string, listener: (event: object) => void) =>
          listeners.push(listener),
        dispatchEvent: (event: { detail: unknown }) => {
          heard.push(event.detail);
          for (const listener of listeners) listener(event);
        },
        ReactNativeWebView: {
          postMessage: (data: string) => {
            sent.push(data);
            send(window, data);
          },
        },
        ...(id && { __thrifttoDocument: id }),
      };
      Object.assign(window, { window, top: window });
      page = window;
      tell("onLoadStart", { url: href });
      return page;
    },
    load() {
      runInNewContext(find("web").props.injectedJavaScript ?? "", page);
      tell("onLoad", { url: page.location.href });
    },
    /** The page changes its own address. Android also says "load" when that is the same address. */
    push(href = url) {
      const same = href === page.location.href;
      page.location = at(href);
      if (ios) return;
      tell("onLoadStart", { url: href });
      if (same) tab.load();
    },
    say: (from: Page, data: string) => send(from, data),
    toApp: () => toApp.shift()?.(),
    toPage: () => toPage.shift()?.(),
    flush() {
      while (toApp.length || toPage.length) {
        while (toApp.length) tab.toApp();
        tab.toPage();
      }
    },
    /** What the app took: the store is set up, or the answer it was given. */
    taken: () =>
      kind === "location"
        ? startSearch.mock.calls.map(() => "synced")
        : report.mock.calls
            .map((call) => call.arguments[1])
            .filter((event) => event.type === "message")
            .map((event) => event.data),
    errors: () =>
      report.mock.calls
        .map((call) => call.arguments[1])
        .filter((event) => event.type === "error")
        .map((event) => event.reason),
    close: () => act(() => renderer.unmount()),
  };
  tab.open();
  if (!loaded) return tab;
  tab.load();
  tab.flush();
  assert.equal(page.scripts, 1);
  return tab;
}
const pages = ["location", "search", "cart"] as const;

test("Android: a page that changes its own address before it answers keeps its job", () => {
  for (const kind of pages) {
    // Said right after the change, before the app could ask.
    const quick = androidTab(kind);
    quick.push();
    quick.page().reply?.(quick.answer);
    quick.flush();
    assert.deepEqual(quick.taken(), [quick.answer], kind);
    assert.deepEqual(quick.errors(), [], kind);
    // Asking again never runs the script, and so never presses, again.
    assert.equal(quick.page().scripts, 1, kind);
    quick.close();

    // Said long after it.
    const slow = androidTab(kind);
    slow.push();
    slow.flush();
    slow.page().reply?.(slow.answer);
    slow.page().reply?.(slow.answer);
    slow.flush();
    assert.deepEqual(slow.taken(), [slow.answer], kind);
    assert.equal(slow.page().scripts, 1, kind);
    slow.close();
  }
});

test("Android: a page that changes its address before it has loaded is still read", () => {
  for (const kind of pages) {
    const tab = androidTab(kind, { loaded: false });
    tab.push();
    tab.push();
    tab.load();
    tab.flush();
    assert.equal(tab.page().scripts, 1, kind);
    tab.page().reply?.(tab.answer);
    tab.flush();
    assert.deepEqual(tab.taken(), [tab.answer], kind);
    assert.deepEqual(tab.errors(), [], kind);
    tab.close();
  }
  // An old Android System WebView names the sender's full address.
  const old = androidTab("search", { loaded: false, fullSender: true });
  old.push(`${old.url}&custom_back=true`);
  old.load();
  old.flush();
  old.page().reply?.(old.answer);
  old.flush();
  assert.deepEqual(old.taken(), [old.answer]);
  old.close();
});

test("Android: a load that waited for the page's answer is dropped once the page is at another address", () => {
  const tab = androidTab("location");
  tab.push();
  tab.toApp();
  tab.toApp();
  tab.push("https://www.swiggy.com/instamart?storeId=2");
  tab.flush();
  tab.push();
  tab.load();
  tab.flush();
  assert.equal(tab.page().scripts, 2);
  tab.page().reply?.(tab.answer);
  tab.flush();
  assert.deepEqual(tab.taken(), [tab.answer]);
  tab.close();
});

test("Android: a new document at an allowed address is read, also when it loads before it says who it is", () => {
  const tab = androidTab("search");
  const next = tab.open(`${tab.url}&custom_back=true`);
  tab.load();
  tab.flush();
  assert.equal(next.scripts, 1);
  next.reply?.(tab.answer);
  tab.flush();
  assert.deepEqual(tab.taken(), [tab.answer]);
  tab.close();
});

test("Android: two address changes right after each other end with one question and one answer", () => {
  for (const kind of pages) {
    // The page hears both questions late.
    const late = androidTab(kind);
    late.push();
    late.push();
    late.page().reply?.(late.answer);
    late.flush();
    assert.deepEqual(late.taken(), [late.answer], kind);
    assert.equal(late.page().scripts, 1, kind);
    late.close();

    // The first question is answered after the second change.
    const crossed = androidTab(kind);
    crossed.push();
    crossed.toApp();
    crossed.toPage();
    crossed.push();
    crossed.page().reply?.(crossed.answer);
    crossed.flush();
    assert.deepEqual(crossed.taken(), [crossed.answer], kind);
    assert.deepEqual(crossed.errors(), [], kind);
    assert.equal(crossed.page().scripts, 1, kind);
    crossed.close();
  }
});

test("Android: at another address only the same search still counts", () => {
  const moved = androidTab("search");
  moved.push(`${moved.url}&custom_back=true`);
  moved.push(`${moved.url}&custom_back=true`);
  moved.page().reply?.(moved.answer);
  moved.flush();
  assert.deepEqual(moved.taken(), [moved.answer]);
  moved.close();
  // An answer the app missed is not said again from another address.
  const missed = androidTab("search");
  missed.push();
  missed.page().reply?.(missed.answer);
  missed.push(`${missed.url}&custom_back=true`);
  missed.flush();
  assert.deepEqual(missed.taken(), []);
  missed.close();
  for (const [kind, other] of [
    ["location", "https://www.swiggy.com/instamart?storeId=2"],
    ["search", "https://www.swiggy.com/instamart/search?query=bread"],
    ["cart", "https://blinkit.com/prn/bread/prid/456"],
  ] as const) {
    const tab = androidTab(kind);
    const { reply } = tab.page();
    // Said at the right address, but the app only asks once the page is somewhere else. Then it goes back.
    tab.push();
    reply?.(tab.answer);
    tab.push(other);
    tab.flush();
    if (kind !== "location") assert.equal(tab.errors()[0], "navigation");
    reply?.(tab.answer);
    tab.push();
    reply?.(tab.answer);
    tab.flush();
    assert.deepEqual(tab.taken(), [], kind);
    tab.close();
  }
});

test("Android: a new document ends or restarts the job, also after a form post or back, and the old answer never counts", () => {
  // No id, one copied from the page before, and one that every page makes up.
  for (const id of ["none", "copied", "invented"])
    for (const kind of pages) {
      const tab = androidTab(kind);
      const before = tab.page() as ReturnType<typeof tab.page> & {
        __thrifttoDocument?: string;
      };
      const known = before.__thrifttoDocument;
      assert.ok(known);
      // Its answer is on its way while the next page starts. A form post and "back" ask for no permission first.
      const next = tab.open(
        tab.url,
        { none: undefined, copied: known, invented: "made-up" }[id],
      );
      before.reply?.(tab.answer);
      tab.load();
      tab.flush();
      before.reply?.(tab.answer);
      for (const data of before.sent) tab.say(next, data);
      tab.flush();
      assert.deepEqual(tab.taken(), [], `${kind} ${id}`);
      // The new code goes only to the document we know, or to one that copied its id.
      if (id !== "copied") assert.deepEqual(next.heard, [], `${kind} ${id}`);
      if (kind !== "location") {
        assert.equal(next.scripts, undefined, `${kind} ${id}`);
        if (id !== "copied")
          assert.equal(tab.errors()[0], "navigation", `${kind} ${id}`);
      } else if (id !== "copied") {
        assert.equal(next.scripts, 1);
        next.reply?.(tab.answer);
        tab.flush();
        assert.deepEqual(tab.taken(), [tab.answer]);
      }
      tab.close();
    }
});

test("Android: a page on another origin never gets a code and never answers", () => {
  for (const kind of pages)
    for (const reported of [true, false]) {
      const tab = androidTab(kind);
      const before = tab.page();
      // `reported`: "load started" names the other site. Otherwise it is still about the page before.
      if (!reported) tab.push();
      const other = tab.open("https://other.example/instamart");
      if (!reported) {
        tab.toApp();
        tab.toPage();
      }
      tab.flush();
      assert.deepEqual([other.heard, other.sent], [[], []], kind);
      for (const data of before.sent) tab.say(other, data);
      before.reply?.(tab.answer);
      tab.flush();
      assert.deepEqual(tab.taken(), [], kind);
      tab.close();
    }
});

test("iPhone: an address change says nothing, a new load still ends or restarts the job, and no page is asked", () => {
  for (const kind of pages) {
    const kept = androidTab(kind, { ios: true });
    kept.push();
    kept.page().reply?.(kept.answer);
    kept.flush();
    assert.deepEqual(kept.taken(), [kept.answer], kind);
    assert.ok(!kept.page().sent.some((data) => /document:/.test(data)), kind);
    assert.deepEqual(kept.page().heard, []);
    // The location script gets nothing new on iPhone.
    if (kind === "location") assert.equal(kept.page().listeners.length, 0);
    kept.close();
  }
  // A cart page that finishes loading somewhere else still ends the job.
  const cart = androidTab("cart", { ios: true });
  cart.push("https://blinkit.com/prn/bread/prid/456");
  cart.load();
  cart.flush();
  assert.deepEqual(cart.errors(), ["navigation"]);
  cart.close();
  const tab = androidTab("location", { ios: true });
  const before = tab.page();
  const next = tab.open();
  tab.load();
  tab.flush();
  before.reply?.("synced");
  tab.flush();
  assert.deepEqual(tab.taken(), []);
  next.reply?.("synced");
  tab.flush();
  assert.deepEqual(tab.taken(), ["synced"]);
  tab.close();
});

test("an Android Minutes sign-in gate is recognised from the opened page, not the origin-only sender", () => {
  const observe = test.mock.fn();
  const uri =
    "https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL";
  const gate =
    "https://www.flipkart.com/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=%2Fflipkart-minutes-store";
  const { renderer, find } = renderScreen(
    "Stores",
    {
      background: true,
      page: { provider: "flipkart-minutes", mode: "address", uri },
      unverified() {},
      observe,
      pin: offer.pin,
      locality: "Sample Area",
    },
    {
      "./capture.bundle": require("../capture.bundle.ts"),
      "./minutes-hours": require("../minutes-hours.ts"),
    },
    "StorePage",
    false,
    { injectJavaScript() {} },
  );
  const { props } = find("web");
  act(() => props.onNavigationStateChange({ url: gate }));
  act(() =>
    props.onMessage({
      nativeEvent: {
        url: "https://www.flipkart.com",
        data: "thriftto-location:job:login",
      },
    }),
  );
  assert.deepEqual(
    [...(observe.mock.calls[0]?.arguments ?? [])],
    ["flipkart-minutes", "guest"],
  );
  act(() => renderer.unmount());
});

test("Android mock pages answer as the store they stand in for", () => {
  const mock = "http://127.0.0.1:9089";
  for (const ios of [false, true]) {
    const startSearch = test.mock.fn((_options: unknown) => ({
      cancel() {},
      end() {},
    }));
    const { renderer, find } = renderScreen(
      "Stores",
      {
        background: true,
        page: {
          provider: "zepto",
          uri: "https://www.zepto.com/",
          mode: "address",
        },
        unverified() {},
        pin: offer.pin,
        locality: "Sample Area",
      },
      {
        "./search": { ...require("../search.ts"), startSearch },
        "./capture.bundle": require("../capture.bundle.ts"),
        "./mock-origin": { mock },
        "./ui": { design: { ios }, palette: {} },
      },
      "StorePage",
      false,
      { injectJavaScript() {} },
    );
    const { props } = find("web");
    const reply = (url: string) =>
      act(() =>
        props.onMessage({
          nativeEvent: { url, data: "thriftto-location:job:synced" },
        }),
      );
    act(() => props.onLoad({ nativeEvent: { url: props.source.uri } }));
    reply("http://127.0.0.1:9090");
    assert.equal(startSearch.mock.callCount(), 0);
    reply(mock);
    assert.equal(startSearch.mock.callCount(), ios ? 0 : 1);
    act(() => renderer.unmount());
  }
});

test("no page thriftto opens for a store can ask the phone for its position", () => {
  const { setupPage, searchTarget } = require("../search.ts");
  const point = { latitude: 19, longitude: 73 };
  const area = { pin: offer.pin, locality: "Sample Area", point };
  const guarded = (
    name: "Stores" | "Shop",
    props: Record<string, unknown>,
    component: string,
    given: boolean,
    what: string,
  ) => {
    const { renderer } = renderScreen(
      name,
      props,
      { "./session": require("../session.ts") },
      component,
      false,
      {
        injectJavaScript() {},
      },
    );
    const webs = renderer.root.findAll((node) => String(node.type) === "web");
    assert.equal(webs.length, 1, what);
    for (const { props: web } of webs) {
      const script = web.injectedJavaScriptBeforeContentLoaded ?? "";
      assert.match(script, /getPrototypeOf\(navigator\.geolocation\)/, what);
      assert.equal(script.includes('"latitude":19'), given, what);
      // iOS runs it in the store's frames too.
      assert.equal(
        web.injectedJavaScriptBeforeContentLoadedForMainFrameOnly,
        false,
        what,
      );
      assert.equal(web.geolocationEnabled, false, what);
    }
    act(() => renderer.unmount());
  };
  for (const provider of PROVIDERS) {
    const told = [
      "bigbasket",
      "jiomart",
      "instamart",
      "flipkart-minutes",
    ].includes(provider);
    const { start } = STORES[provider];
    for (const mode of ["session", "connect", "fix", "buy", "checkout"])
      guarded(
        "Stores",
        { page: { provider, mode, uri: start }, displayArea: area },
        "StorePage",
        told,
        `${provider} ${mode}`,
      );
    // Without an area name there is no set-up, but the page is still the store's.
    guarded(
      "Stores",
      { page: setupPage(provider, "address"), displayArea: area },
      "StorePage",
      told,
      `${provider} address`,
    );
    guarded(
      "Stores",
      {
        jobs: [
          {
            kind: "search",
            id: "a",
            provider,
            ...searchTarget(provider, "milk"),
          },
        ],
        report() {},
      },
      "HiddenPages",
      false,
      `${provider} hidden`,
    );
  }
  guarded("Shop", { initialPin: "" }, "default", false, "shop");
  // Minutes' page in between, which switches the address before the search.
  const search = searchTarget("flipkart-minutes", "milk");
  const { renderer, find } = renderScreen(
    "Stores",
    {
      jobs: [
        { kind: "search", id: "a", provider: "flipkart-minutes", ...search },
      ],
      report() {},
    },
    {},
    "HiddenPages",
  );
  const { pathname, search: query } = new URL(search.url);
  const between = new URL("https://www.flipkart.com/flipkart-minutes-store");
  between.searchParams.set("marketplace", "HYPERLOCAL");
  between.searchParams.set("autoSwitchAddress", "true");
  between.searchParams.set("originalUrl", pathname + query);
  act(() => {
    find("web").props.onShouldStartLoadWithRequest({
      url: between.href,
      isTopFrame: true,
    });
  });
  const { props } = find("web");
  assert.equal(props.source.uri, between.href);
  assert.match(
    props.injectedJavaScriptBeforeContentLoaded,
    /getPrototypeOf\(navigator\.geolocation\)/,
  );
  assert.equal(
    props.injectedJavaScriptBeforeContentLoadedForMainFrameOnly,
    false,
  );
  act(() => renderer.unmount());
});

test("background Minutes starts on document readiness and accepts only its preview redirect", () => {
  const injectJavaScript = test.mock.fn((_script: string) => {});
  const unverified = test.mock.fn();
  const page = {
    provider: "flipkart-minutes",
    mode: "address",
    uri: "https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL",
  };
  const preview =
    "https://www.flipkart.com/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=%2Fflipkart-minutes-store";
  const { renderer, find } = renderScreen(
    "Stores",
    {
      background: true,
      page,
      unverified,
      pin: offer.pin,
      locality: "Sample Area",
    },
    {
      "./capture.bundle": require("../capture.bundle.ts"),
      "./minutes-hours": require("../minutes-hours.ts"),
    },
    "StorePage",
    false,
    { injectJavaScript },
  );
  const web = find("web");
  const ready = (url: string) =>
    act(() =>
      web.props.onMessage({
        nativeEvent: { url, data: "thriftto-location-ready" },
      }),
    );
  ready("https://example.org/");
  assert.equal(injectJavaScript.mock.callCount(), 0);
  ready(page.uri);
  act(() => web.props.onLoad({ nativeEvent: { url: page.uri } }));
  assert.equal(injectJavaScript.mock.callCount(), 1);
  assert.equal(web.props.onShouldStartLoadWithRequest({ url: preview }), true);
  act(() => web.props.onNavigationStateChange({ url: preview }));
  assert.equal(injectJavaScript.mock.callCount(), 2);
  act(() =>
    web.props.onMessage({
      nativeEvent: { url: preview, data: "thriftto-location:job:login" },
    }),
  );
  assert.equal(unverified.mock.calls[0]?.arguments[0], "login");
  act(() => renderer.unmount());
});

test("an unshown PIN keeps priced results, marked as unconfirmed", () => {
  for (const background of [false, true]) {
    let search!: Parameters<typeof startSearch>[0];
    const done = test.mock.fn();
    const unverified = test.mock.fn();
    const page = {
      provider: "blinkit",
      uri: "https://blinkit.com/",
      mode: "address",
    };
    const { renderer, find, press } = renderScreen(
      "Stores",
      {
        background,
        page,
        done,
        unverified,
        pin: offer.pin,
        locality: "Sample Area",
      },
      {
        "./search": {
          ...require("../search.ts"),
          startSearch: (options: typeof search) => {
            search = options;
            return { cancel() {}, end() {} };
          },
        },
        "./capture.bundle": require("../capture.bundle.ts"),
      },
      "StorePage",
      false,
      { injectJavaScript() {} },
    );
    assert.equal(
      renderer.root.findAll((node) => String(node.type) === "Modal").length,
      background ? 0 : 1,
    );
    const web = find("web");
    act(() => web.props.onLoad({ nativeEvent: { url: page.uri } }));
    const place = JSON.stringify({
      text: "Sample Heights",
      label: "",
      parts: ["Sample Heights"],
    });
    for (const said of [`place:${place}`, "unknown"])
      act(() =>
        web.props.onMessage({
          nativeEvent: {
            url: page.uri,
            data: `thriftto-location:job:${said}`,
          },
        }),
      );
    assert.equal(done.mock.callCount(), 0);
    if (!background) {
      // The open page first lets the user set the place; "Done" says that it is set.
      assert.equal(search, undefined);
      press("Done with Blinkit");
      for (const said of [`place:${place}`, "unknown"])
        act(() =>
          web.props.onMessage({
            nativeEvent: {
              url: page.uri,
              data: `thriftto-location:job:${said}`,
            },
          }),
        );
      // The user is asked at once, before any price is looked for.
      assert.equal(search, undefined);
    } else act(() => search.done([offer]));
    assert.equal(done.mock.callCount(), 1);
    assert.equal(done.mock.calls[0]?.arguments[0], true);
    assert.equal(unverified.mock.callCount(), 0);
    act(() => renderer.unmount());
  }
});

/** A header that names a place, which only the user can judge. */
const shownPlace = `place:${JSON.stringify({ text: "Sample Heights", label: "", parts: ["Sample Heights"] })}`;
/** Zepto's page in the setup or opened by the user, with every look the app takes at it. */
function zeptoPage(props: Record<string, unknown> = {}, dev = false) {
  const uri = "https://www.zepto.com/";
  const looks: boolean[] = [];
  const scripts: string[] = [];
  const searches: Parameters<typeof startSearch>[0][] = [];
  const done = test.mock.fn();
  const screen = renderScreen(
    "Stores",
    {
      page: { provider: "zepto", uri, mode: "address" },
      done,
      unverified() {},
      pin: offer.pin,
      locality: "Sample Area",
      ...props,
    },
    {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: (typeof searches)[0]) => {
          searches.push(options);
          return { cancel() {}, end() {} };
        },
      },
      "./ui": {
        palette: {},
        scheme: "light",
        design: { ios: true },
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
      "./capture.bundle": require("../capture.bundle.ts"),
    },
    "StorePage",
    dev,
    {
      injectJavaScript: (script: string) => {
        scripts.push(script);
        // The slow look after a pick is not a read of the place step.
        if (!script.includes('"watch":true'))
          looks.push(/"check":true/.test(script));
      },
    },
  );
  const web = () => screen.find("web").props;
  return {
    ...screen,
    looks,
    scripts,
    searches,
    done,
    web,
    uri,
    start: () => act(() => web().onLoadStart({ nativeEvent: { url: uri } })),
    load: (url = uri) => act(() => web().onLoad({ nativeEvent: { url } })),
    answer: (state: string) =>
      act(() =>
        web().onMessage({
          nativeEvent: { url: uri, data: `thriftto-location:job:${state}` },
        }),
      ),
  };
}

test("Zepto's open page stays when no place could be chosen, and a milk price never confirms one", () => {
  for (const state of ["manual", "unknown"]) {
    const zepto = zeptoPage();
    zepto.load();
    zepto.answer(state);
    assert.ok(
      zepto.renderer.root.findByProps({
        accessibilityLabel:
          "Finish location on Zepto. Choose Sample Area and tap Done.",
      }),
    );
    assert.equal(zepto.searches.length, 0);
    assert.equal(zepto.done.mock.callCount(), 0);
    // Done reads the place again and changes nothing on the page.
    zepto.press("Done with Zepto");
    assert.deepEqual(zepto.looks, [true, true]);
    // Without a place there is nothing to ask about.
    zepto.answer("unknown");
    assert.equal(zepto.done.mock.callCount(), 0);
    zepto.press("Done with Zepto");
    zepto.answer(shownPlace);
    zepto.answer("unknown");
    // The user is asked at once.
    assert.equal(zepto.searches.length, 0);
    assert.equal(zepto.done.mock.calls[0]?.arguments[0], true);
    act(() => zepto.renderer.unmount());
  }
  const proven = zeptoPage();
  proven.load();
  proven.answer("manual");
  proven.press("Done with Zepto");
  proven.answer("synced");
  act(() => proven.searches[0]?.done([{ ...offer, provider: "zepto" }]));
  assert.equal(proven.done.mock.calls[0]?.arguments[0], false);
  act(() => proven.renderer.unmount());
});

test("a price alone never confirms a PIN whose area has no name", () => {
  const zepto = zeptoPage({ locality: undefined });
  zepto.load();
  zepto.press("Done with Zepto");
  act(() => zepto.searches[0]?.done([{ ...offer, provider: "zepto" }]));
  assert.equal(zepto.done.mock.calls[0]?.arguments[0], true);
  act(() => zepto.renderer.unmount());
});

test("Zepto's place is read again after another page load, and never chosen", () => {
  const cut = zeptoPage();
  for (const _ of [1, 2, 3, 4]) {
    cut.start();
    cut.load();
  }
  assert.deepEqual(cut.looks, [true, true, true, true]);
  act(() => cut.renderer.unmount());
  // A place the user has set by then is only read.
  const set = zeptoPage();
  set.load();
  set.answer("manual");
  set.start();
  set.load();
  assert.deepEqual(set.looks, [true, true]);
  set.answer("unknown");
  assert.equal(set.searches.length, 0);
  act(() => set.renderer.unmount());
});

test("a store that leaves the setup says why in one development line, without its address", () => {
  const lines: string[] = [];
  const log = console.log;
  Object.assign(globalThis, { __DEV__: true });
  console.log = (text: string) => lines.push(text);
  try {
    const moved = "https://www.zepto.com/private-area/400001";
    for (const [leave, reason] of [
      [(z) => z.load(moved), "page address differs"],
      [
        (z) =>
          act(() => {
            z.web().onShouldStartLoadWithRequest({ url: moved });
          }),
        "page address differs",
      ],
      [(z) => act(() => z.web().onError()), "page didn't load"],
      [
        (z) => {
          z.load();
          z.answer("manual");
        },
        "no place chosen",
      ],
      [
        (z) => {
          z.load();
          z.answer("login");
        },
        "sent to sign-in",
      ],
      [
        (z) => {
          z.load();
          z.answer(
            'place:{"text":"Sample Heights","label":"","parts":["Sample Heights"]}',
          );
          z.answer("unknown");
          act(() => {
            z.searches[0]?.update("zepto", {
              status: "attention",
              reason: "login",
              url: moved,
            });
            z.searches[0]?.done([]);
          });
        },
        "prices: login",
      ],
      [
        (z) => {
          z.load();
          z.answer("captcha");
        },
        "wanted a check",
      ],
      [
        (z) =>
          act(() => {
            z.web().onHttpError({
              nativeEvent: { url: z.uri, statusCode: 429 },
            });
          }),
        "refused",
      ],
    ] as [(zepto: ReturnType<typeof zeptoPage>) => void, string][]) {
      const zepto = zeptoPage({ background: true });
      leave(zepto);
      act(() => zepto.renderer.unmount());
      assert.deepEqual(lines.splice(0), [
        `[thriftto-location] zepto left the sync: ${reason}`,
      ]);
    }
    // A page the user opened hasn't left anything.
    const open = zeptoPage();
    open.load();
    open.answer("manual");
    act(() => open.renderer.unmount());
    assert.deepEqual(lines, []);
  } finally {
    console.log = log;
    Reflect.deleteProperty(globalThis, "__DEV__");
  }
});

test("connected stores with unconfirmed location keep prices but do not inflate the synced count", () => {
  const props = {
    states: { zepto: "connected", "flipkart-minutes": "connected" },
    area: { locality: "Sample Area", pin: offer.pin },
    results: { zepto: { status: "found", items: [offer] } },
    connected: ["zepto", "flipkart-minutes"],
    unshown: ["zepto"],
    reduced: true,
  };
  const chooser = renderScreen("Stores", props, {}, "ConnectStores");
  assert.ok(
    chooser.renderer.root.findByProps({
      children: "Location set on 1 of 2 stores. Not set: Zepto",
    }),
  );
  const zepto = chooser.renderer.root.findByProps({
    accessibilityLabel: "Zepto, Check your area. Location not confirmed",
  });
  assert.equal(zepto.props.accessibilityValue.text, "Sign-in status unknown");
  act(() => chooser.renderer.unmount());
  const results = renderScreen(
    "Stores",
    { ...props, hasProducts: true },
    {},
    "Results",
  );
  assert.ok(
    results.renderer.root.findByProps({
      accessibilityLabel:
        "Zepto: 1 found. Location not confirmed. Check Zepto’s place",
    }),
  );
  act(() => results.renderer.unmount());
});

test("the synced count names a store that was set up without its place, not one that was disconnected or is closed", () => {
  const five = COMPARED.filter((provider) => provider !== "jiomart");
  const says = (connected: Provider[], states: object) => {
    const { renderer } = renderScreen(
      "Stores",
      {
        states: {
          ...Object.fromEntries(connected.map((p) => [p, "connected"])),
          ...states,
        },
        area: { locality: "Sample Area", pin: offer.pin },
        results: {},
        connected,
        reduced: true,
      },
      {},
      "ConnectStores",
    );
    const [line] = renderer.root.findAll(
      (node) =>
        String(node.type) === "Text" &&
        String(node.props.children).startsWith("Location set on "),
    );
    const text = line?.props.children;
    act(() => renderer.unmount());
    return text;
  };
  for (const state of ["address", "login", "retry"])
    assert.equal(
      says(five, { jiomart: state }),
      "Location set on 5 of 6 stores. Not set: JioMart",
    );
  assert.equal(says(five, {}), "Location set on 5 of 5 connected stores");
  // A first set-up that was cut short: the others were never tried.
  assert.equal(
    says(["blinkit"], {}),
    "Location set on 1 of 1 connected stores",
  );
  assert.equal(
    says([...COMPARED], {}),
    "Location set on 6 of 6 connected stores",
  );
  const open = COMPARED.filter((provider) => provider !== "flipkart-minutes");
  assert.equal(
    says(open, { "flipkart-minutes": { opens: "6 AM" } }),
    "Location set on 5 of 5 connected stores",
  );
});

test("the user's yes sets a store's place, but only the store's own proof is called synced", () => {
  const connected = ["blinkit", "zepto", "jiomart"];
  const { renderer } = renderScreen(
    "Stores",
    {
      states: Object.fromEntries(connected.map((p) => [p, "connected"])),
      area: { locality: "Sample Area", pin: offer.pin },
      results: {},
      connected,
      byYou: ["blinkit"],
      unshown: ["zepto"],
      reduced: true,
    },
    {},
    "ConnectStores",
  );
  const texts = renderer.root
    .findAll((node) => String(node.type) === "Text")
    .map((node) => String(node.props.children));
  assert.ok(texts.includes("Location set on 2 of 3 stores. Not set: Zepto"));
  assert.equal(texts.filter((x) => x.startsWith("Location synced")).length, 1);
  act(() => renderer.unmount());
});

test("a store's shown place can be read in large text, and a tap keeps the screen reader there", () => {
  const sendAccessibilityEvent = test.mock.fn();
  const line = {};
  const base = {
    provider: "zepto",
    area: { locality: "Sample Area", pin: "400001" },
    header: { text: "Sample Heights", label: "", parts: ["Sample Heights"] },
    asking: false,
    byYou: false,
    ask() {},
    confirm() {},
    takeBack() {},
    editLocation() {},
  };
  const { renderer, press } = renderScreen(
    "ConfirmArea",
    base,
    { sendAccessibilityEvent, fontScale: 1.5 },
    "ConfirmArea",
    false,
    line,
  );
  const change = (props: object) =>
    act(() =>
      renderer.update(
        createElement(
          renderer.root.type as ComponentType<Record<string, unknown>>,
          { ...renderer.root.props, ...props },
        ),
      ),
    );
  const focused = () => sendAccessibilityEvent.mock.callCount();
  // Another store's question closes this one: no tap in this row, so the reader stays away.
  change({ asking: true });
  change({ asking: false });
  assert.equal(focused(), 0);
  // Check: the reader hears that the store is looked at, and then the question.
  press("Check Zepto’s place");
  change({ asking: true, looking: true });
  assert.equal(focused(), 1);
  change({ looking: false });
  assert.equal(focused(), 2);
  change({ looking: true });
  change({ looking: false });
  assert.equal(focused(), 2);
  const [, actions] = renderer.root
    .findAll((node) => String(node.type) === "View")
    .slice(1);
  assert.equal(
    Object.assign({}, ...[actions?.props.style].flat(2).filter(Boolean))
      .flexDirection,
    "column",
  );
  // The place is never cut short.
  for (const text of renderer.root.findAll((n) => String(n.type) === "Text"))
    assert.equal(text.props.numberOfLines, undefined);
  press("Yes, Sample Heights is my area for Zepto");
  // The question closes first, and the tap is still good for the answer.
  change({ asking: false });
  assert.equal(focused(), 2);
  change({ byYou: true });
  assert.equal(focused(), 3);
  assert.equal(sendAccessibilityEvent.mock.calls[0]?.arguments[0], line);
  // What changes by itself must not pull the reader away.
  change({ byYou: false });
  assert.equal(focused(), 3);
  change({ area: { pin: "400001" } });
  press("Set your delivery place");
  act(() => renderer.unmount());
});

test("guest onboarding walks through unconnected stores and offers login only where needed", () => {
  const open = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      open,
      states: {},
      results: {},
      connected: ["blinkit"],
      after: "zepto",
      reduced: true,
    },
    {},
    "ConnectStores",
  );
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "store").length,
    6,
  );
  press("Connect next: BigBasket");
  press("BigBasket, Set location");
  press("Amazon Now, Set location");
  assert.deepEqual(
    open.mock.calls.map((call) => call.arguments[0].mode),
    ["address", "address", "address"],
  );
  act(() => renderer.unmount());
});

test("away from iPhone, Disconnect points to the store's page without the iPhone warning", () => {
  const alert = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    { states: {}, results: {}, connected: ["blinkit"], reduced: true },
    { alert },
    "ConnectStores",
  );
  press("Disconnect Blinkit");
  assert.equal(
    String(alert.mock.calls[0]?.arguments[1]),
    "thriftto stops comparing Blinkit. You may still be signed in to Blinkit on this phone, and it may remember your address. To sign out, use Blinkit’s own page.",
  );
  act(() => renderer.unmount());
});

test("Minutes location setup has no sign-in offer in the store list", () => {
  const open = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      open,
      states: { "flipkart-minutes": "address" },
      results: {},
      connected: [],
      reduced: true,
    },
    {},
    "ConnectStores",
  );
  assert.equal(
    renderer.root.findAllByProps({
      accessibilityLabel: "Sign in to Flipkart for Minutes prices",
    }).length,
    0,
  );
  press("Flipkart Minutes, Set location");
  assert.equal(open.mock.calls[0]?.arguments[0].mode, "address");
  act(() => renderer.unmount());
});

const minutesLogin = {
  provider: "flipkart-minutes",
  uri: "https://www.flipkart.com/account/login",
  mode: "connect",
  optional: true,
};

test("after Minutes asked for a sign-in, a tap opens the page that asked", () => {
  const search =
    "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  // Asked in the set-up, no answer is kept: the address page can't sign in, so Flipkart's sign-in opens.
  // Asked by a search, its page is known.
  const signInPage = "https://www.flipkart.com/account/login";
  for (const [results, uri] of [
    [{}, signInPage],
    [
      {
        "flipkart-minutes": {
          status: "attention",
          reason: "login",
          url: search,
        },
      },
      search,
    ],
  ] as const) {
    const open = test.mock.fn();
    const { renderer, press } = renderScreen(
      "Stores",
      {
        open,
        states: { "flipkart-minutes": "login" },
        results,
        connected: [],
        reduced: true,
      },
      {},
      "ConnectStores",
    );
    press("Flipkart Minutes, Sign in");
    assert.deepEqual(
      { ...open.mock.calls[0]?.arguments[0] },
      { provider: "flipkart-minutes", uri, mode: "connect" },
    );
    act(() => renderer.unmount());
  }

  const fix = test.mock.fn();
  const chips = renderScreen(
    "Stores",
    {
      connected: [],
      states: { "flipkart-minutes": "login" },
      results: {},
      hasProducts: false,
      reduced: true,
      pending: [],
      unshown: [],
      fix,
    },
    {},
    "Results",
  );
  chips.press("Sign in to Flipkart for Minutes prices");
  assert.deepEqual(
    [...(fix.mock.calls[0]?.arguments ?? [])],
    ["flipkart-minutes", signInPage, "fix"],
  );
  act(() => chips.renderer.unmount());
});

test("Minutes offers saved-address sign-in only on its open location page", () => {
  const page = require("../search.ts").setupPage("flipkart-minutes", "address");
  const label = "Sign in to Flipkart for your saved addresses, optional";
  for (const [session, count] of [
    ["guest", 1],
    ["signed-in", 0],
  ] as const) {
    const openPage = test.mock.fn();
    const { renderer, press } = renderScreen(
      "Stores",
      { page, session, openPage },
      {},
      "StorePage",
    );
    assert.equal(
      renderer.root.findAllByProps({ accessibilityLabel: label }).length,
      count,
    );
    if (count) {
      press(label);
      assert.deepEqual(
        { ...openPage.mock.calls[0]?.arguments[0] },
        minutesLogin,
      );
    }
    act(() => renderer.unmount());
  }
});

test("the optional Minutes sign-in claims no need, and leads back to the address page", () => {
  const login = renderScreen(
    "Stores",
    { page: minutesLogin, locality: "Sample Area" },
    {},
    "StorePage",
  );
  const shown = JSON.stringify(login.renderer.toJSON());
  assert.match(
    shown,
    /Signing in is optional. Tap Done to choose your delivery location./,
  );
  assert.doesNotMatch(shown, /to see prices/);
  act(() => login.renderer.unmount());

  const { app } = liveApp(lines);
  app.press("Connect your stores. 2 of 6 connected");
  act(() =>
    app
      .find("chooser")
      .props.open(
        require("../search.ts").setupPage("flipkart-minutes", "address"),
      ),
  );
  act(() => app.find("page").props.openPage(minutesLogin));
  assert.equal(app.find("page").props.page.uri, minutesLogin.uri);
  act(() => app.find("page").props.done());
  assert.deepEqual(
    { ...app.find("page").props.page },
    {
      provider: "flipkart-minutes",
      uri: "https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL",
      mode: "address",
    },
  );
  act(() => app.renderer.unmount());
});

test("a place the user set on Minutes' open page is read once, then prices are asked once", () => {
  const page = require("../search.ts").setupPage("flipkart-minutes", "address");
  const injectJavaScript = test.mock.fn((_script: string) => {});
  const searches: Parameters<typeof startSearch>[0][] = [];
  const done = test.mock.fn();
  const { renderer, find, press } = renderScreen(
    "Stores",
    { page, done, unverified() {}, pin: offer.pin, locality: "Sample Area" },
    {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: (typeof searches)[0]) => {
          searches.push(options);
          return { cancel() {}, end() {} };
        },
      },
      "./capture.bundle": require("../capture.bundle.ts"),
      "./minutes-hours": require("../minutes-hours.ts"),
    },
    "StorePage",
    false,
    { injectJavaScript },
  );
  const answer = (state: string) =>
    act(() =>
      find("web").props.onMessage({
        nativeEvent: {
          url: page.uri,
          data: `thriftto-location:job:${state}`,
        },
      }),
    );
  act(() => find("web").props.onLoad({ nativeEvent: { url: page.uri } }));
  // Nothing is typed for a guest yet, so the page stays for the user.
  answer("manual");
  assert.equal(searches.length, 0);
  press("Done with Flipkart Minutes");
  // Two reads of the place step; the slow look after a pick is beside them.
  assert.equal(
    injectJavaScript.mock.calls.filter(
      (call) => !call.arguments[0].includes('"watch":true'),
    ).length,
    2,
  );
  answer("synced");
  answer("synced");
  assert.equal(searches.length, 1);
  act(() =>
    searches[0]?.done([{ ...offer, provider: "flipkart-minutes" as const }]),
  );
  assert.equal(done.mock.callCount(), 1);
  assert.equal(searches.length, 1);
  act(() => renderer.unmount());
});

/** A store's open address page that moved on, then "Done". */
function doneAfterMove(provider: Provider, moved: string, loads = false) {
  const { setupPage } = require("../search.ts");
  const page = setupPage(provider, "address");
  const scripts: string[] = [];
  const done = test.mock.fn();
  let search: Parameters<typeof startSearch>[0] | undefined;
  const { renderer, find, press } = renderScreen(
    "Stores",
    { page, done, unverified() {}, pin: offer.pin, locality: "Sample Area" },
    {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: Parameters<typeof startSearch>[0]) => {
          search = options;
          return { cancel() {}, end() {} };
        },
      },
      "./capture.bundle": require("../capture.bundle.ts"),
      "./minutes-hours": require("../minutes-hours.ts"),
      // iOS names the page that answers; Android only its site.
      "./ui": {
        design: { ios: true, target: 44 },
        palette: {},
        Button: "button",
        Bar: "bar",
        Icon: "icon",
      },
    },
    "StorePage",
    false,
    { injectJavaScript: (script: string) => scripts.push(script) },
  );
  const web = () => find("web").props;
  const load = (url: string) =>
    act(() => web().onLoad({ nativeEvent: { url } }));
  const answer = (state: string, url: string) =>
    act(() =>
      web().onMessage({
        nativeEvent: { url, data: `thriftto-location:job:${state}` },
      }),
    );
  const label = `Done with ${STORES[provider].name}`;
  load(page.uri);
  answer("manual", page.uri);
  if (loads) act(() => web().onLoadStart({ nativeEvent: { url: moved } }));
  // Without a load, iOS still reports the new address as loaded.
  load(moved);
  const notice = JSON.stringify(renderer.toJSON());
  const before = scripts.length;
  press(label);
  const sent = scripts.slice(before).join("");
  return {
    notice,
    done,
    answer,
    /** The price check that follows a proven place. */
    priced: () =>
      act(() => {
        const items = [{ ...offer, provider }];
        search?.update(provider, { status: "found", items });
        search?.done(items);
      }),
    address: page.uri as string,
    source: () => web().source.uri as string,
    says: () => JSON.stringify(renderer.toJSON()),
    disabled: () =>
      renderer.root.findByProps({ accessibilityLabel: label }).props.disabled,
    read:
      // The user may have gone anywhere in the store: its script then takes the address that stands there.
      (sent.includes(
        `location.origin!==${JSON.stringify(new URL(page.uri).origin)}`,
      ) &&
        sent.includes("target.url=location.href;")) ||
      sent.includes(`location.href!==${JSON.stringify(moved)}`) ||
      // Zepto may move on once more by itself: its script asks only whose page it is.
      (provider === "zepto" &&
        sent.includes(
          `location.origin!==${JSON.stringify(new URL(moved).origin)}`,
        )) ||
      sent.includes(
        `location.href.split(/[?#]/)[0]!==${JSON.stringify(moved.split("?")[0])}`,
      ),
    moved: sent.includes('"moved":true'),
    readsOnly: sent.includes('"check":true') && !sent.includes('"waits"'),
    sent: scripts.length - before,
    close: () => act(() => renderer.unmount()),
  };
}

for (const provider of PROVIDERS)
  test(`on Android Done with ${STORES[provider].name} waits for the first load to end, and stays usable after a move without one`, () => {
    const { setupPage } = require("../search.ts");
    const page = setupPage(provider, "address");
    let ids = 0;
    let question = "";
    const { renderer, find } = renderScreen(
      "Stores",
      { page, unverified() {}, pin: offer.pin, locality: "Sample Area" },
      {
        "./capture.bundle": require("../capture.bundle.ts"),
        "./minutes-hours": require("../minutes-hours.ts"),
        "./ui": {
          design: { ios: false, target: 44 },
          palette: {},
          Button: "button",
          Bar: "bar",
          Icon: "icon",
        },
        "expo-crypto": { randomUUID: () => `id${++ids}` },
      },
      "StorePage",
      false,
      {
        injectJavaScript(code: string) {
          question = /thriftto-document:(\w+):/.exec(code)?.[1] ?? question;
        },
      },
    );
    const web = () => find("web").props;
    const origin = new URL(page.uri).origin;
    const tell = (name: "onLoadStart" | "onLoad", url = page.uri) =>
      act(() => web()[name]({ nativeEvent: { url } }));
    let doc = "";
    /** The page says which document it is: the one before, or a new one. */
    const says = (fresh = false) => {
      if (fresh || !doc) doc = question;
      act(() =>
        web().onMessage({
          nativeEvent: {
            url: origin,
            data: `thriftto-document:${question}:${doc}`,
          },
        }),
      );
    };
    const done = () => {
      const { disabled } = renderer.root.findByProps({
        accessibilityLabel: `Done with ${STORES[provider].name}`,
      }).props;
      return !disabled;
    };
    const next = (path: string) => `${origin}/${path}?marketplace=HYPERLOCAL`;
    const moved = next("sample");
    tell("onLoadStart", moved);
    says();
    assert.equal(done(), false, "the first page still loads");
    tell("onLoadStart", moved);
    says();
    assert.equal(done(), false, "its start reported twice");
    tell("onLoad", moved);
    assert.equal(done(), true);
    for (const step of ["1", "2"]) {
      tell("onLoadStart", `${moved}&step=${step}`);
      says();
      assert.equal(done(), true, "a move without a load");
    }
    // Two moves at once: only the second one's answer is heard.
    tell("onLoadStart", `${moved}&step=3`);
    tell("onLoadStart", `${moved}&step=4`);
    says();
    assert.equal(done(), true, "two moves at once");
    tell("onLoadStart", next("a"));
    says(true);
    assert.equal(done(), false, "a new page that still loads");
    tell("onLoadStart", next("a"));
    says();
    assert.equal(done(), false, "that one's start reported twice");
    tell("onLoad", next("a"));
    assert.equal(done(), true);
    // The page can answer only after its load has ended.
    tell("onLoadStart", next("b"));
    tell("onLoad", next("b"));
    says(true);
    assert.equal(done(), true);
    tell("onLoadStart", `${next("b")}&step=5`);
    says();
    assert.equal(done(), true, "a move after a late answer");
    act(() => renderer.unmount());
  });

test("a page to set the place on or to sign in has a time limit, never one to pay on", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { setupPage, storeTimeout } = require("../search.ts");
  const address = setupPage("bigbasket", "address");
  for (const mode of [
    "address",
    "checkout",
    "buy",
    "session",
    "connect",
    "fix",
  ]) {
    const { renderer } = renderScreen(
      "Stores",
      {
        page: { ...address, mode },
        done() {},
        unverified() {},
        pin: offer.pin,
        locality: "Sample Area",
      },
      {
        "./session": require("../session.ts"),
        "./cart": require("../cart.ts"),
        "./search": require("../search.ts"),
        "./capture.bundle": require("../capture.bundle.ts"),
        "./minutes-hours": require("../minutes-hours.ts"),
        "./ui": {
          design: { ios: true, target: 44 },
          palette: {},
          Button: "button",
          Bar: "bar",
          Icon: "icon",
        },
      },
      "StorePage",
      false,
      { injectJavaScript() {} },
    );
    act(() => t.mock.timers.tick(10 * storeTimeout("bigbasket")));
    assert.equal(
      JSON.stringify(renderer.toJSON()).includes("is taking too long"),
      ["address", "connect", "fix"].includes(mode),
      mode,
    );
    act(() => renderer.unmount());
  }
});

for (const provider of PROVIDERS)
  test(`Done reads ${STORES[provider].name} where it moved on by itself, and never a sign-in or cart page`, () => {
    const { setupPage } = require("../search.ts");
    const address = new URL(setupPage(provider, "address").uri);
    const picked = new URL(address);
    picked.searchParams.set("picked", "1");
    const own = (path: string) => {
      const url = new URL(path, address.origin);
      // Minutes' own pages carry its marketplace.
      if (provider === "flipkart-minutes")
        url.searchParams.set("marketplace", "HYPERLOCAL");
      return url.href;
    };
    const elsewhere =
      provider === "instamart"
        ? own("/instamart/item/1")
        : own("/pn/sample/pvid/1");
    for (const moved of [picked.href, elsewhere])
      for (const loads of [false, true]) {
        const page = doneAfterMove(provider, moved, loads);
        assert.equal(page.read, true, `${moved} ${loads}`);
        // Amazon Now's address page stays the same one with a query.
        assert.equal(
          page.moved,
          provider !== "amazon-now" || moved !== picked.href,
          moved,
        );
        assert.equal(page.readsOnly, true, moved);
        assert.doesNotMatch(page.notice, /return to the store home page/);
        // Elsewhere at Amazon only a guest's place is proven.
        if (provider === "amazon-now")
          page.answer("session:guest", page.address);
        // iOS may still name the page as it was loaded.
        page.answer("synced", page.address);
        page.priced();
        assert.equal(page.done.mock.callCount(), 1, moved);
        // The place was shown to be the user's, not only priced, and nothing was late.
        assert.equal(
          String(page.done.mock.calls[0]?.arguments),
          "false,false,",
        );
        page.close();
      }
    for (const moved of [
      "https://example.com/?marketplace=HYPERLOCAL",
      own("/login"),
      own("/account/login"),
      own("/checkout"),
      own("/viewcart"),
      own("/payments"),
    ]) {
      const page = doneAfterMove(provider, moved);
      assert.equal(page.sent, 0, moved);
      assert.equal(page.source(), page.address, moved);
      assert.equal(page.disabled(), true, moved);
      page.close();
    }
    if (provider === "flipkart-minutes") {
      // Read, but no proof: the user is asked about it, before any price is looked up. Nothing to go by: one clear sentence, and no new load.
      const unproven = doneAfterMove(provider, picked.href);
      unproven.answer("unknown", unproven.address);
      assert.equal(String(unproven.done.mock.calls[0]?.arguments), "true");
      unproven.close();
      const refused = doneAfterMove(provider, picked.href);
      refused.answer("manual", refused.address);
      assert.match(
        refused.says(),
        /Couldn’t confirm Sample Area on Flipkart Minutes\. Choose it, close any window, tap Done\./,
      );
      assert.equal(refused.source(), refused.address);
      assert.equal(refused.disabled(), false);
      assert.equal(refused.done.mock.callCount(), 0);
      refused.close();
    }
    // A page without the store's header: its address page comes back at once.
    const blank = doneAfterMove(provider, elsewhere);
    blank.answer("away", elsewhere);
    assert.equal(blank.source(), blank.address);
    assert.equal(blank.disabled(), true);
    blank.close();
  });

for (const provider of PROVIDERS)
  test(`after a pick on ${STORES[provider].name}'s page, ${BY_HAND.includes(provider) ? "only Done and the user's yes count" : "thriftto takes over without Done"}`, () => {
    const { setupPage } = require("../search.ts");
    const page = setupPage(provider, "address");
    for (const background of [false, true]) {
      const scripts: string[] = [];
      const done = test.mock.fn();
      let jobs = 0;
      let search: Parameters<typeof startSearch>[0] | undefined;
      const { renderer, find } = renderScreen(
        "Stores",
        {
          page,
          done,
          background,
          unverified() {},
          pin: offer.pin,
          locality: "Sample Area",
        },
        {
          "./search": {
            ...require("../search.ts"),
            startSearch: (options: Parameters<typeof startSearch>[0]) => {
              search = options;
              return { cancel() {}, end() {} };
            },
          },
          "./capture.bundle": require("../capture.bundle.ts"),
          "./minutes-hours": require("../minutes-hours.ts"),
          "./ui": {
            design: { ios: true, target: 44 },
            palette: {},
            Button: "button",
            Bar: "bar",
            Icon: "icon",
          },
          "expo-crypto": { randomUUID: () => `job${++jobs}` },
        },
        "StorePage",
        false,
        { injectJavaScript: (script: string) => scripts.push(script) },
      );
      const web = () => find("web").props;
      const answer = (token: string, state: string) =>
        act(() =>
          web().onMessage({
            nativeEvent: {
              url: page.uri,
              data: `thriftto-location:${token}:${state}`,
            },
          }),
        );
      const watches = () =>
        scripts.filter((script) => script.includes('"watch":true'));
      act(() => web().onLoad({ nativeEvent: { url: page.uri } }));
      // Not while thriftto is still choosing the place itself.
      assert.equal(watches().length, 0);
      answer("job1", "manual");
      // Only on a page the user sees, and never where only the user's yes counts.
      const watched = !background && !BY_HAND.includes(provider);
      assert.equal(watches().length, watched ? 1 : 0, provider);
      if (watched) {
        const token = /"token":"(job\d+)"/.exec(watches()[0] ?? "")?.[1];
        assert.ok(token);
        answer(token, "synced");
        act(() => {
          const items = [{ ...offer, provider }];
          search?.update(provider, { status: "found", items });
          search?.done(items);
        });
        assert.equal(done.mock.callCount(), 1);
        // The place was shown to be the user's, not only priced.
        assert.equal(
          String(done.mock.calls[0]?.arguments.slice(0, 2)),
          "false,false",
        );
      }
      act(() => renderer.unmount());
    }
  });

test("the first sync takes all seven stores, Instamart last", () => {
  const savedArea = { pin: "400001", locality: "Sample Area" };
  const { renderer, find } = renderScreen(
    "App",
    {},
    {
      "./Cart.tsx": {
        useCart: () => ({ cart: [], ready: true, savedArea }),
      },
      "./Stores": {
        useConnected: () => ({ firstRun: true, states: {}, connected: [] }),
        HiddenPages: "jobs",
        StorePage: "page",
        ConnectStores: "chooser",
      },
      ...withInstamart,
    },
  );
  act(() => find("chooser").props.syncAll());
  const { pending } = find("chooser").props;
  assert.equal(new Set(pending).size, 7);
  assert.equal(pending.at(-1), "instamart");
  act(() => renderer.unmount());
});

test("the clear button gives the search box the focus only after it is empty", async () => {
  const focused: string[] = [];
  const app = renderScreen(
    "App",
    {},
    {
      textInput: {
        focus: () => focused.push(app.find("TextInput").props.value),
      },
    },
  );
  act(() => app.find("TextInput").props.onChangeText("milk"));
  app.press("Clear search");
  assert.equal(focused.length, 0);
  await act(async () => {
    for (let tries = 0; tries < 50 && !focused.length; tries++)
      await new Promise((resolve) => setTimeout(resolve, 5));
  });
  assert.equal(focused.length, 1);
  assert.equal(focused[0], "");
  act(() => app.renderer.unmount());
});

test("on Android, focusing the search box selects its word, and typing never selects again", () => {
  const app = renderScreen("App", {});
  const box = () => app.find("TextInput").props;
  assert.equal(box().selectTextOnFocus, true);
  act(() => box().onFocus());
  assert.equal(box().selectTextOnFocus, false);
  act(() => box().onChangeText("m"));
  assert.equal(box().selectTextOnFocus, false);
  act(() => box().onBlur());
  assert.equal(box().value, "m");
  assert.equal(box().selectTextOnFocus, true);
  act(() => app.renderer.unmount());

  const phone = renderScreen("App", {}, { ios: true });
  act(() => phone.find("TextInput").props.onFocus());
  assert.equal(phone.find("TextInput").props.selectTextOnFocus, true);
  act(() => phone.renderer.unmount());
});

/** The app on Android. `back` gives Back to the top layer first, as Android gives it to an open Modal. */
function android(storesState: Record<string, unknown> = {}) {
  const listeners: (() => boolean)[] = [];
  const alert = test.mock.fn(
    (
      _title: string,
      _text: string,
      _buttons: { text: string; onPress?: () => void }[],
      _options: { cancelable?: boolean },
    ) => {},
  );
  const exitApp = test.mock.fn();
  const { code } = transformSync(
    readFileSync(new URL("../back.ts", import.meta.url), "utf8"),
    { loader: "ts", format: "cjs" },
  );
  const back = { exports: {} };
  runInNewContext(code, {
    Date,
    module: back,
    require: (id: string) =>
      id === "react"
        ? require(id)
        : {
            Alert: { alert },
            BackHandler: {
              exitApp,
              addEventListener: (_event: string, listener: () => boolean) => {
                listeners.push(listener);
                return {
                  remove: () =>
                    listeners.splice(listeners.indexOf(listener), 1),
                };
              },
            },
          },
  });
  let search!: Parameters<typeof startSearch>[0];
  const cancel = test.mock.fn();
  const updateCart = test.mock.fn();
  // The same object on every render, as in the app: another one would set the area again each time.
  const savedArea = { pin: "110001", locality: "Sample Area" };
  const app = renderScreen(
    "App",
    {},
    {
      "./back": back.exports,
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel, end() {} };
        },
      },
      "./Cart.tsx": {
        useCart: () => ({
          cart: lines,
          ready: true,
          savedArea,
          update: updateCart,
        }),
        CartSheet: "Cart",
      },
      "./Stores": {
        useConnected: () => ({
          connected: stores,
          states: {},
          record() {},
          connect() {},
          ...storesState,
        }),
        HiddenPages: "jobs",
        ConnectStores: "chooser",
        StorePage: "page",
        Results: "results",
      },
    },
  );
  const shows = (type: string) =>
    app.renderer.root.findAll((node) => String(node.type) === type).length > 0;
  const layers = ["map-picker", "chooser", "Cart", "add-sheet", "page"];
  const layer = () =>
    app.renderer.root.findAll(
      (node) =>
        layers.includes(String(node.type)) &&
        node.props.close &&
        !node.props.background,
    )[0];
  return {
    ...app,
    top: () => layer()?.type,
    listeners,
    alert,
    exitApp,
    cancel,
    updateCart,
    shows,
    answer: (...args: Parameters<typeof search.update>) =>
      act(() => search.update(...args)),
    back: () => {
      const top = layer();
      let handled = true;
      act(() => {
        if (top) top.props.close();
        else handled = listeners.some((listener) => listener());
      });
      return handled;
    },
    search: (text: string) => {
      act(() => app.find("TextInput").props.onChangeText(text));
      app.press("Compare prices");
    },
  };
}
const foundMilk = { status: "found" as const, items: [offer] };

test("Back goes from the results to home, and only home leaves the app", () => {
  const app = android();
  assert.equal(app.back(), false);
  app.search("milk");
  app.answer("blinkit", foundMilk);
  assert.equal(app.find("list").props.count, 1);
  assert.equal(app.shows("home"), false);
  const cancelled = app.cancel.mock.callCount();
  assert.equal(app.back(), true);
  assert.ok(app.shows("home"));
  assert.equal(app.shows("results"), false);
  assert.equal(app.find("list").props.count, 0);
  assert.equal(app.find("TextInput").props.value, "");
  assert.equal(app.cancel.mock.callCount(), cancelled + 1);
  assert.equal(app.updateCart.mock.callCount(), 0);
  assert.equal(app.back(), false);
  assert.equal(app.alert.mock.callCount(), 0);
  act(() => app.renderer.unmount());
});

test("a shown card keeps its place while stores still answer; a new search or sort orders all of them", () => {
  let search!: Parameters<typeof startSearch>[0];
  const connected = ["blinkit", "zepto", "jiomart"];
  const savedArea = { pin: "110001", locality: "Sample Area" };
  const app = renderScreen(
    "App",
    {},
    {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel() {}, end() {} };
        },
      },
      "./Cart.tsx": {
        useCart: () => ({ cart: [], ready: true, savedArea, update() {} }),
        CartSheet: "Cart",
      },
      "./Stores": {
        useConnected: () => ({ connected, states: {}, record() {} }),
        HiddenPages: "jobs",
        Results: "results",
      },
      "./useAssistant": {
        useAssistant: () => ({}),
        useProducts: (
          items: ReviewItem[],
          connected: Provider[],
          unconfirmed: Provider[],
          _ask: unknown,
          query: string,
        ) => ({
          products: shopping.productsByName(
            items,
            connected,
            unconfirmed,
            query,
          ),
        }),
      },
    },
  );
  const cards = () => {
    const { count, tile } = app.find("list").props;
    return Array.from({ length: count }, (_, index) => {
      const [pack] = tile(index).props.product.packs;
      return `${pack.items[0].label} ${pack.items[0].priceInr}`;
    });
  };
  const answer = (provider: Provider, ...goods: [string, string][]) =>
    act(() =>
      search.update(provider, {
        status: "found",
        items: goods.map(([label, priceInr]) => ({
          ...offer,
          id: `${provider}:${label}`,
          provider,
          label,
          priceInr,
        })),
      }),
    );
  const answers = () => {
    answer("blinkit", ["Farm Milk Rich Cream", "40"], ["Dairy Milk Two", "30"]);
    const first = cards();
    answer("zepto", ["Milk", "20"], ["Farm Milk Rich Cream", "10"]);
    const second = cards();
    answer("jiomart", ["Milk A", "5"]);
    return [first, second, cards()];
  };
  act(() => app.find("TextInput").props.onChangeText("milk"));
  app.press("Compare prices");
  assert.deepEqual(answers(), [
    ["Dairy Milk Two 30", "Farm Milk Rich Cream 40"],
    ["Dairy Milk Two 30", "Farm Milk Rich Cream 10", "Milk 20"],
    ["Dairy Milk Two 30", "Farm Milk Rich Cream 10", "Milk 20", "Milk A 5"],
  ]);
  const sort = (by: string) => act(() => app.find("filters").props.setSort(by));
  const byPrice = [
    "Milk A 5",
    "Farm Milk Rich Cream 10",
    "Milk 20",
    "Dairy Milk Two 30",
  ];
  sort("Relevance");
  assert.deepEqual(cards(), [
    "Milk 20",
    "Milk A 5",
    "Dairy Milk Two 30",
    "Farm Milk Rich Cream 10",
  ]);
  sort("Price");
  assert.deepEqual(cards(), byPrice);
  // The same words again are a new search, with the sort still on.
  app.press("Compare prices");
  assert.deepEqual(cards(), []);
  assert.deepEqual(answers(), [
    ["Dairy Milk Two 30", "Farm Milk Rich Cream 40"],
    ["Dairy Milk Two 30", "Farm Milk Rich Cream 10", "Milk 20"],
    ["Dairy Milk Two 30", "Farm Milk Rich Cream 10", "Milk 20", "Milk A 5"],
  ]);
  // Another tap on the chosen sort puts the late ones in order.
  sort("Price");
  assert.deepEqual(cards(), byPrice);
  // A brand taken out and put back moves nothing.
  answer("zepto", ["Dairy Milk Cheap", "1"]);
  act(() => app.find("filters").props.openBrands());
  act(() => app.find("brands").props.choose("Dairy"));
  assert.deepEqual(cards(), ["Dairy Milk Two 30", "Dairy Milk Cheap 1"]);
  act(() => app.find("brands").props.choose(undefined));
  assert.deepEqual(cards(), [...byPrice, "Dairy Milk Cheap 1"]);
  // Close matches wait for the stores that may still have every word, and stand below them with any sort.
  act(() => app.find("TextInput").props.onChangeText("dairy lactofree milk"));
  app.press("Compare prices");
  answer("blinkit", ["Dairy Milk Two", "3"], ["Butter Cookies", "1"]);
  assert.deepEqual(cards(), []);
  answer("zepto", ["Dairy Lactofree Milk", "50"], ["Milk", "2"]);
  assert.deepEqual(cards(), ["Dairy Lactofree Milk 50"]);
  answer("jiomart", ["Bread", "5"]);
  const ordered = ["Dairy Lactofree Milk 50", "Dairy Milk Two 3"];
  assert.deepEqual(cards(), ordered);
  sort("Price");
  assert.deepEqual(cards(), ordered);
  const { results } = app.find("results").props;
  assert.equal(results.blinkit.close, true);
  assert.equal(results.zepto.close, undefined);
  assert.equal(results.jiomart.others, true);
  // A page that left the search says so in its row, and only in the user's own search.
  app.press("Compare prices");
  act(() =>
    search.update("jiomart", {
      status: "attention",
      reason: "error",
      left: true,
      url: "https://www.jiomart.com/products?q=milk",
    }),
  );
  assert.equal(app.find("results").props.results.jiomart.reason, "noList");
  act(() => app.renderer.unmount());
});

test("a store that answers after Back doesn’t bring the results back", () => {
  const app = android();
  app.search("milk");
  app.back();
  app.answer("blinkit", foundMilk);
  assert.ok(app.shows("home"));
  assert.equal(app.shows("results"), false);
  assert.equal(app.find("list").props.count, 0);
  act(() => app.renderer.unmount());
});

test("after Back, a store that connects again starts no empty search", () => {
  const app = android();
  app.press("Connect your stores. 2 of 6 connected");
  act(() => app.find("chooser").props.syncAll());
  app.back();
  app.search("milk");
  app.answer("blinkit", foundMilk);
  app.back();
  const setUp = app.renderer.root.findAll(
    (node) => String(node.type) === "page",
  );
  const blinkit = setUp.find(
    (node) => node.props.page.provider === "blinkit",
  )?.props;
  assert.ok(blinkit);
  act(() => blinkit.done());
  assert.ok(app.shows("home"));
  assert.doesNotMatch(
    JSON.stringify(app.renderer.toJSON()),
    /Enter a grocery to compare/,
  );
  act(() => app.renderer.unmount());
});

test("Back closes what lies on top first, one layer at a time", () => {
  const app = android();
  app.search("milk");
  app.answer("blinkit", foundMilk);
  app.press("Connect your stores. 2 of 6 connected");
  act(() =>
    app.find("chooser").props.open({
      provider: "blinkit",
      uri: "https://blinkit.com/",
      mode: "session",
    }),
  );
  assert.equal(app.top(), "page");
  app.back();
  assert.equal(app.top(), "chooser");
  app.back();
  assert.equal(app.top(), undefined);
  assert.ok(app.shows("results"));
  app.back();
  assert.ok(app.shows("home"));
  assert.equal(app.back(), false);
  act(() => app.renderer.unmount());
});

test("Back on home asks before it leaves a running set-up, once, and never stops it", () => {
  const app = android();
  app.press("Connect your stores. 2 of 6 connected");
  act(() => app.find("chooser").props.syncAll());
  const waiting = () => {
    app.press("Connect your stores. 2 of 6 connected");
    const { pending } = app.find("chooser").props;
    app.back();
    return pending.length;
  };
  app.back();
  assert.equal(waiting(), 6);
  assert.equal(app.back(), true);
  assert.equal(app.back(), true);
  assert.equal(app.alert.mock.callCount(), 1);
  const [title, , buttons, options] =
    app.alert.mock.calls[0]?.arguments ?? assert.fail();
  assert.equal(title, "Stores are still being set up");
  assert.equal(options.cancelable, true);
  assert.equal(buttons.map((button) => button.text).join(), "Stay,Leave");
  buttons[0]?.onPress?.();
  assert.equal(app.exitApp.mock.callCount(), 0);
  buttons[1]?.onPress?.();
  assert.equal(app.exitApp.mock.callCount(), 1);
  assert.equal(waiting(), 6);

  // Stores that finished, failed or wait for a sign-in no longer count.
  for (let left = 7; left > 0; left--) {
    const page = app.renderer.root.findAll(
      (node) => String(node.type) === "page",
    )[0]?.props;
    act(() =>
      left % 2
        ? page?.done()
        : page?.unverified("login", {
            status: "attention",
            reason: "login",
            url: "https://example.org/",
          }),
    );
  }
  assert.equal(waiting(), 0);
  assert.equal(app.back(), false);
  assert.equal(app.alert.mock.callCount(), 1);
  act(() => app.renderer.unmount());
});

test("the app stops listening for Back when it goes away", () => {
  const app = android();
  assert.equal(app.listeners.length, 1);
  app.search("milk");
  assert.equal(app.listeners.length, 1);
  act(() => app.renderer.unmount());
  assert.equal(app.listeners.length, 0);
});

test("locality or PIN changes queue all stores; display-only edits do not", () => {
  const savedArea = { pin: "400001", locality: "Sample Area" };
  const savePin = test.mock.fn(async () => true);
  const reset = test.mock.fn();
  const connect = test.mock.fn();
  const { renderer, press, find } = renderScreen(
    "App",
    {},
    {
      "./Cart.tsx": {
        useCart: () => ({
          cart: [],
          ready: true,
          savedArea,
          savePin,
          update() {},
        }),
      },
      "./location": require("../location.ts"),
      "./Stores": {
        useConnected: () => ({
          states: {},
          connected: [],
          reset,
          connect,
          record: () => {},
        }),
        HiddenPages: "jobs",
        StorePage: "page",
        ConnectStores: "chooser",
      },
    },
  );
  press("Delivery PIN 400001. Change PIN");
  act(() => find("map-picker").props.manual());
  const fill = (accessibilityLabel: string, value: string) =>
    act(() =>
      renderer.root
        .findByProps({ accessibilityLabel })
        .props.onChangeText(value),
    );
  fill("Label (optional, e.g. Home)", "Home");
  press("Sync to stores");
  assert.equal(savePin.mock.callCount(), 1);
  assert.equal(reset.mock.callCount(), 0);
  const jobs = () =>
    renderer.root.findAll((node) => String(node.type) === "page");
  assert.equal(jobs().length, 0);
  press("Delivery PIN 400001. Change PIN");
  act(() => find("map-picker").props.manual());
  fill("Area or locality", "Another Area");
  press("Sync to stores");
  assert.equal(reset.mock.callCount(), 1);
  assert.equal(jobs().length, 2);
  assert.equal(jobs()[0]?.props.locality, "Another Area");
  const previous = jobs()[0]?.props;
  assert.ok(previous);
  press("Delivery PIN 400001. Change PIN");
  act(() => find("map-picker").props.manual());
  fill("Six-digit Indian PIN", "560001");
  press("Sync to stores");
  assert.equal(savePin.mock.callCount(), 3);
  assert.equal(reset.mock.callCount(), 2);
  assert.equal(jobs().length, 2);
  assert.equal(jobs()[0]?.props.page.provider, "blinkit");
  assert.equal(jobs()[0]?.props.pin, "560001");
  act(() => previous.done());
  assert.equal(jobs()[0]?.props.page.provider, "blinkit");
  act(() => jobs()[0]?.props.unverified("address"));
  assert.equal(connect.mock.callCount(), 0);
  for (const provider of [
    "zepto",
    "bigbasket",
    "amazon-now",
    "flipkart-minutes",
    "jiomart",
  ]) {
    const job = jobs()[0];
    assert.equal(job?.props.page.provider, provider);
    assert.equal(job?.props.page.mode, "address");
    assert.equal(job?.props.background, true);
    act(() => job?.props.done());
  }
  assert.equal(jobs().length, 0);
  assert.equal(connect.mock.callCount(), 5);
  assert.equal(find("chooser").props.area.pin, "560001");
  act(() => find("chooser").props.syncAll());
  const fail = (outcome: object = { status: "timed_out" }) =>
    act(() => jobs()[0]?.props.unverified("retry", outcome));
  // Only a store that didn't answer is tried once more.
  fail();
  assert.equal(jobs()[0]?.props.page.provider, "zepto");
  fail();
  for (let i = 0; i < 4; i++) act(() => jobs()[0]?.props.close());
  assert.equal(jobs()[0]?.props.page.provider, "blinkit");
  fail({ status: "attention", reason: "unreadable" });
  assert.equal(jobs()[0]?.props.page.provider, "zepto");
  fail();
  assert.equal(jobs().length, 0);
  act(() => renderer.unmount());
});

test("product thumbnails keep their footprint and a silent placeholder on load failure", () => {
  const { renderer, find } = renderScreen(
    "ProductImage",
    { provider: "blinkit", uri: "https://cdn.grofers.com/milk.jpg" },
    {},
    "ProductImage",
  );
  const tile = find("View");
  assert.equal(tile.props.style.width, 68);
  assert.equal(tile.props.style.height, 68);
  assert.equal(tile.props.accessibilityElementsHidden, true);
  assert.equal(find("Image").props.accessibilityIgnoresInvertColors, true);
  assert.equal(find("Image").props.resizeMode, "contain");
  assert.ok(find("icon"));
  act(() => find("Image").props.onLoad());
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "icon").length,
    0,
  );
  act(() => find("Image").props.onError());
  assert.ok(find("icon"));
  assert.ok(find("View") === tile, "the tile stays mounted");
  act(() => renderer.unmount());
});

test("visible store failures discard the failing URL and disable reconciliation", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  for (const name of ["Stores", "Shop"] as const) {
    const uri = "https://blinkit.com/";
    const modal = renderScreen(
      name,
      {
        page: { provider: "blinkit", mode: "checkout", uri },
        reconcile: () => assert.fail("must not reconcile"),
        initialPin: "",
      },
      {},
      name === "Shop" ? "default" : "StorePage",
    );
    const web = modal.find("web").props;
    act(() => web.onLoad({ nativeEvent: { url: uri } }));
    act(() =>
      web.onError({
        nativeEvent: {
          url: `${uri}?private-marker`,
          description: "private-marker",
        },
      }),
    );
    const rendered = JSON.stringify(modal.renderer.toJSON());
    assert.match(
      rendered,
      name === "Shop" ? /Close and retry/ : /before you pay again/,
    );
    assert.doesNotMatch(rendered, /private-marker/);
    if (name === "Stores") {
      const { disabled, accessibilityHint } = modal.renderer.root.findByProps({
        accessibilityLabel: "I checked my cart on Blinkit",
      }).props;
      assert.equal(disabled, true);
      // A grey button says why.
      assert.equal(accessibilityHint, "Blinkit isn’t loaded");
      assert.match(rendered, /Blinkit isn’t loaded/);
      assert.doesNotMatch(rendered, /children":\["I checked my cart on/);
    }
    act(() => modal.renderer.unmount());
  }
  assert.doesNotMatch(
    JSON.stringify(warn.mock.calls.map((call) => call.arguments)),
    /private-marker/,
  );
});

test("at checkout the bar names the real host of a page that isn’t the store’s", () => {
  const { find, renderer } = renderScreen(
    "Stores",
    {
      page: {
        provider: "zepto",
        mode: "checkout",
        uri: cart.CHECKOUT_PAGES.zepto.url,
      },
    },
    {},
    "StorePage",
  );
  const bar = (url: string, begins = true) => {
    const web = () => find("web").props;
    const nativeEvent = { url };
    if (begins) act(() => web().onLoadStart({ nativeEvent }));
    act(() => web().onLoad({ nativeEvent }));
    act(() => web().onNavigationStateChange?.({ url }));
    const title = renderer.root.findByProps({ accessibilityRole: "header" });
    // Nothing of a long host is cut off.
    assert.equal(title.props.numberOfLines, undefined);
    return title.props.children;
  };
  const pay = "Pay on Zepto";
  for (const url of [
    "https://www.zepto.com/?cart=open",
    "https://zepto.com/",
    "https://accounts.zepto.com/login",
  ])
    assert.equal(bar(url), pay, url);
  for (const [url, host] of [
    ["https://www.zepto.com.example.org/pay", "www.zepto.com.example.org"],
    ["https://notzepto.com/", "notzepto.com"],
    ["https://example.org/www.zepto.com", "example.org"],
    ["https://example.org/a@www.zepto.com/", "example.org"],
    ["https://www.zepto.com@example.org/", "example.org"],
    ["https://pages.razorpay.com/anybody", "pages.razorpay.com"],
    ["https://api.razorpay.com/v1/checkout", "api.razorpay.com"],
    ["https://pgi.billdesk.com/pay", "pgi.billdesk.com"],
    ["https://www.blinkit.com/", "www.blinkit.com"],
  ] as const) {
    assert.equal(bar(url), host);
    assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /pay on Zepto/i);
    // The store's name is only the small line below.
    renderer.root.findByProps({ children: "For your Zepto order" });
  }
  const links = ["about:blank", "upi://pay?am=1", "intent://pay#Intent;end"];
  for (const url of links) assert.equal(bar(url, false), "www.blinkit.com");
  assert.equal(bar("https://www.zepto.com/"), pay);
  for (const url of links) assert.equal(bar(url, false), pay);
  act(() => renderer.unmount());
});

test("only the page the user pays on opens the bank's pages and payment apps", () => {
  const start = "https://blinkit.com/";
  for (const mode of ["checkout", "buy", "session", "address", "connect"]) {
    const confirmExternal = test.mock.fn();
    const { find, renderer } = renderScreen(
      "Stores",
      { page: { provider: "blinkit", mode, uri: start } },
      {
        "./ui": {
          design: {},
          palette: {},
          Button: "button",
          Bar: "bar",
          Icon: "icon",
          confirmExternal,
        },
        "./session": require("../session.ts"),
      },
      "StorePage",
    );
    const asks = (url: string, isTopFrame?: boolean) =>
      find("web").props.onShouldStartLoadWithRequest({ url, isTopFrame });
    const paying = mode === "checkout";
    for (const url of [
      "https://gateway.example/pay",
      "https://acs.bank.example/3ds",
    ])
      assert.equal(asks(url, true), paying, `${mode} ${url}`);
    assert.equal(asks(`${start}paid`, true), true, "the way back");
    assert.equal(confirmExternal.mock.callCount(), paying ? 0 : 2, mode);
    confirmExternal.mock.resetCalls();
    const before = find("web").props.source.uri;
    for (const top of [true, false, undefined]) {
      assert.equal(asks("phonepe://pay?am=1", top), false);
      confirmExternal.mock.calls.at(-1)?.arguments[2]?.(false);
      assert.equal(asks("custom://open", top), false);
    }
    assert.deepEqual(
      confirmExternal.mock.calls.map((call) => [...call.arguments].slice(0, 2)),
      paying ? Array(3).fill(["phonepe://pay?am=1", "PhonePe"]) : [],
      mode,
    );
    // The page the user pays on stays as it is.
    assert.equal(find("web").props.source.uri, before);
    act(() => renderer.unmount());
  }
});

test("a payment window that can't work is told in plain words, and the store's page stays", () => {
  for (const mode of ["checkout", "buy"]) {
    const alert = test.mock.fn();
    const confirmExternal = test.mock.fn();
    const uri = cart.CHECKOUT_PAGES.blinkit.url;
    const { find, renderer } = renderScreen(
      "Stores",
      { page: { provider: "blinkit", mode, uri } },
      {
        alert,
        "./ui": {
          design: {},
          palette: {},
          Button: "button",
          Bar: "bar",
          Icon: "icon",
          confirmExternal,
        },
      },
      "StorePage",
    );
    const opensWindow = (targetUrl?: string) => {
      act(() => find("web").props.onOpenWindow({ nativeEvent: { targetUrl } }));
      return [alert.mock.callCount(), confirmExternal.mock.callCount()];
    };
    const pays = mode === "checkout";
    for (const url of [
      "https://gateway.example/window",
      "https://api.razorpay.com/window",
      "about:blank",
      "",
    ]) {
      alert.mock.resetCalls();
      confirmExternal.mock.resetCalls();
      const asked = !pays && url.startsWith("https:") ? 1 : 0;
      assert.deepEqual(opensWindow(url), [pays ? 1 : 0, asked], url);
      assert.equal(find("web").props.source.uri, uri, url);
      if (pays)
        assert.match(
          String(alert.mock.calls[0]?.arguments),
          // It may be the store's help just as well: only a user who is paying is told to pay another way.
          /^This can’t open here,.*its own window.*on iPhone yet\. If you haven’t paid yet, choose another way to pay on this page/,
        );
    }
    alert.mock.resetCalls();
    confirmExternal.mock.resetCalls();
    assert.deepEqual(opensWindow("phonepe://pay?am=1"), [0, pays ? 1 : 0]);
    assert.deepEqual(opensWindow("custom://open"), [0, pays ? 1 : 0]);
    assert.equal(find("web").props.source.uri, uri);
    // The store's own window stays the store's page, as before.
    opensWindow("https://blinkit.com/login");
    assert.equal(alert.mock.callCount(), 0);
    assert.equal(find("web").props.source.uri, "https://blinkit.com/login");
    act(() => renderer.unmount());
  }
});

/** A checkout as the phone shows it: `at` opens a page the way the web view reports it. */
function checkout(
  ios: boolean,
  { props = {}, ...overrides }: Record<string, unknown> = {},
) {
  const uri = cart.CHECKOUT_PAGES.blinkit.url;
  const calls: string[] = [];
  const confirmExternal = test.mock.fn();
  type Said = [
    string,
    string,
    { text: string; onPress?: () => void }[],
    { cancelable?: boolean; onDismiss?: () => void }?,
  ];
  const asked: Said[] = [];
  const screen = renderScreen(
    "Stores",
    {
      page: { provider: "blinkit", mode: "checkout", uri },
      close: () => calls.push("close"),
      unverified: () => calls.push("unverified"),
      limited: (reason: string) => calls.push(reason),
      ...(props as object),
    },
    {
      "./ui": {
        design: { ios },
        palette: {},
        Button: "button",
        Bar: "bar",
        Icon: "icon",
        confirmExternal,
      },
      "./session": require("../session.ts"),
      alert: (...said: Said) => asked.push(said),
      ...overrides,
    },
    "StorePage",
    false,
    { injectJavaScript() {}, goBack: () => calls.push("goBack") },
  );
  const { find, renderer } = screen;
  const web = () => find("web").props;
  const starts = (url: string) => {
    act(() => web().onLoadStart({ nativeEvent: { url } }));
    // react-native-webview passes both on to this one too.
    act(() => web().onNavigationStateChange?.({ url }));
  };
  const loads = (url: string, loading = false) => {
    act(() => web().onLoad({ nativeEvent: { url, loading } }));
    act(() => web().onNavigationStateChange?.({ url }));
  };
  return {
    ...screen,
    uri,
    calls,
    confirmExternal,
    /** The questions this page put itself. */
    asked,
    /** Answers the last one; without a button it is Android's back on the question. */
    answers: (button?: string) =>
      act(() => {
        const [, , buttons, options] = asked.at(-1) ?? assert.fail("not asked");
        if (!button) return options?.onDismiss?.();
        const { onPress } =
          buttons.find(({ text }) => text === button) ?? assert.fail(button);
        onPress?.();
      }),
    back: () => act(() => find("Modal").props.onRequestClose()),
    /** The user's finger on the store's page. */
    touches: () =>
      act(() => {
        const [view] = renderer.root.findAll((node) => node.props.onTouchStart);
        view?.props.onTouchStart();
      }),
    web,
    starts,
    loads,
    at(url: string) {
      starts(url);
      loads(url);
    },
    text: () => JSON.stringify(renderer.toJSON()),
    title: () =>
      renderer.root.findByProps({ accessibilityRole: "header" }).props.children,
    /** Which page this is: a new one was asked for anew and has nothing to go back to. */
    page: () => renderer.root.find((node) => String(node.type) === "web"),
  };
}
const GATEWAY = "https://gateway.example/pay";
const BANK = "https://acs.bank.example/3ds";
const DOUBT =
  /If you were paying, check your Blinkit orders or your bank before you pay again\./;

test("the way back from a payment page asks for the store's page anew and goes back to no page", () => {
  for (const ios of [true, false])
    for (const way of ["back", "button"]) {
      const ui = checkout(ios, { props: { reconcile() {} } });
      ui.at(ui.uri);
      ui.at(GATEWAY);
      ui.at(BANK);
      // A cart can't be checked on a bank's page.
      assert.doesNotMatch(ui.text(), /I checked my cart/);
      const old = ui.page();
      if (way === "back") ui.back();
      else ui.press("Back to Blinkit");
      ui.answers("Leave");
      assert.notEqual(ui.page(), old, "a web view without a history");
      assert.equal(ui.web().source.uri, ui.uri);
      assert.equal(ui.title(), "Pay on Blinkit");
      assert.deepEqual(ui.calls, []);
      ui.at(ui.uri);
      assert.equal(
        ui.renderer.root.findByProps({
          accessibilityLabel: "I checked my cart on Blinkit",
        }).props.disabled,
        false,
      );
      assert.doesNotMatch(ui.text(), /Back to/);
      // At the store Android's back leads out, as before.
      act(() => ui.find("Modal").props.onRequestClose());
      assert.deepEqual(ui.calls, ["close"]);
      act(() => ui.renderer.unmount());
    }
});

test("every way off a payment page asks once before the page is lost, and Stay touches nothing", () => {
  type Ui = ReturnType<typeof checkout>;
  const ways = {
    back: (ui: Ui) => ui.back(),
    button: (ui: Ui) => ui.press("Back to Blinkit"),
    close: (ui: Ui) => ui.press("Close Blinkit"),
  };
  for (const ios of [true, false])
    for (const [way, off] of Object.entries(ways)) {
      let now = 1_000_000;
      const clock = test.mock.method(Date, "now", () => now);
      const what = `${ios} ${way}`;
      const ui = checkout(ios);
      const taps = (url: string) => {
        const { onShouldStartLoadWithRequest } = ui.web();
        const request = { url, isTopFrame: true };
        assert.equal(onShouldStartLoadWithRequest(request), false);
        return ui.confirmExternal.mock.callCount();
      };
      ui.at(ui.uri);
      ui.at(GATEWAY);
      const old = ui.page();
      const seen = ui.text();
      const stands = () => {
        assert.equal(ui.page(), old, what);
        assert.equal(ui.text(), seen, what);
        assert.deepEqual(ui.calls, [], what);
      };
      off(ui);
      off(ui);
      assert.equal(ui.asked.length, 1, `${what}: a tap twice asks once`);
      const [title, note, buttons] = ui.asked[0] ?? assert.fail(what);
      assert.equal(title, "Leave this payment?");
      assert.equal(
        note,
        "This page can’t be opened again. If you may have paid, check your Blinkit orders or your bank first.",
      );
      assert.equal(buttons.map(({ text }) => text).join(), "Stay,Leave");
      stands();
      // The page goes on meanwhile: nothing it wants is asked about over this question.
      assert.equal(taps("upi://pay?am=1"), 0);
      assert.equal(taps("tel:1800"), 0);
      for (const answer of ["Stay", undefined]) {
        ui.answers(answer);
        stands();
        const count = ui.confirmExternal.mock.callCount();
        assert.equal(taps("upi://pay?am=1"), count + 1, what);
        assert.equal(taps("tel:1800"), count + 1, "one question at a time");
        ui.confirmExternal.mock.calls[count]?.arguments[2](false);
        stands();
        off(ui);
        assert.equal(ui.asked.length, answer ? 2 : 3, what);
      }
      // A question that got lost locks nobody in.
      now += 2000;
      off(ui);
      assert.equal(ui.asked.length, 4, what);
      ui.answers("Leave");
      if (way === "close") assert.deepEqual(ui.calls, ["close"]);
      else {
        assert.notEqual(ui.page(), old);
        assert.deepEqual(ui.calls, []);
      }
      clock.mock.restore();
      act(() => ui.renderer.unmount());
    }
});

test("no question before leaving a page that didn't load on Android, or the store's own after a payment", () => {
  for (const ios of [true, false]) {
    const ui = checkout(ios);
    ui.at(ui.uri);
    if (!ios) {
      ui.at(GATEWAY);
      act(() => ui.web().onError({ nativeEvent: { url: BANK } }));
      ui.back();
      assert.equal(ui.asked.length, 0);
      assert.match(ui.text(), DOUBT);
      ui.at(ui.uri);
    }
    // A payment page after it is asked about again.
    ui.at(GATEWAY);
    ui.back();
    assert.equal(ui.asked.length, 1);
    ui.answers("Stay");
    ui.at(`${ui.uri}paid`);
    ui.press("Close Blinkit");
    assert.equal(ui.asked.length, 1);
    assert.deepEqual(ui.calls, ["close"]);
    act(() => ui.renderer.unmount());
  }
});

test("on iPhone a payment page stays when its next page doesn't load, so leaving it still asks", () => {
  for (const off of ["back", "Back to Blinkit", "Close Blinkit"]) {
    const ui = checkout(true);
    const leaves = () => (off === "back" ? ui.back() : ui.press(off));
    // iOS names the page before, which is still there.
    const fails = (from: string, to: string) => {
      ui.starts(to);
      act(() => ui.web().onError({ nativeEvent: { url: from } }));
    };
    ui.at(ui.uri);
    ui.at(GATEWAY);
    const old = ui.page();
    fails(GATEWAY, BANK);
    assert.equal(ui.title(), "gateway.example");
    assert.match(ui.text(), /The next page didn’t load\./);
    assert.match(ui.text(), DOUBT);
    leaves();
    assert.equal(ui.asked.at(-1)?.[0], "Leave this payment?", off);
    ui.answers("Stay");
    assert.equal(ui.page(), old, off);
    assert.deepEqual(ui.calls, [], off);
    act(() => ui.renderer.unmount());
  }
  // The store's own page is the one that stayed: nothing is lost with it.
  const ui = checkout(true);
  ui.at(ui.uri);
  ui.starts(GATEWAY);
  act(() => ui.web().onError({ nativeEvent: { url: ui.uri } }));
  ui.press("Close Blinkit");
  assert.equal(ui.asked.length, 0);
  assert.deepEqual(ui.calls, ["close"]);
  act(() => ui.renderer.unmount());
});

test("on Android the late start of a page that didn't load brings no question back, and every real load does", () => {
  const DEAD = "https://dead.example/pay";
  for (const [then, next, asks] of [
    ["the late start", ["start"], 0],
    ["the same page tried once more", ["start", "start"], 1],
    ["no late start, and the page loads", ["load"], 1],
    ["another page", ["other"], 1],
  ] as const) {
    const ui = checkout(false);
    ui.at(ui.uri);
    ui.at(GATEWAY);
    // As an Android phone tells it: end, error, and only then the start.
    ui.loads(DEAD);
    act(() => ui.web().onError({ nativeEvent: { url: DEAD } }));
    for (const step of next) {
      if (step === "load") ui.loads(DEAD);
      else ui.starts(step === "other" ? BANK : DEAD);
    }
    if (!asks) assert.match(ui.text(), /This page didn’t load\./);
    ui.back();
    assert.equal(ui.asked.length, asks, then);
    if (!asks) assert.match(ui.text(), DOUBT);
    act(() => ui.renderer.unmount());
  }
});

test("on Android the store's page is there once its load ends, whatever the progress says", () => {
  const ui = checkout(false);
  ui.at(ui.uri);
  ui.at(GATEWAY);
  ui.back();
  ui.answers("Leave");
  ui.starts(ui.uri);
  ui.loads(ui.uri, true);
  ui.touches();
  ui.starts(`${ui.uri}pay`);
  assert.doesNotMatch(ui.text(), DOUBT);
  act(() => ui.renderer.unmount());
});

test("after leaving a payment the store's fresh page says to check first, until the user goes on there", () => {
  for (const ios of [true, false]) {
    const ui = checkout(ios, { props: { reconcile() {} } });
    ui.at(ui.uri);
    ui.at(GATEWAY);
    ui.back();
    ui.answers("Leave");
    // Android tells a move without a load as a start, iOS as an end.
    const moves = (url: string) => (ios ? ui.loads(url) : ui.starts(url));
    // Its own load, a finger on it meanwhile and the moves it makes by itself leave the words alone.
    ui.starts(ui.uri);
    ui.touches();
    ui.loads(ui.uri);
    moves(`${ui.uri}?cart=open`);
    assert.match(ui.text(), DOUBT);
    assert.doesNotMatch(ui.text(), /Back to|didn’t load|has a problem/);
    ui.renderer.root.findByProps({
      accessibilityLabel: "I checked my cart on Blinkit",
    });
    // A touch alone is no step yet.
    ui.touches();
    assert.match(ui.text(), DOUBT);
    moves(`${ui.uri}pay`);
    assert.doesNotMatch(ui.text(), DOUBT);
    act(() => ui.renderer.unmount());
  }
});

test("on iPhone a finger on the store's page while it still loads leaves the words after a payment alone", () => {
  const ui = checkout(true);
  ui.at(ui.uri);
  ui.at(GATEWAY);
  ui.back();
  ui.answers("Leave");
  ui.starts(ui.uri);
  // The page changes its own address before it is all there: iOS calls that a load.
  ui.loads(`${ui.uri}?cart=open`, true);
  ui.touches();
  ui.loads(ui.uri);
  assert.match(ui.text(), DOUBT);
  ui.touches();
  ui.loads(`${ui.uri}pay`);
  assert.doesNotMatch(ui.text(), DOUBT);
  act(() => ui.renderer.unmount());
});

test("trouble on the store's page after a payment takes the words away neither then nor once the page works again", () => {
  for (const ios of [true, false]) {
    const ui = checkout(ios);
    const fails = (url: string) => {
      const error = { nativeEvent: { url, statusCode: 503 } };
      // Android tells the error before it says that the page begins.
      if (ios) ui.starts(url);
      act(() => ui.web().onHttpError(error));
      if (!ios) ui.starts(url);
      ui.loads(url);
    };
    ui.at(ui.uri);
    ui.at(GATEWAY);
    ui.back();
    ui.answers("Leave");
    fails(ui.uri);
    assert.match(ui.text(), /This page has a problem\./);
    assert.match(ui.text(), DOUBT);
    assert.match(ui.text(), /Back to Blinkit/, "a way on beside the error");
    // The page loads itself again and works.
    ui.at(ui.uri);
    assert.match(ui.text(), DOUBT);
    assert.doesNotMatch(ui.text(), /has a problem|Back to Blinkit/);
    // The user's own step to a page in trouble gets that page's words, and they go with it.
    ui.touches();
    fails(`${ui.uri}pay`);
    assert.match(ui.text(), /This page has a problem\./);
    ui.at(ui.uri);
    assert.doesNotMatch(ui.text(), DOUBT);
    act(() => ui.renderer.unmount());
  }
});

test("no payment is sent a second time by going back", () => {
  const ui = checkout(true);
  const asks = (url: string, navigationType: string, isTopFrame = true) =>
    ui.web().onShouldStartLoadWithRequest({ url, navigationType, isTopFrame });
  assert.equal(ui.web().allowsBackForwardNavigationGestures, true);
  ui.at(ui.uri);
  ui.at(GATEWAY);
  ui.at(BANK);
  // No swipe leads back into a payment, not from the store's page after it either.
  assert.equal(ui.web().allowsBackForwardNavigationGestures, false);
  for (const top of [true, false]) {
    let goes = true;
    act(() => {
      goes = asks(GATEWAY, "formresubmit", top);
    });
    assert.equal(goes, false);
    assert.match(ui.text(), /could send your payment again, so it was stopped/);
    assert.match(ui.text(), DOUBT);
    // The page still seen goes on, and its next page takes the words away.
    assert.equal(ui.title(), "acs.bank.example");
    for (const type of ["formsubmit", "backforward", "click", "other"])
      assert.equal(asks(GATEWAY, type), true, type);
    ui.at(BANK);
    assert.doesNotMatch(ui.text(), DOUBT);
  }
  ui.at(`${ui.uri}paid`);
  assert.equal(ui.web().allowsBackForwardNavigationGestures, false);
  act(() => ui.renderer.unmount());
  // Everywhere else iOS goes back as before.
  for (const mode of ["buy", "session", "address", "connect"]) {
    const { find, renderer } = renderScreen(
      "Stores",
      { page: { provider: "blinkit", mode, uri: "https://blinkit.com/" } },
      { "./session": require("../session.ts") },
      "StorePage",
    );
    const { onShouldStartLoadWithRequest, ...web } = find("web").props;
    assert.equal(web.allowsBackForwardNavigationGestures, true, mode);
    assert.equal(web.onRenderProcessGone, undefined, mode);
    assert.equal(web.onContentProcessDidTerminate, undefined, mode);
    const url = "https://blinkit.com/a";
    const again = { url, isTopFrame: true, navigationType: "formresubmit" };
    assert.equal(onShouldStartLoadWithRequest(again), true, mode);
    act(() => renderer.unmount());
  }
});

test("a page the system ended while the user paid says so, and is not asked for again by itself", () => {
  for (const [ios, event] of [
    [true, "onContentProcessDidTerminate"],
    [false, "onRenderProcessGone"],
  ] as const)
    for (const last of [BANK, `${cart.CHECKOUT_PAGES.blinkit.url}paid`]) {
      const ui = checkout(ios, { props: { reconcile() {} } });
      ui.at(ui.uri);
      ui.at(GATEWAY);
      ui.at(last);
      const old = ui.page();
      act(() => ui.web()[event]());
      assert.match(ui.text(), /Your phone closed this page\./);
      assert.match(ui.text(), DOUBT);
      // It had loaded, so the grey button doesn't say "not yet".
      assert.doesNotMatch(ui.text(), /loaded yet/);
      assert.equal(ui.page(), old, "no new load by itself");
      assert.equal(ui.web().source.uri, ui.uri);
      ui.press("Back to Blinkit");
      assert.equal(ui.asked.length, 0, "there is nothing left to stay on");
      assert.notEqual(ui.page(), old);
      ui.at(ui.uri);
      assert.match(ui.text(), DOUBT);
      assert.doesNotMatch(ui.text(), /Your phone closed/);
      const checked = "I checked my cart on Blinkit";
      const { disabled } = ui.renderer.root.findByProps({
        accessibilityLabel: checked,
      }).props;
      assert.equal(disabled, false, "not locked for good");
      assert.deepEqual(ui.calls, []);
      act(() => ui.renderer.unmount());
    }
});

test("every error a page at checkout answers with warns before a second payment, also once that page is drawn", () => {
  for (const ios of [true, false])
    for (const url of [`${cart.CHECKOUT_PAGES.blinkit.url}paid`, GATEWAY])
      for (const statusCode of [400, 401, 403, 404, 405, 429, 500, 502, 504]) {
        const what = `${ios} ${url} ${statusCode}`;
        const ui = checkout(ios);
        ui.at(GATEWAY);
        const error = { nativeEvent: { url, statusCode } };
        // Android tells the error before it says that the page begins.
        if (ios) ui.starts(url);
        act(() => ui.web().onHttpError(error));
        if (!ios) ui.starts(url);
        ui.loads(url);
        assert.match(ui.text(), /This page has a problem\./, what);
        assert.match(ui.text(), DOUBT, what);
        assert.doesNotMatch(ui.text(), /retry|busy|try again/i, what);
        const store =
          url !== GATEWAY && [401, 403, 405, 429].includes(statusCode);
        const stop = statusCode === 405 ? "captcha" : "blocked";
        assert.deepEqual(ui.calls, store ? [stop] : [], what);
        ui.at(BANK);
        assert.doesNotMatch(ui.text(), DOUBT, what);
        act(() => ui.renderer.unmount());
      }
});

test("a store's checkout that answers 401 or 405 still says when it wants a sign-in", () => {
  for (const statusCode of [401, 405]) {
    const ui = checkout(true);
    ui.starts(ui.uri);
    act(() =>
      ui.web().onHttpError({ nativeEvent: { url: ui.uri, statusCode } }),
    );
    ui.loads(ui.uri);
    ui.at("https://blinkit.com/login");
    assert.match(ui.text(), /You'll sign in on Blinkit to check out/);
    act(() => ui.renderer.unmount());
  }
});

test("the invitation to pay goes for good once a payment page or a payment app was opened", () => {
  const invites = /Check your cart|then pay|Cart closed\?/;
  for (const way of ["page", "app", "cancel"]) {
    const ui = checkout(false);
    ui.at(ui.uri);
    assert.match(ui.text(), invites);
    if (way === "page") ui.at(GATEWAY);
    else {
      const url = "upi://pay?am=1";
      ui.web().onShouldStartLoadWithRequest({ url, isTopFrame: true });
      const [, , answered] = ui.confirmExternal.mock.calls[0]?.arguments ?? [];
      act(() => answered(way === "app"));
    }
    ui.at(`${ui.uri}paid`);
    if (way === "cancel") assert.match(ui.text(), invites);
    else assert.doesNotMatch(ui.text(), invites, way);
    if (way === "page") {
      ui.at(GATEWAY);
      ui.press("Back to Blinkit");
      ui.answers("Leave");
      ui.at(ui.uri);
      assert.doesNotMatch(ui.text(), invites, "after a fresh load too");
    }
    act(() => ui.renderer.unmount());
  }
});

test("on iPhone a foreign page gets the store's name only when the store's page has loaded", () => {
  const ui = checkout(true);
  ui.at(ui.uri);
  assert.equal(ui.title(), "Pay on Blinkit");
  // Off the store's page the new host stands there at once.
  ui.starts(GATEWAY);
  assert.equal(ui.title(), "gateway.example");
  ui.loads(GATEWAY);
  // The page asks for the store's and stops it: iOS tells the start, and nothing more.
  ui.starts(ui.uri);
  assert.equal(ui.title(), "gateway.example");
  // Or it changes its own address meanwhile: iOS calls that a load, with the store's address.
  ui.loads(ui.uri, true);
  assert.equal(ui.title(), "gateway.example");
  ui.loads(ui.uri);
  assert.equal(ui.title(), "Pay on Blinkit");
  act(() => ui.renderer.unmount());
});

test("on Android a load that was refused or stopped renames nothing and takes nothing away", () => {
  const ui = checkout(false, { props: { reconcile() {} } });
  // Android ends a load it never opened under that load's own address, without a start.
  const never = [
    "upi://pay?am=1",
    "upi://blinkit.com/x",
    "tel://blinkit.com",
    "tez://gateway.example/pay",
  ];
  ui.at(ui.uri);
  for (const url of [...never, "https://gateway.example/204"]) {
    ui.loads(url);
    assert.equal(ui.title(), "Pay on Blinkit", url);
    assert.doesNotMatch(ui.text(), /Back to|For your/, url);
    const { disabled } = ui.renderer.root.findByProps({
      accessibilityLabel: "I checked my cart on Blinkit",
    }).props;
    assert.equal(disabled, false, url);
  }
  // Android's back still leads out, and the page stays.
  const old = ui.page();
  act(() => ui.find("Modal").props.onRequestClose());
  assert.deepEqual(ui.calls, ["close"]);
  assert.equal(ui.page(), old);
  ui.at(GATEWAY);
  for (const url of [...never, ui.uri]) {
    ui.loads(url);
    assert.equal(ui.title(), "gateway.example", url);
  }
  // Loaded without a question, as the app was too slow to answer: it can't be shown.
  const url = "upi://blinkit.com/x";
  act(() => ui.web().onError({ nativeEvent: { url } }));
  assert.equal(ui.title(), "gateway.example");
  ui.at(ui.uri);
  assert.equal(ui.title(), "Pay on Blinkit");
  act(() => ui.renderer.unmount());
});

test("on Android a refused load at checkout doesn't count the page as loaded", () => {
  const ui = checkout(false, { props: { reconcile() {} } });
  const checked = () =>
    ui.renderer.root.findByProps({
      accessibilityLabel: "I checked my cart on Blinkit",
    }).props.disabled;
  ui.starts(ui.uri);
  // Android ends a load it never opened under that load's own address.
  ui.loads("intent://pay");
  assert.equal(checked(), true);
  ui.loads(ui.uri);
  assert.equal(checked(), false);
  act(() => ui.renderer.unmount());
});

test("thriftto reads and presses nothing on a payment page, keeps no word of it, and blames no store for it", () => {
  const secret = "private-marker";
  const says = (["log", "info", "warn", "error"] as const).map((name) =>
    test.mock.method(console, name, () => {}),
  );
  for (const provider of PROVIDERS) {
    const scripts: string[] = [];
    const told: unknown[] = [];
    const tell = (...what: unknown[]) => void told.push(what);
    const { find, renderer } = renderScreen(
      "Stores",
      {
        page: {
          provider,
          mode: "checkout",
          uri: cart.CHECKOUT_PAGES[provider].url,
        },
        unverified: tell,
        limited: tell,
        observe: tell,
        read: tell,
        openPage: tell,
        done: tell,
        close: tell,
      },
      {
        "./ui": {
          design: {},
          palette: {},
          Button: "button",
          Bar: "bar",
          Icon: "icon",
          confirmExternal() {},
        },
        "./session": require("../session.ts"),
      },
      "StorePage",
      false,
      { injectJavaScript: (script: string) => scripts.push(script) },
    );
    const web = () => find("web").props;
    for (const url of [
      `https://gateway.example/pay?id=${secret}`,
      `https://acs.bank.example/challenge?id=${secret}`,
      `https://acs.bank.example/captcha/?id=${secret}`,
      `https://api.razorpay.com/v1/checkout?id=${secret}`,
    ]) {
      const nativeEvent = { url };
      web().onShouldStartLoadWithRequest({ url, isTopFrame: true });
      act(() => web().onLoadStart({ nativeEvent }));
      act(() => web().onNavigationStateChange?.({ url, canGoBack: true }));
      act(() => web().onLoad({ nativeEvent }));
      for (const statusCode of [403, 429, 503])
        act(() => web().onHttpError({ nativeEvent: { url, statusCode } }));
      act(() => web().onError({ nativeEvent }));
      const unloaded = /This page didn’t load/;
      assert.match(JSON.stringify(renderer.toJSON()), unloaded);
      act(() => web().onLoadStart({ nativeEvent }));
      act(() => web().onLoad({ nativeEvent }));
      assert.doesNotMatch(JSON.stringify(renderer.toJSON()), unloaded);
      assert.equal(web().onMessage, undefined);
      assert.equal(web().injectedJavaScript, undefined);
      // The one script every page is given ends at the host, before it looks at anything.
      const location = { origin: new URL(url).origin };
      runInNewContext(web().injectedJavaScriptBeforeContentLoaded, {
        window: {},
        location,
        get document() {
          throw new Error("reads the page");
        },
        get navigator() {
          throw new Error("touches the page");
        },
      });
    }
    assert.deepEqual(scripts, [], provider);
    assert.deepEqual(told, [], provider);
    assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /private-marker/);
    act(() => renderer.unmount());
  }
  for (const { mock } of says)
    assert.doesNotMatch(
      JSON.stringify(mock.calls.map((call) => call.arguments)),
      /private-marker/,
    );
  test.mock.restoreAll();
});

test("a page that doesn't load at checkout is never put down to the store, nor is the user told to pay again", () => {
  const store = "https://blinkit.com/";
  const gateway = "https://gateway.example/pay";
  for (const ios of [true, false])
    for (const mode of ["checkout", "buy", "session", "address", "connect"]) {
      const { find, renderer } = renderScreen(
        "Stores",
        { page: { provider: "blinkit", mode, uri: store }, unverified() {} },
        {
          "./ui": {
            design: { ios },
            palette: {},
            Button: "button",
            Bar: "bar",
            Icon: "icon",
          },
          "./session": require("../session.ts"),
        },
        "StorePage",
        false,
        { injectJavaScript() {} },
      );
      const web = () => find("web").props;
      const shows = () => JSON.stringify(renderer.toJSON());
      const title = () =>
        renderer.root.findByProps({ accessibilityRole: "header" }).props
          .children;
      const starts = (url: string) => {
        act(() => web().onLoadStart({ nativeEvent: { url } }));
        act(() => web().onNavigationStateChange?.({ url }));
      };
      const paying = mode === "checkout";
      // On iOS nothing may lie over the page before: it is the way back. Undefined is the library's own view.
      assert.equal(web().renderError?.(), paying && ios ? null : undefined);
      // iOS names the page before, Android the one that didn't load.
      for (const [from, to] of [
        [store, gateway],
        [gateway, store],
        [gateway, "https://acs.bank.example/3ds"],
        [store, store],
      ] as const) {
        const words = `${ios} ${mode} ${from} ${to}`;
        const named = ios ? from : to;
        starts(from);
        act(() => web().onLoad({ nativeEvent: { url: from } }));
        starts(to);
        act(() => web().onError({ nativeEvent: { url: named } }));
        if (!paying) {
          assert.match(shows(), /Couldn’t load the store\. Close and/, words);
          continue;
        }
        assert.match(
          shows(),
          ios
            ? /"The next page didn’t load\. If you were paying, check your Blinkit orders or your bank before you pay again\."/
            : /"This page didn’t load\. If you were paying, check your Blinkit orders or your bank before you pay again\."/,
          words,
        );
        assert.doesNotMatch(shows(), /the store\.|try again|retry/i, words);
        // The bar names the page that is seen, never the store over another's page.
        const { hostname } = new URL(named);
        assert.equal(
          title(),
          hostname === "blinkit.com" ? "Pay on Blinkit" : hostname,
          words,
        );
        // iOS says so too when the page before only changes its address.
        act(() => web().onLoad({ nativeEvent: { url: named } }));
        assert.match(shows(), /before you pay again/, words);
        starts(to);
        act(() => web().onLoad({ nativeEvent: { url: to } }));
        assert.doesNotMatch(shows(), /didn’t load/, words);
      }
      act(() => renderer.unmount());
    }
});

test("a page that asks for a payment app again and again gets one question at a time", () => {
  type Buttons = { text: string; onPress?: () => void }[];
  const alerts: [string, string, Buttons, { onDismiss?: () => void }?][] = [];
  const opened: string[] = [];
  const { confirmExternal } = loadUi({
    ...iosNative,
    Alert: { alert: (...said: (typeof alerts)[number]) => alerts.push(said) },
    Linking: { openURL: async (url: string) => void opened.push(url) },
  }) as unknown as typeof import("../ui.tsx");
  const { find, renderer } = renderScreen(
    "Stores",
    {
      page: {
        provider: "blinkit",
        mode: "checkout",
        uri: cart.CHECKOUT_PAGES.blinkit.url,
      },
    },
    {
      "./ui": {
        design: {},
        palette: {},
        Button: "button",
        Bar: "bar",
        Icon: "icon",
        confirmExternal,
      },
    },
    "StorePage",
  );
  const asks = (url: string, isTopFrame: boolean) => {
    const { onShouldStartLoadWithRequest } = find("web").props;
    assert.equal(onShouldStartLoadWithRequest({ url, isTopFrame }), false);
    return alerts.length;
  };
  const answers = (label: string) =>
    alerts
      .at(-1)?.[2]
      .find(({ text }) => text === label)
      ?.onPress?.();
  assert.equal(asks("upi://pay?am=1", false), 1);
  assert.equal(asks("upi://pay?am=1", true), 1);
  assert.equal(asks("phonepe://pay?am=1", true), 1);
  answers("Cancel");
  assert.equal(asks("upi://pay?am=2", true), 2);
  assert.equal(asks("upi://pay?am=3", true), 2);
  answers("Open");
  assert.deepEqual(opened, ["upi://pay?am=2"]);
  assert.equal(asks("upi://pay?am=4", true), 3);
  // Android takes a question away when another alert comes.
  alerts.at(-1)?.[3]?.onDismiss?.();
  assert.equal(asks("upi://pay?am=5", true), 4);
  act(() => renderer.unmount());
});

test("a payment app question that got lost never keeps the next one from being asked", () => {
  const upi = "upi://pay?am=1";
  for (const ios of [true, false]) {
    const heard = new Set<(state: string) => void>();
    const AppState = {
      currentState: "active",
      addEventListener: (_: string, hear: (state: string) => void) => {
        heard.add(hear);
        return { remove: () => heard.delete(hear) };
      },
    };
    const goes = (state: string) => {
      AppState.currentState = state;
      for (const hear of heard) hear(state);
    };
    const confirmExternal = test.mock.fn();
    const { find, renderer } = renderScreen(
      "Stores",
      {
        page: {
          provider: "blinkit",
          mode: "checkout",
          uri: "https://b.example/",
        },
      },
      {
        AppState,
        "./ui": {
          design: { ios },
          palette: {},
          Button: "button",
          Bar: "bar",
          Icon: "icon",
          confirmExternal,
        },
      },
      "StorePage",
    );
    const asks = () => {
      const { onShouldStartLoadWithRequest } = find("web").props;
      onShouldStartLoadWithRequest({ url: upi, isTopFrame: true });
      return confirmExternal.mock.callCount();
    };
    const answers = (question: number) =>
      act(() => confirmExternal.mock.calls[question - 1]?.arguments[2](false));
    assert.equal(asks(), 1);
    answers(1);
    // Behind the payment app neither system shows a question.
    goes("inactive");
    goes("background");
    assert.equal(asks(), 1, `${ios}: none in the background`);
    goes("active");
    assert.equal(asks(), 2, `${ios}: the tap after it asks`);
    // Asked just before thriftto heard that it is in the background: lost as well, without an answer.
    goes("background");
    goes("active");
    assert.equal(asks(), 3, `${ios}: lost on the way out`);
    // A late word about an old question says nothing about the open one.
    answers(2);
    assert.equal(asks(), 3, `${ios}: still one at a time`);
    // Out and back with a question that stood there: iOS would lay another over it, Android takes the old one away.
    const now = Date.now();
    const clock = test.mock.method(Date, "now", () => now + 60_000);
    goes("inactive");
    goes("active");
    assert.equal(asks(), 3, `${ios}: only looked away`);
    goes("background");
    goes("active");
    assert.equal(asks(), ios ? 3 : 4, `${ios}: it still stands on iOS`);
    clock.mock.restore();
    answers(ios ? 3 : 4);
    assert.equal(asks(), ios ? 4 : 5);
    act(() => renderer.unmount());
    assert.equal(heard.size, 0);
  }
});

test("a store that refuses its page at checkout invites nobody to pay again", () => {
  for (const mode of ["checkout", "buy"]) {
    const uri = cart.CHECKOUT_PAGES.instamart.url;
    const limited = test.mock.fn();
    const { find, renderer } = renderScreen(
      "Stores",
      { page: { provider: "instamart", mode, uri }, limited },
      {},
      "StorePage",
    );
    const nativeEvent = { url: uri, statusCode: 429 };
    act(() => find("web").props.onLoadStart({ nativeEvent }));
    act(() => find("web").props.onHttpError({ nativeEvent }));
    act(() => find("web").props.onLoad({ nativeEvent }));
    const shown = JSON.stringify(renderer.toJSON());
    if (mode === "checkout") {
      assert.doesNotMatch(shown, /retry/i);
      assert.match(
        shown,
        /This page has a problem\. If you were paying, check your Instamart orders or your bank before you pay again\./,
      );
    } else
      assert.match(shown, /Instamart doesn’t open inside thriftto right now/);
    // The store rests all the same.
    assert.equal(limited.mock.callCount(), 1);
    act(() => renderer.unmount());
  }
});

test("a payment app is asked about by its name, and a missing one is told in plain words", async () => {
  type Buttons = { text: string; onPress?: () => void }[];
  const alerts: [string, string?, Buttons?][] = [];
  const opened: string[] = [];
  const { confirmExternal } = loadUi({
    ...iosNative,
    Alert: {
      alert: (...said: [string, string?, Buttons?]) => alerts.push(said),
    },
    Linking: {
      openURL: async (url: string) => {
        opened.push(url);
        throw new Error("no app");
      },
    },
  }) as unknown as typeof import("../ui.tsx");
  // Without the name of a payment app such an address never opens.
  confirmExternal("phonepe://pay?am=1");
  assert.equal(alerts.length, 0);
  confirmExternal("phonepe://pay?am=1", "PhonePe");
  assert.deepEqual(alerts[0]?.slice(0, 2), [
    "Leave thriftto?",
    "Open PhonePe to pay?",
  ]);
  assert.deepEqual(opened, []);
  alerts[0]?.[2]?.find(({ text }) => text === "Open")?.onPress?.();
  await new Promise(setImmediate);
  assert.deepEqual(opened, ["phonepe://pay?am=1"]);
  assert.match(
    alerts[1]?.join(" ") ?? "",
    /Couldn’t open PhonePe.*payment page is still open/,
  );
});

test("BigBasket shows its guest login step and offers only the original basket externally", () => {
  const uri = cart.CHECKOUT_PAGES.bigbasket.url;
  const confirmExternal = test.mock.fn();
  const { renderer, find, press } = renderScreen(
    "Stores",
    { page: { provider: "bigbasket", mode: "checkout", uri } },
    {
      "./ui": {
        design: {},
        palette: {},
        Button: "button",
        Bar: "bar",
        Icon: "icon",
        confirmExternal,
      },
    },
    "StorePage",
  );
  const web = find("web");
  const url = "https://www.bigbasket.com/auth/login/?next=%2Fbasket%2F";
  assert.equal(
    web.props.onShouldStartLoadWithRequest({ url, isTopFrame: true }),
    true,
  );
  act(() => web.props.onLoad({ nativeEvent: { url } }));
  assert.match(
    JSON.stringify(renderer.toJSON()),
    /Sign in on BigBasket to view your basket/,
  );
  assert.equal(confirmExternal.mock.callCount(), 0);
  press("Open BigBasket basket outside thriftto");
  assert.deepEqual(
    [...(confirmExternal.mock.calls[0]?.arguments ?? [])],
    [uri],
  );
  act(() => renderer.unmount());
});

test("JioMart's cart says one clear line about signing in, whatever way JioMart asks", () => {
  const uri = "https://www.jiomart.com/cart";
  const { renderer, find } = renderScreen(
    "Stores",
    { page: { provider: "jiomart", mode: "checkout", uri } },
    {},
    "StorePage",
  );
  const shows = (url: string, line: RegExp) => {
    act(() => find("web").props.onLoad({ nativeEvent: { url } }));
    assert.match(JSON.stringify(renderer.toJSON()), line);
  };
  // A sign-in sheet inside the cart page changes no address.
  shows(uri, /If JioMart asks you to sign in, do that first\./);
  // Seen on the real page: its cart stayed empty at the first opening and was there at the second.
  shows(uri, /If the page stays empty, tap “Open JioMart’s cart again”\./);
  shows(uri, /"Page blank\? Tap below"/);
  shows("https://www.jiomart.com/login", /You'll sign in on JioMart/);
  act(() => renderer.unmount());
});

const AGAIN = "Open JioMart’s cart again";
const jiomart = (ios: boolean, props: object = {}) => {
  const uri = cart.CHECKOUT_PAGES.jiomart.url;
  const ui = checkout(ios, {
    props: { page: { provider: "jiomart", mode: "checkout", uri }, ...props },
  });
  const again = () =>
    ui.renderer.root.findAll(
      (node) =>
        String(node.type) === "button" &&
        node.props.accessibilityLabel === AGAIN,
    );
  return { ...ui, uri, again };
};

test("JioMart's cart is opened anew by the user's tap alone, and nothing of the page is read for it", () => {
  for (const ios of [true, false])
    for (const reconcile of [undefined, () => {}]) {
      const ui = jiomart(ios, { reconcile });
      assert.equal(ui.again()[0]?.props.disabled, true, "not there yet");
      assert.doesNotMatch(ui.text(), /Page blank|stays empty/);
      ui.at(ui.uri);
      assert.equal(ui.again()[0]?.props.disabled, false);
      const old = ui.page();
      ui.press(AGAIN);
      assert.notEqual(ui.page(), old, "a web view of its own");
      assert.equal(ui.web().source.uri, ui.uri);
      assert.equal(ui.web().onMessage, undefined);
      assert.equal(ui.web().injectedJavaScript, undefined);
      assert.equal(ui.again()[0]?.props.disabled, true, "one tap, one load");
      ui.starts(ui.uri);
      assert.equal(ui.again()[0]?.props.disabled, true, "still loading");
      assert.doesNotMatch(ui.text(), /Page blank|stays empty/);
      // The shop's other address of the same cart.
      ui.at("https://www.jiomart.com/cart/bag?from=cart");
      assert.equal(ui.again()[0]?.props.disabled, false);
      assert.doesNotMatch(ui.text(), /pay again/);
      assert.deepEqual([ui.calls, ui.asked], [[], []]);
      act(() => ui.renderer.unmount());
    }
});

test("JioMart's cart can still be opened anew after its page moved on inside itself", () => {
  const bag = "https://www.jiomart.com/cart/bag";
  const login = "https://www.jiomart.com/login";
  const usable = (ui: ReturnType<typeof jiomart>) => {
    assert.equal(ui.again()[0]?.props.disabled, false);
    assert.match(ui.text(), /"Page blank\? Tap below"/);
    assert.doesNotMatch(ui.text(), /sign in on JioMart to check out/);
    ui.press(AGAIN);
    assert.equal(ui.again()[0]?.props.disabled, true, "one tap, one load");
    // Before the new page's load ends, its own moves don't make it ready.
    ui.starts(ui.uri);
    ui.starts(bag);
    assert.equal(ui.again()[0]?.props.disabled, true);
    ui.loads(bag);
    assert.equal(ui.again()[0]?.props.disabled, false);
    act(() => ui.renderer.unmount());
  };
  // Android tells such a move as a start and never ends it, iOS as an end without a start.
  for (const ios of [true, false]) {
    const moves = (ui: ReturnType<typeof jiomart>, url: string) =>
      ios ? ui.loads(url) : ui.starts(url);
    const moved = jiomart(ios);
    moved.at(moved.uri);
    moves(moved, bag);
    usable(moved);
    const signedIn = jiomart(ios);
    signedIn.at(signedIn.uri);
    signedIn.at(login);
    assert.equal(signedIn.again().length, 0);
    moves(signedIn, signedIn.uri);
    usable(signedIn);
  }
  // On iOS a start may be given up: the sign-in is still the page there. A move while the page loads isn't its end.
  const ui = jiomart(true);
  ui.starts(ui.uri);
  ui.loads(bag, true);
  assert.equal(ui.again()[0]?.props.disabled, true);
  ui.loads(bag);
  ui.at(login);
  ui.starts(ui.uri);
  assert.equal(ui.again().length, 0);
  act(() => ui.renderer.unmount());
});

test("at every store the cart can be ticked off after its page moved on inside itself, but not over a page that is gone", () => {
  for (const [provider, { url: uri }] of Object.entries(cart.CHECKOUT_PAGES))
    for (const ios of [true, false]) {
      const page = { provider, mode: "checkout", uri };
      const ui = checkout(ios, { props: { page, reconcile() {} } });
      const off = (is: boolean, what: string) => {
        const [button] = ui.renderer.root.findAll(
          (node) =>
            String(node.type) === "button" &&
            /^I checked my cart on /.test(node.props.accessibilityLabel),
        );
        assert.equal(button?.props.disabled, is, `${provider} ${ios} ${what}`);
        assert.equal(/isn’t loaded/.test(ui.text()) && !is, false, what);
      };
      const step = new URL("?step=2", uri).href;
      off(true, "not there yet");
      ui.starts(uri);
      off(true, "still loading");
      ui.loads(uri);
      off(false, "there");
      // Android never ends a move inside the page. On iOS a start may be given up.
      ui.starts(step);
      off(false, "moved on");
      act(() => ui.web().onError({ nativeEvent: { url: step } }));
      // iOS keeps the cart that was there before.
      off(!ios, "didn't load");
      assert.match(
        ui.text(),
        ios ? /The next page didn’t load\./ : /This page didn’t load\./,
      );
      ui.at(uri);
      off(false, "there again");
      act(() =>
        ios
          ? ui.web().onContentProcessDidTerminate()
          : ui.web().onRenderProcessGone(),
      );
      off(true, "ended by the phone");
      ui.at(uri);
      off(false, "there once more");
      act(() => ui.renderer.unmount());
    }
});

test("a first page that doesn't load at checkout is no next page, and its cart can't be ticked off", () => {
  for (const ios of [true, false]) {
    const ui = checkout(ios, { props: { reconcile() {} } });
    ui.starts(ui.uri);
    act(() => ui.web().onError({ nativeEvent: { url: ui.uri } }));
    assert.match(ui.text(), /This page didn’t load\./);
    const { disabled } = ui.renderer.root.findByProps({
      accessibilityLabel: "I checked my cart on Blinkit",
    }).props;
    assert.equal(disabled, true);
    act(() => ui.renderer.unmount());
  }
});

test("on iPhone a load of JioMart's cart that is given up brings no button under its own pay step", () => {
  const ui = jiomart(true);
  ui.at(ui.uri);
  ui.at("https://www.jiomart.com/checkout/payment");
  ui.starts(ui.uri);
  assert.equal(ui.again().length, 0, "the pay step still stands there");
  ui.loads(ui.uri, true);
  assert.equal(ui.again().length, 0, "still loading");
  ui.loads(ui.uri);
  assert.equal(ui.again()[0]?.props.disabled, false, "back at the cart");
  act(() => ui.renderer.unmount());
});

test("JioMart's cart can't be opened anew where that could cost a payment, a sign-in or a refusal", () => {
  for (const ios of [true, false]) {
    for (const url of [
      "https://www.jiomart.com/login",
      "https://www.jiomart.com/checkout/payment",
      "https://www.jiomart.com/cart/checkout",
      "https://www.jiomart.com/cart/order-status",
      GATEWAY,
    ]) {
      const ui = jiomart(ios);
      ui.at(ui.uri);
      ui.at(url);
      assert.equal(ui.again().length, 0, url);
      assert.doesNotMatch(ui.text(), /Page blank|stays empty/, url);
      act(() => ui.renderer.unmount());
    }
    // Back at the cart after a payment page, the words about the payment stand alone.
    const paid = jiomart(ios);
    paid.at(paid.uri);
    paid.at(GATEWAY);
    paid.at(paid.uri);
    assert.equal(paid.again().length, 0);
    act(() => paid.renderer.unmount());
    for (const statusCode of [403, 429, 503]) {
      const ui = jiomart(ios);
      ui.starts(ui.uri);
      act(() =>
        ui.web().onHttpError({ nativeEvent: { url: ui.uri, statusCode } }),
      );
      ui.loads(ui.uri);
      assert.equal(ui.again().length, 0, `${statusCode}`);
      act(() => ui.renderer.unmount());
    }
  }
  const other = checkout(true);
  other.at(other.uri);
  assert.doesNotMatch(other.text(), /cart again/);
  act(() => other.renderer.unmount());
});

const OPENING = /"JioMart’s cart opens by itself in up to half a minute\."/;
/** Both of the app's screens over one clock: `hides` shows hidden pages, `opens` a store's checkout. */
function afterHidden(
  t: import("node:test").TestContext,
  ios: boolean,
  overrides: Record<string, unknown> = {},
) {
  const clock = t.mock.timers;
  clock.reset();
  clock.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const cleared = t.mock.method(globalThis, "clearTimeout").mock;
  const { HiddenPages, StorePage } = loadScreen("Stores", {
    "./ui": {
      design: { ios },
      palette: {},
      Button: "button",
      Bar: "bar",
      Icon: "icon",
    },
    "./session": require("../session.ts"),
    alert: (...[, , buttons]: { text: string; onPress?: () => void }[][]) =>
      buttons?.find(({ text }) => text === "Leave")?.onPress?.(),
    ...overrides,
  });
  assert.ok(HiddenPages && StorePage);
  const tried = t.mock.fn();
  let area: object | undefined;
  let hidden: Provider | undefined;
  let open: Provider | undefined;
  let other: { provider: Provider; mode: string; uri: string } | undefined;
  const screen = () => {
    const jobs = hidden
      ? [
          {
            kind: "cart",
            id: "job",
            provider: hidden,
            url:
              hidden === "jiomart"
                ? "https://www.jiomart.com/product/amul-gold-milk-mffn9u-123"
                : "https://blinkit.com/prn/milk/prid/123",
            productId: "123",
            pack: "500 ml",
            quantity: 1,
            priceInr: "38",
          },
        ]
      : [];
    const page =
      other ??
      (open && {
        provider: open,
        mode: "checkout",
        uri: cart.CHECKOUT_PAGES[open].url,
      });
    return createElement(
      "app",
      null,
      createElement(
        "hidden",
        null,
        createElement(HiddenPages, { jobs, report() {} } as object),
      ),
      page &&
        createElement(StorePage, {
          // Keyed as the app keys it: another page is a new one.
          key: `${page.provider}:${page.mode}:${page.uri}`,
          page,
          background: !!other && other.mode !== "buy",
          displayArea: area,
          ...area,
          tried,
          reconcile() {},
        } as object),
    );
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(screen(), {
      createNodeMock: () => ({ injectJavaScript() {} }),
    });
  });
  const draw = () => act(() => renderer.update(screen()));
  const webs = (inside?: "hidden") =>
    renderer.root.findAll((node) => {
      if (String(node.type) !== "web") return false;
      let up = node.parent;
      while (up && String(up.type) !== "hidden") up = up.parent;
      return !!up === !!inside;
    });
  return {
    cleared,
    tried,
    webs,
    /** A hidden or set-up page still runs, and the cart takes its place in one draw. */
    takenOver(running: Provider | NonNullable<typeof other>) {
      if (typeof running === "string") hidden = running;
      else other = running;
      draw();
      assert.equal(
        webs(typeof running === "string" ? "hidden" : undefined).length,
        1,
      );
      hidden = other = undefined;
      open = "jiomart";
      draw();
    },
    /** A set-up page that still looks up its map point, shown and gone again. */
    looksUp(page: NonNullable<typeof other>) {
      area = { locality: "Sample Area", pin: "400001" };
      other = page;
      draw();
      assert.equal(webs().length, 0, "it never loaded");
      other = area = undefined;
      draw();
    },
    hides(provider: Provider) {
      hidden = provider;
      draw();
      assert.equal(webs("hidden").length, 1);
      hidden = undefined;
      draw();
      assert.equal(webs("hidden").length, 0);
    },
    opens(provider?: Provider) {
      open = provider;
      draw();
    },
    /** A store page of ours that isn't the cart, shown and gone again. */
    visits(page: NonNullable<typeof other>) {
      other = page;
      draw();
      assert.equal(webs().length, 1);
      other = undefined;
      draw();
    },
    later: (ms: number) => act(() => clock.tick(ms)),
    clockBack: (ms: number) => clock.setTime(Date.now() - ms),
    at: (url: string) =>
      act(() => {
        const web = webs()[0]?.props;
        web?.onLoadStart({ nativeEvent: { url } });
        web?.onLoad({ nativeEvent: { url, loading: false } });
      }),
    press: (accessibilityLabel: string) =>
      act(() =>
        renderer.root.findByProps({ accessibilityLabel }).props.onPress(),
      ),
    text: () => JSON.stringify(renderer.toJSON()),
    ends: () => act(() => renderer.unmount()),
  };
}

/** The cart, asked for right now, opens only when 33 s have passed. */
function waitsItsTurn(ui: ReturnType<typeof afterHidden>, left = 33_000) {
  ui.opens("jiomart");
  assert.equal(ui.webs().length, 0, "too soon: JioMart leaves it blank");
  assert.match(ui.text(), OPENING);
  assert.doesNotMatch(ui.text(), /Check your cart/, "no cart to check yet");
  ui.later(left - 1);
  assert.equal(ui.webs().length, 0);
  ui.later(1);
  assert.equal(ui.webs().length, 1);
}

for (const [name, page] of [
  ["set-up", require("../search.ts").setupPage("jiomart", "address")],
  [
    "add",
    {
      provider: "jiomart",
      mode: "buy",
      uri: "https://www.jiomart.com/product/amul-gold-milk-mffn9u-123",
    },
  ],
] as const)
  test(`JioMart's cart waits after its ${name} page, too`, (t) => {
    const ui = afterHidden(t, true);
    ui.visits(page);
    ui.opens("blinkit");
    assert.equal(ui.webs().length, 1, "another store's cart opens at once");
    ui.opens();
    waitsItsTurn(ui);
    ui.ends();
  });

for (const [name, running] of [
  ["set-up", require("../search.ts").setupPage("jiomart", "address")],
  ["hidden", "jiomart"],
] as const)
  test(`JioMart's cart waits if a ${name} page still runs when it opens`, (t) => {
    const ui = afterHidden(t, true);
    ui.takenOver(running);
    assert.equal(ui.webs().length, 0, "too soon: JioMart leaves it blank");
    assert.match(ui.text(), OPENING);
    ui.later(33_000);
    assert.equal(ui.webs().length, 1);
    ui.ends();
  });

test("a JioMart set-up that never got past looking up its point starts no wait", async (t) => {
  const ui = afterHidden(t, true, {
    "./store-point": {
      storePoint: () => new Promise(() => {}),
      ownPosition: require("../store-point.ts").ownPosition,
    },
  });
  ui.looksUp(require("../search.ts").setupPage("jiomart", "address"));
  ui.opens("jiomart");
  assert.equal(ui.webs().length, 1);
  assert.doesNotMatch(ui.text(), OPENING);
  ui.ends();
});

test("JioMart's cart with nothing to wait for opens at once, with one load", (t) => {
  const ui = afterHidden(t, true);
  ui.opens("jiomart");
  const [web] = ui.webs();
  assert.ok(web);
  assert.doesNotMatch(ui.text(), OPENING);
  assert.equal(ui.tried.mock.callCount(), 1);
  ui.later(120_000);
  assert.deepEqual(ui.webs(), [web]);
  assert.equal(ui.tried.mock.callCount(), 1);
  ui.ends();
});

test("JioMart's cart closed and opened again waits only the rest, also if closed during the wait", (t) => {
  const ui = afterHidden(t, true);
  ui.opens("jiomart");
  assert.equal(ui.webs().length, 1);
  ui.opens();
  ui.later(10_000);
  ui.opens("jiomart");
  assert.match(ui.text(), OPENING);
  ui.later(10_000);
  // Nothing was loaded, so this closing starts no new wait.
  ui.opens();
  ui.later(5000);
  waitsItsTurn(ui, 8000);
  ui.ends();
});

test("JioMart's cart opens once, and only 33 s after its last hidden page ended", (t) => {
  const uri = cart.CHECKOUT_PAGES.jiomart.url;
  for (const ios of [true, false]) {
    const ui = afterHidden(t, ios);
    ui.hides("jiomart");
    // The user reads for 20 s: only the rest is left to wait.
    ui.later(20_000);
    ui.opens("jiomart");
    assert.equal(ui.webs().length, 0, "too soon: JioMart leaves it blank");
    assert.match(ui.text(), OPENING);
    assert.doesNotMatch(ui.text(), /cart again/, "it was never open");
    ui.later(12_999);
    assert.equal(ui.webs().length, 0);
    ui.later(1);
    const [web] = ui.webs();
    assert.equal(web?.props.source.uri, uri);
    assert.equal(web?.props.onMessage, undefined);
    assert.equal(web?.props.injectedJavaScript, undefined);
    assert.doesNotMatch(ui.text(), OPENING);
    ui.at(uri);
    ui.later(120_000);
    assert.deepEqual(ui.webs(), [web], "never a second load");
    ui.ends();
  }
});

test("JioMart's cart waits for nothing it needn't, and no other store waits for JioMart", (t) => {
  const opensAtOnce = (
    store: Provider,
    before?: [store: Provider, ms: number],
  ) => {
    const ui = afterHidden(t, true);
    if (before) {
      ui.hides(before[0]);
      ui.later(before[1]);
    }
    ui.opens(store);
    assert.equal(ui.webs().length, 1, `${store} after ${before}`);
    assert.doesNotMatch(ui.text(), OPENING);
    ui.ends();
  };
  opensAtOnce("jiomart");
  opensAtOnce("jiomart", ["jiomart", 33_000]);
  opensAtOnce("jiomart", ["blinkit", 0]);
  for (const store of Object.keys(cart.CHECKOUT_PAGES) as Provider[])
    if (store !== "jiomart") opensAtOnce(store, ["jiomart", 0]);
});

test("JioMart's cart opens at once if the phone's clock was set back", (t) => {
  const ui = afterHidden(t, true);
  ui.hides("jiomart");
  ui.clockBack(600_000);
  ui.opens("jiomart");
  assert.equal(ui.webs().length, 1);
  assert.doesNotMatch(ui.text(), OPENING);
  ui.ends();
});

test("closing JioMart's cart while it waits ends the wait", (t) => {
  const ui = afterHidden(t, true);
  ui.hides("jiomart");
  ui.opens("jiomart");
  assert.match(ui.text(), OPENING);
  const before = ui.cleared.callCount();
  ui.opens();
  assert.ok(ui.cleared.callCount() > before);
  ui.later(60_000);
  assert.equal(ui.webs().length, 0);
  ui.opens("jiomart");
  assert.equal(ui.webs().length, 1);
  ui.ends();
});

test("a hidden JioMart page that ends later moves the wait, but never touches a page that is open", (t) => {
  const uri = cart.CHECKOUT_PAGES.jiomart.url;
  const ui = afterHidden(t, true);
  ui.hides("jiomart");
  ui.opens("jiomart");
  ui.later(20_000);
  ui.hides("jiomart");
  ui.later(32_999);
  assert.equal(ui.webs().length, 0);
  ui.later(1);
  assert.equal(ui.webs().length, 1);
  // The button obeys the same rule.
  ui.at(uri);
  ui.hides("jiomart");
  assert.equal(ui.webs().length, 1, "the open cart stays");
  ui.press(AGAIN);
  assert.equal(ui.webs().length, 0);
  assert.match(ui.text(), OPENING);
  ui.later(33_000);
  assert.equal(ui.webs().length, 1);
  // An address or a payment page stays as it is, and only the user's own way back waits.
  for (const url of ["https://www.jiomart.com/checkout/address", GATEWAY]) {
    ui.at(url);
    const [web] = ui.webs();
    ui.hides("jiomart");
    ui.later(1000);
    assert.deepEqual(ui.webs(), [web], url);
    assert.doesNotMatch(ui.text(), OPENING);
  }
  ui.press("Back to JioMart");
  assert.equal(ui.webs().length, 0);
  assert.match(ui.text(), OPENING);
  assert.match(ui.text(), /check your JioMart orders or your bank/);
  ui.later(32_000);
  assert.equal(ui.webs()[0]?.props.source.uri, uri);
  ui.ends();
});

test("Amazon guest verification starts directly on the public listing after PIN sync", () => {
  const page = require("../search.ts").setupPage("amazon-now", "address");
  const { renderer, find } = renderScreen(
    "Stores",
    { page, background: true, locality: "Sample Area", pin: "400001" },
    { "./capture.bundle": require("../capture.bundle.ts") },
    "StorePage",
    false,
    { injectJavaScript: () => {} },
  );
  const root = "https://www.amazon.in/";
  act(() => {
    find("web").props.onShouldStartLoadWithRequest({
      url: `${root}ap/signin`,
      isTopFrame: true,
    });
  });
  const web = find("web").props;
  assert.equal(web.injectedJavaScript, undefined);
  act(() => web.onLoad({ nativeEvent: { url: root } }));
  for (const state of ["session:guest", "synced"])
    act(() =>
      web.onMessage({
        nativeEvent: { url: root, data: `thriftto-location:job:${state}` },
      }),
    );
  assert.equal(
    find("web").props.source.uri,
    require("../bridge.ts").nowListing("milk"),
  );
  act(() => renderer.unmount());
});

test("Amazon guest sync only trusts the PIN confirmed on the same-origin picker", () => {
  const page = require("../search.ts").setupPage("amazon-now", "address");
  const unverified = test.mock.fn();
  const injectJavaScript = test.mock.fn();
  const observe = test.mock.fn();
  const { renderer, find } = renderScreen(
    "Stores",
    {
      page,
      background: true,
      locality: "Sample Area",
      pin: "400001",
      unverified,
      observe,
    },
    { "./capture.bundle": require("../capture.bundle.ts") },
    "StorePage",
    false,
    { injectJavaScript },
  );
  const root = "https://www.amazon.in/";
  const login = { url: `${root}ap/signin`, isTopFrame: true };
  act(() => {
    assert.equal(
      find("web").props.onShouldStartLoadWithRequest({
        ...login,
        isTopFrame: false,
      }),
      false,
    );
  });
  assert.equal(find("web").props.source.uri, page.uri);
  act(() => {
    assert.equal(find("web").props.onShouldStartLoadWithRequest(login), false);
  });
  const web = find("web").props;
  assert.equal(web.source.uri, root);
  assert.deepEqual(
    observe.mock.calls.map((call) => [...call.arguments]),
    [["amazon-now", "recheck"]],
  );
  act(() => web.onLoad({ nativeEvent: { url: root } }));
  assert.equal(injectJavaScript.mock.callCount(), 1);
  const send = (url: string) =>
    act(() =>
      web.onMessage({
        nativeEvent: { url, data: "thriftto-location:job:unknown" },
      }),
    );
  send(page.uri);
  assert.equal(unverified.mock.callCount(), 0);
  send(root);
  assert.equal(unverified.mock.calls[0]?.arguments[0], "address");
  act(() => renderer.unmount());
});

test("Now redirects a guest to the exact public search only once", () => {
  const { NOW_HOME, NOW_SEARCH } = require("../bridge.ts");
  const report = test.mock.fn();
  const job = {
    kind: "search",
    id: "a",
    provider: "amazon-now",
    url: NOW_HOME,
    storefrontQuery: "milk & eggs",
  };
  const { renderer, find } = renderScreen(
    "Stores",
    { jobs: [job], report },
    {
      "./ui": { design: { ios: true }, palette: {} },
      "./capture.bundle": require("../capture.bundle.ts"),
    },
    "HiddenPages",
  );
  const request = { url: "https://www.amazon.in/ap/signin", isTopFrame: true };
  act(() => {
    assert.equal(
      find("web").props.onShouldStartLoadWithRequest(request),
      false,
    );
  });
  assert.equal(report.mock.calls[0]?.arguments[1].switched, true);
  const guest = find("web").props;
  assert.equal(
    guest.source.uri,
    `${NOW_SEARCH}&searchKeyword=milk%20%26%20eggs`,
  );
  assert.equal(
    guest.onShouldStartLoadWithRequest({
      url: guest.source.uri,
      isTopFrame: true,
    }),
    true,
  );
  assert.equal(guest.onShouldStartLoadWithRequest(request), false);
  assert.equal(report.mock.calls[1]?.arguments[1].reason, "login");
  act(() => renderer.unmount());
});

test("Now's check redirects and refusals never reach the guest listing or amazon.in", () => {
  const { NOW_HOME } = require("../bridge.ts");
  const job = {
    kind: "search",
    id: "a",
    provider: "amazon-now",
    url: NOW_HOME,
    storefrontQuery: "milk",
  };
  const top = (url: string) => ({ url, isTopFrame: true });
  for (const [path, reason] of [
    ["/challenge", "captcha"],
    ["/errors/validateCaptcha", "captcha"],
    [undefined, "blocked"],
  ] as const) {
    const report = test.mock.fn();
    const { renderer, find } = renderScreen(
      "Stores",
      { jobs: [job], report },
      {
        "./ui": { design: { ios: true }, palette: {} },
        "./capture.bundle": require("../capture.bundle.ts"),
      },
      "HiddenPages",
    );
    act(() => {
      if (path)
        find("web").props.onShouldStartLoadWithRequest(
          top(`https://www.amazon.in${path}`),
        );
      else
        find("web").props.onHttpError({
          nativeEvent: { url: NOW_HOME, statusCode: 429 },
        });
    });
    assert.equal(report.mock.calls.at(-1)?.arguments[1].reason, reason);
    assert.equal(find("web").props.source.uri, NOW_HOME);
    act(() => renderer.unmount());

    const unverified = test.mock.fn();
    const page = require("../search.ts").setupPage("amazon-now", "address");
    const sync = renderScreen(
      "Stores",
      {
        page,
        background: true,
        locality: "Sample Area",
        pin: "400001",
        unverified,
      },
      {},
      "StorePage",
    );
    act(() => {
      if (path)
        sync
          .find("web")
          .props.onShouldStartLoadWithRequest(
            top(`https://www.amazon.in${path}`),
          );
      else
        sync.find("web").props.onHttpError({
          nativeEvent: { url: page.uri, statusCode: 429 },
        });
    });
    assert.equal(unverified.mock.calls[0]?.arguments[1].reason, reason);
    assert.equal(sync.find("web").props.source.uri, page.uri);
    act(() => sync.renderer.unmount());
  }
});

test("a refusal while Minutes switches the address ends the search", () => {
  const { url } = require("../search.ts").searchTarget(
    "flipkart-minutes",
    "milk",
  );
  const job = { kind: "search", id: "a", provider: "flipkart-minutes", url };
  const to = `https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL&autoSwitchAddress=true&originalUrl=${encodeURIComponent("/search?q=milk")}`;
  for (const [refuse, reason] of [
    [
      (web) => web.onHttpError({ nativeEvent: { url: to, statusCode: 429 } }),
      "blocked",
    ],
    [
      (web) => web.onHttpError({ nativeEvent: { url: to, statusCode: 401 } }),
      "blocked",
    ],
    [
      (web) => web.onHttpError({ nativeEvent: { url: to, statusCode: 405 } }),
      "captcha",
    ],
    [
      (web) =>
        web.onShouldStartLoadWithRequest({
          url: "https://www.flipkart.com/challenge",
          isTopFrame: true,
        }),
      "captcha",
    ],
  ] as [
    (
      web: Record<
        "onHttpError" | "onShouldStartLoadWithRequest",
        (event: object) => void
      >,
    ) => void,
    string,
  ][]) {
    const report = test.mock.fn();
    const { renderer, find } = renderScreen(
      "Stores",
      { jobs: [job], report },
      {
        "./ui": { design: { ios: true }, palette: {} },
        "./capture.bundle": require("../capture.bundle.ts"),
      },
      "HiddenPages",
    );
    act(() => {
      find("web").props.onShouldStartLoadWithRequest({
        url: to,
        isTopFrame: true,
      });
    });
    const switching = find("web").props;
    assert.equal(switching.source.uri, to);
    act(() => {
      refuse(switching as Parameters<typeof refuse>[0]);
      // The refusal page loads all the same.
      switching.onLoad({ nativeEvent: { url: to } });
    });
    const events = report.mock.calls.map((call) => call.arguments[1]);
    assert.equal(events.at(-1).reason, reason);
    act(() => renderer.unmount());
  }
});

test("Instamart refuses sync without starting a second listing request", () => {
  const unverified = test.mock.fn();
  const injectJavaScript = test.mock.fn();
  const page = require("../search.ts").setupPage("instamart", "address");
  const { renderer, find } = renderScreen(
    "Stores",
    {
      page,
      background: true,
      locality: "Sample Area",
      pin: "400001",
      unverified,
    },
    {},
    "StorePage",
    false,
    { injectJavaScript },
  );
  const event = { nativeEvent: { url: page.uri, statusCode: 403 } };
  act(() => {
    find("web").props.onHttpError(event);
    find("web").props.onLoad(event);
  });
  assert.equal(unverified.mock.calls[0]?.arguments[1].reason, "blocked");
  assert.equal(injectJavaScript.mock.callCount(), 0);
  act(() =>
    renderer.update(
      createElement(
        renderer.root.type as ComponentType<Record<string, unknown>>,
        { ...renderer.root.props, key: "next sync" },
      ),
    ),
  );
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "web").length,
    0,
  );
  assert.equal(unverified.mock.callCount(), 2);
  assert.equal(unverified.mock.calls[1]?.arguments[1].reason, "blocked");
  act(() => renderer.unmount());
});

test("the development log tells Instamart's refusal from our own remembered pause", (t) => {
  const globals = globalThis as { __DEV__?: boolean };
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  t.after(() => {
    delete globals.__DEV__;
  });
  const search = require("../search.ts");
  const next = (
    view: ReturnType<typeof renderScreen>["renderer"],
    key: string,
  ) =>
    act(() =>
      view.update(
        createElement(
          view.root.type as ComponentType<Record<string, unknown>>,
          { ...view.root.props, key },
        ),
      ),
    );
  const look = (provider: string, hidden: boolean, statusCode: number) => {
    lines.length = 0;
    const page = search.setupPage(provider, "address");
    const { url } = search.searchTarget(provider, "milk");
    const { renderer, find } = renderScreen(
      "Stores",
      hidden
        ? { jobs: [{ kind: "search", id: "a", provider, url }], report() {} }
        : { page, locality: "Sample Area", pin: "400001", unverified() {} },
      hidden
        ? {
            "./ui": { design: { ios: true }, palette: {} },
            "./capture.bundle": require("../capture.bundle.ts"),
          }
        : {},
      hidden ? "HiddenPages" : "StorePage",
    );
    act(() =>
      find("web").props.onHttpError({
        nativeEvent: { url: hidden ? url : page.uri, statusCode },
      }),
    );
    next(renderer, "opened again");
    act(() => renderer.unmount());
    return [...lines];
  };
  for (const hidden of [false, true]) {
    globals.__DEV__ = true;
    for (const status of [401, 403, 429])
      assert.deepEqual(look("instamart", hidden, status), [
        `[thriftto-location] instamart main page refused status=${status}`,
        "[thriftto-location] instamart pause remembered",
      ]);
    assert.deepEqual(look("instamart", hidden, 500), []);
    assert.deepEqual(look("blinkit", hidden, 403), []);
    globals.__DEV__ = false;
    assert.deepEqual(look("instamart", hidden, 403), []);
  }
});

test("Instamart's own location button receives the delivery point chosen in thriftto", async () => {
  const injectJavaScript = test.mock.fn((_: string) => {});
  const page = require("../search.ts").setupPage("instamart", "address");
  const area = {
    locality: "Sample Area",
    pin: "400001",
    point: { latitude: 20, longitude: 80 },
  };
  const { renderer, find } = renderScreen(
    "Stores",
    { page, background: true, displayArea: area, ...area },
    { "./store-point": require("../store-point.ts") },
    "StorePage",
    false,
    { injectJavaScript },
  );
  await act(async () => {});
  const web = find("web").props;
  assert.match(web.injectedJavaScriptBeforeContentLoaded, /"latitude":20/);
  assert.equal(web.geolocationEnabled, false);
  act(() => web.onLoad({ nativeEvent: { url: page.uri } }));
  assert.match(
    injectJavaScript.mock.calls[0]?.arguments[0] ?? "",
    /"hasPoint":true/,
  );
  act(() => renderer.unmount());
});

test("a look at a store's place gives the page no delivery point", async () => {
  for (const provider of ["instamart", "bigbasket", "jiomart"]) {
    const injectJavaScript = test.mock.fn((_: string) => {});
    const page = require("../search.ts").setupPage(provider, "address");
    const area = {
      locality: "Sample Area",
      pin: "400001",
      point: { latitude: 20, longitude: 80 },
    };
    const { renderer, find } = renderScreen(
      "Stores",
      { page, background: true, checkOnly: true, displayArea: area, ...area },
      { "./store-point": require("../store-point.ts") },
      "StorePage",
      false,
      { injectJavaScript },
    );
    await act(async () => {});
    const web = find("web").props;
    assert.doesNotMatch(
      web.injectedJavaScriptBeforeContentLoaded ?? "",
      /"latitude"/,
    );
    act(() => web.onLoad({ nativeEvent: { url: page.uri } }));
    const script = injectJavaScript.mock.calls[0]?.arguments[0] ?? "";
    assert.match(script, /"check":true/);
    assert.doesNotMatch(script, /"hasPoint":true/);
    act(() => renderer.unmount());
  }
});

test("an Instamart page shows Close while the delivery point is looked up", async () => {
  const page = require("../search.ts").setupPage("instamart", "address");
  let found = () => {};
  const { renderer, find } = renderScreen(
    "Stores",
    {
      page,
      locality: "Sample Area",
      pin: "400001",
      displayArea: { locality: "Sample Area", pin: "400001" },
    },
    {
      "./store-point": {
        ...require("../store-point.ts"),
        storePoint: () =>
          new Promise<undefined>((resolve) => {
            found = () => resolve(undefined);
          }),
      },
    },
    "StorePage",
    false,
    { injectJavaScript() {} },
  );
  const webs = () =>
    renderer.root.findAll((node) => String(node.type) === "web").length;
  assert.equal(webs(), 0);
  assert.match(JSON.stringify(renderer.toJSON()), /Checking…/);
  assert.ok(
    renderer.root.findByProps({ accessibilityLabel: "Close Instamart" }),
  );
  await act(async () => found());
  assert.equal(webs(), 1);
  assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /Checking…/);
  assert.ok(find("web"));
  act(() => renderer.unmount());
});

test("a reload remembers that Share location was pressed, and the tap message needs the button", async () => {
  const injectJavaScript = test.mock.fn((_: string) => {});
  const page = require("../search.ts").setupPage("instamart", "address");
  const area = {
    locality: "Sample Area",
    pin: "400001",
    point: { latitude: 20, longitude: 80 },
  };
  for (const [state, message] of [
    ["tap-share", /Tap “Share location” on Instamart/],
    ["manual", /Search for Sample Area by name in Instamart’s location search/],
  ] as const) {
    injectJavaScript.mock.resetCalls();
    const { renderer, find } = renderScreen(
      "Stores",
      { page, displayArea: area, ...area },
      { "./store-point": require("../store-point.ts") },
      "StorePage",
      false,
      {
        injectJavaScript(code: string) {
          const origin = "https://www.swiggy.com";
          if (!answerAsNewPage(code, origin, () => find("web").props))
            injectJavaScript(code);
        },
      },
    );
    await act(async () => {});
    const event = { nativeEvent: { url: page.uri } };
    const send = (text: string) =>
      act(() =>
        find("web").props.onMessage({
          nativeEvent: { url: page.uri, data: `thriftto-location:job:${text}` },
        }),
      );
    const target = () => injectJavaScript.mock.calls.at(-1)?.arguments[0] ?? "";
    act(() => find("web").props.onLoad(event));
    assert.doesNotMatch(target(), /"shared":/);
    send("shared:-123.45");
    act(() => find("web").props.onLoadStart(event));
    act(() => find("web").props.onLoad(event));
    assert.equal(injectJavaScript.mock.callCount(), 2);
    assert.match(target(), /"shared":"-123\.45"/);
    send(state);
    assert.match(JSON.stringify(renderer.toJSON()), message);
    act(() => renderer.unmount());
  }
});

test("Instamart setup stays closed while the store is busy, then Retry opens it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const unverified = t.mock.fn();
  const page = require("../search.ts").setupPage("instamart", "address");
  const { renderer, find, press } = renderScreen(
    "Stores",
    {
      page,
      locality: "Sample Area",
      pin: "400001",
      displayArea: { pin: "400001", point: { latitude: 19, longitude: 72 } },
      unverified,
    },
    { "./store-point": require("../store-point.ts") },
    "StorePage",
    false,
    { injectJavaScript() {} },
  );
  await act(async () => {});
  const webs = () =>
    renderer.root.findAll((node) => String(node.type) === "web").length;
  const text = () => JSON.stringify(renderer.toJSON());
  const reopen = (key: string) =>
    act(async () =>
      renderer.update(
        createElement(
          renderer.root.type as ComponentType<Record<string, unknown>>,
          { ...renderer.root.props, key },
        ),
      ),
    );
  act(() =>
    find("web").props.onHttpError({
      nativeEvent: { url: page.uri, statusCode: 429 },
    }),
  );
  assert.equal(unverified.mock.calls[0]?.arguments[1].reason, "blocked");
  assert.equal(webs(), 0);
  t.mock.timers.tick(59_999);
  press("Retry Instamart");
  await reopen("from the store list");
  assert.equal(webs(), 0);
  // The minute is only our own pause. When the store lets us in again isn't known.
  assert.match(text(), /Instamart doesn’t open inside thriftto right now/);
  assert.doesNotMatch(text(), /in a minute/);
  assert.ok(
    renderer.root.findByProps({ accessibilityLabel: "Close Instamart" }),
  );
  t.mock.timers.tick(1);
  press("Retry Instamart");
  assert.equal(webs(), 1);
  assert.doesNotMatch(text(), /Instamart doesn’t open/);
  act(() => find("web").props.onLoad({ nativeEvent: { url: page.uri } }));
  assert.match(text(), /Checking Sample Area on Instamart/);
  act(() => renderer.unmount());
});

test("parallel lazy listings each have space to render offscreen product photos", () => {
  const jobs = [
    { provider: "blinkit", url: "https://blinkit.com/s/?q=milk" },
    {
      provider: "instamart",
      url: "https://www.swiggy.com/instamart/search?query=milk",
    },
    {
      provider: "flipkart-minutes",
      url: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
    },
  ].map((job) => ({ ...job, id: job.provider, kind: "search" }));
  const { renderer } = renderScreen(
    "Stores",
    { jobs, report: test.mock.fn() },
    { "./ui": { design: { ios: true }, palette: {} } },
    "HiddenPages",
  );
  const pages = renderer.root.findAll((node) => String(node.type) === "web");
  assert.equal(pages.length, 3);
  for (const page of pages) {
    assert.equal(page.props.containerStyle.position, "absolute");
    assert.ok(page.props.containerStyle.height > 720);
  }
  act(() => renderer.unmount());
});

test("only BigBasket's and JioMart's adds tell the app that their page has begun, before anything of ours is in it", () => {
  for (const [provider, url, begins] of [
    [
      "bigbasket",
      "https://www.bigbasket.com/ps/?q=milk&sorted_on=relevance&page=1",
      true,
    ],
    ["bigbasket", "https://www.bigbasket.com/pd/10000001/milk/", true],
    ["jiomart", "https://www.jiomart.com/products?q=milk", true],
    ["instamart", "https://www.swiggy.com/instamart/search?query=milk", false],
    ["blinkit", "https://blinkit.com/prn/milk/prid/1", false],
  ] as const) {
    const report = test.mock.fn();
    const job = {
      kind: "cart",
      id: "line",
      provider,
      url,
      productId: "10000001",
      pack: "1 L",
      quantity: 1,
      priceInr: "31",
    };
    const { find, renderer } = renderScreen(
      "Stores",
      { jobs: [job], report },
      { "./ui": { design: { ios: true }, palette: {} } },
      "HiddenPages",
    );
    const web = find("web").props;
    web.onLoadStart({ nativeEvent: { url } });
    web.onMessage({ nativeEvent: { url, data: "thriftto-alive" } });
    assert.equal(
      /thriftto-alive/.test(web.injectedJavaScriptBeforeContentLoaded ?? ""),
      begins,
      url,
    );
    assert.deepEqual(
      report.mock.calls.map(({ arguments: [, event] }) => ({ ...event })),
      begins ? [{ type: "loading", url, alive: true }] : [],
      url,
    );
    act(() => renderer.unmount());
  }
});

test("duplicate WKWebView history finishes preserve the pending capture but a new navigation fails", () => {
  const url = "https://www.zepto.com/search?query=milk";
  const report = test.mock.fn();
  const { find, renderer } = renderScreen(
    "Stores",
    { jobs: [{ kind: "search", id: "z", provider: "zepto", url }], report },
    {
      "./ui": { design: { ios: true }, palette: {} },
      "./capture.bundle": require("../capture.bundle.ts"),
    },
    "HiddenPages",
  );
  const web = find("web").props;
  assert.match(web.injectedJavaScriptBeforeContentLoaded, /__thrifttoListing/);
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

test("Instamart keeps the priced WebView for one matching cart job and requires its receipt", () => {
  const url = "https://www.swiggy.com/instamart/search?query=milk";
  const canonical = `${url}&custom_back=true`;
  const search = { kind: "search", id: "i", provider: "instamart", url };
  const listingAdd: { current?: import("../Stores.tsx").ListingAdd } = {};
  const injectJavaScript = test.mock.fn();
  const { find, renderer } = renderScreen(
    "Stores",
    { jobs: [search], report: test.mock.fn(), listingAdd },
    {
      "./ui": { design: { ios: true }, palette: {} },
      "./capture.bundle": require("../capture.bundle.ts"),
    },
    "HiddenPages",
    false,
    { injectJavaScript },
  );
  const page = find("web");
  const message = (body: object) => ({
    nativeEvent: {
      url: canonical,
      data: JSON.stringify({ operation: "job", ...body }),
    },
  });
  act(() => {
    page.props.onLoadStart({ nativeEvent: { url } });
    page.props.onMessage(message({ href: url, data: "prices" }));
    renderer.update(
      createElement(
        renderer.root.type as ComponentType<Record<string, unknown>>,
        { jobs: [], listingAdd, retainListing: true },
      ),
    );
  });
  const cartJob = {
    kind: "cart",
    id: "line",
    provider: "instamart",
    url: canonical,
    productId: "search-aaaaaaaa",
    quantity: 1,
    priceInr: "31",
    searchOnly: true,
  } as const;
  const report = test.mock.fn();
  assert.ok(listingAdd.current);
  assert.equal(listingAdd.current({ ...cartJob, url }, report), undefined);
  let release: (() => void) | undefined;
  act(() => {
    release = listingAdd.current?.(cartJob, report);
    // Another store's page is late now: the add still ends first.
    renderer.update(
      createElement(
        renderer.root.type as ComponentType<Record<string, unknown>>,
        { jobs: [], listingAdd, retainListing: false },
      ),
    );
  });
  assert.ok(find("web") === page, "the product page stays mounted");
  assert.equal(page.props.source.uri, url);
  assert.equal(listingAdd.current, undefined);
  assert.equal(injectJavaScript.mock.callCount(), 1);
  page.props.onLoad({ nativeEvent: { url: canonical } });
  assert.equal(injectJavaScript.mock.callCount(), 1);
  page.props.onMessage(message({ href: url, data: "job" }));
  // Only the note that the script went in, no result.
  assert.equal(report.mock.callCount(), 1);
  assert.equal(report.mock.calls[0]?.arguments[1].type, "loading");
  page.props.onMessage(
    message({ href: canonical, product: cartJob.productId, data: "job" }),
  );
  assert.equal(report.mock.calls[1]?.arguments[1].readback, true);
  assert.equal(JSON.parse(report.mock.calls[1]?.arguments[1].data).added, 1);
  act(() => release?.());
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "web").length,
    0,
  );
  act(() => renderer.unmount());
});

for (const drawn of [false, true])
  test(`Android adds from the kept Instamart page at the address the store moved it to${drawn ? ", also when it said that it was drawn" : ""}`, () => {
    const scripts: string[] = [];
    let question = "";
    const url = "https://www.swiggy.com/instamart/search?query=milk";
    const moved = `${url}&custom_back=true`;
    const search = { kind: "search", id: "i", provider: "instamart", url };
    const listingAdd: { current?: import("../Stores.tsx").ListingAdd } = {};
    const searched = test.mock.fn();
    const { find, renderer } = renderScreen(
      "Stores",
      { jobs: [search], report: searched, listingAdd },
      { "./capture.bundle": require("../capture.bundle.ts") },
      "HiddenPages",
      false,
      {
        injectJavaScript: (code: string) => {
          const asked = /thriftto-drawn:[^:"]*:/.exec(code)?.[0];
          if (asked) question = asked;
          else if (
            !answerAsNewPage(code, "https://www.swiggy.com", () => props)
          )
            scripts.push(code);
        },
      },
    );
    const { props } = find("web");
    const reply = (body: object) =>
      find("web").props.onMessage({
        nativeEvent: {
          url: "https://www.swiggy.com",
          data: JSON.stringify({ operation: "job", href: moved, ...body }),
        },
      });
    act(() => {
      props.onLoadStart({ nativeEvent: { url } });
      props.onLoadStart({ nativeEvent: { url: moved } });
      if (drawn) {
        assert.ok(question);
        props.onMessage({
          nativeEvent: {
            url: "https://www.swiggy.com",
            data: question + JSON.stringify(["page", moved]),
          },
        });
        // Prices before the end of the load would let an add begin before it, too.
        assert.equal(scripts.length, 0);
      }
      props.onLoad({ nativeEvent: { url: moved } });
      const { href } = JSON.parse(
        /const context=(.*?);/.exec(scripts.at(-1) ?? "")?.[1] ?? "{}",
      );
      reply({ data: "prices", href });
      renderer.update(
        createElement(
          renderer.root.type as ComponentType<Record<string, unknown>>,
          { jobs: [], listingAdd, retainListing: true },
        ),
      );
    });
    assert.equal(searched.mock.calls.at(-1)?.arguments[1].listingUrl, moved);
    const cartJob = {
      kind: "cart",
      id: "line",
      provider: "instamart",
      url: moved,
      productId: "search-aaaaaaaa",
      quantity: 1,
      priceInr: "31",
      searchOnly: true,
    } as const;
    const report = test.mock.fn();
    act(() => {
      assert.ok(listingAdd.current?.(cartJob, report));
    });
    reply({ product: "search-bbbbbbbb", data: "job" });
    assert.match(scripts.at(-1) ?? "", /__thrifttoCart=/);
    // Only the note that the script went in, no result.
    assert.equal(report.mock.callCount(), 1);
    const { type, url: noted } = report.mock.calls[0]?.arguments[1] ?? {};
    assert.deepEqual([type, noted], ["loading", moved]);
    reply({ product: cartJob.productId, data: "job" });
    assert.equal(report.mock.callCount(), 2);
    assert.equal(report.mock.calls[1]?.arguments[1].readback, true);
    act(() => renderer.unmount());
  });

test("Instamart backs off after a main-frame refusal without loading the next listing", () => {
  for (const statusCode of [401, 403, 429]) {
    const url = "https://www.swiggy.com/instamart/search?query=milk";
    const job = { kind: "search", id: "i", provider: "instamart", url };
    const report = test.mock.fn();
    let id = 0;
    const { renderer, find } = renderScreen(
      "Stores",
      { jobs: [job], report },
      { "expo-crypto": { randomUUID: () => String(++id) } },
      "HiddenPages",
    );
    const web = find("web").props;
    web.onHttpError({
      nativeEvent: { url: "https://www.swiggy.com/icon", statusCode },
    });
    assert.equal(report.mock.callCount(), 0);
    web.onHttpError({ nativeEvent: { url, statusCode } });
    assert.equal(report.mock.calls[0]?.arguments[1].reason, "blocked");
    act(() =>
      renderer.update(
        createElement(
          renderer.root.type as ComponentType<Record<string, unknown>>,
          { jobs: [{ ...job, id: "b" }], report },
        ),
      ),
    );
    assert.equal(
      renderer.root.findAll((node) => String(node.type) === "web").length,
      0,
    );
    assert.equal(report.mock.calls[1]?.arguments[1].reason, "blocked");
    act(() => renderer.unmount());
  }
});

test("Instamart HTTP 200 refusal messages block the next search or cart load", () => {
  const url = "https://www.swiggy.com/instamart/search?query=milk";
  const search = { kind: "search", id: "search", provider: "instamart", url };
  const cart = {
    ...search,
    kind: "cart",
    id: "line",
    productId: "search-aaaaaaaa",
    quantity: 1,
    priceInr: "31",
    searchOnly: true,
  };
  for (const job of [search, cart]) {
    const report = test.mock.fn();
    let id = 0;
    const { renderer, find } = renderScreen(
      "Stores",
      { jobs: [job], report },
      {
        "expo-crypto": { randomUUID: () => String(++id) },
        "./ui": { design: { ios: true }, palette: {} },
        "./capture.bundle": require("../capture.bundle.ts"),
      },
      "HiddenPages",
      false,
      { injectJavaScript() {} },
    );
    const web = find("web").props;
    const event = { nativeEvent: { url } };
    web.onLoadStart(event);
    web.onLoad(event);
    const data =
      job === search
        ? { type: "thriftto-capture", page: "blocked", candidates: [] }
        : {
            type: "thriftto-cart",
            status: "attention",
            page: "blocked",
            added: 0,
          };
    web.onMessage({
      nativeEvent: {
        url,
        data: JSON.stringify({
          operation: "1",
          href: url,
          product: job === cart ? cart.productId : undefined,
          data: JSON.stringify(data),
        }),
      },
    });
    assert.equal(report.mock.calls.at(-1)?.arguments[1].type, "message");
    act(() =>
      renderer.update(
        createElement(
          renderer.root.type as ComponentType<Record<string, unknown>>,
          { jobs: [job === search ? cart : search], report },
        ),
      ),
    );
    assert.equal(
      renderer.root.findAll((node) => String(node.type) === "web").length,
      0,
    );
    assert.equal(report.mock.calls.at(-1)?.arguments[1].reason, "blocked");
    act(() => renderer.unmount());
  }
});

test("Zepto permits a single exact iOS search reload, never a changed query", () => {
  const url = "https://www.zepto.com/search?query=milk";
  for (const next of [url, `${url}&page=2`, url.replace("milk", "eggs")]) {
    const report = test.mock.fn();
    const { find, renderer } = renderScreen(
      "Stores",
      { jobs: [{ kind: "search", id: "z", provider: "zepto", url }], report },
      {
        "./ui": { design: { ios: true }, palette: {} },
        "./capture.bundle": require("../capture.bundle.ts"),
      },
      "HiddenPages",
    );
    const web = find("web").props;
    const event = { nativeEvent: { url } };
    web.onLoadStart(event);
    web.onLoad(event);
    const request = { url: next, isTopFrame: true };
    assert.equal(web.onShouldStartLoadWithRequest(request), next === url);
    if (next === url) {
      web.onLoadStart(event);
      assert.equal(report.mock.calls[1]?.arguments[1].type, "loading");
      assert.equal(report.mock.calls[1]?.arguments[1].switched, undefined);
      assert.equal(web.onShouldStartLoadWithRequest(request), false);
    }
    assert.equal(report.mock.calls.at(-1)?.arguments[1].reason, "navigation");
    act(() => renderer.unmount());
  }
});

test("Instamart can reload the exact iOS listing once without restarting its deadline", () => {
  const url = "https://www.swiggy.com/instamart/search?query=milk";
  const report = test.mock.fn();
  const { find, renderer } = renderScreen(
    "Stores",
    { jobs: [{ kind: "search", id: "i", provider: "instamart", url }], report },
    {
      "./ui": { design: { ios: true }, palette: {} },
      "./capture.bundle": require("../capture.bundle.ts"),
    },
    "HiddenPages",
  );
  const web = find("web").props;
  const event = { nativeEvent: { url } };
  web.onLoadStart(event);
  const request = { url, isTopFrame: true };
  assert.equal(web.onShouldStartLoadWithRequest(request), true);
  web.onLoadStart(event);
  assert.equal(report.mock.calls[1]?.arguments[1].type, "loading");
  assert.equal(report.mock.calls[1]?.arguments[1].switched, undefined);
  assert.equal(web.onShouldStartLoadWithRequest(request), false);
  assert.equal(report.mock.calls[2]?.arguments[1].reason, "navigation");
  act(() => renderer.unmount());
});

test("the reader in a hidden page knows when its own job runs out", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const search = require("../search.ts") as typeof import("../search.ts");
  for (const ios of [true, false]) {
    let jobs: readonly import("../search.ts").Job[] = [];
    let run!: ReturnType<typeof startSearch>;
    const begin = (
      provider: "instamart" | "flipkart-minutes",
      timeoutMs?: number,
    ) => {
      run = search.startSearch({
        query: "milk",
        connected: [provider],
        ...(timeoutMs && { timeoutMs }),
        mount: (active) => {
          jobs = active;
        },
        update: () => {},
        done: () => {},
      });
    };
    const injectJavaScript = t.mock.fn((_: string) => {});
    const open = () =>
      renderScreen(
        "Stores",
        { jobs, report: (id: string, event: never) => run.event(id, event) },
        {
          "./ui": { design: { ios }, palette: {} },
          "./capture.bundle": require("../capture.bundle.ts"),
        },
        "HiddenPages",
        false,
        { injectJavaScript },
      );
    const ends = (web: { props: Record<string, unknown> }) =>
      Number(
        /__thrifttoEnds=(\d+);/.exec(
          ios
            ? String(web.props.injectedJavaScript)
            : (injectJavaScript.mock.calls.at(-1)?.arguments[0] ?? ""),
        )?.[1],
      );
    const load = (web: { props: Record<string, unknown> }) =>
      act(() => {
        const event = { nativeEvent: { url: jobs[0]?.url } };
        (web.props.onLoadStart as (e: object) => void)(event);
        (web.props.onLoad as (e: object) => void)(event);
      });

    // Setup's price check has twice the store's limit.
    begin("instamart", 40_000);
    const { renderer, find } = open();
    load(find("web"));
    assert.equal(ends(find("web")), Date.now() + 40_000);
    // The next search in the same page brings its own time.
    t.mock.timers.tick(5_000);
    run.cancel();
    begin("instamart");
    const kept = find("web");
    act(() =>
      renderer.update(
        createElement(
          renderer.root.type as ComponentType<Record<string, unknown>>,
          { ...renderer.root.props, jobs },
        ),
      ),
    );
    assert.ok(find("web") === kept, "the page stays mounted");
    assert.equal(ends(find("web")), Date.now() + 20_000);
    run.cancel();
    act(() => renderer.unmount());

    // Changing the address in Minutes starts the limit again, for the reader too.
    begin("flipkart-minutes");
    const url = jobs[0]?.url ?? "";
    const minutes = open();
    load(minutes.find("web"));
    assert.equal(ends(minutes.find("web")), Date.now() + 15_000);
    t.mock.timers.tick(4_000);
    const address = `https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL&autoSwitchAddress=true&originalUrl=${encodeURIComponent(new URL(url).pathname + new URL(url).search)}`;
    act(() => {
      minutes.find("web").props.onShouldStartLoadWithRequest({ url: address });
    });
    assert.equal(minutes.find("web").props.source.uri, address);
    act(() =>
      minutes.find("web").props.onLoad({ nativeEvent: { url: address } }),
    );
    load(minutes.find("web"));
    assert.equal(ends(minutes.find("web")), Date.now() + 15_000);
    run.cancel();
    act(() => minutes.renderer.unmount());
  }
});

test("Instamart permits one exact listing reload before cart injection, never after it", () => {
  const url = "https://www.swiggy.com/instamart/search?query=milk";
  for (const reload of [true, false]) {
    const report = test.mock.fn();
    const { find, renderer } = renderScreen(
      "Stores",
      {
        jobs: [
          {
            kind: "cart",
            id: "cart",
            provider: "instamart",
            url,
            searchOnly: true,
            productId: "search-aaaaaaaa",
            pack: "500 ml",
            quantity: 1,
            priceInr: "31",
          },
        ],
        report,
      },
      {
        "./ui": { design: { ios: true }, palette: {} },
        "./capture.bundle": require("../capture.bundle.ts"),
      },
      "HiddenPages",
    );
    const web = find("web").props;
    const event = { nativeEvent: { url } };
    const request = { url, isTopFrame: true };
    web.onLoadStart(event);
    if (reload) {
      assert.equal(web.onShouldStartLoadWithRequest(request), true);
      web.onLoadStart(event);
    }
    web.onLoad(event);
    assert.equal(web.onShouldStartLoadWithRequest(request), false);
    assert.equal(report.mock.calls[1]?.arguments[1].reason, "navigation");
    act(() => renderer.unmount());
  }
});

test("JioMart cart history finishes keep a single committed job; a real navigation still stops it", () => {
  const url = "https://www.jiomart.com/product/amul-gold-milk-mffn9u-123";
  const report = test.mock.fn();
  const { find, renderer } = renderScreen(
    "Stores",
    {
      jobs: [
        {
          kind: "cart",
          id: "j",
          provider: "jiomart",
          url,
          productId: "123",
          pack: "500 ml",
          quantity: 1,
          priceInr: "38",
        },
      ],
      report,
    },
    { "./ui": { design: { ios: true }, palette: {} } },
    "HiddenPages",
  );
  const web = find("web").props;
  const event = { nativeEvent: { url } };
  web.onLoadStart(event);
  web.onLoad(event);
  web.onLoad({ ...event, nativeEvent: { url, navigationType: "other" } });
  web.onLoad(event);
  assert.deepEqual(
    report.mock.calls.map((call) => call.arguments[1].type),
    ["loading"],
  );
  assert.equal(
    web.onShouldStartLoadWithRequest({ url, isTopFrame: true }),
    false,
  );
  assert.equal(report.mock.calls[1]?.arguments[1].reason, "navigation");
  act(() => renderer.unmount());
});

test("search shows recovery even if no store finished setup", () => {
  const { renderer, find } = renderScreen(
    "App",
    {},
    {
      "./Stores": {
        useConnected: () => ({
          connected: [],
          states: { bigbasket: "address" },
        }),
        HiddenPages: "jobs",
        Results: "results",
      },
    },
  );
  act(() => find("home").props.search("milk"));
  assert.equal(find("results").props.states.bigbasket, "address");
  assert.equal(find("jobs").props.jobs.length, 0);
  act(() => renderer.unmount());
});

test("the results strip explains skipped stores and opens recovery in one tap", () => {
  const fix = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      connected: ["blinkit"],
      states: { bigbasket: "address", "amazon-now": "retry" },
      results: { blinkit: { status: "no_results" } },
      fix,
      hasProducts: false,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "store").length,
    6,
  );
  press("Set your delivery address on BigBasket");
  press("Amazon Now: Couldn’t verify prices. Retry");
  assert.deepEqual(
    fix.mock.calls.map((call) => [...call.arguments]),
    [
      ["bigbasket", "https://www.bigbasket.com/", "address"],
      ["amazon-now", "https://www.amazon.in/tez/browse/home", "address"],
    ],
  );
  act(() => renderer.unmount());
});

test("JioMart explains unconfirmed quick delivery, and says no matches only when there are none", () => {
  const { searchUrl, settleSearch } = require("../search.ts");
  const url = searchUrl("jiomart", "milk");
  for (const [cards, reason, expected] of [
    [14, "quickServiceUnknown", /quick delivery wasn’t confirmed/],
    [0, "none", /"JioMart: No matches"/],
  ] as const) {
    const result = settleSearch(
      { id: "jiomart", kind: "search", provider: "jiomart", url },
      {
        type: "message",
        url,
        data: JSON.stringify({
          type: "thriftto-capture",
          page: "ok",
          candidates: [],
          diagnostic: { cards, reason, ...(!cards && { empty: true }) },
        }),
      },
      new Date(),
    );
    const { renderer } = renderScreen(
      "Stores",
      {
        connected: ["jiomart"],
        states: { jiomart: "connected" },
        results: { jiomart: result },
        hasProducts: false,
        reduced: true,
      },
      {},
      "Results",
    );
    const text = JSON.stringify(renderer.toJSON());
    assert.match(text, expected);
    assert.doesNotMatch(text, /didn’t load/);
    act(() => renderer.unmount());
  }
});

/** What a search for "milk" shows for one store, from the page's answer to the store's chip. */
function milkAt(
  store: "jiomart" | "bigbasket" | "blinkit",
  labels: string[],
  cards: number,
  reason: string,
) {
  const real = require("../search.ts");
  const url = real.searchUrl(store, "milk");
  const pages = {
    jiomart: "https://www.jiomart.com/product/item-abc123-",
    bigbasket: "https://www.bigbasket.com/pd/",
    blinkit: "https://blinkit.com/prn/item/prid/",
  };
  const answer = real.settleSearch(
    { id: store, kind: "search", provider: store, url },
    {
      type: "message",
      url,
      data: JSON.stringify({
        type: "thriftto-capture",
        page: "ok",
        candidates: labels.map((label, i) => {
          const productId = `${59000000 + i}`;
          return {
            productUrl: `${pages[store]}${productId}${store === "bigbasket" ? "/item/" : ""}`,
            productId,
            label,
            variant: label,
            pack: "500 ml",
            priceInr: "30",
            available: true,
            ...(store === "blinkit" ? {} : { quickService: true }),
          };
        }),
        diagnostic: { cards, reason },
      }),
    },
    new Date(),
  );
  let search!: Parameters<typeof startSearch>[0];
  const app = renderScreen(
    "App",
    {},
    {
      "./search": {
        ...real,
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  act(() => app.find("TextInput").props.onChangeText("milk"));
  app.press("Compare prices");
  act(() => search.update(store, answer));
  const { results } = app.find("results").props;
  const shown = app.find("list").props.count;
  act(() => app.renderer.unmount());
  const chips = renderScreen(
    "Stores",
    {
      connected: [store],
      states: { [store]: "connected" },
      results,
      hasProducts: false,
      reduced: true,
    },
    {},
    "Results",
  );
  const text = JSON.stringify(chips.renderer.toJSON());
  act(() => chips.renderer.unmount());
  return {
    read: answer.items?.length ?? 0,
    shown,
    text,
    answer: results[store],
    counted: !real.missingStores(results, [store]).includes(store),
  };
}

test("JioMart with one unrelated price and 13 unconfirmed cards never says no matches", () => {
  const { read, shown, text, counted } = milkAt(
    "jiomart",
    ["Butter Cookies"],
    14,
    "quickServiceUnknown",
  );
  assert.deepEqual([read, shown, counted], [1, 0, false]);
  assert.match(text, /JioMart: Prices found, but quick delivery wasn’t conf/);
  assert.doesNotMatch(text, /JioMart: No matches/);
});

test("JioMart's own words answer a search without a price, and it counts as asked", () => {
  const { storeCoverage } = require("../prices.ts");
  for (const [reason, expected] of [
    ["laterOnly", "Only later delivery for this search"],
    ["notHere", "JioMart doesn’t deliver here"],
  ] as const)
    for (const labels of [[], ["Butter Cookies"]]) {
      const at = milkAt("jiomart", labels, 14, reason);
      const { shown, counted, answer, text } = at;
      assert.deepEqual([shown, counted], [0, true], reason);
      // The chip names its store, and only once.
      const chip = reason === "notHere" ? expected : `JioMart · ${expected}`;
      assert.ok(text.includes(`"${chip}"`), text);
      assert.doesNotMatch(text, /No matches/);
      assert.equal(
        storeCoverage(
          answer,
          { provider: "jiomart", status: "no_data" },
          [],
          new Date(),
        ),
        expected,
      );
    }
  assert.match(
    milkAt("bigbasket", [], 14, "hoursOnly:5-5").text,
    /"BigBasket delivers in about 5 hours here"/,
  );
  // Only JioMart says these: another store's page can't borrow them.
  assert.equal(milkAt("blinkit", [], 14, "laterOnly").counted, false);
  // A later card never hides a quick one that fits.
  assert.equal(milkAt("jiomart", ["Toned Milk"], 14, "laterOnly").shown, 1);
});

test("an ordinary empty answer still says no matches at every store", () => {
  const real = require("../search.ts");
  const { storeCoverage } = require("../prices.ts");
  const { PROVIDERS } = require("../capture.ts");
  for (const provider of PROVIDERS) {
    const job = {
      id: provider,
      kind: "search",
      provider,
      ...real.searchTarget(provider, "milk"),
    };
    const result = real.settleSearch(
      job,
      {
        type: "message",
        url: job.url,
        data: JSON.stringify({
          type: "thriftto-capture",
          page: "ok",
          candidates: [],
          diagnostic: { cards: 0, reason: "none", empty: true },
        }),
      },
      new Date(),
    );
    assert.equal(result.status, "no_results", provider);
    assert.equal("says" in result, false, provider);
    assert.equal(
      storeCoverage(result, { provider, status: "no_data" }, [], new Date()),
      "No matches",
    );
    const { renderer } = renderScreen(
      "Stores",
      {
        connected: [provider],
        states: { [provider]: "connected" },
        results: { [provider]: result },
        hasProducts: false,
        reduced: true,
      },
      {},
      "Results",
    );
    const text = JSON.stringify(renderer.toJSON());
    act(() => renderer.unmount());
    assert.match(text, /: No matches"/, provider);
    assert.match(text, /No matches yet/, provider);
    assert.doesNotMatch(text, /later delivery|deliver here/, provider);
  }
});

test("BigBasket without one confirmed card still says quick delivery wasn’t confirmed", () => {
  const { read, text, counted } = milkAt(
    "bigbasket",
    [],
    14,
    "quickServiceUnknown",
  );
  assert.deepEqual([read, counted], [0, false]);
  assert.match(text, /BigBasket: Prices found, but quick delivery wasn’t conf/);
});

test("an unrelated price beside a card whose price can’t be read isn’t no matches in any store", () => {
  const { read, shown, text, counted } = milkAt(
    "blinkit",
    ["Butter Cookies"],
    2,
    "priceAmbiguous",
  );
  assert.deepEqual([read, shown, counted], [1, 0, false]);
  assert.match(text, /Blinkit: Prices unverified/);
  assert.doesNotMatch(text, /quick delivery|Blinkit: No matches/);
});

test("a store with only unrelated confirmed cards says nothing has these words, even beside adverts", () => {
  for (const store of ["jiomart", "bigbasket", "blinkit"] as const) {
    const { read, shown, text, counted } = milkAt(
      store,
      ["Butter Cookies", "Brown Bread"],
      5,
      "none",
    );
    assert.deepEqual([read, shown, counted], [2, 0, true], store);
    assert.match(text, / · Nothing with these words"/, store);
    assert.doesNotMatch(text, /No matches/, store);
  }
});

test("a store with a matching price counts, whatever else can’t be confirmed", () => {
  for (const [store, reason] of [
    ["jiomart", "quickServiceUnknown"],
    ["blinkit", "priceAmbiguous"],
  ] as const) {
    const { shown, text, counted } = milkAt(
      store,
      ["Toned Milk", "Butter Cookies"],
      14,
      reason,
    );
    assert.deepEqual([shown, counted], [1, true], store);
    assert.match(text, /: 1 found"/, store);
  }
});

test("a store without a list for the words asks for other words, not for the user's attention", () => {
  const { renderer } = renderScreen(
    "Stores",
    {
      connected: ["jiomart"],
      states: { jiomart: "connected" },
      results: {
        jiomart: {
          status: "attention",
          reason: "noList",
          url: "https://www.jiomart.com/products?q=milk",
        },
      },
      hasProducts: false,
      reduced: true,
    },
    {},
    "Results",
  );
  const text = JSON.stringify(renderer.toJSON());
  assert.match(text, /JioMart: No list for these words\. Try others/);
  assert.match(text, /Try other words, or open JioMart/);
  assert.match(text, /Try a shorter name/);
  assert.doesNotMatch(
    text,
    /needs attention|didn’t load|highlighted store above/,
  );
  act(() => renderer.unmount());
});

test("a disconnected Minutes location gate has no sign-in offer in results", () => {
  const fix = test.mock.fn();
  const { renderer } = renderScreen(
    "Stores",
    {
      connected: [],
      states: { "flipkart-minutes": "address" },
      results: {
        "flipkart-minutes": {
          status: "attention",
          reason: "location",
          url: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
        },
      },
      fix,
      hasProducts: false,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.equal(
    renderer.root.findAllByProps({
      accessibilityLabel: "Sign in to Flipkart for Minutes prices",
    }).length,
    0,
  );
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
      true,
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

test("Swiggy's own pages open on every Instamart page, without a script, and Done leads back", () => {
  const start = "https://www.swiggy.com/instamart";
  const own = ["/auth", "/my-account", "/cart", "/restaurants", "/"].map(
    (path) => `https://www.swiggy.com${path}`,
  );
  for (const mode of [
    "address",
    "connect",
    "fix",
    "session",
    "buy",
    "checkout",
  ] as const) {
    const confirmExternal = test.mock.fn();
    const done = test.mock.fn();
    const search = test.mock.fn();
    const scripts: string[] = [];
    const uri = mode === "checkout" ? cart.CHECKOUT_PAGES.instamart.url : start;
    const modal = renderScreen(
      "Stores",
      {
        page: { provider: "instamart", uri, mode },
        pin: offer.pin,
        locality: "Sample Area",
        done,
        unverified() {},
      },
      {
        "./ui": {
          palette: {},
          design: {},
          Button: "button",
          Icon: "icon",
          Bar: "bar",
          confirmExternal,
        },
        "./capture.bundle": require("../capture.bundle.ts"),
        "./search": { ...require("../search.ts"), startSearch: search },
        "./session": require("../session.ts"),
      },
      "StorePage",
      false,
      { injectJavaScript: (script: string) => scripts.push(script) },
    );
    const web = () => modal.find("web").props;
    const allows = (url: string) =>
      web().onShouldStartLoadWithRequest({ url, isTopFrame: true });
    act(() => web().onLoad({ nativeEvent: { url: uri } }));
    scripts.length = 0;
    for (const url of own) {
      assert.equal(allows(url), true, `${mode} ${url}`);
      act(() => web().onLoadStart({ nativeEvent: { url } }));
      act(() => web().onLoad({ nativeEvent: { url } }));
    }
    assert.equal(confirmExternal.mock.callCount(), 0, mode);
    // The one question which page this is reads nothing on it.
    assert.deepEqual(
      scripts.filter((script) => !script.includes("__thrifttoDocument")),
      [],
      mode,
    );
    // A frame that moves the whole page asks like any other move.
    // Only where the user pays may it be a bank's page.
    const pays = mode === "checkout";
    assert.equal(allows("https://www.swiggy.com.example.org/auth"), pays);
    assert.equal(confirmExternal.mock.callCount(), pays ? 0 : 1, mode);
    if (["address", "connect", "fix"].includes(mode))
      modal.press("Done with Instamart");
    // The address page comes back by itself; the others hand over to it.
    assert.equal(web().source.uri, uri);
    assert.equal(done.mock.callCount(), /connect|fix/.test(mode) ? 1 : 0);
    assert.equal(search.mock.callCount(), 0, mode);
    act(() => modal.renderer.unmount());
  }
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
            return { cancel, end() {} };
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
    act(() => web.props.onLoad({ nativeEvent: { url: web.props.source.uri } }));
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
    assert.doesNotMatch(JSON.stringify(modal.renderer.toJSON()), /0 cards/);
    modal.press(`Retry ${name} sign-in check`);
    assert.equal(attempts.length, 2);
    act(() => attempts[1]?.done([{ ...offer, provider }]));
    assert.equal(done.mock.callCount(), 1);
    act(() => modal.renderer.unmount());
  }
});

test("address setup is visible and script-free, then verifies just that store before connecting", () => {
  const savedArea = { pin: "110001", locality: "Test City" };
  for (const provider of ["amazon-now", "flipkart-minutes"] as const) {
    const { ADDRESS_PAGES } = require("../search.ts");
    const { STORES } = require("../capture.ts");
    const connect = test.mock.fn();
    const record = test.mock.fn();
    const app = renderScreen(
      "App",
      {},
      {
        // Without a place name the app asks for one first.
        "./Cart.tsx": {
          useCart: () => ({ cart: lines, ready: true, savedArea, update() {} }),
        },
        "./Stores": {
          useConnected: () => ({
            connected: stores,
            connect,
            record,
            heard: async () => false,
          }),
          HiddenPages: "jobs",
          ConnectStores: "stores",
          Results: "results",
          StorePage: "page",
        },
      },
    );
    app.press("Connect your stores. 2 of 6 connected");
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
    // And without one, as for a store that is connected already.
    const props = { ...app.find("page").props, locality: undefined };
    const modal = renderScreen("Stores", props, {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel() {}, end() {} };
        },
      },
    });
    const web = modal.find("web");
    assert.equal(web.props.onMessage, undefined);
    assert.equal(web.props.injectedJavaScript, undefined);
    act(() => web.props.onLoad({ nativeEvent: { url: web.props.source.uri } }));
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

test("the cart names each fee as read or unknown", () => {
  const { blinkit } = basket.FEE_CONFIG.stores;
  const texts = () => {
    const { renderer } = renderScreen("Cart", {
      cart: lines,
      pin: "110001",
      offers: [],
      connected: stores,
    });
    const text = renderer.root
      .findAll((node) => String(node.type) === "Text")
      .map((node) => [node.props.children].flat(9).join(""))
      .join(" | ");
    act(() => renderer.unmount());
    return text;
  };
  const unknown = texts();
  assert.match(unknown, /Incomplete total \| From 6000 \| ₹60 items/);
  assert.match(unknown, /Delivery \| Unknown, shown at store/);
  const withBill = (
    other: number | null,
    minimum: basket.Minimum = { state: "unknown" },
  ) => {
    Object.assign(blinkit, {
      bill: {
        observedAt: new Date().toISOString(),
        itemsPaise: 6000,
        fees: { delivery: 2500, handling: 200, smallCart: 0, other },
        minimum,
      },
    });
    const text = texts();
    delete (blinkit as basket.StoreFees).bill;
    return text;
  };
  const read = withBill(0);
  assert.match(read, /Total with store fees \| 8700/);
  assert.match(read, /Delivery \| 2500 · from your Blinkit cart/);
  assert.match(read, /Store total \| 8700 \| Fees: Seen just now/);
  assert.doesNotMatch(read, /[Ee]stimate|free delivery/);
  assert.doesNotMatch(read, /minimum|takes orders/);
  assert.match(
    withBill(0, { state: "unclear", paise: 19900 }),
    /Blinkit mentions a minimum order of ₹199\. It may refuse a smaller one\./,
  );
  const known = (paise: number) => withBill(0, { state: "known", paise });
  assert.match(known(19900), /Blinkit takes orders from ₹199\. Add ₹139 more/);
  assert.match(known(19900), /Subtotal \| 8700 \|.*Subtotal \| 8700/);
  assert.doesNotMatch(known(19900), /Total with|Store total/);
  assert.doesNotMatch(known(6000), /takes orders|Subtotal/);
  const partly = withBill(null);
  assert.match(partly, /Incomplete total \| From 8700/);
  assert.match(partly, /Store total \| From 8700 · fees not known/);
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
          return { cancel() {}, end() {} };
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

test("two of a product at Amazon Now: the app says it can't add them, opens no page and adds the others first", async () => {
  const [line] = lines;
  assert.ok(line);
  const now = (productId: string, quantity: number) => ({
    ...line,
    provider: "amazon-now" as const,
    productId,
    key: `amazon-now:${productId}`,
    productUrl: `https://www.amazon.in/dp/${productId}`,
    quantity,
    added: 0,
  });
  const two = now("B0ZORBLAX2", 2);
  const one = now("B0ZORBLAX1", 1);
  const asked: string[] = [];
  let working: boolean | undefined;
  for (const items of [[two], [two, one]]) {
    const { renderer, find, press } = renderScreen(
      "Cart",
      {
        cart: items,
        connected: ["amazon-now"],
        offers: [],
        update: async () => assert.fail("Nothing is being added"),
        working: (on: boolean) => {
          working = on;
        },
      },
      {
        "./cart": {
          ...cart,
          startCheckout: (next: Parameters<typeof cart.startCheckout>[0]) => {
            assert.equal(working, true);
            asked.push(next.cart.map((item) => item.key).join());
            return next.cart.includes(two)
              ? cart.startCheckout(next)
              : { cancel() {}, end() {} };
          },
        },
      },
    );
    press("Checkout on Amazon Now");
    await act(async () => find("approval").props.onConfirm());
    if (items.length === 1) {
      // Syncs wait for a cart at work, and this one has ended.
      assert.equal(working, false);
      renderer.root.findByProps({
        children:
          "thriftto can add only 1 of each item at Amazon Now. Please add your 2 on its page.",
      });
      renderer.root.findByProps({
        accessibilityLabel: "Continue to Amazon Now",
      });
    }
    act(() => renderer.unmount());
  }
  assert.deepEqual(asked, [two.key, one.key]);
});

test("Amazon opens no cart for a guest: the app asks for the sign-in before it adds anything", async () => {
  const [line] = lines;
  assert.ok(line);
  const now = {
    ...line,
    provider: "amazon-now" as const,
    productId: "B0ZORBLAX1",
    key: "amazon-now:B0ZORBLAX1",
    productUrl: "https://www.amazon.in/dp/B0ZORBLAX1",
    quantity: 1,
    added: 0,
  };
  type Button = { text: string; onPress?: () => void };
  const notes: string[] = [];
  const run = (item: typeof now, amazonGuest?: boolean) => {
    const asked: { title: string; buttons: Button[] }[] = [];
    const opened: unknown[] = [];
    const screen = renderScreen(
      "Cart",
      {
        cart: [item],
        connected: ["amazon-now", "blinkit"],
        offers: [],
        update: async () => assert.fail("Nothing is being added"),
        // The screen's objects come from another realm.
        open: (next: object) => opened.push({ ...next }),
        amazonGuest,
      },
      {
        "./session": require("../session.ts"),
        alert: (title: string, note: string, buttons: Button[]) => {
          notes.push(note);
          asked.push({ title, buttons });
        },
      },
    );
    const adds = () =>
      screen.renderer.root.findAll((node) => String(node.type) === "approval")
        .length > 0;
    return { ...screen, asked, opened, adds };
  };
  const guest = run(now, true);
  guest.press("Checkout on Amazon Now");
  // A quick second tap brings no second question.
  guest.press("Checkout on Amazon Now");
  assert.equal(guest.asked.length, 1);
  assert.match(
    notes[0] ?? "",
    /^Amazon opens your cart only after you sign in/,
  );
  assert.equal(guest.adds(), false);
  assert.equal(guest.asked[0]?.title, "Sign in at Amazon first");
  assert.deepEqual(
    Array.from(guest.asked[0]?.buttons ?? [], ({ text }) => text),
    ["Cancel", "Open Amazon"],
  );
  act(() => guest.asked[0]?.buttons[1]?.onPress?.());
  assert.deepEqual(guest.opened, [
    {
      provider: "amazon-now",
      uri: "https://www.amazon.in/",
      mode: "session",
    },
  ]);
  act(() => guest.renderer.unmount());
  // Signed in or not known, and any other store: as before.
  const other = { ...now, provider: "blinkit" as const, key: "blinkit:1" };
  for (const [item, amazonGuest] of [
    [now, false],
    [now, undefined],
    [other, true],
  ] as const) {
    const free = run(item as typeof now, amazonGuest);
    free.press(`Checkout on ${item === other ? "Blinkit" : "Amazon Now"}`);
    assert.equal(free.asked.length, 0);
    assert.equal(free.adds(), true);
    act(() => free.renderer.unmount());
  }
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
      accessibilityLabel: "Refresh cart prices",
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

test("test links are inert in release; development runs one search, selection and handoff", async (t) => {
  const globals = globalThis as { __DEV__?: boolean };
  t.after(() => {
    delete globals.__DEV__;
  });
  const logs: string[] = [];
  t.mock.method(console, "log", (line: string) => logs.push(line));
  const driver = require("../dev-e2e.ts");
  const base = "exp://127.0.0.1:8081/--/dev/e2e?provider=blinkit&action=";
  globals.__DEV__ = false;
  driver.drive(`${base}cart&token=job`, "job", {
    cart: () => assert.fail("Production must ignore links"),
  });
  driver.drive("thriftto://dev/e2e?action=reset&token=job", "job", {
    reset: () => assert.fail("Release must ignore resets"),
  });
  driver.drive("thriftto://dev/e2e?action=pin&pin=560001&token=job", "job", {
    pin: () => assert.fail("Release must ignore PIN changes"),
  });
  assert.equal(logs.length, 0);
  const release = renderScreen(
    "App",
    {},
    {
      Linking: {
        addEventListener: () => assert.fail("Production must not subscribe"),
      },
    },
  );
  act(() => release.renderer.unmount());
  assert.equal(logs.length, 0);
  globals.__DEV__ = true;
  let emit!: (event: { url: string }) => void;
  const remove = test.mock.fn();
  const searches: Parameters<typeof startSearch>[0][] = [];
  let current = lines.slice(0, 1);
  const { renderer, find } = renderScreen(
    "App",
    {},
    {
      Linking: {
        getInitialURL: async () => `${base}status`,
        addEventListener: (_: string, handler: typeof emit) => {
          emit = handler;
          return { remove };
        },
      },
      "./dev-e2e": driver,
      "./location": require("../location.ts"),
      "./Cart.tsx": {
        CartSheet: "Cart",
        useCart: () => ({
          cart: current,
          ready: true,
          savePin: () => {},
          update: async (change: (old: typeof lines) => typeof lines) => {
            current = change(current);
            return true;
          },
        }),
        checkoutPage: (provider: ReviewItem["provider"]) => ({
          mode: "checkout",
          provider,
          uri: cart.CHECKOUT_PAGES[provider].url,
        }),
      },
      "./Stores": {
        StorePage: "page",
        HiddenPages: "jobs",
        Results: "results",
        useConnected: () => ({
          connected: stores,
          states: {},
          reset: () => {},
          record: () => {},
        }),
        connectionLabel: () => "Connected",
      },
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: Parameters<typeof startSearch>[0]) => {
          searches.push(options);
          return { cancel() {}, end() {} };
        },
      },
    },
    undefined,
    true,
  );
  await act(async () => {});
  assert.equal(searches.length, 0);
  assert.deepEqual(logs.splice(0), ["[thriftto-e2e] session: job"]);
  for (const token of ["", "&token=wrong", "&token=job&token=job"]) {
    await act(async () =>
      emit({ url: `thriftto://dev/e2e?action=reset${token}` }),
    );
    assert.equal(current.length, 1);
    assert.equal(logs.length, 0);
  }
  const fire = async (url: string) =>
    act(async () => emit({ url: `${url}&token=job` }));
  await fire(`${base}status`);
  const finish = (index: number) => {
    const search = searches[index];
    assert.ok(search);
    assert.deepEqual([...search.connected], ["blinkit"]);
    const items = [
      { ...offer, label: "Amul Milk", mrpInr: "35" },
      {
        ...offer,
        productId: "456",
        productUrl: lines[1]?.productUrl ?? "",
        label: "Milk Private Person",
        pack: "1 l",
      },
      { ...offer, label: "Milk", available: false },
      offer,
    ];
    act(() => {
      search.update("blinkit", {
        status: "found",
        items,
        diagnostic: "Private Place · ok · 35 ms · 4 cards · none",
      });
      search.done(items);
    });
  };
  finish(0);
  for (const url of [
    `${base}pay`,
    `${base}search&q=%ff`,
    `${base}cart&url=other`,
    `${base}add&pick=0`,
    `${base}search&action=add`,
    "thriftto://dev/e2e?action=pin&pin=000000",
    "thriftto://dev/e2e?action=pin&pin=560001&pin=560002",
    "thriftto://dev/e2e?action=pin&pin=560001&provider=blinkit",
    `${base.replace("127.0.0.1", "other")}search`,
  ])
    await fire(url);
  assert.equal(logs.length, 1);
  await fire(`${base}search&q=milk`);
  finish(1);
  assert.equal(logs.length, 2);
  const parsed = JSON.parse((logs[1] ?? "").slice("[thriftto-e2e] ".length));
  assert.equal(parsed.count, 4);
  assert.equal(parsed.offers.length, 3);
  assert.equal(parsed.diagnostic.cards, 4);
  assert.deepEqual(parsed.offers[0], {
    name: "Amul Milk",
    pack: "500 ml",
    price: "30",
    mrp: "35",
    inStock: true,
  });
  assert.equal(parsed.offers[2].inStock, false);
  await fire(`${base}add&q=milk&pick=2`);
  const target = find("Cart").props.testAdd;
  assert.equal(target.key, lines[1]?.key);
  assert.equal(current.length, 2);
  act(() => target.reply("Quantity not confirmed.", "failed", "not_confirmed"));
  assert.match(logs[2] ?? "", /Quantity not confirmed\./);
  await fire("thriftto://dev/e2e?action=cart&provider=flipkart-minutes");
  assert.equal(find("page").props.page.mode, "checkout");
  assert.match(logs[3] ?? "", /\/viewcart/);
  assert.equal(logs.length, 4);
  assert.match(logs[2] ?? "", /"confirmedStoreCount":0/);
  await fire("thriftto://dev/e2e?action=reset");
  assert.equal(current.length, 0);
  assert.match(logs[4] ?? "", /"status":"reset"/);
  await fire(`${base}add&q=milk&pick=1`);
  assert.equal(find("Cart").props.testAdd.key, lines[0]?.key);
  act(() => find("Cart").props.testAdd.reply("1 added on Blinkit.", "added"));
  assert.match(logs[5] ?? "", /"confirmedStoreCount":1/);
  assert.equal(searches.length, 2);
  await fire("thriftto://dev/e2e?action=pin&pin=560001");
  assert.match(logs[6] ?? "", /"status":"blocked"/);
  await fire("thriftto://dev/e2e?action=reset");
  await fire("thriftto://dev/e2e?action=pin&pin=560001");
  assert.match(logs[8] ?? "", /"status":"confirmed"/);
  await fire("thriftto://dev/e2e?action=reset");
  await fire(`${base}search&q=milk`);
  assert.equal(searches[2]?.pin, "560001");
  assert.doesNotMatch(
    logs.join(""),
    /Private|Person|marketplace|HYPERLOCAL|https:|\d{6}/,
  );
  act(() => renderer.unmount());
  assert.equal(remove.mock.callCount(), 1);
});

test("only the development cart sheet can start the single selected add", async () => {
  for (const dev of [false, true]) {
    let current = lines;
    const reply = test.mock.fn();
    const { renderer, find } = renderScreen(
      "Cart",
      {
        cart: current,
        connected: stores,
        offers: [],
        testAdd: { provider: "blinkit", key: lines[1]?.key, reply },
        update: async (change: (previous: typeof lines) => typeof lines) => {
          current = change(current);
          return true;
        },
        open: () => assert.fail("An add should not open checkout"),
      },
      {},
      undefined,
      dev,
    );
    await act(async () => {});
    const { jobs, report } = find("sheet").props.background.props;
    assert.equal(jobs.length, dev ? 1 : 0);
    assert.equal(current[0]?.uncertain, undefined);
    if (dev) {
      assert.equal(current[1]?.uncertain, true);
      const [job] = jobs;
      assert.equal(job.url, lines[1]?.productUrl);
      await act(async () =>
        report(job.id, {
          type: "message",
          url: job.url,
          data: JSON.stringify({
            type: "thriftto-cart",
            status: "failed",
            reason: "not_confirmed",
            added: 0,
          }),
        }),
      );
      assert.equal(reply.mock.callCount(), 1);
      assert.equal(
        reply.mock.calls[0]?.arguments[0],
        "Quantity not confirmed.",
      );
    } else assert.equal(reply.mock.callCount(), 0);
    act(() => renderer.unmount());
  }
});

test("a JioMart location gate opens the page that asked, visibly and only on request", async () => {
  const productUrl =
    "https://www.jiomart.com/product/amul-gold-milk-mffn9u-123";
  let current = cart.addToCart([], {
    ...offer,
    provider: "jiomart",
    productId: "123",
    productUrl,
  });
  const open = test.mock.fn();
  const { renderer, find, press } = renderScreen("Cart", {
    cart: current,
    connected: ["jiomart"],
    offers: [],
    open,
    update: async (change: (previous: typeof current) => typeof current) => {
      current = change(current);
      return true;
    },
  });
  press("Checkout on JioMart");
  await act(async () => find("approval").props.onConfirm());
  const { jobs, report } = find("sheet").props.background.props;
  assert.equal(jobs.length, 1);
  assert.equal(new URL(jobs[0].url).origin, "https://www.jiomart.com");
  assert.equal(new URL(jobs[0].url).pathname, "/products");
  await act(async () =>
    report(jobs[0].id, {
      type: "message",
      // Without the search's offers the add runs in JioMart's search.
      url: jobs[0].url,
      data: JSON.stringify({
        type: "thriftto-cart",
        status: "attention",
        page: "location",
        added: 0,
      }),
    }),
  );
  assert.equal(open.mock.callCount(), 0);
  assert.ok(
    renderer.root.findByProps({
      children: "Set your delivery location on JioMart.",
    }),
  );
  press("Open JioMart to fix");
  assert.deepEqual(
    { ...open.mock.calls[0]?.arguments[0] },
    {
      provider: "jiomart",
      uri: jobs[0].url,
      mode: "fix",
    },
  );
  act(() => renderer.unmount());
});

test("a refusal during an Instamart add says to check the store cart, not to retry", async () => {
  const productUrl = "https://www.swiggy.com/instamart/item/SAMPLE1234";
  let current = cart.addToCart([], {
    ...offer,
    provider: "instamart",
    productId: "SAMPLE1234",
    productUrl,
  });
  const { renderer, find, press } = renderScreen("Cart", {
    cart: current,
    connected: ["instamart"],
    offers: [],
    open: () => assert.fail("A refusal must not open the store"),
    update: async (change: (previous: typeof current) => typeof current) => {
      current = change(current);
      return true;
    },
  });
  press("Checkout on Instamart");
  await act(async () => find("approval").props.onConfirm());
  const { jobs, report } = find("sheet").props.background.props;
  await act(async () =>
    report(jobs[0].id, {
      type: "message",
      url: productUrl,
      data: JSON.stringify({
        type: "thriftto-cart",
        status: "attention",
        page: "blocked",
        added: 0,
      }),
    }),
  );
  assert.ok(
    renderer.root.findByProps({
      children:
        "Instamart doesn’t open inside thriftto right now. Check your cart there before adding again.",
    }),
  );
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

test("a timeout, a load error or a sign-in reports the failure without disconnecting a verified store", () => {
  let search!: Parameters<typeof startSearch>[0];
  const record = test.mock.fn();
  const hold = test.mock.fn();
  const { renderer, find, press } = renderScreen(
    "App",
    {},
    {
      "./Stores": {
        useConnected: () => ({
          connected: ["blinkit"],
          states: {},
          record,
          hold,
        }),
        HiddenPages: "jobs",
        Results: "results",
      },
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  act(() => find("TextInput").props.onChangeText("milk"));
  press("Compare prices");
  const url = "https://blinkit.com/s/?q=milk";
  act(() => search.update("blinkit", { status: "timed_out", url }));
  assert.equal(find("results").props.results.blinkit.status, "timed_out");
  assert.equal(record.mock.callCount(), 0);
  press("Compare prices");
  act(() =>
    search.update("blinkit", { status: "attention", reason: "error", url }),
  );
  assert.equal(find("results").props.results.blinkit.reason, "error");
  assert.equal(record.mock.callCount(), 0);
  press("Compare prices");
  assert.equal(hold.mock.callCount(), 0);
  act(() =>
    search.update("blinkit", { status: "attention", reason: "login", url }),
  );
  // It may be asked for at one product only: the next search asks the store again.
  assert.equal(find("results").props.results.blinkit.reason, "login");
  assert.equal(record.mock.callCount(), 0);
  // The user's own yes to its place waits until its header is read again.
  assert.equal(hold.mock.calls[0]?.arguments[0], "blinkit");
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
  act(() => {
    find("TextInput").props.onChangeText("milk");
  });
  press("Compare prices");
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "approval").length,
    0,
  );
  assert.equal(search.query, "milk");
  act(() => {
    search.update("blinkit", { status: "found", items: [offer] });
  });
  assert.equal(find("list").props.count, 1);
  act(() => {
    find("TextInput").props.onChangeText("bread");
  });
  press("Compare prices");
  assert.equal(search.query, "bread");
  act(() => find("TextInput").props.onChangeText("bread"));
  assert.equal(find("list").props.count, 0);
  press("Compare prices");
  assert.equal(search.query, "bread");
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
          ...basket,
          startRecheck: ({ done }: { done: typeof refreshed }) => {
            refreshed = done;
            return { cancel() {}, end() {} };
          },
        },
      },
    );
    press("Refresh cart prices");
    act(() => {
      find("approval").props.onConfirm();
    });
    act(() => refreshed([{ ...offer, priceInr: "1", ...change }]));
    assert.equal(updated, false);
    act(() => renderer.unmount());
  }
});

test("stopping refresh keeps completed quotes, shows the remaining count and resumes unfinished searches", () => {
  const template = lines[0];
  assert.ok(template);
  const cart = Array.from({ length: 16 }, (_, i) => ({
    ...template,
    key: `blinkit:${i}`,
    productId: String(i),
    label: `Item ${i}`,
  }));
  let current: typeof lines = cart;
  let run!: Parameters<typeof import("../basket/index.ts").startRecheck>[0];
  const { renderer, find, press } = renderScreen(
    "Cart",
    {
      cart,
      offers: [],
      connected: ["blinkit"],
      update: (change: (items: typeof lines) => typeof lines) => {
        current = change(current);
      },
      setOffers: () => {},
    },
    {
      "./basket": {
        ...basket,
        startRecheck: (options: typeof run) => {
          run = options;
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  press("Refresh cart prices");
  act(() => find("approval").props.onConfirm());
  assert.equal(run.jobs?.length, 14);
  const first = run.jobs?.[0];
  assert.ok(first);
  act(() =>
    run.update(first, {
      status: "found",
      items: [{ ...offer, label: "Item 0", productId: "0", priceInr: "27" }],
    }),
  );
  press("Stop refreshing prices");
  assert.equal(current[0]?.priceInr, "27");
  assert.ok(renderer.root.findByProps({ children: "15 more not refreshed" }));
  press("Continue refreshing cart prices");
  act(() => find("approval").props.onConfirm());
  assert.equal(run.jobs?.length, 14);
  assert.notEqual(run.jobs?.[0]?.url, first.url);
  act(() => run.done([]));
  assert.ok(renderer.root.findByProps({ children: "1 more not refreshed" }));
  act(() => renderer.unmount());
});

test("a refresh keeps nothing of a store that showed another place, and goes on with the others", () => {
  const template = lines[0];
  assert.ok(template);
  const line = (provider: "blinkit" | "zepto", i: number) => ({
    ...template,
    provider,
    key: `${provider}:${i}`,
    productId: String(i),
    label: `Item ${i}`,
  });
  const cart = Array.from({ length: 16 }, (_, i) =>
    line(i ? "blinkit" : "zepto", i),
  );
  let current: typeof lines = cart;
  let run!: Parameters<typeof import("../basket/index.ts").startRecheck>[0];
  const { renderer, find, press } = renderScreen(
    "Cart",
    {
      cart,
      offers: [],
      connected: ["blinkit", "zepto"],
      update: (change: (items: typeof lines) => typeof lines) => {
        current = change(current);
      },
      setOffers: () => {},
    },
    {
      "./basket": {
        ...basket,
        startRecheck: (options: typeof run) => {
          run = options;
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  press("Refresh cart prices");
  act(() => find("approval").props.onConfirm());
  const marked = run.jobs?.find((job) => job.provider === "blinkit");
  assert.ok(marked);
  const fresh = (provider: "blinkit" | "zepto", i: number) => ({
    ...offer,
    provider,
    label: `Item ${i}`,
    productId: String(i),
    priceInr: "27",
  });
  act(() => {
    run.away?.(marked);
    run.done([fresh("zepto", 0), fresh("blinkit", 1)]);
  });
  assert.deepEqual(
    current.map((item) => item.priceInr),
    ["27", ...cart.slice(1).map((item) => item.priceInr)],
  );
  assert.notEqual(cart[1]?.priceInr, "27");
  press("Continue refreshing cart prices");
  act(() => find("approval").props.onConfirm());
  assert.ok(run.jobs?.length);
  assert.ok(run.jobs?.every((job) => job.provider === "zepto"));
  act(() => renderer.unmount());
});

test("the cart suggests one store by item prices, moves everything there and pins items", () => {
  const url: Record<string, (id: string) => string> = {
    blinkit: (id) => `https://blinkit.com/prn/item/prid/${id}`,
    zepto: (id) =>
      `https://www.zepto.com/pn/item/pvid/0a1b2c3d-1111-2222-3333-${id.padStart(12, "0")}`,
    "flipkart-minutes": (id) =>
      `https://www.flipkart.com/item/p/itm${id.padStart(13, "0")}?pid=ITM${id.padStart(13, "0")}&marketplace=HYPERLOCAL`,
  };
  const prices: [string, number, number, number][] = [
    ["Ghee", 196, 230, 230],
    ["Atta", 280, 210, 240],
    ["Oil", 130, 130, 99],
  ];
  const offers = prices.flatMap(([label, ...row], i) =>
    (["zepto", "blinkit", "flipkart-minutes"] as const).map(
      (provider, j): ReviewItem => {
        const productId = `${i + 1}${j + 1}`;
        return {
          ...offer,
          id: `${provider}:${productId}`,
          provider,
          productId,
          productUrl: url[provider]?.(productId) ?? "",
          label,
          variant: label,
          priceInr: String(row[j]),
          observedAt: new Date().toISOString(),
        };
      },
    ),
  );
  let current = offers
    .filter((o) => o.provider === "blinkit")
    .reduce<cart.CartItem[]>((list, o) => cart.addToCart(list, o), []);
  assert.equal(current.length, 3);
  const open = () =>
    renderScreen(
      "Cart",
      {
        cart: current,
        connected: ["blinkit", "zepto", "flipkart-minutes"],
        offers,
        update: async (
          change: (previous: typeof current) => typeof current,
        ) => {
          current = change(current);
          return true;
        },
      },
      { "./products": { price: (p: number) => `₹${p / 100}` } },
    );
  const { renderer, press } = open();
  const texts = () =>
    renderer.root
      .findAll((node) => String(node.type) === "Text")
      .map((node) => [node.props.children].flat().join(""));
  for (const text of [
    "Lowest item prices for everything from one store, 3 stores checked. Delivery and fees not included.",
    "Not compared: BigBasket, Amazon Now, JioMart.",
    "All from Flipkart Minutes: ₹569 for the items.",
    "Your cart now: ₹570 for the items.",
    "See changes (3)",
    "Apply changes",
    "Prices seen just now",
  ])
    assert.ok(texts().includes(text), text);
  assert.ok(
    !texts().some((text) => /less than|[Ss]ave|[Cc]heap|for free/.test(text)),
    "no word of a gain",
  );
  assert.ok(!texts().includes("Ghee 500 ml ×1: Blinkit → Flipkart Minutes"));
  press("See changes, 3");
  for (const text of [
    "Ghee 500 ml ×1: Blinkit → Flipkart Minutes",
    "Atta 500 ml ×1: Blinkit → Flipkart Minutes",
    "Oil 500 ml ×1: Blinkit → Flipkart Minutes",
  ])
    assert.ok(texts().includes(text), text);
  assert.ok(
    renderer.root.findByProps({
      accessibilityLabel: "Refresh cart prices",
    }),
  );
  assert.ok(
    renderer.root
      .find((node) =>
        /^Apply suggestion/.test(node.props.accessibilityLabel ?? ""),
      )
      .props.accessibilityLabel.includes(
        "All from Flipkart Minutes: ₹569 for the items. Your cart now: ₹570 for the items. Lowest item prices for everything from one store, 3 stores checked. Delivery and fees not included.",
      ),
  );
  act(() =>
    renderer.root
      .find(
        (node) =>
          String(node.type) === "button" &&
          /^Apply suggestion/.test(node.props.accessibilityLabel ?? ""),
      )
      .props.onPress(),
  );
  assert.deepEqual(
    Object.fromEntries(current.map((item) => [item.label, item.provider])),
    {
      Ghee: "flipkart-minutes",
      Atta: "flipkart-minutes",
      Oil: "flipkart-minutes",
    },
  );
  assert.ok(current.every((item) => !item.pinned));
  act(() => renderer.unmount());
  const { "flipkart-minutes": minutes } = basket.FEE_CONFIG.stores;
  Object.assign(minutes, {
    bill: { itemsPaise: null, minimum: { state: "unclear", paise: 99900 } },
  });
  current = current.map((item) => ({ ...item, pinned: true }));
  const warned = open();
  delete (minutes as basket.StoreFees).bill;
  assert.equal(
    warned.renderer.root.findAll(
      (node) =>
        String(node.type) === "Text" &&
        node.props.children ===
          "Flipkart Minutes mentions a minimum order of ₹999. It may refuse a smaller one.",
    ).length,
    2,
    "in the plan and at the store",
  );
  act(() => warned.renderer.unmount());
  current = current.map(({ pinned: _, ...item }) => item);
  const after = open();
  const header = after.renderer.root
    .findAll((node) => node.props.accessibilityRole === "header")
    .map((node) => [node.props.children].flat().join(""));
  assert.ok(
    header.includes(
      "Lowest item prices for everything from one store, 3 stores checked. Delivery and fees not included.",
    ),
  );
  assert.ok(
    !after.renderer.root.findAll((node) =>
      /^Apply suggestion/.test(node.props.accessibilityLabel ?? ""),
    ).length,
  );
  after.press("Oil, 500 ml, auto-adjust. Pin to Flipkart Minutes");
  assert.equal(current.find((item) => item.label === "Oil")?.pinned, true);
  act(() => after.renderer.unmount());
});

test("a priced result clears the placeholder while another store is loading, failed or timed out", () => {
  for (const peer of [
    "loading",
    { status: "attention", reason: "error", url: "https://www.zepto.com/" },
    { status: "timed_out", url: "https://www.zepto.com/" },
  ]) {
    const { renderer } = renderScreen(
      "Stores",
      {
        connected: ["blinkit", "zepto"],
        states: { blinkit: "connected", zepto: "connected" },
        results: { blinkit: { status: "found", items: [offer] }, zepto: peer },
        hasProducts: true,
        reduced: true,
      },
      {},
      "Results",
    );
    const strip = renderer.root.findByProps({ horizontal: true });
    assert.ok(strip.findByProps({ accessibilityLabel: "Blinkit: 1 found" }));
    assert.equal(
      strip.findAll((node) => String(node.type) === "store").length,
      6,
    );
    assert.doesNotMatch(
      JSON.stringify(renderer.toJSON()),
      /Searching your stores|No matches yet/,
    );
    act(() => renderer.unmount());
  }
});

const allStores = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "amazon-now",
  "flipkart-minutes",
  "jiomart",
] as const;
const settled = Object.fromEntries(
  allStores.map((provider) => [provider, { status: "no_results" }]),
);
const connectedAll = {
  connected: [...allStores],
  states: Object.fromEntries(
    allStores.map((provider) => [provider, "connected"]),
  ),
};

test("a store on another place, or not confirmed, never counts as no matches", () => {
  const render = (more: object) => {
    const { renderer } = renderScreen(
      "Stores",
      {
        connected: ["blinkit"],
        states: { blinkit: "connected" },
        results: { blinkit: { status: "no_results" } },
        hasProducts: false,
        reduced: true,
        ...more,
      },
      {},
      "Results",
    );
    const text = JSON.stringify(renderer.toJSON());
    act(() => renderer.unmount());
    return text;
  };
  assert.match(render({}), /No matches yet/);
  const away = render({ elsewhere: ["blinkit"] });
  assert.doesNotMatch(away, /No matches/);
  assert.match(away, /Not compared: Blinkit\./);
  assert.doesNotMatch(render({ unshown: ["blinkit"] }), /No matches yet/);
});

test("a store that needs the user is named while prices show, and its action stays reachable", () => {
  const fix = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      ...connectedAll,
      states: { ...connectedAll.states, zepto: "retry" },
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
        zepto: { status: "timed_out", url: "https://www.zepto.com/" },
      },
      fix,
      hasProducts: true,
      reduced: true,
    },
    { realButton: true },
    "Results",
  );
  const heading = renderer.root.findByProps({ accessibilityRole: "header" });
  assert.equal(String(heading.props.children), "Your stores");
  const strip = renderer.root.findByProps({ horizontal: true });
  const order = renderer.root.findAll(
    (node) =>
      node.props.accessibilityRole === "header" ||
      node.props.horizontal === true ||
      node.props.accessibilityLabel === "Zepto needs attention",
  );
  // Never hand whole React elements to assert: printing a failure walks the entire tree.
  assert.ok(order[0] === heading, "heading comes first");
  assert.ok(order[1] === strip, "strip comes second");
  const line = renderer.root.find(
    (node) =>
      String(node.type) === "Pressable" &&
      node.props.accessibilityLabel === "Zepto needs attention",
  );
  assert.equal(line.props.accessibilityRole, "button");
  assert.equal(
    renderer.root.findAllByProps({ accessibilityRole: "header" }).length,
    1,
  );
  assert.equal(
    renderer.root.findAll((node) => node.props.style?.opacity === 0).length,
    0,
  );
  assert.match(JSON.stringify(renderer.toJSON()), /Zepto: Didn’t load in time/);
  press("Zepto needs attention");
  press("Retry Zepto");
  assert.deepEqual(
    fix.mock.calls.map((call) => [...call.arguments]),
    [
      ["zepto", "https://www.zepto.com/", "fix"],
      ["zepto", "https://www.zepto.com/", "fix"],
    ],
  );
  act(() => renderer.unmount());
});

test("beside prices, a line names each connected store that answered without one, and why", () => {
  const line = (more: object) => {
    const { renderer } = renderScreen(
      "Stores",
      {
        ...connectedAll,
        connected: ["blinkit", "zepto", "bigbasket", "jiomart"],
        results: {
          blinkit: { status: "found", items: [offer] },
          zepto: { status: "no_results" },
          bigbasket: { status: "no_results", says: "hoursOnly:3-5" },
          jiomart: { status: "no_results", says: "laterOnly" },
        },
        hasProducts: true,
        reduced: true,
        ...more,
      },
      {},
      "Results",
    );
    // The strip of chips runs off the screen, so what it says doesn't count here.
    const strip = renderer.root.findAllByProps({ horizontal: true })[0];
    const texts = renderer.root
      .findAll(
        (node) =>
          String(node.type) === "Text" &&
          !strip?.findAll((inner) => inner === node).length,
      )
      .map((node) => [node.props.children].flat().join(""));
    act(() => renderer.unmount());
    return texts.filter((text) => /Zepto|BigBasket|JioMart/.test(text));
  };
  assert.deepEqual(line({}), [
    "Zepto: No matches. BigBasket delivers in 3 to 5 hours here. JioMart: Only later delivery for this search.",
  ]);
  // A store at another place says nothing of the user's.
  assert.deepEqual(line({ elsewhere: ["zepto", "bigbasket", "jiomart"] }), []);
  assert.deepEqual(line({ results: { zepto: "loading" } }), []);
  const url = "https://www.bigbasket.com/ps/?q=milk";
  const setUps = {
    bigbasket: { status: "attention", reason: "quickService", url },
  };
  const blinkit = { status: "found", items: [offer] };
  assert.deepEqual(line({ results: { blinkit }, setUps }), [
    "Couldn’t confirm quick delivery at BigBasket when you set it up. Search again to check.",
  ]);
  // A set-up only asked for milk: what it heard is no answer to this search, and its hours are milk's.
  const said = (says?: string) => ({ status: "no_results", says });
  const heard = (more: object) => line({ results: { blinkit }, setUps: more });
  assert.deepEqual(heard({ jiomart: said("laterOnly") }), [
    "JioMart had only later delivery when you set it up. Search again to check.",
  ]);
  assert.deepEqual(heard({ bigbasket: said("hoursOnly:3-5") }), [
    "BigBasket had only later delivery when you set it up. Search again to check.",
  ]);
  assert.deepEqual(
    heard({ bigbasket: said("hoursOnly:3-5"), jiomart: said("laterOnly") }),
    [
      "BigBasket had only later delivery when you set it up. Search again to check. JioMart had only later delivery when you set it up. Search again to check.",
    ],
  );
  for (const nothing of [
    said(),
    said("notHere"),
    { status: "timed_out", url },
    { status: "attention", reason: "unreadable", url },
  ])
    assert.deepEqual(heard({ zepto: nothing, jiomart: nothing }), []);
  // Its own answer to this search beats what the set-up heard, and a store that left says nothing.
  assert.deepEqual(
    line({ results: { blinkit, bigbasket: "loading" }, setUps }),
    [],
  );
  assert.deepEqual(
    line({ results: { blinkit }, setUps, connected: ["blinkit"] }),
    [],
  );
  // Nor does one whose place isn't confirmed.
  assert.deepEqual(
    line({ results: { blinkit }, setUps, unshown: ["bigbasket"] }).filter(
      (text) => /delivery/.test(text),
    ),
    [],
  );
});

test("two store names always share the attention line", () => {
  const pair = renderScreen(
    "Stores",
    {
      ...connectedAll,
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
        zepto: { status: "timed_out", url: "https://www.zepto.com/" },
        instamart: {
          status: "timed_out",
          url: "https://www.swiggy.com/instamart",
        },
      },
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.ok(
    pair.renderer.root.findByProps({
      accessibilityLabel: "Zepto and Instamart need attention",
    }),
  );
  act(() => pair.renderer.unmount());
  const wide = renderScreen(
    "Stores",
    {
      ...connectedAll,
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
        "amazon-now": {
          status: "timed_out",
          url: "https://www.amazon.in/tez/browse/home",
        },
        "flipkart-minutes": {
          status: "timed_out",
          url: "https://www.flipkart.com/",
        },
      },
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.ok(
    wide.renderer.root.findByProps({
      accessibilityLabel: "Amazon Now and Flipkart Minutes need attention",
    }),
  );
  act(() => wide.renderer.unmount());
});

test("priced results keep store notices without a Minutes sign-in offer", () => {
  const fix = test.mock.fn();
  const { renderer } = renderScreen(
    "Stores",
    {
      connected: ["blinkit"],
      states: { blinkit: "connected", "flipkart-minutes": "address" },
      results: {
        blinkit: { status: "found", items: [offer] },
        "flipkart-minutes": {
          status: "attention",
          reason: "location",
          url: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
        },
      },
      fix,
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  const strip = renderer.root.findByProps({ horizontal: true });
  assert.equal(
    strip.findAllByProps({
      accessibilityLabel: "Sign in to Flipkart for Minutes prices",
    }).length,
    0,
  );
  assert.match(
    JSON.stringify(renderer.toJSON()),
    /Flipkart Minutes: Set your delivery address on Flipkart Minutes/,
  );
  assert.equal(
    renderer.root.findAllByProps({
      accessibilityLabel: "Sign in to Flipkart for Minutes prices",
    }).length,
    0,
  );
  act(() => renderer.unmount());
});

test("after a restart, a signed-in user with no place set yet is not told to sign in to Minutes", () => {
  const { restoreConnections } = require("../search.ts");
  // What an older build saved: it took an unset place for a missing sign-in.
  const states = restoreConnections(
    JSON.stringify({ blinkit: "connected", "flipkart-minutes": "login" }),
    null,
    null,
  );
  assert.equal(states["flipkart-minutes"], "address");
  const props = {
    states,
    connected: ["blinkit"],
    results: {
      blinkit: { status: "found", items: [offer] },
      "flipkart-minutes": {
        status: "attention",
        reason: "location",
        url: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
      },
    },
    hasProducts: true,
    reduced: true,
  };
  for (const screen of ["Results", "ConnectStores"]) {
    const view = renderScreen("Stores", props, {}, screen);
    assert.doesNotMatch(
      JSON.stringify(view.renderer.toJSON()),
      /Sign in to/,
      screen,
    );
    act(() => view.renderer.unmount());
  }
});

test("once Minutes asks for a sign-in, the chip says so in few words and reads out whole", () => {
  const url = "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  const results = {
    "flipkart-minutes": { status: "attention", reason: "login", url },
  };
  for (const connected of [[], ["flipkart-minutes"]]) {
    const fix = test.mock.fn();
    const { renderer } = renderScreen(
      "Stores",
      {
        connected,
        states: { "flipkart-minutes": "login" },
        results,
        fix,
        hasProducts: true,
        reduced: true,
      },
      {},
      "Results",
    );
    const chip = renderer.root.findByProps({
      accessibilityLabel: "Sign in to Flipkart for Minutes prices",
    });
    assert.match(JSON.stringify(renderer.toJSON()), /"Sign in to Flipkart"/);
    const style = Object.assign({}, ...chip.props.style.filter(Boolean));
    assert.equal(style.borderRadius, 12);
    assert.ok(style.minHeight >= 44);
    assert.equal(style.height, undefined);
    act(() => chip.props.onPress());
    assert.equal(fix.mock.calls[0]?.arguments[0], "flipkart-minutes");
    act(() => renderer.unmount());
  }
});

test("each store chip shows its name with what it found", () => {
  const { renderer } = renderScreen(
    "Stores",
    {
      connected: ["zepto", "amazon-now"],
      states: { zepto: "connected", "amazon-now": "connected" },
      results: {
        zepto: { status: "no_results" },
        "amazon-now": { status: "found", items: [offer] },
      },
      pending: ["jiomart"],
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  const text = JSON.stringify(renderer.toJSON());
  assert.match(text, /"Zepto · No matches"/);
  assert.match(text, /"Amazon Now · 1 found"/);
  act(() => renderer.unmount());
});

test("Amazon Now's page offers no sign-in that would press nothing", () => {
  const { setupPage } = require("../search.ts");
  for (const [provider, offers] of [
    ["amazon-now", 0],
    ["blinkit", 1],
  ] as const) {
    const page = setupPage(provider, "address");
    const scripts: string[] = [];
    const { renderer, find } = renderScreen(
      "Stores",
      { page, unverified() {}, pin: offer.pin, locality: "Sample Area" },
      { "./capture.bundle": require("../capture.bundle.ts") },
      "StorePage",
      false,
      { injectJavaScript: (script: string) => scripts.push(script) },
    );
    act(() => find("web").props.onLoad({ nativeEvent: { url: page.uri } }));
    const buttons = renderer.root.findAllByProps({
      accessibilityLabel: `Sign in on ${STORES[provider].name} for saved addresses and faster checkout`,
    });
    assert.equal(buttons.length, offers, provider);
    if (offers) {
      act(() => buttons[0]?.props.onPress());
      const { openSignIn } = require("../bridge.ts");
      const { coverScript } = require("../capture.bundle.ts");
      assert.equal(scripts.at(-1), openSignIn(provider, coverScript));
      assert.match(
        JSON.stringify(renderer.toJSON()),
        /If nothing opens, tap its account icon/,
      );
    }
    act(() => renderer.unmount());
  }
});

test("the bar asks for no sign-in once the store's page shows an account", () => {
  const { setupPage } = require("../search.ts");
  for (const provider of ["zepto", "jiomart"] as const) {
    const page = setupPage(provider, "address");
    const label = `Sign in on ${STORES[provider].name} for saved addresses and faster checkout`;
    const { renderer, find } = renderScreen(
      "Stores",
      { page, unverified() {}, pin: offer.pin, locality: "Sample Area" },
      { "./capture.bundle": require("../capture.bundle.ts") },
      "StorePage",
      false,
      { injectJavaScript() {} },
    );
    act(() => find("web").props.onLoad({ nativeEvent: { url: page.uri } }));
    for (const [state, offers] of [
      ["session:guest", 1],
      // Signed in, a store's home page has an account control and no "Log out".
      ["session:unclear", 0],
      ["session:guest", 1],
      ["session:signed-in", 0],
    ] as const) {
      act(() =>
        find("web").props.onMessage({
          nativeEvent: {
            url: page.uri,
            data: `thriftto-location:job:${state}`,
          },
        }),
      );
      assert.equal(
        renderer.root.findAllByProps({ accessibilityLabel: label }).length,
        offers,
        `${provider} ${state}`,
      );
    }
    act(() => renderer.unmount());
    // Already known from the store's account page.
    const known = renderScreen(
      "Stores",
      { page, session: "signed-in" },
      {},
      "StorePage",
    );
    assert.equal(
      known.renderer.root.findAllByProps({ accessibilityLabel: label }).length,
      0,
      provider,
    );
    act(() => known.renderer.unmount());
  }
  // A guest's phone header may show only an account icon: elsewhere that proves nothing.
  const page = setupPage("blinkit", "address");
  const { renderer, find } = renderScreen(
    "Stores",
    { page, pin: offer.pin, locality: "Sample Area" },
    { "./capture.bundle": require("../capture.bundle.ts") },
    "StorePage",
    false,
    { injectJavaScript() {} },
  );
  act(() => find("web").props.onLoad({ nativeEvent: { url: page.uri } }));
  act(() =>
    find("web").props.onMessage({
      nativeEvent: {
        url: page.uri,
        data: "thriftto-location:job:session:unclear",
      },
    }),
  );
  assert.equal(
    renderer.root.findAllByProps({
      accessibilityLabel:
        "Sign in on Blinkit for saved addresses and faster checkout",
    }).length,
    1,
  );
  act(() => renderer.unmount());
});

test("Done at Zepto that reads no area says so", () => {
  const said =
    "Couldn’t confirm Sample Area on Zepto. Choose it, close any window, tap Done.";
  const shows = (zepto: ReturnType<typeof zeptoPage>) =>
    JSON.stringify(zepto.renderer.toJSON()).includes(said);
  const zepto = zeptoPage();
  zepto.load();
  zepto.answer("manual");
  assert.ok(!shows(zepto));
  zepto.press("Done with Zepto");
  zepto.answer("manual");
  assert.ok(shows(zepto));
  // A guest can still sign in for a saved address.
  assert.ok(
    zepto.renderer.root.findByProps({
      accessibilityLabel:
        "Sign in on Zepto for saved addresses and faster checkout",
    }),
  );
  assert.equal(zepto.done.mock.callCount(), 0);
  act(() => zepto.renderer.unmount());
  // The page gives no answer at all.
  test.mock.timers.enable({ apis: ["setTimeout"] });
  const silent = zeptoPage();
  silent.load();
  silent.answer("manual");
  silent.press("Done with Zepto");
  act(() => test.mock.timers.tick(60_000));
  assert.match(
    JSON.stringify(silent.renderer.toJSON()),
    /We can’t read Zepto’s area, so its prices don’t count\. Choose your area here and tap Done, or close this page and go on without Zepto\./,
  );
  act(() => silent.renderer.unmount());
  test.mock.timers.reset();
});

test("chips wrap until the first price arrives, then the store row scrolls sideways", () => {
  const waiting = renderScreen(
    "Stores",
    {
      connected: ["blinkit"],
      states: { blinkit: "connected" },
      results: { blinkit: "loading" },
      hasProducts: false,
      reduced: true,
    },
    {},
    "Results",
  );
  const wrapped = waiting.renderer.root.find(
    (node) => String(node.type) === "scroll",
  );
  assert.equal(wrapped.props.horizontal, false);
  assert.ok(
    [wrapped.props.contentContainerStyle]
      .flat()
      .some((style) => style && style.flexWrap === "wrap"),
  );
  act(() => waiting.renderer.unmount());
  const priced = renderScreen(
    "Stores",
    {
      ...connectedAll,
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
      },
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.equal(
    priced.renderer.root.findByProps({ horizontal: true }).props.horizontal,
    true,
  );
  act(() => priced.renderer.unmount());
});

test("priced results with every store settled show no attention line", () => {
  const { renderer } = renderScreen(
    "Stores",
    {
      ...connectedAll,
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
      },
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /need attention/);
  assert.equal(
    String(
      renderer.root.findByProps({ accessibilityRole: "header" }).props.children,
    ),
    "Your stores",
  );
  act(() => renderer.unmount());
});

test("a searching store keeps the attention line's height after prices show and once it settles", () => {
  const { renderer } = renderScreen(
    "Stores",
    {
      ...connectedAll,
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
        zepto: "loading",
      },
      hasProducts: true,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.equal(
    String(
      renderer.root.findByProps({ accessibilityRole: "header" }).props.children,
    ),
    "Your stores",
  );
  assert.equal(
    renderer.root.findAllByProps({
      accessibilityLabel: "Your stores",
    }).length,
    0,
  );
  const slots = () =>
    renderer.root.findAll(
      (node) =>
        String(node.type) === "View" &&
        node.props.style?.minHeight === 44 &&
        node.props.style.flexDirection === "row" &&
        node.children.length === 0,
    ).length;
  assert.equal(slots(), 1);
  const { type, props } = renderer.root;
  act(() =>
    renderer.update(
      createElement(type, {
        ...props,
        results: { ...props.results, zepto: { status: "no_results" } },
      }),
    ),
  );
  assert.equal(slots(), 1);
  act(() => renderer.unmount());
});

test("an Instamart refusal is named on the attention line while prices show", () => {
  const { renderer, press } = renderScreen(
    "Stores",
    {
      ...connectedAll,
      results: {
        ...settled,
        blinkit: { status: "found", items: [offer] },
        instamart: {
          status: "attention",
          reason: "blocked",
          url: "https://www.swiggy.com/instamart",
        },
      },
      fix: test.mock.fn(),
      hasProducts: true,
      reduced: true,
    },
    { realButton: true },
    "Results",
  );
  assert.equal(
    String(
      renderer.root.findByProps({ accessibilityRole: "header" }).props.children,
    ),
    "Your stores",
  );
  assert.ok(
    renderer.root.findByProps({
      accessibilityLabel: "Instamart needs attention",
    }),
  );
  const line = renderer.root.find(
    (node) =>
      String(node.type) === "Pressable" &&
      node.props.accessibilityLabel === "Instamart needs attention",
  );
  assert.equal(line.props.accessibilityRole, "button");
  assert.match(
    JSON.stringify(renderer.toJSON()),
    /Instamart doesn’t open inside thriftto right now/,
  );
  assert.ok(
    renderer.root.findByProps({
      accessibilityLabel: "Open Instamart outside thriftto",
    }),
  );
  press("Instamart needs attention");
  act(() => renderer.unmount());
});

test("a cart says which prices and totals an unconfirmed store has no part in", () => {
  const notes = (
    unconfirmed: string[],
    waking: string[] = [],
    held: readonly cart.CartItem[] = lines,
  ) => {
    const { renderer } = renderScreen("Cart", {
      cart: held,
      offers: [],
      connected: stores,
      unconfirmed,
      waking,
    });
    const found = renderer.root
      .findAll((node) => String(node.type) === "Text")
      .map((node) => [node.props.children].flat().join(""))
      .filter((text) => text.includes("Location not confirmed"));
    act(() => renderer.unmount());
    return new Set(found);
  };
  assert.ok(notes(["blinkit"]).has("Location not confirmed on Blinkit."));
  assert.equal(notes(["blinkit"]).size, 3);
  assert.equal(notes(["zepto"]).size, 0);
  assert.equal(notes([]).size, 0);
  // Not read yet since the app was opened.
  assert.equal(notes(["blinkit"], ["blinkit"]).size, 0);
  // Said at each price, outdated or not.
  const old = lines.map((line) => ({
    ...line,
    observedAt: "2020-01-01T00:00:00.000Z",
  }));
  assert.ok(
    [...notes(["blinkit"], [], old)].every((text) =>
      /^((500 ml|1 l) · ₹?\d+ · Location not confirmed|Location not confirmed on Blinkit\.)$/.test(
        text,
      ),
    ),
  );
  assert.equal(notes(["blinkit"], [], old).size, 3);
});

test("with no confirmed store the results say so once, and each store offers a check", () => {
  const fix = test.mock.fn();
  const ask = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      states: {},
      results: {},
      connected: ["blinkit", "zepto"],
      unshown: ["blinkit", "zepto"],
      reduced: true,
      hasProducts: true,
      fix,
      ask,
    },
    {},
    "Results",
  );
  assert.equal(
    renderer.root.findAll(
      (node) =>
        String(node.type) === "Text" &&
        /^Location not confirmed/.test(String(node.props.children)),
    ).length,
    1,
  );
  press(
    "Blinkit: Check your area. Location not confirmed. Check Blinkit’s place",
  );
  assert.deepEqual([...(ask.mock.calls[0]?.arguments ?? [])], ["blinkit"]);
  assert.equal(fix.mock.callCount(), 0);
  act(() => renderer.unmount());
});

test("a store that showed another place is changed on its own page from the results, also while it is searched", () => {
  const fix = test.mock.fn();
  const ask = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      states: {},
      results: { zepto: "loading" },
      connected: ["blinkit", "zepto"],
      unshown: ["zepto"],
      elsewhere: ["zepto"],
      reduced: true,
      fix,
      ask,
    },
    {},
    "Results",
  );
  press("Zepto: Searching…. Location not confirmed. Check in Zepto");
  assert.equal(fix.mock.calls[0]?.arguments[0], "zepto");
  assert.equal(fix.mock.calls[0]?.arguments[2], "address");
  assert.equal(ask.mock.callCount(), 0);
  act(() => renderer.unmount());
});

test("the store list opened for one store reads its place only where its own Check could, and once", () => {
  const refused = {
    status: "attention",
    reason: "blocked",
    url: "https://www.zepto.com/",
  };
  for (const [says, more, looks] of [
    ["not read yet", {}, 1],
    ["read, but not clear", { places: { zepto: null } }, 0],
    ["refused", { results: { zepto: refused } }, 0],
    ["being set up", { pending: ["zepto"] }, 0],
    ["read again anyway", { waking: ["zepto"] }, 0],
    ["another store", { ask: undefined }, 0],
  ] as const) {
    const look = test.mock.fn();
    const props = {
      ask: "zepto",
      look,
      states: {},
      results: {},
      sessions: {},
      connected: ["blinkit", "zepto"],
      unshown: ["zepto"],
      area: { pin: "560001", locality: "Test City" },
      reduced: true,
      ...more,
    };
    const { renderer } = renderScreen(
      "Stores",
      props,
      { "./ConfirmArea": loadScreen("ConfirmArea", {}) },
      "ConnectStores",
    );
    assert.equal(look.mock.callCount(), looks, says);
    act(() => renderer.unmount());
  }
});

/** One object, as the app keeps it: a new one with each render would never end. */
const named = { pin: lines[0]?.pin, locality: "Sample Area" };
test("prices read before a store's area was confirmed are dropped once it is checked", () => {
  let search!: Parameters<typeof startSearch>[0];
  const connect = test.mock.fn();
  const { renderer, find, press } = renderScreen(
    "App",
    {},
    {
      // Blinkit's place is only asked about once the user has named their own.
      "./Cart.tsx": {
        useCart: () => ({
          cart: lines,
          ready: true,
          savedArea: named,
          update() {},
        }),
        CartSheet: "Cart",
      },
      "./Stores": {
        useConnected: () => ({
          connected: stores,
          states: {},
          record() {},
          unshown: ["blinkit"],
          connect,
        }),
        HiddenPages: "jobs",
        Results: "results",
        StorePage: "page",
      },
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: typeof search) => {
          search = options;
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  act(() => find("TextInput").props.onChangeText("milk"));
  press("Compare prices");
  act(() => search.update("blinkit", { status: "found", items: [offer] }));
  assert.equal(find("list").props.count, 1);
  act(() =>
    find("results").props.fix("blinkit", "https://blinkit.com/", "address"),
  );
  act(() => find("page").props.done());
  assert.deepEqual(
    [...(connect.mock.calls[0]?.arguments ?? [])],
    ["blinkit", false],
  );
  assert.equal(find("list").props.count, 0);
  act(() => renderer.unmount());
});

/** App with stores that connect and disconnect like the real ones, and its searches. */
function storeApp(online: readonly string[], unconfirmed: string[]) {
  const { useState } = require("react") as typeof import("react");
  const searches: Parameters<typeof startSearch>[0][] = [];
  const screen = renderScreen(
    "App",
    {},
    {
      // Blinkit's place is only asked about once the user has named their own.
      "./Cart.tsx": {
        useCart: () => ({
          cart: lines,
          ready: true,
          savedArea: named,
          update() {},
        }),
        CartSheet: "Cart",
      },
      "./Stores": {
        useConnected: () => {
          const [unshown, setUnshown] = useState(unconfirmed);
          const [states, setStates] = useState<Record<string, string>>(
            Object.fromEntries(online.map((p) => [p, "connected"])),
          );
          const record = (provider: string, state: string) =>
            setStates((old) => ({ ...old, [provider]: state }));
          return {
            connected: stores.filter((p) => states[p] === "connected"),
            states,
            record,
            unshown,
            connect: (provider: string, still: boolean) => {
              setUnshown(still ? [provider] : []);
              record(provider, "connected");
            },
          };
        },
        ConnectStores: "chooser",
        HiddenPages: "jobs",
        Results: "results",
        StorePage: "page",
      },
      "./useAssistant": {
        useAssistant: () => undefined,
        useProducts: (items: ReviewItem[]) => ({
          products: items.length
            ? [
                {
                  key: "milk",
                  packs: require("../search.ts").groupByPack(items, []),
                },
              ]
            : [],
        }),
      },
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: Parameters<typeof startSearch>[0]) => {
          searches.push(options);
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  const { find, press } = screen;
  const prices: Record<string, string> = { blinkit: "28", zepto: "30" };
  return {
    ...screen,
    searches,
    asked: () => [...(searches.at(-1)?.connected ?? [])],
    type: (text: string) =>
      act(() => find("TextInput").props.onChangeText(text)),
    search() {
      this.type("milk");
      press("Compare prices");
    },
    /** Every store in the last search answers. */
    answer() {
      const search = searches.at(-1);
      act(() => {
        for (const provider of search?.connected ?? [])
          search?.update(provider, {
            status: "found",
            items: [
              {
                ...offer,
                id: provider,
                provider,
                priceInr: prices[provider] ?? "",
              },
            ],
          });
      });
    },
    /** The store called lowest, and the stores named as not compared. */
    low() {
      const { product, unconfirmed, missing } =
        find("list").props.tile(0).props;
      return [
        lowest(product.packs[0], new Date(), unconfirmed)?.item.provider,
        // The stores this app never connects are always missing.
        ...missing.filter((p: string) => online.includes(p)),
      ];
    },
    check: () =>
      act(() =>
        find("results").props.fix("blinkit", "https://blinkit.com/", "address"),
      ),
    fail: () =>
      act(() =>
        find("page").props.unverified("login", {
          status: "attention",
          reason: "login",
          url: "https://blinkit.com/",
        }),
      ),
    done: (missing: boolean) => act(() => find("page").props.done(missing)),
  };
}

test("checking a store searches again with that store, so the lowest price is right either way", () => {
  for (const online of [["blinkit", "zepto"], ["blinkit"]])
    for (const failed of [false, true])
      for (const missing of [false, true]) {
        const app = storeApp(online, ["blinkit"]);
        const others = online.filter((p) => p !== "blinkit");
        app.search();
        app.answer();
        assert.deepEqual(app.low(), [others[0]]);
        app.check();
        if (failed) app.fail();
        app.done(missing);
        assert.equal(app.searches.length, 2);
        // The other store's answer stays, so it isn't loaded again.
        assert.deepEqual(app.asked(), ["blinkit"]);
        app.answer();
        assert.deepEqual(app.low(), [missing ? others[0] : "blinkit"]);
        act(() => app.renderer.unmount());
      }
});

test("a confirmed store that didn't answer is searched again once it is checked", () => {
  const app = storeApp(["blinkit", "zepto"], []);
  app.search();
  act(() =>
    app.searches[0]?.update("blinkit", {
      status: "timed_out",
      url: "https://blinkit.com/",
    }),
  );
  app.check();
  app.done(false);
  assert.equal(app.searches.length, 2);
  // Zepto is still loading, and goes on.
  assert.deepEqual(app.asked(), ["blinkit"]);
  act(() => app.renderer.unmount());
});

test("the lowest price names a store that is still loading or whose check failed", () => {
  const app = storeApp(["blinkit", "zepto"], []);
  app.search();
  act(() =>
    app.searches[0]?.update("zepto", {
      status: "found",
      items: [{ ...offer, provider: "zepto", priceInr: "30" }],
    }),
  );
  assert.deepEqual(app.low(), ["zepto", "blinkit"]);
  app.check();
  app.fail();
  act(() => app.find("page").props.close());
  assert.deepEqual(app.low(), ["zepto", "blinkit"]);
  // The next search doesn't ask it, and still says so.
  app.press("Compare prices");
  assert.deepEqual(app.asked(), ["zepto"]);
  app.answer();
  assert.deepEqual(app.low(), ["zepto", "blinkit"]);
  act(() => app.renderer.unmount());
});

test("results hidden by typing don't come back without a store checked meanwhile", () => {
  const app = storeApp(["blinkit", "zepto"], ["blinkit"]);
  app.search();
  app.answer();
  app.type("milky");
  app.press("Connect your stores. 1 of 6 connected");
  act(() =>
    app.find("chooser").props.open({
      provider: "blinkit",
      uri: "https://blinkit.com/",
      mode: "address",
    }),
  );
  app.done(false);
  app.type("milk");
  assert.equal(app.searches.length, 1);
  assert.equal(app.find("list").props.count, 0);
  act(() => app.renderer.unmount());
});

test("every store in the app without an answer is missing from a comparison", () => {
  const { missingStores } =
    require("../search.ts") as typeof import("../search.ts");
  const url = "https://blinkit.com/";
  const found: import("../search.ts").StoreResult = {
    status: "found",
    items: [offer],
  };
  const others = [
    "bigbasket",
    "amazon-now",
    "flipkart-minutes",
    "jiomart",
  ] as const;
  const missing = (
    results: Parameters<typeof missingStores>[0],
    connected: Parameters<typeof missingStores>[1],
  ) => [...missingStores({ zepto: found, ...results }, connected)];
  // Answered, with or without a match; a store never set up or switched off didn't.
  const none = { blinkit: { status: "no_results" } } as const;
  assert.deepEqual(missing(none, ["blinkit", "zepto"]), [...others]);
  // A failed check can leave "no products" behind.
  assert.deepEqual(missing(none, ["zepto"]), ["blinkit", ...others]);
  for (const result of [
    "loading",
    { status: "timed_out", url },
    { status: "attention", reason: "location", url },
    undefined,
  ] as const)
    assert.deepEqual(
      missing(result ? { blinkit: result } : {}, ["blinkit", "zepto"]),
      ["blinkit", ...others],
    );
});

test("places saved under the name-only rule are unconfirmed once, and nothing else is lost", async () => {
  const connected = {
    zepto: "connected",
    "flipkart-minutes": "connected",
    blinkit: "connected",
    jiomart: "login",
    scope: "home",
  };
  let stored: string | undefined;
  let broken = false;
  const writes: string[] = [];
  async function start() {
    const screen = renderScreen(
      "Stores",
      { area: { scope: "home", locality: "Test City" } },
      {
        "@react-native-async-storage/async-storage": {
          multiGet: async (keys: string[]) => {
            if (broken) throw new Error("unreadable");
            return keys.map((key, i) => [key, i ? null : (stored ?? null)]);
          },
          setItem: async (_: string, value: string) => {
            stored = value;
            writes.push(value);
          },
        },
      },
      "useConnected",
    );
    await act(async () => {});
    return {
      state: () => screen.find("store-state").props,
      stop: () => act(() => screen.renderer.unmount()),
    };
  }
  stored = JSON.stringify({ ...connected, unshown: ["blinkit"] });
  const old = stored;
  broken = true;
  (await start()).stop();
  assert.deepEqual(writes, []);
  assert.equal(stored, old);
  broken = false;
  const doubted = ["blinkit", "zepto", "flipkart-minutes"];
  for (const _ of ["first start", "second start"]) {
    const app = await start();
    assert.deepEqual(doubtful(app.state()), doubted);
    const { scope, ...states } = connected;
    assert.deepEqual({ ...app.state().states }, states);
    app.stop();
  }
  // Confirmed after the change, it stays confirmed.
  const app = await start();
  act(() => app.state().connect("zepto"));
  app.stop();
  const next = await start();
  assert.deepEqual(doubtful(next.state()), ["blinkit", "flipkart-minutes"]);
  next.stop();
});

test("a store that stays unconfirmed keeps its place in the list", async () => {
  const { renderer, find } = renderScreen(
    "Stores",
    {},
    {
      "@react-native-async-storage/async-storage": {
        multiGet: async () => [],
        setItem: async () => {},
      },
    },
    "useConnected",
  );
  await act(async () => {});
  const connect = (provider: string, missing: boolean) =>
    act(() => find("store-state").props.connect(provider, missing));
  const unshown = () => [...find("store-state").props.unshown];
  connect("blinkit", true);
  connect("zepto", true);
  connect("blinkit", true);
  assert.deepEqual(unshown(), ["blinkit", "zepto"]);
  connect("blinkit", false);
  assert.deepEqual(unshown(), ["zepto"]);
  connect("blinkit", true);
  // Switched off on purpose reads like never set up, not like a failed check.
  act(() => find("store-state").props.disconnect("blinkit"));
  assert.deepEqual(Object.keys(find("store-state").props.states), ["zepto"]);
  assert.deepEqual(unshown(), ["zepto"]);
  // A new area keeps the store known; forgetting the location doesn't.
  const states = () => Object.entries(find("store-state").props.states);
  act(() => find("store-state").props.record("amazon-now", "login"));
  act(() => find("store-state").props.reset());
  assert.deepEqual(states(), [
    ["zepto", "address"],
    ["amazon-now", "address"],
  ]);
  act(() => find("store-state").props.reset(true));
  assert.deepEqual(states(), []);
  act(() => renderer.unmount());
});

type Screen = ReturnType<typeof renderScreen>;

/** App with a live cart that records each write. */
function liveApp(
  start: typeof lines,
  unshown: string[] = [],
  overrides: Record<string, unknown> = {},
) {
  let current = start;
  const writes: { cart?: typeof lines; area?: object }[] = [];
  const { useState } = require("react") as typeof import("react");
  const app = renderScreen(
    "App",
    {},
    {
      "./Cart.tsx": {
        CartSheet: "Cart",
        useCart: () => {
          const [value, set] = useState(start);
          const [savedArea, saveArea] = useState<object>({
            pin: "110001",
            locality: "Old Area",
          });
          return {
            cart: value,
            ready: true,
            savedArea,
            savePin: async (area: object) => {
              writes.push({ area });
              saveArea(area);
              return true;
            },
            update: async (change: (items: typeof lines) => typeof lines) => {
              current = change(current);
              writes.push({ cart: current });
              set(current);
              return true;
            },
          };
        },
      },
      "./SwitchPin": { SwitchPin: "switch-pin" },
      "./Stores": {
        useConnected: () => ({
          connected: stores,
          states: {},
          unshown,
          record() {},
          reset() {},
          connect() {},
        }),
        HiddenPages: "jobs",
        ConnectStores: "chooser",
        Results: "results",
        StorePage: "page",
      },
      ...overrides,
    },
  );
  return { app, writes, cart: () => current };
}

/** The real switch dialog, open for another PIN. */
function switchPin(start: typeof lines, before?: (app: Screen) => void) {
  const { app, writes, cart } = liveApp(start);
  before?.(app);
  app.press("Delivery PIN 110001. Change PIN");
  act(() =>
    app
      .find("map-picker")
      .props.select({ pin: "400001", locality: "New Area" }),
  );
  const dialog = renderScreen(
    "SwitchPin",
    app.find("switch-pin").props,
    {},
    "SwitchPin",
  );
  return { app, dialog, writes, cart };
}

/** What a store page still set to the old area answers. */
const oldAnswer = JSON.stringify({
  type: "thriftto-capture",
  page: "ok",
  candidates: lines.map((line) => ({
    productUrl: line.productUrl,
    productId: line.productId,
    storeId: "branch-a",
    label: line.label,
    variant: line.variant,
    pack: line.pack,
    priceInr: "29",
    available: true,
  })),
});

test("a PIN switch keeps a full cart but no price from the old area, not even a late one", () => {
  let late!: () => void;
  const { app, dialog, cart } = switchPin(
    [...lines].map((line, i) => ({ ...line, quantity: i + 2 })),
    (app) => {
      act(() => app.find("TextInput").props.onChangeText("milk"));
      app.press("Compare prices");
      const { jobs, report } = app.find("jobs").props;
      late = () =>
        report(jobs[0].id, {
          type: "message",
          url: jobs[0].url,
          data: oldAnswer,
        });
    },
  );
  // Nothing may be asked before the stores are set to the new area.
  assert.ok(!dialog.find("sheet").props.background);
  dialog.press("Switch to 400001");
  act(late);
  assert.equal(app.find("list").props.count, 0);
  assert.deepEqual(
    cart().map(({ pin, quantity, observedAt }) => [pin, quantity, observedAt]),
    [
      ["400001", 2, undefined],
      ["400001", 3, undefined],
    ],
  );
  const setup = app.renderer.root.findAll(
    (node) => String(node.type) === "page",
  );
  assert.equal(setup[0]?.props.pin, "400001");
  assert.equal(setup[0]?.props.locality, "New Area");
  act(() => {
    dialog.renderer.unmount();
    app.renderer.unmount();
  });
});

test("keeping the current PIN changes nothing", () => {
  const { app, dialog, writes, cart } = switchPin(lines);
  dialog.press("Keep 110001");
  assert.equal(cart(), lines);
  assert.deepEqual(writes, []);
  app.renderer.root.findByProps({
    accessibilityLabel: "Delivery PIN 110001. Change PIN",
  });
  act(() => {
    dialog.renderer.unmount();
    app.renderer.unmount();
  });
});

test("closing the app during a PIN switch leaves the old cart or the new one, never a mix", () => {
  const { app, dialog, writes } = switchPin(lines);
  dialog.press("Switch to 400001");
  assert.equal(writes.length, 2);
  for (let done = 0; done <= writes.length; done++) {
    const disk = Object.assign({ cart: lines }, ...writes.slice(0, done));
    const restored = cart.parseCart(JSON.stringify(disk.cart));
    assert.equal(restored.length, 2);
    // The cart's PIN decides after a restart.
    const pin = cart.restoredPin(restored, disk.area?.pin ?? "110001");
    assert.equal(pin, done ? "400001" : "110001");
    for (const line of restored)
      assert.equal(shopping.currentPrice(line, pin, new Date()), !done);
  }
  act(() => {
    dialog.renderer.unmount();
    app.renderer.unmount();
  });
});

test("the refresh after a PIN switch takes the new branch's price and names what it couldn't find", () => {
  let current = cart.unconfirmPrices(lines, { pin: "400001" });
  let refreshed!: (items: ReviewItem[]) => void;
  const { renderer, find, press } = renderScreen(
    "Cart",
    {
      cart: current,
      offers: [],
      connected: ["blinkit"],
      update: (change: (items: typeof lines) => typeof lines) => {
        current = change(current);
      },
      setOffers: () => {},
    },
    {
      "./basket": {
        ...basket,
        startRecheck: ({ done }: { done: typeof refreshed }) => {
          refreshed = done;
          return { cancel() {}, end() {} };
        },
      },
    },
  );
  const checkout = () =>
    renderer.root.findByProps({ accessibilityLabel: "Checkout on Blinkit" });
  assert.equal(checkout().props.disabled, true);
  assert.ok(
    renderer.root.findByProps({ children: "Some prices need refreshing" }),
  );
  assert.ok(renderer.root.findByProps({ children: "Refresh stale prices" }));
  press("Refresh cart prices");
  act(() => find("approval").props.onConfirm());
  const now = new Date().toISOString();
  act(() =>
    refreshed([
      {
        ...offer,
        pin: "400001",
        storeId: "branch-z",
        priceInr: "33",
        observedAt: now,
      },
    ]),
  );
  assert.deepEqual(
    [current[0]?.priceInr, current[0]?.storeId, current[0]?.observedAt],
    ["33", "branch-z", now],
  );
  assert.equal(current[1]?.observedAt, undefined);
  assert.ok(
    renderer.root.findByProps({
      children: "Couldn’t confirm at 400001: Milk on Blinkit.",
    }),
  );
  act(() => renderer.unmount());
});

test("an add to the Instamart cart clears an old refusal only with a real answer", async () => {
  const url = "https://www.swiggy.com/instamart/item/SAMPLE1234";
  const line = {
    ...offer,
    provider: "instamart" as const,
    productId: "SAMPLE1234",
    productUrl: url,
  };
  const refusal = {
    status: "attention",
    reason: "blocked",
    url: "https://www.swiggy.com/instamart",
  };
  const reply = (message: object) => ({
    type: "message",
    url,
    data: JSON.stringify({ type: "thriftto-cart", added: 0, ...message }),
  });
  for (const [event, left] of [
    [reply({ status: "added", added: 1, priceInr: "30" }), undefined],
    [reply({ status: "price_changed", priceInr: "31" }), undefined],
    [
      reply({ status: "failed", reason: "not_confirmed", observed: 2 }),
      undefined,
    ],
    [reply({ status: "attention", page: "location" }), "location"],
    [reply({ status: "failed", reason: "price_unreadable" }), "blocked"],
    [{ type: "error", url }, "blocked"],
  ] as const) {
    let current = cart.addToCart([], line);
    const app = renderScreen(
      "App",
      {},
      {
        "./Cart.tsx": {
          useCart: () => ({ cart: current, ready: true }),
          CartSheet: "Cart",
        },
        "./Stores": {
          useConnected: () => ({
            connected: ["instamart"],
            states: {},
            connect() {},
            record() {},
          }),
          HiddenPages: "jobs",
          Results: "results",
          StorePage: "page",
          ConnectStores: "chooser",
        },
      },
    );
    const refused = () => app.find("chooser").props.results.instamart?.reason;
    app.press("Connect your stores. 1 of 6 connected");
    act(() =>
      app.find("chooser").props.open({
        provider: "instamart",
        uri: refusal.url,
        mode: "address",
      }),
    );
    act(() => app.find("page").props.unverified("address", refusal));
    act(() => app.find("page").props.close());
    assert.equal(refused(), "blocked");
    app.press("View cart, 1 items");
    const sheet = renderScreen("Cart", {
      cart: current,
      connected: ["instamart"],
      offers: [],
      answered: app.find("Cart").props.answered,
      asked: app.find("Cart").props.asked,
      update: async (change: (items: typeof current) => typeof current) => {
        current = change(current);
        return true;
      },
    });
    sheet.press("Checkout on Instamart");
    await act(async () => sheet.find("approval").props.onConfirm());
    const { jobs, report } = sheet.find("sheet").props.background.props;
    await act(async () => report(jobs[0].id, event));
    act(() => app.find("Cart").props.close());
    assert.equal(refused(), left);
    act(() => {
      sheet.renderer.unmount();
      app.renderer.unmount();
    });
  }
});

const zeptoLine = {
  ...offer,
  provider: "zepto" as const,
  label: "Bread",
  productId: "2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
  productUrl:
    "https://www.zepto.com/pn/bread/pvid/2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
};

test("a cart line's old price stops counting once its store's area is confirmed", () => {
  const start = cart.addToCart(lines, zeptoLine);
  const alert = test.mock.fn();
  let search!: Parameters<typeof startSearch>[0];
  const { app, cart: saved } = liveApp(start, ["blinkit"], {
    alert,
    "./search": {
      ...require("../search.ts"),
      startSearch: (options: typeof search) => {
        search = options;
        return { cancel() {}, end() {} };
      },
    },
  });
  act(() => app.find("TextInput").props.onChangeText("milk"));
  app.press("Compare prices");
  act(() => search.update("blinkit", { status: "found", items: [offer] }));
  act(() => app.find("list").props.tile(0).props.open());

  act(() =>
    app.find("results").props.fix("blinkit", "https://blinkit.com/", "address"),
  );
  act(() => app.find("page").props.done());
  assert.deepEqual(
    saved().map((line) => [line.provider, !!line.observedAt]),
    [
      ["blinkit", false],
      ["blinkit", false],
      ["zepto", true],
    ],
  );
  assert.ok(saved()[2] === start[2]);
  // The sheet opened before that still holds the old price.
  act(() => app.find("add-sheet").props.add(offer, 1, false));
  assert.equal(alert.mock.callCount(), 1);
  assert.equal(saved()[0]?.observedAt, undefined);

  const sheet = renderScreen("Cart", {
    cart: saved(),
    offers: [],
    connected: stores,
  });
  assert.ok(
    sheet.renderer.root.findByProps({ children: "Refresh stale prices" }),
  );
  assert.ok(
    sheet.renderer.root.findByProps({
      children: "Some prices need refreshing",
    }),
  );
  act(() => {
    sheet.renderer.unmount();
    app.renderer.unmount();
  });
});

test("a confirmed store keeps its lines when checked again; another locality at the same PIN does not", () => {
  const { app, cart: saved } = liveApp(lines);
  app.press("Delivery PIN 110001. Change PIN");
  const choose = (locality: string) =>
    act(() => app.find("map-picker").props.select({ pin: "110001", locality }));
  choose("Old Area");
  assert.ok(saved() === lines);
  app.press("Delivery PIN 110001. Change PIN");
  choose("Another Area");
  assert.ok(saved().every((line) => line.pin === "110001" && !line.observedAt));
  act(() => app.renderer.unmount());

  const again = liveApp(lines);
  const page = { provider: "blinkit", uri: "https://blinkit.com/" };
  again.app.press("Connect your stores. 2 of 6 connected");
  act(() => again.app.find("chooser").props.open({ ...page, mode: "address" }));
  act(() => again.app.find("page").props.done());
  assert.ok(again.cart() === lines);
  act(() => again.app.renderer.unmount());
});

test("a line added while its store is being checked needs a refresh once the store is confirmed", () => {
  const { app, cart: saved } = liveApp(
    cart.addToCart([], zeptoLine),
    ["blinkit"],
    { "./list": require("../list.ts") },
  );
  app.press("Connect your stores. 1 of 6 connected");
  act(() => app.find("chooser").props.syncAll());
  // The check holds on to what the app knew when it started.
  const { done } = app.renderer.root.find(
    (node) =>
      String(node.type) === "page" && node.props.page.provider === "blinkit",
  ).props;
  const intent = { query: "milk", qty: 1 };
  act(() => {
    app
      .find("assistant")
      .props.add([
        { id: "1", source: "milk", intent, items: [offer], chosen: offer },
      ]);
  });
  const current = () =>
    saved().map((line) => [
      line.provider,
      shopping.currentPrice(line, "110001", new Date()),
    ]);
  assert.deepEqual(current(), [
    ["zepto", true],
    ["blinkit", true],
  ]);
  act(() => done());
  assert.deepEqual(current(), [
    ["zepto", true],
    ["blinkit", false],
  ]);
  act(() => app.renderer.unmount());
});

test("a line that needs a refresh names its store when that store isn't connected", () => {
  const old = cart.unconfirmPrices(cart.addToCart(lines, zeptoLine), {});
  const buttons = (items: typeof lines, connected: string[]) => {
    const open = test.mock.fn();
    const { renderer } = renderScreen("Cart", {
      cart: items,
      offers: [],
      connected,
      open,
    });
    const found = renderer.root.findAll(
      (node) =>
        String(node.type) === "button" &&
        /^Connect /.test(node.props.accessibilityLabel),
    );
    for (const node of found) act(() => node.props.onPress());
    const labels = found.map((node) => node.props.accessibilityLabel);
    act(() => renderer.unmount());
    return [labels, open.mock.calls.map((call) => call.arguments[0].provider)];
  };
  const blinkit = "Connect Blinkit to refresh its prices.";
  const zepto = "Connect Zepto to refresh its prices.";
  assert.deepEqual(buttons(old, ["blinkit"]), [[zepto], ["zepto"]]);
  assert.deepEqual(buttons(old, []), [
    [blinkit, zepto],
    ["blinkit", "zepto"],
  ]);
  assert.deepEqual(buttons(old, stores), [[], []]);
  assert.deepEqual(buttons(lines, []), [[], []]);
});

test("a refresh that was running when a store's area was confirmed saves nothing", () => {
  let run!: Parameters<typeof import("../basket/index.ts").startRecheck>[0];
  const cancel = test.mock.fn();
  const saved = test.mock.fn();
  const { renderer, find, press } = renderScreen(
    "Cart",
    {
      cart: lines,
      offers: [],
      connected: stores,
      unconfirmed: ["zepto"],
      update: saved,
      setOffers: saved,
    },
    {
      "./basket": {
        ...basket,
        startRecheck: (options: typeof run) => {
          run = options;
          return { cancel, end() {} };
        },
      },
    },
  );
  press("Refresh cart prices");
  act(() => find("approval").props.onConfirm());
  const first = run.jobs?.[0];
  assert.ok(first);
  act(() => run.update(first, { status: "found", items: [offer] }));
  const { type, props } = renderer.root;
  act(() =>
    renderer.update(createElement(type, { ...props, unconfirmed: [] })),
  );
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(saved.mock.callCount(), 0);
  const reason = { children: "A store was just set up. Refresh again." };
  assert.ok(renderer.root.findByProps(reason));
  // The same when the store stays unconfirmed: only its cart line changes.
  press("Refresh cart prices");
  assert.equal(renderer.root.findAllByProps(reason).length, 0);
  act(() => find("approval").props.onConfirm());
  const stripped = cart.unconfirmPrices(lines, { provider: "blinkit" });
  act(() =>
    renderer.update(
      createElement(type, { ...props, unconfirmed: [], cart: stripped }),
    ),
  );
  assert.equal(cancel.mock.callCount(), 2);
  assert.ok(renderer.root.findByProps(reason));
  act(() => renderer.unmount());
});

test("an add still counts when its store's area is confirmed meanwhile", async () => {
  let current = lines;
  const { renderer, find, press } = renderScreen("Cart", {
    cart: current,
    connected: stores,
    offers: [],
    update: async (change: (previous: typeof lines) => typeof lines) => {
      current = change(current);
      return true;
    },
  });
  press("Checkout on Blinkit");
  await act(async () => find("approval").props.onConfirm());
  const { jobs, report } = find("sheet").props.background.props;
  current = cart.unconfirmPrices(current, { provider: "blinkit" });
  await act(async () =>
    report(jobs[0].id, {
      type: "message",
      url: jobs[0].url,
      readback: true,
      data: JSON.stringify({
        type: "thriftto-cart",
        status: "added",
        added: 1,
        priceInr: "30",
      }),
    }),
  );
  assert.deepEqual(
    [current[0]?.added, current[0]?.uncertain, current[0]?.observedAt],
    [1, undefined, undefined],
  );
  act(() => renderer.unmount());
});

test("a cart line stays free after a page too slow to tap, and locked when a tap was possible", async () => {
  for (const [reason, free, text] of [
    ["too_slow", true, "Not added: Blinkit was too slow. Try again."],
    [
      "price_unreadable",
      true,
      "Not added: couldn’t read the price in time. Try again.",
    ],
    [
      "not_quick",
      true,
      "Not added: Blinkit doesn’t show quick delivery for this item now.",
    ],
    [
      "two_alike",
      true,
      "Not added by thriftto: Blinkit shows more than one of these at ₹30, and thriftto can’t tell them apart. Add yours on Blinkit.",
    ],
    [
      "pick_size",
      true,
      "Not added by thriftto: Blinkit asks you to choose the size. Add 500 ml on its page.",
    ],
    ["timed_out", false, "Quantity not confirmed."],
    ["not_confirmed", false, "Quantity not confirmed."],
    ["quantity_limit", false, "Blinkit: quantity limit reached."],
    ["not_deliverable", false, "Blinkit: not deliverable to this location."],
  ] as const) {
    let current = lines;
    let options!: Parameters<typeof cart.startCheckout>[0];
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
      },
      {
        "./products": { price: (p: number) => `₹${p / 100}` },
        "./cart": {
          ...cart,
          startCheckout: (next: typeof options) => {
            options = next;
            const [item] = next.cart;
            assert.ok(item);
            next.mount([
              { ...item, kind: "cart", id: item.key, url: item.productUrl },
            ]);
            return { cancel() {}, end() {} };
          },
        },
      },
    );
    press("Checkout on Blinkit");
    await act(async () => find("approval").props.onConfirm());
    assert.equal(current[0]?.uncertain, true);
    const [item] = options.cart;
    assert.ok(item);
    act(() =>
      options.done([{ item, result: { status: "failed", added: 0, reason } }]),
    );
    assert.equal(current[0]?.uncertain, free ? undefined : true);
    assert.equal(current[0]?.added, 0);
    renderer.root.findByProps({ children: text });
    act(() => renderer.unmount());
  }
});

/** The whole app with Milk 500 ml and Milk 1 l at Blinkit: the cart closes when a store's page opens, and what it learned must outlast that. */
function cartApp() {
  let current: typeof lines = [];
  let change!: (next: (previous: typeof lines) => typeof lines) => void;
  const tried: string[] = [];
  const savedArea = { pin: "110001", locality: "Sample Area" };
  let options!: Parameters<typeof cart.startCheckout>[0];
  let answers: { text: string; onPress?: () => void }[] = [];
  const { CartSheet, askLocked } = loadScreen("Cart", {
    alert: (_: string, __: string, buttons: typeof answers) => {
      answers = buttons;
    },
    "./cart": {
      ...cart,
      startCheckout: (next: typeof options) => {
        options = next;
        const [item] = next.cart;
        assert.ok(item);
        tried.push(item.key);
        next.mount([
          { ...item, kind: "cart", id: item.key, url: item.productUrl },
        ]);
        return { cancel() {}, end() {} };
      },
    },
  }) as unknown as typeof import("../Cart.tsx");
  const app = renderScreen(
    "App",
    {},
    {
      "./Cart.tsx": {
        askLocked,
        useCart: () => {
          const [state, setState] = useState(lines);
          current = state;
          change = setState;
          return {
            cart: state,
            ready: true,
            savedArea,
            update: async (edit: (previous: typeof lines) => typeof lines) => {
              // At once, as the real cart does: a checkout asks right after whether its line was there.
              current = edit(current);
              setState(current);
              return true;
            },
          };
        },
        CartSheet,
      },
      "./Stores": {
        useConnected: () => ({
          connected: stores,
          states: {},
          record() {},
          connect() {},
        }),
        HiddenPages: "jobs",
        StorePage: "page",
        Results: "results",
      },
    },
  );
  const openCart = () =>
    act(() =>
      app.renderer.root
        .find(
          (node) =>
            String(node.type) === "button" &&
            /^View cart/.test(node.props.accessibilityLabel ?? ""),
        )
        .props.onPress(),
    );
  const checkout = async (result: object) => {
    app.press("Checkout on Blinkit");
    await act(async () => app.find("approval").props.onConfirm());
    const [item] = options.cart;
    assert.ok(item);
    await act(async () =>
      options.done([{ item, result: result as cart.AddResult }]),
    );
  };
  const marks = (pack = "500 ml") =>
    app.renderer.root.findAllByProps({
      accessibilityLabel: `Mark Milk, ${pack}, as added on Blinkit`,
    }).length;
  /** What the screen says of a line that only the user can settle. */
  const told = () =>
    app.renderer.root
      .findAll((node) => String(node.type) === "Text")
      .map((node) => String(node.props.children))
      .filter((words) => /choose the size|can’t tell them apart/.test(words));
  /** Goes to the store's cart, says there what became of the order, and comes back to our cart. */
  const visit = async (path: string[], by = "Continue to Blinkit") => {
    await act(async () => app.press(by));
    act(() => app.find("page").props.reconcile());
    let last: (typeof answers)[number] | undefined;
    for (const answer of path) {
      last = answers.find(({ text }) => text === answer);
      assert.ok(last, answer);
      act(() => last?.onPress?.());
    }
    if (last?.onPress) return;
    act(() => app.find("page").props.done());
    openCart();
  };
  return {
    app,
    visit,
    openCart,
    checkout,
    marks,
    told,
    tried,
    current: () => current,
    change: (next: Parameters<typeof change>[0]) => act(() => change(next)),
  };
}

test("a line that only the user can choose lets the next one go first, and can be marked as added by hand", async () => {
  const [milk, bread] = lines;
  assert.ok(milk && bread);
  for (const reason of ["pick_size", "two_alike"] as const) {
    const { app, openCart, checkout, marks, told, tried, current } = cartApp();
    openCart();
    assert.equal(marks(), 0);
    await checkout({ status: "failed", added: 0, reason });
    assert.equal(marks(), 1);
    app.press("Add Milk on Blinkit");
    const { provider, uri, mode } = app.find("page").props.page;
    assert.deepEqual(
      [provider, uri, mode],
      ["blinkit", milk.productUrl, "buy"],
    );
    act(() => app.find("page").props.done());
    openCart();
    assert.equal(marks(), 1);
    // The next checkout reaches the bread, and still says what the milk needs.
    await checkout({ status: "added", added: 1, readback: true });
    assert.deepEqual(tried, [milk.key, bread.key]);
    assert.equal(told().length, 1);
    assert.equal(current()[1]?.added, 1);
    // Alone, it is looked at again.
    app.press("Edit cart");
    await checkout({ status: "failed", added: 0, reason: "too_slow" });
    assert.deepEqual(tried, [milk.key, bread.key, milk.key]);
    app.press("Mark Milk, 500 ml, as added on Blinkit");
    assert.deepEqual(
      current().map(({ added, quantity, uncertain }) => [
        added,
        quantity,
        uncertain,
      ]),
      [
        [1, 1, undefined],
        [1, 1, undefined],
      ],
    );
    assert.equal(marks(), 0);
    act(() => app.renderer.unmount());
  }
});

test("what was learned of a line is forgotten with its price, its quantity, its place or the line itself", async () => {
  const [milk, big] = lines;
  assert.ok(milk && big);
  const alike = { status: "failed", added: 0, reason: "two_alike" };
  const edits: [string, (cart: ReturnType<typeof cartApp>) => void][] = [
    [
      "price",
      ({ change }) => change((now) => cart.updatePrice(now, milk.key, "35")),
    ],
    ["quantity", ({ app }) => app.press("Add one Milk, 500 ml, Blinkit")],
    [
      "place within the same PIN",
      ({ change }) =>
        change((now) => now.map((line) => ({ ...line, storeId: "branch-b" }))),
    ],
    [
      "deleted and added again, exactly as it was",
      ({ app, change, current }) => {
        app.press("Remove one Milk, 500 ml, Blinkit");
        assert.deepEqual(
          current().map(({ key }) => key),
          [big.key],
        );
        change(() => lines);
      },
    ],
  ];
  for (const [name, edit] of edits) {
    const shown = cartApp();
    shown.openCart();
    await shown.checkout(alike);
    shown.app.press("Edit cart");
    assert.equal(shown.told().length, 1, name);
    edit(shown);
    assert.deepEqual(shown.told(), [], name);
    assert.equal(shown.marks(), 0, name);
    await shown.checkout(alike);
    assert.deepEqual(shown.tried, [milk.key, milk.key], name);
    act(() => shown.app.renderer.unmount());
  }
});

test("a line that may have been ordered is never called not added, nor offered to be added again", async () => {
  const size = { status: "failed", added: 0, reason: "pick_size" };
  const offered = ({ app }: ReturnType<typeof cartApp>) =>
    app.renderer.root.findAllByProps({
      accessibilityLabel: "Add Milk on Blinkit",
    }).length;
  // The user adds it on the store's page, maybe pays there, and isn't sure.
  const paid = cartApp();
  paid.openCart();
  await paid.checkout(size);
  assert.deepEqual([paid.told().length, offered(paid)], [1, 1]);
  await paid.visit(["Keep locked"]);
  assert.equal(paid.current()[0]?.opened, 1);
  assert.deepEqual([paid.told(), offered(paid)], [[], 0]);
  act(() => paid.app.renderer.unmount());
  // The next look ends after a press that nobody saw the end of. Then the user finds it isn't in the store's cart.
  const stopped = cartApp();
  stopped.openCart();
  await stopped.checkout(size);
  stopped.change((now) => now.slice(0, 1));
  stopped.app.press("Checkout on Blinkit");
  await act(async () => stopped.app.find("approval").props.onConfirm());
  stopped.app.press("Stop adding items");
  assert.equal(stopped.current()[0]?.uncertain, true);
  // What the look before it said is over: the row says itself that the quantity isn't known.
  assert.deepEqual(stopped.told(), []);
  stopped.app.renderer.root.findByProps({
    children: "Quantity not confirmed.",
  });
  await stopped.visit(["Not ordered", "Not in cart"], "Check cart on Blinkit");
  assert.equal(stopped.current()[0]?.uncertain, undefined);
  assert.deepEqual([stopped.told(), offered(stopped)], [[], 0]);
  act(() => stopped.app.renderer.unmount());
});

test("of two lines that only the user can choose, the one looked at longest ago goes first", async () => {
  const [milk, big] = lines;
  assert.ok(milk && big);
  const { app, openCart, checkout, marks, tried, change } = cartApp();
  const alike = { status: "failed", added: 0, reason: "two_alike" };
  openCart();
  // A look that ends too early is one as well.
  const slow = { status: "failed", added: 0, reason: "too_slow" };
  for (const result of [alike, alike, alike, slow, slow]) {
    await checkout(result);
    app.press("Edit cart");
  }
  const { key: a } = milk;
  const { key: b } = big;
  assert.deepEqual(tried, [a, b, a, b, a]);
  assert.deepEqual([marks(), marks("1 l")], [1, 1]);
  // A new price is only named yet, so this one was looked at last. Once it is taken, what was learned is gone.
  await checkout({
    status: "price_changed",
    added: 0,
    priceInr: "35",
    untapped: true,
  });
  app.press("Edit cart");
  assert.deepEqual([marks(), marks("1 l")], [1, 1]);
  await checkout(alike);
  app.press("Edit cart");
  assert.deepEqual(tried.slice(5), [b, a]);
  change((now) => cart.updatePrice(now, b, "35"));
  assert.deepEqual([marks(), marks("1 l")], [1, 0]);
  await checkout(alike);
  assert.deepEqual(tried.slice(7), [b]);
  act(() => app.renderer.unmount());
});

test("a later check that asks for no sign-in ends Sign in required, and nothing else", () => {
  const { renderer, find } = renderScreen(
    "Stores",
    {},
    {
      "@react-native-async-storage/async-storage": {
        multiGet: async () => [],
        setItem: async () => {},
      },
    },
    "useConnected",
  );
  const observe = (provider: string, session: string | undefined) =>
    act(() => find("store-state").props.observe(provider, session));
  observe("zepto", "price-gate");
  observe("blinkit", "guest");
  observe("jiomart", "signed-in");
  // A check that failed for another reason reads no sign-in word.
  for (const provider of ["zepto", "blinkit", "jiomart"])
    observe(provider, undefined);
  // An account button that proves nothing asks for no sign-in either.
  observe("instamart", "price-gate");
  observe("instamart", "unclear");
  // Only looking at a page again says nothing about a price check.
  observe("bigbasket", "price-gate");
  observe("bigbasket", "recheck");
  assert.deepEqual(
    { ...find("store-state").props.sessions },
    { blinkit: "guest", jiomart: "signed-in", bigbasket: "price-gate" },
  );
  act(() => renderer.unmount());
});

test("a guest at Amazon who opens its page and gives up stays one, until the page reads otherwise", () => {
  const { renderer, find } = renderScreen(
    "Stores",
    { area: { scope: "a", pin: "400001" } },
    {
      "@react-native-async-storage/async-storage": {
        multiGet: async () => [],
        setItem: async () => {},
      },
    },
    "useConnected",
  );
  const store = () => find("store-state").props;
  const observe = (...what: unknown[]) =>
    act(() => store().observe("amazon-now", ...what));
  assert.equal(store().amazonGuest, false);
  // Read and unclear, as Amazon's bare name with an arrow is, or signed in.
  for (const [ends, read] of [
    ["signed-in", undefined],
    ["unclear", undefined],
    ["recheck", true],
  ] as const) {
    observe("guest");
    assert.equal(store().amazonGuest, true);
    // Its page opens, a sign-in page comes, a price check asks for a sign-in or reads nothing.
    for (const nothing of ["recheck", "price-gate", undefined]) {
      observe(nothing);
      assert.equal(store().amazonGuest, true, String(nothing));
    }
    act(() => store().observe("blinkit", "signed-in"));
    assert.equal(store().amazonGuest, true, "another store");
    observe(ends, read);
    assert.equal(store().amazonGuest, false, ends);
  }
  observe("guest");
  act(() => store().reset(true));
  assert.equal(store().amazonGuest, false);
  act(() => renderer.unmount());
});

test("Amazon's own page tells an account it can't tell from a page it only opens", () => {
  const observe = test.mock.fn();
  const page = { provider: "amazon-now", uri: amazonIn, mode: "session" };
  const now = nowSetup({ page, background: false, observe }, undefined, {
    "./session": require("../session.ts"),
  });
  now.event("onLoadStart", amazonIn);
  now.load(amazonIn);
  const said = () => observe.mock.calls.map((call) => [...call.arguments]);
  assert.ok(said().length);
  assert.ok(said().every(([, what, read]) => what === "recheck" && !read));
  now.say("session:unclear");
  assert.deepEqual(said().at(-1), ["amazon-now", "recheck", true]);
  act(() => now.renderer.unmount());
});

test("the technical search line is never shown or spoken, even in development with debug on", () => {
  const line =
    "www.zepto.com/search · timeout · 20001 ms · 0 cards · no response";
  const results = {
    zepto: {
      status: "timed_out",
      url: "https://www.zepto.com/",
      diagnostic: line,
    },
  };
  const on = { connected: ["zepto"], states: { zepto: "connected" } };
  for (const [component, props] of [
    ["ConnectStores", { ...on, debug: true }],
    ["ConnectStores", { connected: [], states: { zepto: "retry" } }],
    ["Results", { ...on, hasProducts: false }],
  ] as const) {
    const { renderer } = renderScreen(
      "Stores",
      { ...props, results, reduced: true },
      {},
      component,
      true,
    );
    const shown = JSON.stringify(renderer.toJSON());
    assert.match(shown, /Zepto/);
    assert.doesNotMatch(shown, /0 cards|20001|no response/);
    act(() => renderer.unmount());
  }
});

test("with a store to check, the strip wraps so its chip keeps whole words and its action on screen", () => {
  const shown = (unshown: string[]) => {
    const { renderer } = renderScreen(
      "Stores",
      {
        connected: ["blinkit", "zepto"],
        states: { blinkit: "connected", zepto: "connected" },
        results: {
          blinkit: { status: "found", items: [offer] },
          zepto: { status: "found", items: [offer] },
        },
        unshown,
        hasProducts: true,
        reduced: true,
      },
      {},
      "Results",
    );
    const strip = renderer.root.find((node) => String(node.type) === "scroll");
    const wraps = (style: unknown) =>
      [style]
        .flat()
        .some((part) => (part as { flexWrap?: string })?.flexWrap === "wrap");
    const chip = renderer.root.find((node) =>
      String(node.type) === "button" || String(node.type) === "View"
        ? /^Zepto: /.test(node.props.accessibilityLabel ?? "")
        : false,
    );
    const layout = {
      sideways: strip.props.horizontal,
      strip: wraps(strip.props.contentContainerStyle),
      chip: wraps(chip.props.style),
    };
    act(() => renderer.unmount());
    return layout;
  };
  assert.deepEqual(shown(["zepto"]), {
    sideways: false,
    strip: true,
    chip: true,
  });
  assert.deepEqual(shown([]), { sideways: true, strip: false, chip: false });
});

let webMounts = 0;
function CountedWeb(props: object) {
  useEffect(() => {
    webMounts++;
  }, []);
  return createElement("web", props);
}

test("Retry on the sign-in check loads the account page afresh and drops the old page's code", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  webMounts = 0;
  const { renderer, find, press } = renderScreen(
    "Stores",
    {
      page: {
        provider: "blinkit",
        uri: "https://blinkit.com/account",
        mode: "session",
      },
      reduced: true,
    },
    {
      "./capture.bundle": require("../capture.bundle.ts"),
      "./session": require("../session.ts"),
      "react-native-webview": { WebView: CountedWeb },
    },
    "StorePage",
    false,
    { injectJavaScript: () => {} },
  );
  const url = "https://blinkit.com/account";
  const old = find("web").props;
  // iOS and Android tell the start first; without it nothing is read.
  act(() => old.onLoadStart({ nativeEvent: { url } }));
  act(() => old.onLoad({ nativeEvent: { url } }));
  act(() => old.onError({ nativeEvent: {} }));
  press("Retry");
  assert.equal(webMounts, 2);
  act(() =>
    old.onMessage({
      nativeEvent: { url, data: "thriftto-location:job:session:signed-in" },
    }),
  );
  assert.doesNotMatch(JSON.stringify(renderer.toJSON()), /Signed in/);
  act(() => renderer.unmount());
});

test("a failed store with an unconfirmed location says both aloud", () => {
  const { renderer } = renderScreen(
    "Stores",
    {
      connected: ["zepto"],
      states: { zepto: "connected" },
      results: {
        zepto: { status: "timed_out", url: "https://www.zepto.com/" },
      },
      unshown: ["zepto"],
      hasProducts: false,
      reduced: true,
    },
    {},
    "Results",
  );
  assert.ok(
    renderer.root.findByProps({
      accessibilityLabel:
        "Zepto didn’t load. Open to check. Location not confirmed",
    }),
  );
  act(() => renderer.unmount());
});

test("large text moves a Home heading's action below instead of squeezing the title", () => {
  const { renderer } = renderScreen(
    "Home",
    {
      width: 343,
      states: { blinkit: "connected" },
      connected: ["blinkit"],
      recent: [],
    },
    {},
    "Home",
  );
  const column = renderer.root.findByProps({ children: "Your stores" }).parent;
  // A flex basis of 0 (`flex: 1`) never wraps: the action takes its width and the title gets the rest.
  assert.equal(column?.props.style.flex, undefined);
  assert.equal(column?.props.style.flexGrow, 1);
  assert.equal(column?.parent?.props.style.flexWrap, "wrap");
  act(() => renderer.unmount());
});

test("a store's state on Home isn't said by colour alone", () => {
  const { renderer } = renderScreen(
    "Home",
    {
      width: 343,
      states: { blinkit: "connected", zepto: "address" },
      connected: ["blinkit"],
      recent: [],
    },
    {},
    "Home",
  );
  const store = (name: string) =>
    renderer.root.findByProps({ accessibilityLabel: name });
  const checks = (name: string) =>
    store(name).findAll((node) => node.props.name === "check").length;
  const alerts = (name: string) =>
    store(name).findAll(
      (node) => String(node.type) === "Text" && node.props.children === "!",
    ).length;
  const [on, attention, off] = [
    "Blinkit, connected",
    "Zepto, needs attention",
    "BigBasket, not connected",
  ] as const;
  assert.deepEqual([checks(on), alerts(on)], [1, 0]);
  assert.deepEqual([checks(attention), alerts(attention)], [0, 1]);
  assert.deepEqual([checks(off), alerts(off)], [0, 0]);
  act(() => renderer.unmount());
});

test("a loaded picture stands on white, a missing one doesn't, in dark", () => {
  const { dark } = require("../tokens.ts").themes;
  const { renderer, find } = renderScreen(
    "ProductImage",
    { provider: "blinkit", uri: "https://cdn.grofers.com/milk.jpg" },
    { "./ui": { palette: dark, Icon: "icon" } },
    "ProductImage",
  );
  const ground = () =>
    iosNative.StyleSheet.flatten(find("View").props.style).backgroundColor;
  assert.equal(ground(), dark.tile);
  assert.equal(find("icon").props.color, dark.blank);
  act(() => find("Image").props.onLoad());
  assert.equal(ground(), "#FFFFFF");
  act(() => find("Image").props.onError());
  assert.equal(ground(), dark.tile);
  act(() => renderer.unmount());
});

test("Android shows selected words and a pressed button through a see-through colour", () => {
  for (const mode of ["light", "dark"] as const) {
    const { Button, palette } = loadUi({
      ...iosNative,
      Platform: { OS: "android" },
      Appearance: { getColorScheme: () => mode },
    });
    const { ivory, onGreen } = require("../tokens.ts").themes[mode];
    assert.equal(palette.selection, `${ivory}40`, `${mode} selection`);
    const ripple = (style: object) => {
      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          createElement(Button as ComponentType<{ style: object }>, { style }),
        );
      });
      const { color } = renderer.root.find(
        (node) => String(node.type) === "Pressable",
      ).props.android_ripple;
      act(() => renderer.unmount());
      return color;
    };
    assert.equal(ripple({}), `${ivory}40`, `${mode} plain button`);
    assert.equal(
      ripple({ backgroundColor: palette.green }),
      `${onGreen}40`,
      `${mode} filled button`,
    );
  }
});

test("round button ends don't cut the guest sign-in line or a wrapped filled button", () => {
  const radius = (
    node: ReturnType<ReactTestRenderer["root"]["find"]>,
  ): unknown =>
    iosNative.StyleSheet.flatten(node.props.style({ pressed: false }))
      .borderRadius;
  const page = require("../search.ts").setupPage("blinkit", "address");
  const { renderer } = renderScreen(
    "Stores",
    { page },
    { realButton: true },
    "StorePage",
  );
  const guest = renderer.root.find(
    (node) =>
      String(node.type) === "Pressable" &&
      /faster checkout/.test(node.props.accessibilityLabel),
  );
  assert.equal(radius(guest), 0);
  act(() => renderer.unmount());
  const Button = loadUiButton(iosNative) as ComponentType<
    Record<string, unknown>
  >;
  for (const [style, expected] of [
    // A one-line pill looks as before; a tall one keeps the words inside its corners.
    [{ backgroundColor: "green" }, 28],
    [[{ borderWidth: 1 }], 28],
    [{ backgroundColor: "green", borderRadius: 999 }, 28],
    [{ backgroundColor: "green", borderRadius: 12 }, 12],
  ] as const) {
    let button: ReactTestRenderer | undefined;
    act(() => {
      button = create(
        createElement(Button, { accessibilityLabel: "Add", style }),
      );
    });
    assert.ok(button);
    assert.equal(
      radius(button.root.findByType("Pressable" as never)),
      expected,
    );
    act(() => button?.unmount());
  }
});

test("large text gives a store row's words the whole row, under the mark", () => {
  for (const [fontScale, direction, grow] of [
    [1, undefined, 1],
    [3.571, "column", undefined],
  ] as const) {
    const { renderer } = renderScreen(
      "Stores",
      {
        sessions: {},
        connected: ["blinkit"],
        states: { blinkit: "connected" },
        results: {},
        area: { pin: "110001", locality: "Sample Area" },
      },
      { fontScale },
      "ConnectStores",
    );
    const row = renderer.root.find((node) =>
      String(node.props.accessibilityLabel).startsWith("Blinkit,"),
    );
    const flat = iosNative.StyleSheet.flatten;
    assert.equal(flat(row.props.style).flexDirection, direction);
    // `flex: 1` in a column would give the words no height.
    const words = row.findByProps({ children: "Blinkit" }).parent;
    assert.equal(flat(words?.props.style || {}).flex, grow);
    act(() => renderer.unmount());
  }
});

test("every amount in the cart can drop below its label at large text, whole, and stays beside it otherwise", () => {
  const dear = { ...offer, priceInr: "124999.50" };
  const other = {
    ...offer,
    id: "z",
    provider: "zepto" as const,
    productId: "0a1b2c3d-1111-2222-3333-000000000001",
    productUrl:
      "https://www.zepto.com/pn/item/pvid/0a1b2c3d-1111-2222-3333-000000000001",
    label: "Bread",
    variant: "Bread",
    priceInr: "36",
  };
  const milkId = "0a1b2c3d-1111-2222-3333-000000000002";
  const lines = [dear, other].reduce<cart.CartItem[]>(
    (list, o) => cart.addToCart(list, o),
    [],
  );
  assert.equal(lines.length, 2);
  // Zepto's fees as if its cart had been read: the longest text beside a label.
  const { zepto } = basket.FEE_CONFIG.stores;
  Object.assign(zepto, {
    bill: {
      observedAt: offer.observedAt,
      itemsPaise: 3600,
      fees: { delivery: 3000, handling: 0, smallCart: 0, other: 0 },
      minimum: { state: "unclear", paise: 29900 },
    },
  });
  const { renderer } = renderScreen(
    "Cart",
    {
      cart: lines,
      connected: ["blinkit", "zepto"],
      // Zepto has both, so the cart also names it as the one store.
      offers: [
        dear,
        other,
        {
          ...other,
          id: "b",
          productId: "2",
          productUrl: "https://blinkit.com/prn/bread/prid/2",
          provider: "blinkit",
        },
        {
          ...dear,
          id: "m",
          productId: milkId,
          productUrl: other.productUrl.replace(other.productId, milkId),
          provider: "zepto",
          priceInr: "124000",
        },
      ],
      update: async () => true,
    },
    {
      "./products": {
        price: (p: number) => `₹${(p / 100).toFixed(p % 100 ? 2 : 0)}`,
      },
      fontScale: 3.571,
    },
  );
  delete (zepto as basket.StoreFees).bill;
  const flat = iosNative.StyleSheet.flatten as (
    style: unknown,
  ) => Record<string, unknown>;
  const words = (node: { props: Record<string, unknown> }) =>
    [node.props.children].flat(3).join("");
  const rows = renderer.root.findAll(
    (node) =>
      String(node.type) === "View" &&
      flat(node.props.style ?? {}).justifyContent === "space-between",
  );
  const seen = rows.map((row) => {
    const style = flat(row.props.style);
    assert.equal(style.flexDirection, "row", "beside the label at normal size");
    assert.equal(style.flexWrap, "wrap", "below it at large text");
    assert.deepEqual([style.columnGap, style.rowGap], [8, 2]);
    const texts = row.findAll((node) => String(node.type) === "Text");
    const amount = texts.at(-1);
    assert.ok(amount);
    const { flex, flexShrink } = flat(amount.props.style);
    assert.deepEqual([flex, flexShrink], [undefined, undefined]);
    for (const text of texts) assert.equal(text.props.numberOfLines, undefined);
    return `${texts.slice(0, -1).map(words).join("")}: ${words(amount)}`;
  });
  assert.deepEqual(seen, [
    "Incomplete total: From ₹125065.50",
    "Item subtotal: ₹124999.50",
    "Delivery: Unknown, shown at store",
    "Handling: Unknown, shown at store",
    "Small cart: Unknown, shown at store",
    "Other fees: Unknown, shown at store",
    "Store total: From ₹124999.50 · fees not known",
    "Item subtotal: ₹36",
    "Delivery: ₹30 · from your Zepto cart",
    "Handling: ₹0 · from your Zepto cart",
    "Small cart: ₹0 · from your Zepto cart",
    "Other fees: ₹0 · from your Zepto cart",
    "Store total: ₹66",
  ]);
  const single = renderer.root.find(
    (node) =>
      String(node.type) === "Text" &&
      /^All from Zepto: ₹124036 for/.test(words(node)),
  );
  assert.equal(single.props.numberOfLines, undefined, "never cut with dots");
  const minimums = renderer.root.findAll(
    (node) =>
      String(node.type) === "Text" && /a minimum order of/.test(words(node)),
  );
  assert.ok(minimums.length);
  for (const note of minimums)
    assert.equal(note.props.numberOfLines, undefined, "never cut with dots");
  act(() => renderer.unmount());
});

test("a narrow unreadable chip keeps the full screen reader label", () => {
  const { renderer, press } = renderScreen(
    "Stores",
    {
      connected: ["zepto"],
      results: {
        zepto: {
          status: "attention",
          reason: "unreadable",
          url: "https://www.zepto.com/search?query=milk",
        },
      },
      states: { zepto: "connected" },
      fix: () => {},
      hasProducts: false,
      reduced: true,
    },
    { fontScale: 2 },
    "Results",
  );
  assert.match(JSON.stringify(renderer.toJSON()), /"Zepto: Couldn’t read"/);
  press("Zepto: couldn’t read this store’s results. Opens Zepto.");
  act(() => renderer.unmount());
});

const nowHomePage = "https://www.amazon.in/tez/browse/home";
const amazonIn = "https://www.amazon.in/";

/** Amazon Now in the setup, as a guest or not, with every script the app puts into it. */
function nowSetup(props = {}, ios?: boolean, overrides = {}) {
  const scripts: string[] = [];
  const searches: Parameters<typeof startSearch>[0][] = [];
  const done = test.mock.fn();
  const unverified = test.mock.fn();
  const screen = renderScreen(
    "Stores",
    {
      page: require("../search.ts").setupPage("amazon-now", "address"),
      background: true,
      locality: "Sample Area",
      pin: offer.pin,
      done,
      unverified,
      ...props,
    },
    {
      "./search": {
        ...require("../search.ts"),
        startSearch: (options: (typeof searches)[0]) => {
          searches.push(options);
          return { cancel() {}, end() {} };
        },
      },
      "./capture.bundle": require("../capture.bundle.ts"),
      ios,
      ...overrides,
    },
    "StorePage",
    false,
    { injectJavaScript: (script: string) => scripts.push(script) },
  );
  const web = () => screen.find("web").props;
  return {
    ...screen,
    scripts,
    searches,
    done,
    unverified,
    web,
    load: (url: string) => act(() => web().onLoad({ nativeEvent: { url } })),
    say: (state: string) =>
      act(() =>
        web().onMessage({
          nativeEvent: {
            url: web().source.uri,
            data: `thriftto-location:job:${state}`,
          },
        }),
      ),
    refuse: (statusCode: number) =>
      act(() =>
        web().onHttpError({
          nativeEvent: { url: web().source.uri, statusCode },
        }),
      ),
    bounce: () =>
      act(() => {
        web().onShouldStartLoadWithRequest({
          url: `${amazonIn}ap/signin`,
          isTopFrame: true,
        });
      }),
    event: (name: "onLoadStart" | "onLoad", url: string) =>
      act(() => web()[name]({ nativeEvent: { url } })),
    /** The user's own tap on the page's button. */
    tap: (name: RegExp) => {
      const button = screen.renderer.root.findAll(
        ({ props }) =>
          /^(?:Retry|Done)/.test(props.accessibilityLabel ?? "") &&
          name.test(props.accessibilityLabel) &&
          props.onPress,
      )[0];
      assert.ok(button);
      act(() => button.props.onPress());
    },
    guestNow: () =>
      screen.renderer.root.find((node) => node.props.guestNow !== undefined)
        .props.guestNow,
    price: () =>
      act(() => searches[0]?.done([{ ...offer, provider: "amazon-now" }])),
  };
}

test("Now's home without a place control sets the PIN on amazon.in and connects", () => {
  const now = nowSetup();
  now.load(nowHomePage);
  now.say("no-control");
  assert.equal(now.web().source.uri, amazonIn);
  assert.equal(now.searches.length, 0);
  now.load(amazonIn);
  assert.match(now.scripts.at(-1) ?? "", /"askAccount":true/);
  now.say("session:guest");
  now.say("synced");
  assert.equal(now.guestNow(), true);
  now.price();
  assert.equal(now.done.mock.calls[0]?.arguments[0], false);
  act(() => now.renderer.unmount());
});

test("Amazon Now's place is set though Amazon adds a query, also after the PIN reloads the page", () => {
  for (const background of [true, false]) {
    const now = nowSetup({ background });
    const home = `${nowHomePage}?ref_=x`;
    const front = `${amazonIn}?ref_=x`;
    const say = (url: string, state: string) =>
      act(() =>
        now.web().onMessage({
          nativeEvent: { url, data: `thriftto-location:job:${state}` },
        }),
      );
    now.load(home);
    assert.equal(now.scripts.length, 1);
    say(home, "no-control");
    assert.equal(now.web().source.uri, amazonIn);
    now.load(front);
    assert.equal(now.scripts.length, 2);
    assert.match(now.scripts.at(-1) ?? "", /"check":false/);
    // Pressing Apply loads the page again: now it is only read, never set a second time.
    say(front, "choosing");
    now.event("onLoadStart", front);
    act(() =>
      now.web().onMessage({
        nativeEvent: { url: front, data: "thriftto-document:job:new" },
      }),
    );
    now.load(front);
    assert.match(now.scripts.at(-1) ?? "", /"check":true/);
    assert.equal(
      now.scripts.filter((script) => script.includes('"check":false')).length,
      2,
    );
    say(front, "session:guest");
    say(front, "synced");
    now.price();
    assert.equal(now.unverified.mock.callCount(), 0);
    assert.equal(now.done.mock.callCount(), 1);
    act(() => now.renderer.unmount());
  }
});

test("JioMart's place gets its whole time once more after our row, and no second one after that", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const setup = (provider: string) => {
    const page = nowSetup({
      page: require("../search.ts").setupPage(provider, "address"),
    });
    page.load(page.web().source.uri);
    const wait = (ms: number) => act(() => t.mock.timers.tick(ms));
    wait(25_000);
    page.say("choosing");
    wait(20_000);
    return { ...page, wait };
  };
  const slow = setup("jiomart");
  assert.equal(slow.unverified.mock.callCount(), 0);
  slow.say("synced");
  assert.equal(slow.searches.length, 1);
  act(() => slow.renderer.unmount());
  const silent = setup("jiomart");
  silent.wait(10_001);
  assert.equal(silent.unverified.mock.callCount(), 1);
  assert.equal(silent.searches.length, 0);
  act(() => silent.renderer.unmount());
  // The other stores keep the one time they had.
  const other = setup("blinkit");
  assert.equal(other.unverified.mock.callCount(), 1);
  act(() => other.renderer.unmount());
});

test("on Android an Amazon Now page that only adds a query to its address goes on being read", () => {
  const now = nowSetup();
  now.load(nowHomePage);
  const url = `${nowHomePage}?ref_=x`;
  now.event("onLoadStart", url);
  // The page's answer: still the same document.
  act(() =>
    now.web().onMessage({
      nativeEvent: { url, data: "thriftto-document:job:job" },
    }),
  );
  now.say("no-control");
  assert.equal(now.web().source.uri, amazonIn);
  act(() => now.renderer.unmount());
});

test("another Amazon page with the same query is never taken for the place page", () => {
  for (const url of [
    `${amazonIn}gp/cart/view.html?ref_=x`,
    `${amazonIn}?ref_=x`,
    `${nowHomePage}/more?ref_=x`,
  ]) {
    const now = nowSetup();
    now.load(url);
    assert.equal(now.scripts.length, 0, url);
    assert.equal(now.unverified.mock.calls[0]?.arguments[0], "address", url);
    act(() => now.renderer.unmount());
  }
});

test("after a refusal or a 503 nothing is pressed on a page the user opened", () => {
  const { CHECKOUT_PAGES } = require("../cart.ts");
  const uri = CHECKOUT_PAGES["amazon-now"].url;
  const page = { provider: "amazon-now", uri, mode: "checkout" };
  // Without one, the store's own basket is opened.
  const free = nowSetup({ page, background: false });
  free.load(uri);
  assert.match(free.scripts.join(""), /go to cart/i);
  act(() => free.renderer.unmount());
  for (const status of [403, 429, 503]) {
    const now = nowSetup({ page, background: false });
    now.refuse(status);
    now.load(uri);
    now.load(uri);
    assert.deepEqual(now.scripts, [], `${status}`);
    act(() => now.renderer.unmount());
  }
});

/** A signed-in user's PIN is set on amazon.in, and the app is back on Now's home to read it there. */
function signedInHome(props = {}) {
  const now = nowSetup(props);
  now.load(nowHomePage);
  now.say("no-control");
  now.load(amazonIn);
  now.say("session:signed-in");
  now.say("synced");
  // Now may keep an address of the account, so amazon.in's header alone proves nothing.
  assert.equal(now.searches.length, 0);
  assert.equal(now.web().source.uri, nowHomePage);
  now.event("onLoadStart", nowHomePage);
  now.load(nowHomePage);
  // Only read, nothing pressed.
  assert.match(now.scripts.at(-1) ?? "", /"check":true,"waits":true/);
  return now;
}
test("a signed-in user's place counts once Now's own page shows the PIN, too", () => {
  for (const background of [true, false]) {
    const now = signedInHome({ background });
    now.say("synced");
    assert.equal(now.searches.length, 1);
    // The price check starts where it always did, not on the guest's public listing.
    assert.equal(now.guestNow(), false);
    now.price();
    assert.equal(now.done.mock.calls[0]?.arguments[0], false);
    act(() => now.renderer.unmount());
  }
});
test("a PIN the user sets on amazon.in themselves is read on Now's own page too, unless Amazon said guest", () => {
  for (const [who, end] of [
    ["session:signed-in", "manual"],
    ["session:unclear", "unclear"],
    // Nothing was said of the account.
    ["", "unclear"],
  ] as const) {
    const now = nowSetup({ background: false });
    now.load(nowHomePage);
    // What Now's home says of the account is no word of amazon.in.
    now.say("session:guest");
    now.say("no-control");
    now.load(amazonIn);
    if (who) now.say(who);
    now.say(end);
    // The slow look after our steps sees the PIN, without a load and without "Done".
    now.say("synced");
    assert.equal(now.searches.length, 0, who);
    assert.equal(now.web().source.uri, nowHomePage, who);
    now.load(nowHomePage);
    assert.match(now.scripts.at(-1) ?? "", /"check":true,"waits":true/);
    now.say("synced");
    now.price();
    assert.equal(now.done.mock.calls[0]?.arguments[0], false, who);
    act(() => now.renderer.unmount());
  }
  const guest = nowSetup({ background: false });
  guest.load(nowHomePage);
  guest.say("no-control");
  guest.load(amazonIn);
  guest.say("session:guest");
  guest.say("manual");
  guest.say("synced");
  assert.equal(guest.web().source.uri, amazonIn);
  assert.equal(guest.guestNow(), true);
  guest.price();
  assert.equal(guest.done.mock.calls[0]?.arguments[0], false);
  act(() => guest.renderer.unmount());
});
test("Done on amazon.in after Now's own page didn't show the PIN leaves the place unconfirmed", () => {
  const now = signedInHome({ background: false });
  now.say("manual");
  // By the page's own link.
  now.event("onLoadStart", amazonIn);
  now.load(amazonIn);
  now.tap(/^Done with Amazon Now/);
  act(() =>
    now.web().onMessage({
      nativeEvent: { url: amazonIn, data: "thriftto-location:job:synced" },
    }),
  );
  now.price();
  assert.equal(now.done.mock.calls[0]?.arguments[0], true);
  act(() => now.renderer.unmount());
});
test("a PIN read on any other Amazon page loads Now's own page anew, also where the app never left its address", () => {
  const now = nowSetup({ background: false });
  now.load(nowHomePage);
  now.say("manual");
  const url = `${amazonIn}pn/sample`;
  now.event("onLoadStart", url);
  now.load(url);
  now.tap(/^Done with Amazon Now/);
  const before = now.find("web");
  for (const state of ["session:signed-in", "synced"])
    act(() =>
      now.web().onMessage({
        nativeEvent: { url, data: `thriftto-location:job:${state}` },
      }),
    );
  assert.equal(now.searches.length, 0);
  assert.notEqual(now.find("web"), before, "the page is opened anew");
  now.load(nowHomePage);
  assert.match(now.scripts.at(-1) ?? "", /"check":true,"waits":true/);
  now.say("synced");
  now.price();
  assert.equal(now.done.mock.calls[0]?.arguments[0], false);
  act(() => now.renderer.unmount());
});
test("the set-up of a lost place only reads a signed-in user's amazon.in, and leaves the place unconfirmed", () => {
  for (const state of ["synced", "signed-in"]) {
    const now = nowSetup({ keepsOwn: true });
    now.load(nowHomePage);
    now.say("no-control");
    now.load(amazonIn);
    assert.match(now.scripts.at(-1) ?? "", /"own":true/);
    now.say("session:signed-in");
    now.say(state);
    if (state === "signed-in") {
      // What Now's own page shows is the user's to judge.
      assert.equal(now.web().source.uri, nowHomePage);
      now.load(nowHomePage);
      assert.match(now.scripts.at(-1) ?? "", /"check":true,"waits":true/);
      now.say(shownPlace);
      now.say("unknown");
    } else assert.equal(now.web().source.uri, amazonIn);
    now.price();
    assert.equal(now.done.mock.calls[0]?.arguments[0], true, state);
    act(() => now.renderer.unmount());
  }
});
test("after a refusal a PIN seen on amazon.in loads nothing by itself", () => {
  const now = nowSetup({ background: false });
  now.load(nowHomePage);
  now.say("no-control");
  now.load(amazonIn);
  now.say("session:signed-in");
  now.say("manual");
  now.refuse(503);
  now.say("synced");
  assert.equal(now.web().source.uri, amazonIn);
  assert.equal(now.searches.length, 0);
  act(() => now.renderer.unmount());
});
test("a guest on amazon.in is no guest any more once the page is read again and says nothing of the account", () => {
  const now = nowSetup({ background: false });
  now.load(nowHomePage);
  now.say("no-control");
  now.load(amazonIn);
  now.say("session:guest");
  now.say("manual");
  // They sign in there, and Amazon comes back.
  now.event("onLoadStart", amazonIn);
  now.load(amazonIn);
  now.say("unclear");
  now.say("synced");
  assert.equal(now.searches.length, 0);
  assert.equal(now.web().source.uri, nowHomePage);
  act(() => now.renderer.unmount());
});
test("without our PIN on Now's own page a signed-in user is told to choose an address there, and one Done ends it", () => {
  for (const state of ["manual", "unknown", "no-control"]) {
    const now = signedInHome();
    now.say(state);
    assert.equal(now.unverified.mock.calls[0]?.arguments[0], "address", state);
    assert.equal(now.searches.length, 0);
    act(() => now.renderer.unmount());
    const open = signedInHome({ background: false });
    open.say(state);
    assert.match(
      JSON.stringify(open.renderer.toJSON()),
      new RegExp(
        `Amazon Now doesn’t show PIN ${offer.pin} yet. Choose an address with that PIN here, then tap Done`,
      ),
      state,
    );
    open.bounce();
    assert.equal(open.web().source.uri, nowHomePage);
    // Their Done goes on, with the place unconfirmed: they are asked about it at once.
    open.tap(/^Done with Amazon Now/);
    open.say(shownPlace);
    open.say(state === "manual" ? state : "unknown");
    assert.equal(open.searches.length, 0);
    assert.equal(open.done.mock.calls[0]?.arguments[0], true);
    act(() => open.renderer.unmount());
  }
});

test("the PIN a signed-in user sets by hand counts for nothing while Now's own page shows another place, or none", () => {
  // Another PIN there, no readable place, no answer of the page at all.
  for (const state of ["manual", "unknown", ""]) {
    const now = nowSetup({ background: false });
    now.load(nowHomePage);
    now.say("no-control");
    now.load(amazonIn);
    now.say("session:signed-in");
    // thriftto pressed nothing there.
    now.say("manual");
    assert.match(
      JSON.stringify(now.renderer.toJSON()),
      new RegExp(`Set PIN ${offer.pin} as your delivery location on Amazon`),
    );
    // The slow look sees the PIN in amazon.in's header.
    now.say("synced");
    assert.equal(now.web().source.uri, nowHomePage);
    now.load(nowHomePage);
    if (state) now.say(state);
    assert.equal(now.searches.length, 0, state);
    assert.equal(now.done.mock.callCount(), 0, state);
    if (state) {
      now.tap(/^Done with Amazon Now/);
      now.say(shownPlace);
      now.say(state);
      assert.equal(now.searches.length, 0);
      assert.equal(now.done.mock.calls[0]?.arguments[0], true, state);
    }
    act(() => now.renderer.unmount());
  }
});

test("on Now's own page, which stays open for a saved address, the user is told to choose one, not to set a PIN", () => {
  const now = nowSetup({ background: false });
  now.load(nowHomePage);
  now.say("manual");
  assert.equal(now.web().source.uri, nowHomePage);
  const shown = JSON.stringify(now.renderer.toJSON());
  assert.match(
    shown,
    new RegExp(`Choose an address with PIN ${offer.pin} here, then tap Done`),
  );
  assert.doesNotMatch(shown, /Set PIN/);
  act(() => now.renderer.unmount());
});

/** One run of a script the app put into amazon.in, on a page of ours: what it says, and what it taps. */
function runOnAmazon(script: string, html: string) {
  const { parseHTML } = createRequire(import.meta.url)(
    "linkedom",
  ) as typeof import("linkedom");
  const { document, window: dom } = parseHTML(
    `<html><body>${html}</body></html>`,
  );
  const tapped: string[] = [];
  const said: string[] = [];
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
    click(this: Element) {
      this.dispatchEvent(new dom.Event("click", { bubbles: true }));
    },
  });
  Object.defineProperty(dom.HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: Element) {
      return this.textContent;
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  document.addEventListener("click", (event) =>
    tapped.push((event.target as Element).id),
  );
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => said.push(text) },
  };
  runInNewContext(script, {
    window,
    top: window,
    document,
    location: { href: amazonIn, pathname: "/", origin: amazonIn.slice(0, -1) },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => fn(),
  });
  return { tapped, said };
}

test("after Now's home asked for a sign-in amazon.in sets the PIN only for a guest", () => {
  const page = (who: string) =>
    `<a id="nav-link-accountList">${who}</a><div id="glow-ingress-block">Deliver to 400001</div>
    <div id="GLUXZipUpdate"><input type="text" id="GLUXZipUpdateInput"><input type="submit" id="apply" value="Apply"></div>`;
  const run = (who: string) => {
    const now = nowSetup();
    now.bounce();
    assert.equal(now.web().source.uri, amazonIn);
    now.load(amazonIn);
    const { tapped, said } = runOnAmazon(now.scripts.at(-1) ?? "", page(who));
    act(() => now.renderer.unmount());
    return { tapped, said: said.join() };
  };
  // A guest's PIN is set there.
  assert.deepEqual(run("Hello, sign in").tapped, ["apply"]);
  // Nobody known: nothing is pressed.
  assert.deepEqual(run("Account").tapped, []);
  const own = run("Hello, Zorblax");
  assert.match(own.said, /session:signed-in/);
  assert.deepEqual(own.tapped, []);
});

/** The Done on amazon.in counts on Now's own page too: no second one is needed. */
function asksAtHome(now: ReturnType<typeof nowSetup>) {
  assert.equal(now.web().source.uri, nowHomePage);
  now.load(nowHomePage);
  assert.match(now.scripts.at(-1) ?? "", /"done":true/);
  now.say(shownPlace);
  now.say("unknown");
  assert.equal(now.searches.length, 0);
}
test("the open page of a signed-in user stays when they choose themselves, and their Done goes on", () => {
  const now = nowSetup({ background: false });
  now.load(nowHomePage);
  now.say("no-control");
  now.load(amazonIn);
  now.say("session:signed-in");
  now.say("manual");
  assert.match(
    JSON.stringify(now.renderer.toJSON()),
    new RegExp(
      `Set PIN ${offer.pin} as your delivery location on Amazon, then tap Done`,
    ),
  );
  if (now.searches.length) now.price();
  // Nothing has set or proven a place, and the user has not said Done.
  assert.equal(now.done.mock.callCount(), 0);
  assert.equal(now.searches.length, 0);
  assert.equal(now.web().source.uri, amazonIn);
  // Their Done goes on to Now's own page, and they are asked about what that shows.
  now.tap(/^Done with Amazon Now/);
  assert.match(now.scripts.at(-1) ?? "", /"check":true/);
  now.say("signed-in");
  asksAtHome(now);
  assert.equal(now.done.mock.calls[0]?.arguments[0], true);
  act(() => now.renderer.unmount());
});

test("what the user chose on Now's home before Done is left alone on amazon.in", () => {
  const now = nowSetup({ background: false });
  now.load(nowHomePage);
  now.say("manual");
  now.tap(/^Done with Amazon Now/);
  now.say("no-control");
  now.load(amazonIn);
  assert.match(now.scripts.at(-1) ?? "", /"own":true/);
  now.say("signed-in");
  asksAtHome(now);
  assert.equal(now.done.mock.calls[0]?.arguments[0], true);
  act(() => now.renderer.unmount());
});

test("after a restart Amazon's sign-in page doesn't cost a signed-in user the place amazon.in still shows", () => {
  const now = nowSetup({ checkOnly: true });
  now.bounce();
  now.load(amazonIn);
  const { tapped, said } = runOnAmazon(
    now.scripts.at(-1) ?? "",
    `<a id="nav-link-accountList">Hello, Zorblax</a><div id="glow-ingress-line2">Deliver to Sample City ${offer.pin}</div>`,
  );
  assert.match(said.at(-1) ?? "", /:synced$/);
  assert.deepEqual(tapped, []);
  act(() => now.renderer.unmount());
});

test("an unclear account on amazon.in asks for the address and searches nothing", () => {
  const now = nowSetup();
  now.load(nowHomePage);
  now.say("no-control");
  now.load(amazonIn);
  now.say("unclear");
  assert.equal(now.unverified.mock.calls[0]?.arguments[0], "address");
  assert.equal(now.searches.length, 0);
  act(() => now.renderer.unmount());
});

test("amazon.in sending the guest to its sign-in asks for a sign-in, and stops there", () => {
  const now = nowSetup();
  now.load(nowHomePage);
  now.say("no-control");
  now.load(amazonIn);
  now.bounce();
  assert.equal(now.unverified.mock.calls[0]?.arguments[0], "login");
  assert.equal(now.web().source.uri, amazonIn);
  assert.equal(now.searches.length, 0);
  act(() => now.renderer.unmount());
});

test("after a check page or a refusal Amazon Now is not tried on amazon.in", () => {
  for (const stop of ["captcha", "blocked"]) {
    const checked = nowSetup();
    checked.load(nowHomePage);
    checked.say(stop);
    checked.bounce();
    assert.equal(checked.web().source.uri, nowHomePage);
    assert.equal(checked.unverified.mock.calls[0]?.arguments[1].reason, stop);
    assert.equal(checked.searches.length, 0);
    act(() => checked.renderer.unmount());
  }
  for (const status of [401, 403, 429, 503])
    for (const hop of [false, true]) {
      const now = nowSetup();
      now.load(nowHomePage);
      if (hop) now.say("no-control");
      now.refuse(status);
      assert.equal(
        now.unverified.mock.calls[0]?.arguments[1].reason,
        // Too busy to answer, which is no refusal.
        status === 503 ? "error" : "blocked",
      );
      const scripts = now.scripts.length;
      const uri = now.web().source.uri;
      now.load(uri);
      now.bounce();
      assert.equal(now.web().source.uri, uri, `${status}`);
      assert.equal(now.scripts.length, scripts);
      assert.equal(now.searches.length, 0);
      act(() => now.renderer.unmount());
    }
  // Amazon may only want a signed-in user's password again, so amazon.in is asked who is there first.
  const sent = nowSetup();
  sent.load(nowHomePage);
  sent.bounce();
  assert.equal(sent.web().source.uri, amazonIn);
  sent.event("onLoadStart", amazonIn);
  sent.load(amazonIn);
  assert.match(sent.scripts.at(-1) ?? "", /"askAccount":true/);
  act(() => sent.renderer.unmount());
});

test("Now's sign-in sheet at a later search opens the public listing, never a third page", () => {
  const { NOW_HOME, NOW_SEARCH } = require("../bridge.ts");
  const report = test.mock.fn();
  const job = {
    kind: "search",
    id: "a",
    provider: "amazon-now",
    url: NOW_HOME,
    storefrontQuery: "milk",
  };
  const { renderer, find } = renderScreen(
    "Stores",
    { jobs: [job], report },
    {
      "./ui": { design: { ios: true }, palette: {} },
      "./capture.bundle": require("../capture.bundle.ts"),
      "./bridge": {
        ...require("../bridge.ts"),
        bridge: () => ({
          allows: () => true,
          commit: () => true,
          script: (code: string) => code,
          accept: (_: string, data: string) => data,
          invalidate() {},
        }),
      },
    },
    "HiddenPages",
  );
  const load = () => {
    const web = find("web").props;
    act(() => web.onLoadStart({ nativeEvent: { url: web.source.uri } }));
  };
  const login = (sheet?: true) => {
    const web = find("web").props;
    const data = JSON.stringify({ page: "login", sheet });
    act(() => web.onMessage({ nativeEvent: { url: web.source.uri, data } }));
  };
  const last = () => report.mock.calls.at(-1)?.arguments[1];
  load();
  // A password or code page is a real sign-in: the answer goes through.
  login();
  assert.equal(last().type, "message");
  assert.equal(find("web").props.source.uri, NOW_HOME);
  login(true);
  assert.equal(last().switched, true);
  const listing = `${NOW_SEARCH}&searchKeyword=milk`;
  assert.equal(find("web").props.source.uri, listing);
  load();
  login(true);
  assert.equal(last().type, "message");
  assert.equal(find("web").props.source.uri, listing);
  act(() => renderer.unmount());
});

test("on the open page a stop keeps Amazon Now off amazon.in, until the user's own Retry", () => {
  const now = nowSetup({ background: false });
  const asked = () => /"askAccount":true/.test(now.scripts.at(-1) ?? "");
  const goOn = () => {
    now.load(nowHomePage);
    assert.equal(asked(), false);
    now.say("no-control");
    assert.equal(now.web().source.uri, amazonIn);
    now.load(amazonIn);
    assert.equal(asked(), true);
  };
  const retry = (name: RegExp) => {
    now.bounce();
    const button = now.renderer.root.findAll(
      ({ props }) => name.test(props.accessibilityLabel ?? "") && props.onPress,
    )[0];
    act(() => button?.props.onPress());
    assert.equal(now.web().source.uri, nowHomePage);
  };
  goOn();
  // The price check of a signed-in user starts on the store's own home page ...
  now.say("session:signed-in");
  now.say("synced");
  now.load(nowHomePage);
  now.say("synced");
  assert.equal(now.guestNow(), false);
  now.refuse(403);
  retry(/^Retry Amazon Now/);
  now.load(nowHomePage);
  now.say("captcha");
  now.bounce();
  assert.equal(now.web().source.uri, nowHomePage);
  retry(/^Retry Amazon Now/);
  // ... and nothing of that visit is left after the user's Retry.
  now.load(nowHomePage);
  now.refuse(503);
  now.bounce();
  assert.equal(now.web().source.uri, nowHomePage);
  retry(/^(?:Retry|Done with) Amazon Now/);
  goOn();
  now.say("session:guest");
  now.say("synced");
  assert.equal(now.guestNow(), true);
  act(() => now.renderer.unmount());
});

test("after a refusal or a 503 the open Amazon Now page gets no script, until the user's own tap", () => {
  for (const status of [401, 403, 429, 503]) {
    const now = nowSetup({ background: false });
    now.refuse(status);
    now.load(nowHomePage);
    assert.equal(now.scripts.length, 0, `${status}`);
    now.tap(/Amazon Now/);
    now.load(nowHomePage);
    assert.equal(now.scripts.length, 1, `${status}`);
    act(() => now.renderer.unmount());
  }
});

test("a refusal in the price check keeps the open Amazon Now page off amazon.in", () => {
  for (const outcome of [
    { reason: "blocked" },
    { reason: "captcha" },
    { reason: "error", busy: true },
  ]) {
    const now = nowSetup({ background: false });
    now.load(nowHomePage);
    now.say("synced");
    act(() =>
      now.searches[0]?.update("amazon-now", {
        status: "attention",
        url: nowHomePage,
        ...outcome,
      } as import("../search.ts").StoreResult),
    );
    now.bounce();
    assert.equal(now.web().source.uri, nowHomePage, outcome.reason);
    const scripts = now.scripts.length;
    now.load(nowHomePage);
    assert.equal(now.scripts.length, scripts, outcome.reason);
    act(() => now.renderer.unmount());
  }
});

test("an Amazon Now page that keeps loading itself ends the setup after two reloads", () => {
  for (const background of [true, false])
    for (const at of [nowHomePage, amazonIn, "price"])
      for (const only of ["onLoadStart", "onLoad", "iPhone"] as const) {
        const ios = only === "iPhone";
        const event = ios ? "onLoadStart" : only;
        const now = nowSetup({ background }, ios);
        const name = `${background} ${at} ${only}`;
        now.load(nowHomePage);
        if (at === amazonIn) {
          now.say("no-control");
          now.load(amazonIn);
        }
        if (at === "price") now.say("synced");
        const uri = now.web().source.uri;
        // The first load is the app's own.
        if (event === "onLoadStart") now.event(event, uri);
        const again = () => {
          now.event(event, uri);
          // The store's question for a sign-in may not start it again either.
          now.bounce();
        };
        const limit = () =>
          background
            ? now.unverified.mock.callCount() > 0
            : now.web().source.html === "" &&
              // iOS closes the app over "about:blank" as an address.
              now.web().source.uri === undefined;
        now.event(event, uri);
        now.event(event, uri);
        assert.equal(limit(), false, name);
        again();
        assert.equal(limit(), true, name);
        const scripts = now.scripts.length;
        for (let i = 0; i < 20; i++) again();
        assert.equal(now.scripts.length, scripts, name);
        if (background) {
          // "address" is a state the app doesn't try again by itself.
          assert.equal(now.unverified.mock.callCount(), 1, name);
          const [state, result] = now.unverified.mock.calls[0]?.arguments ?? [];
          assert.deepEqual([state, result.reason], ["address", "location"]);
        } else {
          // The empty page itself may load, and nothing runs in it.
          assert.equal(
            now.web().onShouldStartLoadWithRequest({ url: "about:blank" }),
            true,
            name,
          );
          now.event("onLoadStart", "about:blank");
          now.load("about:blank");
          assert.equal(now.scripts.length, scripts, name);
          now.tap(/^Retry/);
          assert.equal(now.web().source.uri, nowHomePage, name);
          now.load(nowHomePage);
          assert.equal(now.scripts.length, scripts + 1, name);
        }
        act(() => now.renderer.unmount());
      }
});

test("on an iPhone a page that only changes its address is no reload", () => {
  const now = nowSetup({ background: false }, true);
  now.event("onLoadStart", nowHomePage);
  // iOS ends a "load" for every step in the page's history, without a start.
  for (let i = 0; i < 10; i++) now.load(`${nowHomePage}?sheet=${i}`);
  assert.equal(now.web().source.uri, nowHomePage);
  act(() => now.renderer.unmount());
});

test("no web view ever gets an address without a host", () => {
  const { WebView, hosted } = loadScreen(
    "WebView",
    {},
  ) as unknown as typeof import("../WebView.tsx");
  const given = (source: object) => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(createElement(WebView, { source }));
    });
    const props = renderer.root.find(
      (node) => String(node.type) === "web",
    ).props;
    act(() => renderer.unmount());
    return JSON.parse(JSON.stringify(props.source));
  };
  for (const uri of [
    undefined,
    null,
    "",
    "about:blank",
    "about:srcdoc",
    "data:text/html,x",
    "javascript:void(0)",
    "blob:https://blinkit.com/1",
    "tel:1",
    "upi://pay?am=1",
    "file:///x",
    "blinkit.com",
    "/cart",
    "https:",
    "https://",
    "https:///cart",
    "https://?q=milk",
    "https://:443/",
  ]) {
    assert.equal(hosted(uri), false, `${uri}`);
    assert.deepEqual(given({ uri }), { html: "" }, `${uri}`);
  }
  for (const source of [
    { uri: nowHomePage },
    { uri: "https://blinkit.com" },
    { uri: "https://blinkit.com?q=milk" },
    { uri: "http://127.0.0.1:9089/store/x" },
    { html: "<p>map</p>", baseUrl: "https://thriftto.app/" },
  ])
    assert.deepEqual(given(source), source);
  for (const start of Object.values(ADDRESS_PAGES)) assert.ok(hosted(start));
  for (const { start } of Object.values(STORES)) assert.ok(hosted(start));

  // Nothing goes round that one place.
  const folder = new URL("../", import.meta.url);
  const files = ["", "shell/", "shop/"].flatMap((name) =>
    readdirSync(new URL(name, folder)).map((file) => name + file),
  );
  const direct = files.filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      readFileSync(new URL(file, folder), "utf8").includes(
        '"react-native-webview"',
      ),
  );
  for (const file of ["shell/Tabs.tsx", "shop/web.ts"])
    assert.ok(files.includes(file), file);
  assert.deepEqual(direct, ["WebView.tsx"]);
});

test("a new window without an address leaves the open store page as it is", () => {
  for (const name of ["Stores", "Shop"] as const) {
    const { renderer, find } = renderScreen(
      name,
      name === "Shop"
        ? { initialPin: "" }
        : {
            page: {
              provider: "blinkit",
              uri: "https://blinkit.com/",
              mode: "buy",
            },
            reduced: true,
          },
      { "./capture.bundle": require("../capture.bundle.ts") },
      name === "Shop" ? "default" : "StorePage",
    );
    const open = (targetUrl: string) =>
      act(() => find("web").props.onOpenWindow({ nativeEvent: { targetUrl } }));
    const before = find("web").props.source.uri;
    open("about:blank");
    assert.equal(find("web").props.source.uri, before, name);
    open("https://blinkit.com/cart");
    assert.equal(find("web").props.source.uri, "https://blinkit.com/cart");
    act(() => renderer.unmount());
  }
});

test("a window opened empty takes no page away, and an address it gets later is opened", () => {
  const amazon = () => nowSetup({ background: false }, true);
  const shop = () =>
    renderScreen(
      "Shop",
      { initialPin: "" },
      { "./capture.bundle": require("../capture.bundle.ts") },
      "default",
    );
  for (const [screen, later] of [
    [amazon, `${amazonIn}ap/signin`],
    [shop, "https://blinkit.com/cart"],
  ] as const) {
    const { renderer, find } = screen();
    const page = () => find("web").props;
    const open = (targetUrl: string) =>
      act(() => page().onOpenWindow({ nativeEvent: { targetUrl } }));
    const before = page().source.uri;
    act(() => page().onLoad({ nativeEvent: { url: before } }));
    // window.open("") and window.open("about:blank"), each more than once.
    for (const empty of ["", "about:blank", "", "about:blank"]) {
      open(empty);
      assert.deepEqual({ ...page().source }, { uri: before }, empty);
    }
    // Its script sets `location` in that window: where the phone reports it, it opens here.
    open(later);
    assert.deepEqual({ ...page().source }, { uri: later });
    act(() => renderer.unmount());
  }
});

/** Amazon Now's open page after its place script gave up: the user goes on by hand, and nothing is read. */
function nowByHand(ios: boolean) {
  const now = nowSetup({ background: false }, ios);
  now.event("onLoadStart", nowHomePage);
  now.load(nowHomePage);
  now.say("address");
  return {
    ...now,
    halted: () => now.web().source.html === "",
    /** Which document answers the app's question. */
    answer: (doc: string) =>
      act(() =>
        now.web().onMessage({
          nativeEvent: {
            url: nowHomePage,
            data: `thriftto-document:job:${doc}`,
          },
        }),
      ),
  };
}

test("moving about on Amazon Now's open page is no reload", () => {
  for (const ios of [true, false]) {
    const now = nowByHand(ios);
    for (let i = 0; i < 10; i++) {
      now.event("onLoadStart", `${nowHomePage}#s${i}`);
      if (!ios) now.answer("job");
      // Android also ends a "load" for it.
      now.load(`${nowHomePage}#s${i}`);
      assert.equal(now.halted(), false, `${ios} #s${i}`);
    }
    // Those steps don't hide real reloads, at an address with "#" either.
    const at = `${nowHomePage}#s9`;
    for (let i = 0; i < 4; i++) now.event("onLoadStart", at);
    assert.equal(now.halted(), true, `${ios}`);
    act(() => now.renderer.unmount());
  }
  // Android reports each step in the page's history as a start. The page then says that it is the same one.
  const now = nowByHand(false);
  for (let i = 0; i < 10; i++) {
    now.event("onLoadStart", `${nowHomePage}?sheet=${i}`);
    now.answer("job");
    assert.equal(now.halted(), false, `?sheet=${i}`);
  }
  act(() => now.renderer.unmount());
});

test("an open Amazon Now page that nobody reads still ends when it keeps loading itself", () => {
  // The page answers for itself, or never.
  for (const answers of [true, false]) {
    const now = nowByHand(false);
    let loads = 0;
    let doc = "job";
    while (!now.halted() && loads < 20) {
      loads++;
      // Android tells the start twice: the old page may still answer the first.
      now.event("onLoadStart", nowHomePage);
      if (answers) now.answer(doc);
      now.event("onLoadStart", nowHomePage);
      doc = `page${loads}`;
      if (answers) now.answer(doc);
      // A step on the page in between changes nothing.
      now.event("onLoadStart", `${nowHomePage}#s${loads}`);
      if (answers) now.answer(doc);
    }
    assert.ok(loads <= 3, `${answers} ${loads}`);
    act(() => now.renderer.unmount());
  }
});

test("after the halt the store's page can't load again until Retry", () => {
  for (const ios of [true, false]) {
    const now = nowByHand(ios);
    for (let i = 0; i < 4; i++) now.event("onLoadStart", nowHomePage);
    assert.equal(now.halted(), true);
    const asks = (url: string, isTopFrame = true) =>
      now.web().onShouldStartLoadWithRequest({ url, isTopFrame });
    assert.equal(asks("about:blank"), true);
    for (const url of [nowHomePage, `${nowHomePage}#s1`, amazonIn])
      for (const top of [true, false]) assert.equal(asks(url, top), false, url);
    now.tap(/^Retry/);
    assert.equal(asks(nowHomePage), true);
    act(() => now.renderer.unmount());
  }
});

test("a mock page is emptied after the halt too", () => {
  const now = nowSetup({ background: false }, true, {
    "./mock-origin": { mock: "http://127.0.0.1:9089" },
  });
  const { uri } = now.web().source;
  assert.equal(
    uri,
    `http://127.0.0.1:9089/store/${encodeURIComponent(nowHomePage)}`,
  );
  for (let i = 0; i < 4; i++) now.event("onLoadStart", uri);
  assert.deepEqual({ ...now.web().source }, { html: "" });
  assert.equal(
    now.web().onShouldStartLoadWithRequest({ url: "about:blank" }),
    true,
  );
  act(() => now.renderer.unmount());
});

test("one Amazon Now page that reports its start again and again is no reload", () => {
  for (const background of [true, false]) {
    const now = nowSetup({ background });
    now.load(nowHomePage);
    for (let i = 0; i < 10; i++) {
      now.event("onLoadStart", nowHomePage);
      // The page's answer: still the same document.
      act(() =>
        now.web().onMessage({
          nativeEvent: { url: nowHomePage, data: "thriftto-document:job:job" },
        }),
      );
    }
    assert.equal(now.unverified.mock.callCount(), 0);
    assert.equal(now.web().source.uri, nowHomePage);
    // Its place is still read.
    now.say("no-control");
    assert.equal(now.web().source.uri, amazonIn);
    act(() => now.renderer.unmount());
  }
});

test("a sign-in at an Amazon Now search never leads to a third page load", () => {
  const { NOW_HOME, NOW_SEARCH } = require("../bridge.ts");
  const listing = `${NOW_SEARCH}&searchKeyword=milk`;
  const signIn = "https://www.amazon.in/ap/signin";
  // Where each sign-in shows itself, and what the app has loaded by the end.
  const home = [NOW_HOME, listing];
  for (const ios of [true, false])
    for (const [ways, expected] of [
      [["sheet", "sheet"], home],
      [["sheet", "redirect"], home],
      [["redirect", "sheet"], home],
      [["redirect", "redirect"], home],
      // The store has opened its results page itself.
      [["results", "sheet"], home],
      [["results", "redirect"], home],
    ] as const) {
      const report = test.mock.fn();
      const { renderer, find } = renderScreen(
        "Stores",
        {
          jobs: [
            {
              kind: "search",
              id: "a",
              provider: "amazon-now",
              url: NOW_HOME,
              storefrontQuery: "milk",
            },
          ],
          report,
        },
        {
          "./ui": { design: { ios }, palette: {} },
          "./capture.bundle": require("../capture.bundle.ts"),
          "./bridge": {
            ...require("../bridge.ts"),
            bridge: () => ({
              allows: (url: string) => url !== signIn,
              commit: () => true,
              renew() {},
              script: (code: string) => code,
              accept: (_: string, data: string) => data,
              invalidate() {},
            }),
          },
        },
        "HiddenPages",
      );
      const loads: string[] = [];
      const load = (url: string) => {
        loads.push(url);
        act(() => find("web").props.onLoadStart({ nativeEvent: { url } }));
      };
      load(find("web").props.source.uri);
      for (const way of ways) {
        const web = find("web").props;
        const url = loads.at(-1);
        if (way === "results") load(listing);
        else if (way === "redirect")
          act(() => {
            web.onShouldStartLoadWithRequest({ url: signIn, isTopFrame: true });
          });
        else {
          // As the page's script marks it: never on the results page.
          const sheet = url === NOW_HOME || undefined;
          const data = JSON.stringify({ page: "login", sheet });
          act(() => web.onMessage({ nativeEvent: { url, data } }));
        }
        if (find("web").props.source.uri !== web.source.uri)
          load(find("web").props.source.uri);
      }
      const name = `${ios ? "iOS" : "Android"} ${ways.join(", ")}`;
      assert.deepEqual(loads, expected, name);
      const last = report.mock.calls.at(-1)?.arguments[1];
      assert.ok(last.type === "message" || last.reason === "login", name);
      act(() => renderer.unmount());
    }
});

test("Done on a page the store moved on to runs no script that traces the page", () => {
  const zepto = zeptoPage({}, true);
  zepto.load();
  assert.match(zepto.scripts.at(-1) ?? "", /trace:/);
  zepto.answer("manual");
  const url = `${zepto.uri}item/1`;
  act(() => {
    zepto.web().onShouldStartLoadWithRequest({ url, isTopFrame: true });
  });
  zepto.load(url);
  zepto.press("Done with Zepto");
  assert.ok(zepto.scripts.at(-1)?.includes(JSON.stringify(url)));
  assert.doesNotMatch(zepto.scripts.at(-1) ?? "", /trace:/);
  act(() => zepto.renderer.unmount());
});

test("in every store and mode the page starts right under the bar, with one short line at most and one slim strip below", () => {
  const { STORES } = require("../capture.ts") as typeof import("../capture.ts");
  const { ADDRESS_PAGES } =
    require("../search.ts") as typeof import("../search.ts");
  const { accountPages } =
    require("../session.ts") as typeof import("../session.ts");
  type Shown = {
    type: string;
    props: Record<string, unknown>;
    children: (Shown | string)[] | null;
  };
  const all = (node: Shown | string): Shown[] =>
    typeof node === "string"
      ? []
      : [node, ...(node.children ?? []).flatMap(all)];
  const words = (node: Shown) =>
    all(node)
      .filter((n) => n.type === "Text")
      .map((n) => (n.children ?? []).join(""));
  const style = (node: Shown) =>
    iosNative.StyleSheet.flatten(node.props.style) as {
      height?: number;
      position?: string;
    };
  let strips = 0;
  for (const provider of Object.keys(STORES) as (keyof typeof STORES)[])
    for (const [mode, uri, extra, checked] of [
      ["session", accountPages[provider] ?? STORES[provider].start],
      ["session", STORES[provider].start],
      ["address", ADDRESS_PAGES[provider] ?? STORES[provider].start],
      ["connect", STORES[provider].start],
      ["connect", STORES[provider].start, { optional: true }],
      ["fix", STORES[provider].start],
      ["buy", STORES[provider].start],
      [
        "checkout",
        cart.CHECKOUT_PAGES[provider]?.url ?? STORES[provider].start,
      ],
      ["checkout", STORES[provider].start, {}, "cart"],
    ] as const)
      for (const ends of ["loaded", "refused", "broken"]) {
        const { renderer, find } = renderScreen(
          "Stores",
          {
            page: { provider, uri, mode, ...extra },
            pin: "110001",
            locality: "Sample Area, Sample City",
            unverified: () => {},
            reduced: true,
            reconcile: checked ? () => {} : undefined,
          },
          {
            fontScale: 3.571,
            "./capture.bundle": require("../capture.bundle.ts"),
            "./session": require("../session.ts"),
          },
          "StorePage",
          false,
          { injectJavaScript: () => {} },
        );
        const event = { nativeEvent: { url: uri, statusCode: 429 } };
        const look = () => {
          const what = `${provider} ${mode} ${ends}`;
          const [screen] = all(renderer.toJSON() as unknown as Shown).filter(
            (n) => n.type === "SafeArea",
          );
          // The price check's hidden pages lie over the screen and take no room.
          const parts = ((screen?.children ?? []) as Shown[]).filter(
            (n) => style(n).position !== "absolute",
          );
          const bar = parts.findIndex((n) => n.type === "bar");
          const web = parts.findIndex((n) =>
            all(n).some((x) => x.type === "web"),
          );
          assert.equal(web, bar + 1, `${what}: nothing between bar and page`);
          const [, line, ...more] = words(parts[bar] as Shown).filter(
            (text) => !/^(Done|Retry|Open\sexternally)$/.test(text),
          );
          assert.deepEqual(more, [], what);
          assert.ok((line ?? "").length <= 40, `${what}: ${line}`);
          const [hint] = all(parts[bar] as Shown).filter(
            (n) => n.type === "Text" && n.children?.[0] === line,
          );
          if (hint) {
            // Only an error may take a second line, and nothing is shrunk to fit.
            assert.equal(
              hint.props.numberOfLines,
              /^(Couldn’t|Instamart doesn’t)/.test(line ?? "") ? 2 : 1,
              `${what}: ${line}`,
            );
            assert.equal(hint.props.adjustsFontSizeToFit, undefined);
            const grows = Number(hint.props.maxFontSizeMultiplier);
            assert.ok(grows > 1 && grows <= 1.2);
            assert.ok(hint.props.accessibilityLabel);
          }
          // What stands below is inside the one part that keeps clear of the phone's home bar.
          const [foot, ...others] = parts.slice(web + 1);
          assert.ok(foot && !others.length, what);
          assert.equal(foot.type, "SafeArea", what);
          assert.equal(String(foot.props.edges), "bottom", what);
          assert.equal(style(foot).height, undefined, what);
          const below = (foot.children ?? []) as Shown[];
          // With a payment in doubt the words and the way back stand over the cart's button.
          const doubt =
            mode === "checkout" &&
            words(foot)
              .join()
              .match(/pay again/);
          // JioMart's cart has one row more, to open it anew.
          const again = words(foot).includes("Open JioMart’s cart again");
          if (again) assert.ok(what.startsWith("jiomart checkout") && !doubt);
          assert.equal(below.length <= 1, !((doubt || again) && checked), what);
          assert.equal(
            "borderTopWidth" in style(foot),
            !!doubt || again || (below.length === 1 && !checked),
            `${what}: a line on top of the strip only`,
          );
          for (const strip of below) {
            strips++;
            if (doubt && strip === below[0]) {
              // What a user who may have paid must know is never cut: that strip grows.
              assert.equal(style(strip).height, undefined, what);
              for (const text of all(strip).filter((n) =>
                /pay again/.test(String(n.children?.[0])),
              ))
                assert.equal(text.props.numberOfLines, undefined, what);
            } else assert.equal(style(strip).height, 44, what);
            assert.ok(all(strip).filter((n) => n.props.onPress).length <= 1);
            for (const text of all(strip).filter((n) => n.type === "Text"))
              assert.ok(Number(text.props.maxFontSizeMultiplier) <= 1.2);
          }
          return below.flatMap(words);
        };
        look();
        if (ends === "refused") act(() => find("web").props.onHttpError(event));
        if (!renderer.root.findAll((n) => String(n.type) === "web").length) {
          // The pause after a refusal has no page: one button in the bar, one in its place.
          assert.equal(`${provider} ${ends}`, "instamart refused");
          renderer.root.findByProps({ accessibilityLabel: "Retry Instamart" });
          act(() => renderer.unmount());
          continue;
        }
        if (ends === "broken") act(() => find("web").props.onError(event));
        else act(() => find("web").props.onLoad(event));
        const said = look();
        if (checked) {
          assert.match(
            said.join("|").replace("Open JioMart’s cart again|", ""),
            ends === "loaded"
              ? /^I checked my cart on [^|]+$/
              : /pay again\.\|Back to [^|]+\|(I checked my cart on [^|]+|[^|]+ isn’t loaded)$/,
          );
        } else if (ends === "broken")
          assert.match(
            said[0] ?? "",
            mode === "checkout"
              ? /^This page didn’t load.*before you pay again\.$/
              : /^Couldn’t load/,
          );
        if (ends === "refused" && mode === "session" && accountPages[provider])
          if (uri === accountPages[provider])
            assert.deepEqual(said, ["The store blocked this search", "Retry"]);
        if (ends === "loaded" && mode === "session") assert.deepEqual(said, []);
        act(() => renderer.unmount());
      }
  assert.ok(strips > 0);
});

test("at the largest text no word breaks in an open page's bar on a 320-point phone, and normal text is left alone", () => {
  // Widths in points at normal size, measured in Android's Roboto and in Inter, close to the iPhone's font.
  // The longest word of a title, the widest word of each button.
  const phones = [
    { ios: false, title: 105.1, Open: 66.3, Done: 32.4, Retry: 33.4 },
    { ios: true, title: 103.2, Open: 72, Done: 35.7, Retry: 36.7 },
  ];
  const { STORES } = require("../capture.ts") as typeof import("../capture.ts");
  const cap = (node: { props: Record<string, unknown> }) =>
    Number(node.props.maxFontSizeMultiplier);
  const open = (
    provider: keyof typeof STORES,
    mode: string,
    fontScale: number,
  ) => {
    return renderScreen(
      "Stores",
      {
        page: { provider, uri: STORES[provider].start, mode },
        pin: "110001",
        unverified: () => {},
        reduced: true,
      },
      {
        fontScale,
        "./capture.bundle": require("../capture.bundle.ts"),
        "./session": require("../session.ts"),
      },
      "StorePage",
      false,
      { injectJavaScript: () => {} },
    );
  };
  for (const fontScale of [1, 1.15, 1.3, 2, 3.571])
    for (const [provider, mode, words, full] of [
      [
        "bigbasket",
        "checkout",
        "Open externally",
        "Open BigBasket basket outside thriftto",
      ],
      ["bigbasket", "address", "Done", "Done with BigBasket"],
      ["instamart", "address", "Done", "Done with Instamart"],
      ["instamart", "address", "Retry", "Retry Instamart"],
    ] as const) {
      const { renderer, find } = open(provider, mode, fontScale);
      const what = `${provider} ${words} at ${fontScale}`;
      const large = fontScale > 1.15;
      if (words === "Retry")
        act(() =>
          find("web").props.onHttpError({
            nativeEvent: { url: STORES[provider].start, statusCode: 429 },
          }),
        );
      const title = renderer.root.findByProps({ accessibilityRole: "header" });
      assert.equal(title.props.numberOfLines, large ? 2 : undefined, what);
      assert.equal(title.props.ellipsizeMode ?? "tail", "tail");
      assert.equal(title.props.adjustsFontSizeToFit, undefined);
      const button = renderer.root.findByProps({ accessibilityLabel: full });
      const [label] = button.findAll((n) => String(n.type) === "Text");
      assert.ok(label, what);
      assert.equal(label.props.adjustsFontSizeToFit, undefined);
      assert.equal(
        label.props.children,
        large ? words.replace(" ", "\n") : words,
        what,
      );
      // Nothing is held back until text is larger than normal.
      assert.ok(cap(title) >= 1.15 && cap(label) >= 1.15, what);
      if (large)
        for (const phone of phones) {
          const target = phone.ios ? 44 : 48;
          const wide =
            words === "Open externally"
              ? phone.Open * Math.min(fontScale, cap(label))
              : phone[words] * Math.min(fontScale, cap(label)) + 32;
          // The bar's margins and padding, its two gaps and the close button.
          const room = 320 - 48 - 16 - target - Math.max(target, wide);
          assert.ok(
            phone.title * Math.min(fontScale, cap(title)) <= room,
            `${what}, ${phone.ios ? "iPhone" : "Android"}: ${room} left`,
          );
        }
      act(() => renderer.unmount());
    }
});

test("another site's address in the bar stays whole at the largest text", () => {
  const { STORES } = require("../capture.ts") as typeof import("../capture.ts");
  const host = "accounts.a-long-name-in-front.example.com";
  const { renderer, find } = renderScreen(
    "Stores",
    {
      page: {
        provider: "bigbasket",
        uri: STORES.bigbasket.start,
        mode: "checkout",
      },
      reduced: true,
    },
    {
      fontScale: 3.571,
      "./capture.bundle": require("../capture.bundle.ts"),
      "./session": require("../session.ts"),
    },
    "StorePage",
    false,
    { injectJavaScript: () => {} },
  );
  act(() =>
    find("web").props.onLoadStart({ nativeEvent: { url: `https://${host}/` } }),
  );
  const title = renderer.root.findByProps({ accessibilityRole: "header" });
  assert.equal(title.props.children, host);
  assert.equal(title.props.numberOfLines, undefined);
  act(() => renderer.unmount());
});

test("a long place ends in dots after the words that say what to do, on one line", () => {
  const zepto = zeptoPage({ locality: "Banjara Hills Road No. 12, Hyderabad" });
  zepto.load();
  zepto.answer("manual");
  const { props } = zepto.renderer.root.findByProps({
    accessibilityLabel:
      "Finish location on Zepto. Choose Banjara Hills Road No. 12, Hyderabad and tap Done.",
  });
  assert.equal(
    props.children,
    "Tap Done after picking Banjara Hills Road No. 12",
  );
  assert.equal(props.numberOfLines, 1);
  assert.equal(props.adjustsFontSizeToFit, undefined);
  // Cut at the end, which is also what a phone does by itself.
  assert.equal(props.ellipsizeMode ?? "tail", "tail");
  act(() => zepto.renderer.unmount());
});

test("at checkout a refused or broken page can't be answered with I checked my cart, and the bar doesn't say to pay there", () => {
  const wrong: string[] = [];
  for (const [provider, { url: uri }] of Object.entries(cart.CHECKOUT_PAGES))
    for (const answer of [403, 429, 500, 503, "check"] as const) {
      const { renderer, find } = renderScreen(
        "Stores",
        { page: { provider, mode: "checkout", uri }, reconcile: () => {} },
        { "./capture.bundle": require("../capture.bundle.ts") },
        "StorePage",
        false,
        { injectJavaScript: () => {} },
      );
      const web = () => find("web").props;
      const url = answer === "check" ? `${new URL(uri).origin}/challenge` : uri;
      act(() => web().onLoadStart({ nativeEvent: { url } }));
      if (answer !== "check")
        act(() =>
          web().onHttpError({ nativeEvent: { url, statusCode: answer } }),
        );
      // The store's error page is a page too, so its end is reported.
      act(() => web().onLoad({ nativeEvent: { url } }));
      const { disabled } = renderer.root.find((node) =>
        /^I checked my cart on/.test(node.props.accessibilityLabel ?? ""),
      ).props;
      if (!disabled) wrong.push(`${provider} ${answer}: button`);
      if (/choose payment and pay/.test(JSON.stringify(renderer.toJSON())))
        wrong.push(`${provider} ${answer}: words`);
      act(() => renderer.unmount());
    }
  assert.deepEqual(wrong, []);
});

test("at checkout only a good page's own load makes I checked my cart work again, and a good cart stays as it was", () => {
  const checked = "I checked my cart on Blinkit";
  for (const ios of [true, false]) {
    const ui = checkout(ios, { props: { reconcile() {} } });
    const off = () =>
      ui.renderer.root.findByProps({ accessibilityLabel: checked }).props
        .disabled;
    const fails = (url: string, statusCode: number) => {
      const error = { nativeEvent: { url, statusCode } };
      // Android tells the error before it says that the page begins.
      if (ios) ui.starts(url);
      act(() => ui.web().onHttpError(error));
      if (!ios) ui.starts(url);
      ui.loads(url);
    };
    ui.at(ui.uri);
    assert.equal(off(), false);
    assert.doesNotMatch(ui.text(), /problem|check you first/);
    for (const statusCode of [401, 403, 405, 429, 500, 503]) {
      fails(ui.uri, statusCode);
      assert.equal(off(), true, `${statusCode}`);
      assert.match(ui.text(), /This page has a problem\./);
      // The page that failed moves on itself: that brings no cart.
      if (!ios) ui.starts(`${ui.uri}#a`);
      ui.loads(`${ui.uri}#a`);
      assert.equal(off(), true, `${statusCode}, moved`);
      ui.at(ui.uri);
      assert.equal(off(), false, `${statusCode}, then the cart`);
      assert.doesNotMatch(ui.text(), /problem/);
    }
    ui.at("https://blinkit.com/challenge");
    assert.equal(off(), true);
    assert.match(ui.text(), /Blinkit wants to check you first\./);
    ui.at(ui.uri);
    assert.equal(off(), false);
    assert.doesNotMatch(ui.text(), /check you first/);
    // A bank's own check is the payment's, and no trouble.
    ui.at("https://acs.bank.example/challenge");
    assert.doesNotMatch(ui.text(), /check you first/);
    ui.at(ui.uri);
    assert.equal(off(), false);
    act(() => ui.renderer.unmount());
  }
});

test("the store list counts six stores and ends with Instamart outside thriftto", () => {
  const open = test.mock.fn();
  const confirmExternal = test.mock.fn();
  const { renderer, press } = renderScreen(
    "Stores",
    {
      open,
      states: { instamart: "connected" },
      results: {},
      connected: ["blinkit"],
      after: "zepto",
      reduced: true,
    },
    {
      "./ui": {
        palette: {},
        design: { target: 44 },
        Button: "button",
        Icon: "icon",
        Sheet: "sheet",
        StoreMark: "store",
        confirmExternal,
      },
    },
    "ConnectStores",
  );
  const labels = renderer.root
    .findAll((node) => String(node.type) === "button")
    .map((node) => node.props.accessibilityLabel);
  assert.equal(labels.at(-1), "Open Instamart outside thriftto");
  assert.equal(labels.filter((label) => label.includes("Instamart")).length, 1);
  assert.ok(labels.includes("Connect next: BigBasket"));
  press("Open Instamart outside thriftto");
  assert.equal(
    confirmExternal.mock.calls[0]?.arguments[0],
    STORES.instamart.start,
  );
  assert.equal(open.mock.callCount(), 0);
  act(() => renderer.unmount());
});

test("a saved Instamart is no connected store any more, and stays saved", async () => {
  const saved = {
    blinkit: "connected",
    instamart: "connected",
    scope: "home",
    placeRule: 3,
    unshown: ["instamart"],
  };
  let stored = JSON.stringify(saved);
  const { renderer, find } = renderScreen(
    "Stores",
    { area: { scope: "home", locality: "Test City", pin: "560001" } },
    {
      "@react-native-async-storage/async-storage": {
        multiGet: async (keys: string[]) =>
          keys.map((key, i) => [key, i ? null : stored]),
        setItem: async (_: string, value: string) => {
          stored = value;
        },
      },
    },
    "useConnected",
  );
  await act(async () => {});
  const { connected, waking, unshown, elsewhere } = find("store-state").props;
  assert.deepEqual(
    [connected, waking, unshown, elsewhere].map((list) => [...list]),
    [["blinkit"], ["blinkit"], ["blinkit"], ["instamart"]],
  );
  act(() => find("store-state").props.record("zepto", "address"));
  await act(async () => {});
  assert.deepEqual(JSON.parse(stored), { ...saved, zepto: "address" });
  act(() => renderer.unmount());
});

test("a cart line from Instamart stays, says why it doesn't count and opens nothing inside thriftto", () => {
  const line = {
    ...offer,
    provider: "instamart" as const,
    productId: "SAMPLE1234",
    productUrl: "https://www.swiggy.com/instamart/item/SAMPLE1234",
  };
  const locked = { ...line, label: "Curd", productId: "SAMPLE5678" };
  let current = [line, locked]
    .reduce<cart.CartItem[]>((all, item) => cart.addToCart(all, item), [])
    .map((item, i) => (i ? { ...item, uncertain: true as const } : item));
  const opens = test.mock.fn();
  const parts = {
    "./products": { price: String },
    "./Stores": {
      HiddenPages: "jobs",
      OpenOutside: "outside",
      instamartBusy: () => false,
    },
  };
  const { renderer, press } = renderScreen(
    "Cart",
    {
      cart: current,
      connected: ["blinkit"],
      elsewhere: ["instamart"],
      offers: [],
      open: opens,
      update: async (change: (items: typeof current) => typeof current) => {
        current = change(current);
        return true;
      },
    },
    parts,
  );
  const texts = renderer.root
    .findAll((node) => String(node.type) === "Text")
    .map((node) => [node.props.children].flat().join(""));
  for (const text of [
    "Not in the total",
    "Instamart only opens outside thriftto",
    "Without Instamart: 2 items not counted",
    "500 ml",
  ])
    assert.ok(texts.includes(text), text);
  assert.doesNotMatch(texts.join(), /No price for your area|Auto|Pinned/);
  assert.equal(
    renderer.root.findAll((node) => node.props.accessibilityRole === "switch")
      .length,
    0,
  );
  assert.equal(
    renderer.root.findAll((node) => String(node.type) === "outside").length,
    1,
  );
  for (const { props } of renderer.root.findAll(
    (node) => String(node.type) === "button",
  ))
    assert.doesNotMatch(
      props.accessibilityLabel,
      /^(Fix|Check cart|Checkout|Change it|Connect|Refresh)/,
    );
  press("Remove one Milk, 500 ml, Instamart");
  assert.deepEqual(
    current.map((item) => item.productId),
    ["SAMPLE5678"],
  );
  assert.equal(opens.mock.callCount(), 0);
  act(() => renderer.unmount());
  // Beside a line that could be compared, the total also says what holds the comparison back.
  const zepto = {
    ...offer,
    provider: "zepto" as const,
    productId: "12345678-abcd-4123-8abc-123456789abc",
    productUrl:
      "https://www.zepto.com/pn/milk/pvid/12345678-abcd-4123-8abc-123456789abc",
    priceInr: "20",
  };
  const seen = (old: (typeof line)[], offers: ReviewItem[]) => {
    const { renderer } = renderScreen(
      "Cart",
      {
        cart: [offer, ...old].reduce<cart.CartItem[]>(
          (all, item) => cart.addToCart(all, item),
          [],
        ),
        connected: ["blinkit", "zepto"],
        elsewhere: ["instamart"],
        offers,
      },
      parts,
    );
    const words = renderer.root
      .findAll((node) => String(node.type) === "Text")
      .map((node) => [node.props.children].flat().join(""));
    act(() => renderer.unmount());
    return {
      without: words.filter((text) => text.startsWith("Without")),
      plan: words.some((text) => text.startsWith("All from")),
    };
  };
  const both = [offer, zepto];
  assert.deepEqual(seen([], both), { without: [], plan: true });
  assert.deepEqual(seen([line], both), {
    without: [
      "Without Instamart: 1 item not counted. Remove it to compare the rest.",
    ],
    plan: false,
  });
  assert.deepEqual(seen([line, locked], both), {
    without: [
      "Without Instamart: 2 items not counted. Remove them to compare the rest.",
    ],
    plan: false,
  });
  assert.deepEqual(seen([line], []), {
    without: ["Without Instamart: 1 item not counted"],
    plan: false,
  });
});
