import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { searchIdentity } from "@thriftto/capture";
import { buildSync } from "esbuild";
import { createElement as h } from "react";
import { act, create } from "react-test-renderer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const code = buildSync({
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
}).outputFiles[0].text;
const noop = () => {};
const subscribe = () => ({ remove: noop });
const native = {
  Platform: { OS: "ios" },
  Easing: { out: noop },
  Appearance: { getColorScheme: () => "light" },
  AccessibilityInfo: {
    announceForAccessibility: noop,
    isReduceMotionEnabled: async () => true,
    addEventListener: subscribe,
  },
  AppState: { addEventListener: subscribe },
  Keyboard: { dismiss: noop },
  StyleSheet: { create: (x) => x, hairlineWidth: 1 },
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

async function launch(t, first = false, stores = ["blinkit", "zepto"]) {
  t.mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.parse("2026-01-01T09:00:00Z"),
  });
  const saved = new Map();
  const scope = randomUUID();
  if (!first) {
    saved.set(
      "thriftto.confirmedPin",
      JSON.stringify({ pin: "560001", locality: "Test City", scope }),
    );
    saved.set(
      "thriftto.storeAccess",
      JSON.stringify({
        scope,
        ...Object.fromEntries(stores.map((store) => [store, "connected"])),
      }),
    );
  }
  const storage = {
    getItem: async (k) => saved.get(k) ?? null,
    setItem: async (k, v) => {
      saved.set(k, v);
    },
    removeItem: async (k) => saved.delete(k),
    multiGet: async (keys) => keys.map((k) => [k, saved.get(k) ?? null]),
  };
  const alerts = [],
    requests = [];
  const deps = {
    "react-native": {
      ...native,
      Alert: {
        alert: (title, note, buttons) => alerts.push({ title, note, buttons }),
      },
    },
    "react-native-safe-area-context": {
      SafeAreaProvider: "Provider",
      SafeAreaView: "Safe",
    },
    "react-native-webview": { WebView: "Web" },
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
    },
    "expo-crypto": { randomUUID },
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
    "expo-system-ui": {},
    "expo/fetch": {
      fetch: async (url, options) => {
        if (String(url).endsWith("/assist")) {
          const body = JSON.parse(options.body);
          if (body.task === "status") return Response.json({ available: true });
          requests.push(body);
          return Response.json(
            { error: "assistant budget reached" },
            { status: 503 },
          );
        }
        if (String(url).includes("reverse"))
          return Response.json({
            lat: 12,
            lon: 77,
            address: {
              country_code: "in",
              city: "Test City",
              postcode: "560002",
            },
          });
        return new Response(null, { status: 404 });
      },
    },
  };
  const module = { exports: {} };
  new Function("module", "require", code)(
    module,
    (id) => deps[id] ?? require(id),
  );
  let app;
  const scripts = new Map();
  await act(async () => {
    app = create(h(module.exports.default), {
      createNodeMock: ({ type, props }) =>
        type === "Web"
          ? { injectJavaScript: (s) => scripts.set(props.source.uri, s) }
          : { scrollToOffset: noop, focus: noop },
    });
  });
  t.after(async () => act(async () => app.unmount()));
  const hosts = () => app.root.findAll((n) => typeof n.type === "string");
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
      (w) => w.source.uri.includes(store) && w.source.uri.includes("?"),
    );
    assert.ok(
      web,
      webs()
        .map((w) => w.source.uri)
        .join(","),
    );
    const script = await load(web);
    const context = JSON.parse(
      /const context=(.*?);/.exec(script)?.[1] ?? "null",
    );
    assert.ok(context, "missing capture channel");
    await send(
      web,
      JSON.stringify({
        ...context,
        data: JSON.stringify({
          type: "thriftto-capture",
          page,
          candidates,
          session,
        }),
      }),
    );
  }
  async function search() {
    await change("Search groceries", "milk");
    await press("Compare prices");
  }
  return {
    alerts,
    requests,
    search,
    labels,
    label,
    press,
    change,
    tick,
    webs,
    load,
    send,
    capture,
    text: () =>
      hosts()
        .filter((n) => n.type === "Text")
        .map((n) => [n.props.children].flat().join(""))
        .join(" | "),
  };
}

test("onboarding picks a map location and begins store sync", async (t) => {
  const ui = await launch(t, true);
  await ui.send(ui.webs()[0], JSON.stringify({ lat: 12, lng: 77 }));
  await ui.tick(401);
  await ui.press("Confirm location");
  assert.match(ui.text(), /Syncing locations/);
  const web = ui.webs().find((w) => w.source.uri.includes("blinkit"));
  const script = await ui.load(web);
  const token = JSON.parse(/const target=(.*?);/.exec(script)[1]).token;
  await ui.send(web, `thriftto-location:${token}:session:signed-in`);
  await ui.send(web, `thriftto-location:${token}:synced`);
  await ui.capture("blinkit", [milk("blinkit", 0, 29)]);
  ui.label(/^Blinkit, Connected. Signed in/);
  assert.match(ui.text(), /Location synced · Test City/);
  const zepto = ui.webs().find((w) => w.source.uri.includes("zepto"));
  const next = await ui.load(zepto);
  const second = JSON.parse(/const target=(.*?);/.exec(next)[1]).token;
  await ui.send(zepto, `thriftto-location:${second}:synced`);
  await ui.capture("zepto", [], "login");
  ui.label(/^Zepto, .*Sign in required for prices/);
  assert.equal(ui.text().match(/Location synced · Test City/g)?.length, 2);
});
test("explicit account checks verify sign-in without changing price access or sending the delivery area", async (t) => {
  const ui = await launch(t);
  await ui.press(/^Connect your stores/);
  await ui.press("Check sign-in on Blinkit");
  const web = ui
    .webs()
    .find((w) => w.source.uri === "https://blinkit.com/account");
  const script = await ui.load(web);
  const target = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  assert.equal(target.accountOnly, true);
  assert.equal(target.pin, undefined);
  assert.equal(target.locality, undefined);
  await ui.send(web, `thriftto-location:${target.token}:synced`);
  await ui.send(web, `thriftto-location:${target.token}:session:signed-in`);
  await ui.press("Close Blinkit");
  ui.label(/^Blinkit, Connected. Signed in/);
  ui.label(/^Zepto, Connected/);
});

test("search reports a store refusal and login gate", async (t) => {
  const ui = await launch(t);
  await ui.search();
  await ui.capture("blinkit", [], "blocked");
  await ui.capture("zepto", [], "login");
  assert.match(ui.text(), /blocked/);
  await ui.press(/^Connect your stores/);
  ui.label(/^Zepto, .*Sign in required for prices/);
  ui.label("Check sign-in on Zepto");
});

const names = [
  "Amul Toned Milk",
  "Nandini Full Cream Milk",
  "Mother Dairy Milk",
];
function milk(store, index, price, available = true) {
  const id = String(101 + index);
  const productId =
    store === "blinkit" ? id : `2a231315-2b07-4de0-af4a-3a4f9c48a${id}`;
  const productUrl =
    store === "blinkit"
      ? `https://blinkit.com/prn/milk/prid/${id}`
      : `https://www.zepto.com/pn/milk/pvid/${productId}`;
  return {
    productUrl,
    productId,
    storeId: "web",
    label: names[index],
    variant: names[index],
    pack: "500 ml",
    priceInr: String(price),
    available,
  };
}
const instamartMilk = {
  ...searchIdentity("instamart", "Amul Toned Milk", "500 ml"),
  searchOnly: true,
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
async function results(t) {
  const ui = await launch(t);
  await ui.search();
  await ui.capture(
    "blinkit",
    [milk("blinkit", 0, 29), milk("blinkit", 1, 45), milk("blinkit", 2, 55)],
    "ok",
    "signed-in",
  );
  await ui.capture(
    "zepto",
    [milk("zepto", 0, 30), milk("zepto", 1, 32), milk("zepto", 2, 10, false)],
    "ok",
    "guest",
  );
  return ui;
}
test("grid ranks fresh offers", async (t) => {
  const ui = await results(t);
  await ui.press("Sort by price");
  assert.deepEqual(
    ui
      .labels()
      .filter((l) => /lowest on/.test(l))
      .map((l) => l.split(",")[0]),
    [names[0], names[1], names[2]],
  );
  ui.label(/^Mother Dairy Milk, 500 ml, ₹55, lowest on Blinkit/);
  await ui.press("Filter by brand");
  await ui.press("Amul, 1");
  assert.ok(!ui.labels().some((l) => l.startsWith("Nandini")));
  await ui.press(/^Amul Toned Milk, 500 ml, ₹29/);
  ui.label("Choose a store");
  await ui.press("Close product");
  await ui.tick(31 * 60000);
  ui.label("Check prices for Amul Toned Milk");
});
test("Ask requires consent and falls back to manual editing at the budget cap", async (t) => {
  const ui = await launch(t);
  await ui.press("Ask thriftto or paste a list");
  await ui.change("Shopping list", "something for breakfast");
  await ui.press("Preview list");
  await ui.press(/^Ask thriftto to read/);
  assert.match(ui.text(), /Use AI for this session\?/);
  assert.equal(ui.requests.length, 0);
  await ui.press("Not now");
  assert.equal(ui.requests.length, 0);
  await ui.press(/^Ask thriftto to read/);
  await ui.press("Allow AI for this session");
  assert.equal(ui.requests.length, 1);
  ui.label("Paste a list");
  assert.match(ui.text(), /Couldn’t read that line/);
});
test("plan explanations stay silent on decline and show an error on failure", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  const explain = "Ask thriftto to explain this plan";
  await ui.press(explain);
  await ui.press("Not now");
  assert.deepEqual(ui.requests, []);
  assert.deepEqual(ui.alerts, []);
  await ui.press(explain);
  await ui.press("Allow AI for this session");
  assert.deepEqual(
    ui.requests.map((r) => r.task),
    ["savings"],
  );
  assert.equal(ui.alerts[0].title, "Couldn’t explain this plan");
  ui.label(explain);
});
test("auto-adjust and pinned choice reach cart", async (t) => {
  const ui = await results(t);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^Add Nandini/);
  await ui.press(/^Zepto, ₹32/);
  await ui.press(/^Add 1 Nandini/);
  await ui.press(/^View cart/);
  ui.label(/^Amul .*auto-adjust. Pin to Blinkit/);
  ui.label(/^Nandini .*pinned to Zepto/);
  await ui.press(/^Apply suggestion. Move Amul/);
  ui.label(/^Amul .*auto-adjust. Pin to Zepto/);
  ui.label(/^Nandini .*pinned to Zepto/);
  await ui.press("Close cart");
  await ui.press(/^Add Mother Dairy/);
  await ui.press(/^Add 1 Mother Dairy/);
  await ui.press(/^View cart/);
  await ui.press("Review 2 orders one at a time");
  assert.match(ui.text(), /You pay on each store/);
  await ui.press(/^Checkout on/);
  await ui.press(/^Review on/);
  const [job] = ui.webs();
  await act(async () => job.onError({ nativeEvent: { url: job.source.uri } }));
  await ui.press(/^Continue to/);
  ui.label("I checked my cart on Blinkit");
  assert.match(ui.text(), /Order 1 of 2: Blinkit/);
  assert.deepEqual(
    ui.webs().map((web) => web.source.uri),
    ["https://blinkit.com/"],
  );
});
test("location change invalidates results and session evidence before resync", async (t) => {
  const ui = await results(t);
  await ui.press(/^Connect your stores/);
  ui.label(/^Blinkit, Connected. Signed in/);
  ui.label(/^Zepto, Connected. Guest/);
  await ui.press(/^Edit default delivery location/);
  await ui.send(
    ui.webs().find((w) => w.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  ui.label(/^Delivery PIN 560002/);
  ui.label(/^Connect your stores. 0 of 7 connected/);
  assert.match(ui.text(), /Syncing locations/);
  assert.ok(!ui.labels().some((l) => /lowest on|Signed in|Guest/.test(l)));
});
test("sign-in can always be rechecked and the old label goes when a check starts", async (t) => {
  const ui = await results(t);
  await ui.press(/^Connect your stores/);
  ui.label(/^Zepto, Connected. Guest/);
  await ui.press("Check sign-in on Zepto");
  await ui.press("Close Zepto");
  assert.ok(!ui.labels().some((l) => /^Zepto, Connected. Guest/.test(l)));
  ui.label(/^Blinkit, Connected. Signed in/);
});
const instamart = "https://www.swiggy.com/instamart";
/** Starts a sync from the store list and waits for Instamart's page; the point lookup finds nothing. */
async function startSync(t, ui) {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(null, { status: 404 }),
  );
  await ui.press(/^Connect your stores/);
  // A sync still running for the other stores has to end first.
  for (
    let i = 0;
    !ui.labels().includes("Sync location to all stores") && i < 40;
    i++
  ) {
    const [web] = ui.webs();
    if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
    else await ui.tick(0);
  }
  await ui.press("Sync location to all stores");
  return syncPage(ui);
}
/** Fails the other stores' pages until the running sync reaches Instamart's. */
async function syncPage(ui) {
  const page = () => ui.webs().find((w) => w.source.uri === instamart);
  for (let i = 0; !page() && i < 20; i++) {
    const [web] = ui.webs();
    if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
    else await ui.tick(0);
  }
  return page;
}
test("a refused Instamart sync keeps the store connected and says it is busy", async (t) => {
  const ui = await launch(t, false, ["instamart"]);
  await ui.search();
  await ui.capture("swiggy", [instamartMilk]);
  ui.label("Instamart: 1 found");
  const page = await startSync(t, ui);
  await act(async () =>
    page().onHttpError({ nativeEvent: { url: instamart, statusCode: 403 } }),
  );
  ui.label(/^Instamart, Connected/);
  assert.match(ui.text(), /Instamart is busy/);
  assert.doesNotMatch(ui.text(), /Finish location on Instamart/);
  await ui.press("Close store list");
  assert.doesNotMatch(ui.text(), /No matches yet/);
  await ui.tick(60_000);
  await ui.search();
  await ui.capture("swiggy", [instamartMilk]);
  await ui.press(/^Connect your stores/);
  assert.doesNotMatch(ui.text(), /Instamart is busy/);
});
/** A refused sync, with the store list still open. */
async function refusedInstamart(t, before) {
  const ui = await launch(t, false, ["instamart"]);
  await before?.(ui);
  const page = await startSync(t, ui);
  const refuse = async () =>
    act(async () =>
      page().onHttpError({ nativeEvent: { url: instamart, statusCode: 403 } }),
    );
  await refuse();
  assert.match(ui.text(), /Instamart is busy/);
  return { ui, page, refuse };
}
/** Then its Instamart row, opened and retried after the pause. */
async function retriedInstamart(t, answer = "synced") {
  const { ui, page, refuse } = await refusedInstamart(t);
  await ui.press(/^Instamart, Connected/);
  await ui.tick(60_000);
  await ui.press("Retry Instamart");
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  if (answer) await ui.send(page(), `thriftto-location:${token}:${answer}`);
  const closed = async () => {
    await ui.press("Close Instamart");
    if (!ui.labels().includes("Close store list"))
      await ui.press(/^Connect your stores/);
  };
  return { ui, page, refuse, closed };
}
test("a later Instamart answer replaces an old refusal", async (t) => {
  const { ui, closed } = await retriedInstamart(t);
  await ui.capture("swiggy", [], "login");
  await closed();
  assert.doesNotMatch(ui.text(), /Instamart is busy/);
  ui.label(/^Instamart, Sign in/);
});
for (const [name, answer, finish, row] of [
  ["sign in", "login", undefined, /^Instamart, Sign in/],
  ["set address", "address", undefined, /^Instamart, Set location/],
  ["timed out", "", ({ ui }) => ui.tick(60_000), /^Instamart, Set location/],
  [
    "sign-in page",
    "",
    ({ page }) =>
      act(async () =>
        page().onLoad({
          nativeEvent: { url: "https://www.swiggy.com/login" },
        }),
      ),
    /^Instamart, Sign in/,
  ],
  [
    "load error",
    "",
    ({ page }) =>
      act(async () => page().onError({ nativeEvent: { url: instamart } })),
    /^Instamart, Retry/,
  ],
  ["location set", "synced", undefined, /^Instamart, Connected/],
])
  test(`a location step that ends as "${name}" replaces an old refusal`, async (t) => {
    const journey = await retriedInstamart(t, answer);
    await finish?.(journey);
    await journey.closed();
    assert.doesNotMatch(journey.ui.text(), /Instamart is busy/);
    journey.ui.label(row);
  });
test("a second refusal after a location answer shows as busy again", async (t) => {
  const { ui, refuse, closed } = await retriedInstamart(t, "login");
  await refuse();
  await closed();
  assert.match(ui.text(), /Instamart is busy/);
});
test("closing a retried Instamart page before it answers keeps the refusal", async (t) => {
  const { ui, closed } = await retriedInstamart(t, "");
  await closed();
  assert.match(ui.text(), /Instamart is busy/);
  ui.label(/^Instamart, Connected/);
});
const priceChecks = {
  "Ask thriftto": async (t) => {
    const { ui } = await refusedInstamart(t);
    await ui.press("Close store list");
    const reopen = async () => {
      await ui.press("Ask thriftto or paste a list");
      await ui.change("Shopping list", "500 ml milk");
      await ui.press("Preview list");
    };
    const check = () => ui.press(/^Search stores for/);
    return { ui, reopen, check, close: "Close shopping list" };
  },
  "the cart's price refresh": async (t) => {
    const { ui } = await refusedInstamart(t, async (ui) => {
      await ui.search();
      await ui.capture("swiggy", [instamartMilk]);
      await ui.press(/^Add Amul/);
      await ui.press(/^Add 1 Amul/);
    });
    await ui.press("Close store list");
    const reopen = () => ui.press(/^View cart/);
    const check = async () => {
      await ui.press("Refresh cart prices");
      await ui.press(/^Refresh prices/);
    };
    return { ui, reopen, check, close: "Close cart" };
  },
};
for (const [name, open] of Object.entries(priceChecks))
  test(`an Instamart answer from ${name} replaces an old refusal`, async (t) => {
    const { ui, reopen, check, close } = await open(t);
    await reopen();
    await ui.tick(60_000);
    const answer = async (...reply) => {
      await check();
      await ui.capture("swiggy", ...reply);
      await ui.press(close);
      await ui.press(/^Connect your stores/);
      const text = ui.text();
      await ui.press("Close store list");
      return text;
    };
    const text = await answer([], "login");
    assert.doesNotMatch(text, /Instamart is busy/);
    assert.match(text, /Sign in on the store/);
    await reopen();
    assert.match(await answer([], "blocked"), /Instamart is busy/);
    await reopen();
    await check();
    // Other stores' sync pages may still be open.
    assert.ok(
      !ui.webs().some((w) => w.source.uri?.includes("swiggy")),
      "the back-off holds",
    );
  });
for (const [name, answer, row] of [
  ["succeeds", "synced", /^Instamart, Connected/],
  ["ends as set address", "address", /^Instamart, Set location/],
])
  test(`a sync that ${name} replaces a refusal Ask thriftto got while it ran`, async (t) => {
    const ui = await launch(t, false, ["instamart"]);
    const page = await startSync(t, ui);
    await ui.press("Close store list");
    await ui.press("Ask thriftto or paste a list");
    await ui.change("Shopping list", "500 ml milk");
    await ui.press("Preview list");
    await ui.press(/^Search stores for/);
    await ui.capture("swiggy", [], "blocked");
    await ui.press("Close shopping list");
    // The slow sync page times out, and is queued again.
    await ui.tick(60_000);
    for (let i = 0; !page() && i < 20; i++) {
      const [web] = ui.webs();
      if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
      else await ui.tick(0);
    }
    await ui.press(/^Connect your stores/);
    const script = await ui.load(page());
    const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
    await ui.send(page(), `thriftto-location:${token}:${answer}`);
    if (answer === "synced") await ui.capture("swiggy", [instamartMilk]);
    assert.doesNotMatch(ui.text(), /Instamart is busy/);
    ui.label(row);
  });
/** The location script's answer on the sync's Instamart page. */
async function answerSync(ui, page, answer) {
  const script = await ui.load(page());
  const { token } = JSON.parse(/const target=(.*?);/.exec(script)[1]);
  await ui.send(page(), `thriftto-location:${token}:${answer}`);
}
const unconfirmed = /^Instamart, Connected.*Location unconfirmed/;
/** The next sync from an open store list, answered by the location script. */
async function resync(t, ui, answer) {
  await ui.press("Close store list");
  await answerSync(ui, await startSync(t, ui), answer);
}
for (const [name, between, row] of [
  ["stays through later syncs", async () => {}, unconfirmed],
  [
    "does not outlive a sign-out",
    ({ t, ui }) => resync(t, ui, "login"),
    /^Instamart, Set location/,
  ],
  [
    "does not outlive a refusal",
    async ({ t, ui }) => {
      await ui.press("Close store list");
      const page = await startSync(t, ui);
      await act(async () =>
        page().onHttpError({
          nativeEvent: { url: instamart, statusCode: 403 },
        }),
      );
      assert.match(ui.text(), /Instamart is busy/);
      await ui.tick(60_000);
    },
    /^Instamart, Set location/,
  ],
])
  test(`an unconfirmed Instamart ${name}`, async (t) => {
    const ui = await launch(t, false, ["instamart"]);
    await answerSync(ui, await startSync(t, ui), "unknown");
    await ui.capture("swiggy", [instamartMilk]);
    ui.label(unconfirmed);
    await between({ t, ui });
    // A renamed area answers "manual" from then on: its header no longer changes.
    await resync(t, ui, "manual");
    ui.label(row);
    await resync(t, ui, "tap-share");
    ui.label(row);
  });
test("an unconfirmed Instamart does not outlive its delivery area", async (t) => {
  const ui = await launch(t, false, ["instamart"]);
  await answerSync(ui, await startSync(t, ui), "unknown");
  await ui.capture("swiggy", [instamartMilk]);
  await ui.press(/^Edit default delivery location/);
  await ui.send(
    ui.webs().find((w) => w.source.html),
    JSON.stringify({ lat: 12, lng: 77 }),
  );
  await ui.tick(401);
  await ui.press("Confirm location");
  ui.label(/^Delivery PIN 560002/);
  await answerSync(ui, await syncPage(ui), "manual");
  ui.label(/^Instamart, Set location/);
});
for (const answer of ["unknown", "synced"])
  test(`a retry after a "${answer}" location step only checks prices`, async (t) => {
    const ui = await launch(t, false, ["instamart"]);
    await answerSync(ui, await startSync(t, ui), answer);
    await ui.capture("swiggy", []);
    const search = () =>
      ui.webs().some((w) => /swiggy.*\?/.test(w.source.uri ?? ""));
    for (let i = 0; !search() && i < 30; i++) {
      assert.ok(!ui.webs().some((w) => w.source.uri === instamart));
      const [web] = ui.webs();
      if (web) await act(async () => web.onError({ nativeEvent: { url: "" } }));
      else await ui.tick(0);
    }
    assert.ok(!ui.webs().some((w) => w.source.uri === instamart));
    await ui.capture("swiggy", [instamartMilk]);
    ui.label(/^Instamart, Connected/);
    assert.equal(
      ui.labels().some((label) => unconfirmed.test(label)),
      answer === "unknown",
    );
  });
test("a refused Instamart page stops the price check it was running", async (t) => {
  const { ui, refuse, closed } = await retriedInstamart(t);
  await refuse();
  await ui.tick(59_000);
  await closed();
  assert.match(ui.text(), /Instamart is busy/);
  ui.label(/^Instamart, Connected/);
});
test("a page that shows both sign-in and account clears only its own store's label", async (t) => {
  const ui = await launch(t, false, ["instamart", "zepto"]);
  await ui.search();
  await ui.capture("zepto", [milk("zepto", 0, 30)], "ok", "guest");
  await ui.capture("swiggy", [instamartMilk], "ok", "signed-in");
  await ui.press(/^Connect your stores/);
  ui.label(/^Instamart, Connected. Signed in/);
  await ui.press("Close store list");
  await ui.press("Compare prices");
  await ui.capture("swiggy", [instamartMilk], "ok", "unclear");
  await ui.press(/^Connect your stores/);
  assert.ok(!ui.labels().some((l) => /^Instamart, .*Signed in/.test(l)));
  ui.label(/^Zepto, Connected. Guest/);
});
test("timeouts show retry", async (t) => {
  const ui = await results(t);
  await ui.press("Compare prices");
  await ui.tick(90000);
  assert.match(ui.text(), /Didn’t load in time/);
  await ui.press("Connect your stores. 2 of 7 connected");
  ui.label(/^Blinkit, Connected. Signed in/);
  ui.label(/^Zepto, Connected. Guest/);
});
