import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { build, buildSync } from "esbuild";
import {
  createContext,
  createElement as h,
  useContext,
  useEffect,
} from "react";
import { act, create } from "react-test-renderer";
import { CHECKING } from "../shopping.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const settings = {
  entryPoints: [require.resolve("../App.tsx")],
  resolveExtensions: [".ts", ".tsx", ".js"],
  loader: { ".png": "empty" },
  bundle: true,
  write: false,
  packages: "external",
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  define: {
    __DEV__: "false",
    "process.env.EXPO_PUBLIC_PRICES_ENDPOINT": '"https://example.invalid"',
  },
};
/**
 * Grocery alone, as with the Rides switch for "coming soon" off: these tests have no tab library.
 * The shipped bar is in rides-soon.test.mjs.
 */
const app = () => {
  bundles.app ??= buildSync(settings).outputFiles[0].text.replace(
    "var RIDES_SOON = true;",
    "var RIDES_SOON = false;",
  );
  let code = bundles.app;
  if (!byHand) code = switched(code, "BY_HAND");
  if (inside) code = switched(code, "OUTSIDE");
  return code;
};
const switched = (code, name) => {
  const changed = code.replace(
    // At the start of a line: the scripts for the stores' pages are text in this code, and have a copy of their own.
    new RegExp(`^( *(?:var )?${name} = )\\[.*?\\];`, "ms"),
    "$1[];",
  );
  assert.notEqual(changed, code, "the switch has moved");
  return changed;
};
const bundles = {};
let byHand = true;
let inside = false;
/**
 * The automatic steps on Zepto, Blinkit and Flipkart Minutes, which are switched off in confirm-area.ts but still there:
 * for the rest of a test file, or of the test that is given.
 */
export function withAutomaticSteps(t) {
  byHand = false;
  t?.after(() => {
    byHand = true;
  });
}
/** Instamart as one of the compared stores, with OUTSIDE in capture.ts empty: for a file, or for the test that is given. */
export function withInstamart(t) {
  inside = true;
  t?.after(() => {
    inside = false;
  });
}
/** With the Shop and Rides tabs of `modes`, and the real tab and screen libraries. */
const tabbedApp = async (modes, define) => {
  bundles[modes] ??= build({
    ...settings,
    define: { ...settings.define, ...define },
    resolveExtensions: [".ts", ".tsx", ".native.js", ".js"],
    packages: "bundle",
    external: [
      "react",
      "react/*",
      "react-native",
      "react-native/*",
      "react-native-safe-area-context",
      "react-native-svg",
      "react-native-webview",
      "expo*",
      "@react-native-async-storage/*",
    ],
    plugins: [
      {
        name: "modes",
        setup: ({ onResolve }) =>
          onResolve({ filter: /^\.\/modes$/ }, () => ({
            path: require.resolve(modes),
          })),
      },
    ],
  });
  return (await bundles[modes]).outputFiles[0].text;
};
/** The app as if its stores had been set up since it was opened, not before: their places are read. */
const sameRun = (code) => {
  const changed = code.replace("setAsleep(counted", "setAsleep([]");
  assert.notEqual(
    changed,
    code,
    "the app no longer doubts its stores at the start",
  );
  return changed;
};
const noop = () => {};
const subscribe = () => ({ remove: noop });
const watching = new Set();
const backs = [];
const announced = [];
const native = {
  Platform: { OS: "ios" },
  Easing: { out: noop, bezier: noop },
  Appearance: { getColorScheme: () => "light" },
  AccessibilityInfo: {
    announceForAccessibility: (text) => announced.push(text),
    sendAccessibilityEvent: noop,
    isReduceMotionEnabled: async () => true,
    addEventListener: subscribe,
  },
  BackHandler: {
    exitApp: noop,
    addEventListener: (_, listener) => {
      backs.push(listener);
      return { remove: () => backs.splice(backs.indexOf(listener), 1) };
    },
  },
  AppState: {
    addEventListener: (_, listener) => {
      watching.add(listener);
      return { remove: () => watching.delete(listener) };
    },
  },
  Keyboard: { dismiss: noop },
  StyleSheet: {
    create: (x) => x,
    flatten: (x) => Object.assign({}, ...[x].flat(Number.POSITIVE_INFINITY)),
    hairlineWidth: 1,
  },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  Animated: {
    Value: class {
      setValue() {}
      interpolate() {
        return 0;
      }
    },
    View: "View",
  },
  FlatList: ({
    ListHeaderComponent,
    ListFooterComponent,
    data,
    renderItem,
    keyExtractor,
  }) =>
    h(
      "List",
      null,
      ListHeaderComponent,
      ...data.map((item, index) =>
        h(
          "Row",
          { key: keyExtractor(item, index) },
          renderItem({ item, index }),
        ),
      ),
      ListFooterComponent,
    ),
};
for (const name of [
  "Pressable",
  "TextInput",
  "ScrollView",
  "Modal",
  "KeyboardAvoidingView",
  "StatusBar",
  "View",
  "Text",
  "Image",
  "ActivityIndicator",
  "Switch",
])
  native[name] = name;

const insets = createContext({ top: 47, right: 0, bottom: 34, left: 0 });
const animation = { start: (done) => done?.({ finished: true }) };
/** The screen library's own native views, by their names. */
const screenViews = new Set();
const codegenNativeComponent = (name) => {
  screenViews.add(name);
  return name;
};
/** What the tab and screen libraries ask of React Native beyond the app. */
const tabsNative = {
  Platform: Object.assign(native.Platform, {
    Version: "26",
    select: (of) => of[native.Platform.OS] ?? of.default,
  }),
  StyleSheet: { ...native.StyleSheet, absoluteFill: {} },
  Animated: {
    ...native.Animated,
    Value: class extends native.Animated.Value {
      stopAnimation() {}
    },
    createAnimatedComponent: (of) => of,
    timing: () => animation,
    parallel: () => animation,
  },
  Dimensions: {
    get: () => ({ width: 390, height: 844 }),
    addEventListener: subscribe,
  },
  Easing: { ...native.Easing, in: noop, inOut: noop },
  I18nManager: { getConstants: () => ({ isRTL: false }) },
  Keyboard: { ...native.Keyboard, addListener: subscribe },
  codegenNativeComponent,
  codegenNativeCommands: () => ({}),
  UIManager: { getViewManagerConfig: () => ({}) },
  TurboModuleRegistry: { get: noop, getEnforcing: noop },
  Linking: { addEventListener: subscribe, getInitialURL: async () => null },
  useColorScheme: () => "light",
};

/** A test may set `OS` before it launches the app. */
export const platform = native.Platform;

/** Every address a store page was mounted with or sent to, in order, since the app was launched. */
const loads = [];
function Web(props) {
  useEffect(() => {
    if (props.source.uri) loads.push(props.source.uri);
  }, [props.source.uri]);
  return h("Web", props);
}

/** A real Response reads its body some turns later, sometimes after the step that asked for it. */
const reply = (body, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

export async function launch(
  t,
  first = false,
  stores = ["blinkit", "zepto"],
  replay,
  {
    area = { pin: "560001", locality: "Test City" },
    /** What the phone kept from an earlier start. */
    kept,
    /** The saved stores were connected before the app was opened. Otherwise they stand for stores set up since. */
    restarted = !!kept,
    /** What the map says of the point the user picks. */
    picked = { city: "Test City", postcode: "560002" },
    /** A made-up site: hears every script that is put into a store's page. */
    injected = noop,
    /** Every switch on: what of React Native differs from the other tests, `{}` for nothing. */
    tabs,
    /** With `tabs`: the file that stands for shell/modes.ts, and what that build fixes besides. */
    modes = "./tabs-modes.ts",
    define,
    /** A made-up service: what it gives for an address, if the address is its own. */
    answer = noop,
    /** Stands for the web view. */
    WebView = Web,
  } = {},
) {
  if (!replay && !kept)
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:00:00Z"),
    });
  // Without this the lookup of a store's position asks the real service. Its late answer clears a timer of a later test.
  if (!replay && !globalThis.fetch.mock)
    t.mock.method(globalThis, "fetch", async () => reply(null, 404));
  const saved = kept ?? new Map();
  const scope = randomUUID();
  if (!first && !kept) {
    saved.set("thriftto.confirmedPin", JSON.stringify({ ...area, scope }));
    saved.set(
      "thriftto.storeAccess",
      JSON.stringify({
        scope,
        placeRule: 3,
        unshown: [],
        ...Object.fromEntries(stores.map((store) => [store, "connected"])),
      }),
    );
  }
  /** Every key the app asked the phone's storage for. */
  const read = [];
  const storage = {
    getAllKeys: async () => [...saved.keys()],
    getItem: async (k) => {
      read.push(k);
      return saved.get(k) ?? null;
    },
    setItem: async (k, v) => {
      saved.set(k, v);
    },
    removeItem: async (k) => saved.delete(k),
    multiGet: async (keys) => keys.map((k) => [k, saved.get(k) ?? null]),
  };
  const alerts = [],
    requests = [];
  loads.length = 0;
  const deps = {
    "react-native": {
      ...native,
      FlatList: (props) => {
        replay?.list(props.data);
        return native.FlatList(props);
      },
      ...(tabs && { ...tabsNative, ...tabs }),
      Alert: {
        alert: (title, note, buttons) => alerts.push({ title, note, buttons }),
      },
    },
    "react-native-safe-area-context": {
      SafeAreaProvider: "Provider",
      SafeAreaView: "Safe",
      ...(tabs && {
        SafeAreaInsetsContext: insets,
        useSafeAreaInsets: () => useContext(insets),
      }),
    },
    // Only the tabs use them, and only with a switch on.
    "@react-navigation/bottom-tabs": { createBottomTabNavigator: noop },
    "@react-navigation/native": { DefaultTheme: { fonts: {} } },
    "react-native-screens": { enableScreens: noop },
    "react-native-webview": { WebView: replay?.WebView ?? WebView },
    "react-native-svg": Object.assign(() => null, {
      Path: "Path",
      Defs: "Defs",
      RadialGradient: "RadialGradient",
      Rect: "Rect",
      Stop: "Stop",
    }),
    "@react-native-async-storage/async-storage": storage,
    "expo-secure-store": {
      getItemAsync: storage.getItem,
      setItemAsync: storage.setItem,
      deleteItemAsync: storage.removeItem,
    },
    "expo-crypto": {
      randomUUID,
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      digestStringAsync: async (kind, text) =>
        createHash(kind).update(text).digest("hex"),
    },
    "expo-glass-effect": {
      isGlassEffectAPIAvailable: () => false,
      isLiquidGlassAvailable: () => false,
    },
    "expo-haptics": {
      selectionAsync: async () => {},
      notificationAsync: async () => {},
      NotificationFeedbackType: { Success: "success" },
    },
    "expo-location": {},
    "expo-system-ui": { setBackgroundColorAsync: async () => {} },
    "expo/fetch": {
      fetch: async (url, options) => {
        const own = answer(String(url));
        if (own) return reply(own);
        if (String(url).endsWith("/assist")) {
          const body = JSON.parse(options.body);
          if (body.task === "status") return reply({ available: true });
          requests.push(body);
          return reply({ error: "assistant budget reached" }, 503);
        }
        if (String(url).includes("reverse"))
          return reply({
            lat: 12,
            lon: 77,
            address: {
              country_code: "in",
              ...picked,
            },
          });
        return reply(null, 404);
      },
    },
  };
  const module = { exports: {} };
  const code = tabs ? await tabbedApp(modes, define) : app();
  new Function(
    "module",
    "require",
    "requestAnimationFrame",
    restarted ? code : sameRun(code),
  )(
    module,
    (id) =>
      deps[id] ?? (tabs && id.startsWith("react-native/") ? {} : require(id)),
    (run) => setTimeout(run),
  );
  // The tab library goes on without the screen library when that fails to load, and says nothing.
  if (tabs) assert.ok(screenViews.has("RNSScreen"));
  let root;
  const scripts = new Map();
  await act(async () => {
    root = create(h(module.exports.default), {
      createNodeMock: ({ type, props }) =>
        type === "Web"
          ? {
              injectJavaScript: (s) => {
                scripts.set(props.source.uri, s);
                injected(s, props.source.uri);
              },
            }
          : { scrollToOffset: noop, focus: noop, measure: noop },
    });
  });
  t.after(async () => act(async () => root.unmount()));
  const hosts = () => root.root.findAll((n) => typeof n.type === "string");
  /** The texts of each card with a price. */
  const tiles = () =>
    root.root
      .findAllByType("Row")
      .map((row) => row.findAllByType("Text").map((n) => n.props.children))
      .filter((tile) => tile.some((text) => /^₹\d/.test(text)));
  const texts = (nodes) =>
    nodes
      .filter((n) => n.type === "Text")
      .map((n) => [n.props.children].flat().join(""))
      .join(" | ");
  const labels = () =>
    hosts()
      .map((n) => n.props.accessibilityLabel)
      .filter(Boolean);
  const label = (pattern) => {
    const node = hosts().find((n) =>
      typeof pattern === "string"
        ? n.props.accessibilityLabel === pattern
        : pattern.test(n.props.accessibilityLabel ?? ""),
    );
    assert.ok(node, `${pattern} missing: ${labels().join(" | ")}`);
    return node.props;
  };
  const press = async (pattern) => {
    const btn = label(pattern);
    assert.ok(!btn.disabled, String(pattern));
    await act(async () => {
      btn.onPress();
    });
  };
  const change = async (name, value) =>
    act(async () => label(name).onChangeText(value));
  const tick = async (ms) => act(async () => t.mock.timers.tick(ms));
  const webs = () =>
    hosts()
      .filter((n) => n.type === "Web")
      .map((n) => n.props);
  async function load(web) {
    const url = web.source.uri;
    const event = { nativeEvent: { url } };
    await act(async () => {
      web.onLoadStart?.(event);
      web.onLoad?.(event);
    });
    return scripts.get(url) ?? web.injectedJavaScript;
  }
  const send = async (web, data) =>
    act(async () =>
      web.onMessage({
        nativeEvent: { url: web.source.uri ?? web.source.baseUrl, data },
      }),
    );
  async function capture(store, candidates = [], page = "ok", session) {
    const web = webs().find(
      // Amazon Now searches from its home page, so its address carries no query.
      (w) =>
        w.source.uri.includes(store) &&
        (w.source.uri.includes("?") || store === "amazon"),
    );
    assert.ok(
      web,
      webs()
        .map((w) => w.source.uri)
        .join(","),
    );
    const loaded = await load(web);
    // Amazon Now's own page has the same address, so its script may be the one kept for it.
    const script = web.injectedJavaScript?.includes("const context=")
      ? web.injectedJavaScript
      : loaded;
    const context = JSON.parse(
      /const context=(.*?);/.exec(script)?.[1] ?? "null",
    );
    assert.ok(context, "missing capture channel");
    await send(
      web,
      JSON.stringify({
        ...context,
        data:
          typeof candidates === "string"
            ? candidates
            : JSON.stringify({
                type: "thriftto-capture",
                page,
                candidates,
                session,
                // No products stands for the store's own "nothing found".
                ...(page === "ok" &&
                  !candidates.length && {
                    diagnostic: { cards: 0, reason: "notProduct", empty: true },
                  }),
              }),
      }),
    );
  }
  async function search(words = "milk") {
    await change("Search groceries", words);
    await press("Compare prices");
  }
  return {
    /** The phone ends the app. What is saved stays. */
    quit: () => act(async () => root.unmount()),
    alerts,
    loads,
    read,
    script: (url) => scripts.get(url),
    storage,
    saved,
    /** What the app hands to its store list. */
    list: () => root.root.find((n) => n.type?.name === "ConnectStores").props,
    /** What the tabs tell Grocery. */
    tab: () => root.root.find((n) => n.type?.name === "Compare").props.tab,
    requests,
    /** What a screen reader was told, in all tests of this file. */
    announced,
    search,
    labels,
    label,
    press,
    change,
    tick,
    /** The phone puts the app in the background or shows it again. */
    appState: (state) =>
      act(async () => {
        for (const listener of [...watching]) listener(state);
      }),
    /** Android's Back goes to the newest listener first. Whether one took it; else the app closes. */
    back: async () => {
      let taken = false;
      await act(async () => {
        taken = backs.toReversed().some((listener) => listener());
      });
      return taken;
    },
    hosts,
    webs,
    load,
    send,
    capture,
    /** A price that counts: one that is marked while its store's place is read doesn't. */
    hasPriceTile: () => tiles().some((tile) => !tile.includes(CHECKING)),
    /** The texts of each card whose price is marked so. */
    markedTiles: () => tiles().filter((tile) => tile.includes(CHECKING)),
    /** What is on show, and the longer words a screen reader hears for some of it. */
    text: () =>
      [
        texts(hosts()),
        ...hosts()
          .filter((n) => n.type === "Text" && n.props.accessibilityLabel)
          .map((n) => n.props.accessibilityLabel),
      ].join(" | "),
    /** Each block that a screen reader reads in one go. */
    readTogether: () =>
      hosts()
        .filter((n) => n.props.accessible)
        .map((n) => texts(n.findAll(() => true))),
  };
}
