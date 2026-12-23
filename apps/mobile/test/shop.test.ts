import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import type { Offer } from "@thriftto/core/shop";
import { transformSync } from "esbuild";
import { parseHTML } from "linkedom";
import { type ComponentType, createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { Load, ShopRead } from "../shop/run.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
type Json = ReturnType<typeof JSON.parse>;
const NOW = Date.parse("2026-12-23T09:00:00.000Z");
const SEARCH = "https://www.amazon.in/s?k=phone";
const PHONE = "https://www.amazon.in/dp/B0G2B1S4YL";
const saved = (name: string) =>
  readFileSync(
    new URL(
      `../../../packages/capture/test/fixtures/shop-amazon-${name}.html`,
      import.meta.url,
    ),
    "utf8",
  );

/** The shop/ files as the app runs them, around stand-ins for the phone's own parts. */
function load(mock?: string) {
  const back: (() => boolean)[] = [];
  const stored = new Map<string, string>();
  const modules = new Map<string, Record<string, unknown>>();
  let ids = 0;
  const stubs: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
      View: "View",
      Text: "Text",
      TextInput: "TextInput",
      ScrollView: "ScrollView",
      Keyboard: { dismiss() {} },
      useWindowDimensions: () => ({ width: 360, height: 720, fontScale: 1 }),
      BackHandler: {
        addEventListener: (_: string, listener: () => boolean) => {
          back.push(listener);
          return { remove: () => back.splice(back.indexOf(listener), 1) };
        },
      },
      FlatList: (props: {
        data: Offer[];
        ListHeaderComponent: unknown;
        renderItem: (row: { item: Offer }) => unknown;
      }) =>
        createElement(
          "list",
          null,
          props.ListHeaderComponent as never,
          ...props.data.map(
            (item) =>
              createElement(
                "row",
                { key: item.key.storeProductId },
                props.renderItem({ item }) as never,
              ) as never,
          ),
        ),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "react-native-webview": { WebView: "web" },
    "expo-crypto": { randomUUID: () => `code-${++ids}` },
    "@react-native-async-storage/async-storage": {
      default: {
        getItem: async (key: string) => stored.get(key) ?? null,
        setItem: async (key: string, value: string) =>
          void stored.set(key, value),
      },
    },
    "../ui": {
      palette: {},
      scheme: "light",
      design: { target: 44 },
      Button: "button",
      Icon: "icon",
      Skeleton: "skeleton",
      confirmExternal: () => {},
      useQuoteTime: () => new Date(),
    },
    "../ProductImage": { ProductImage: "image" },
    "../mock-origin.ts": { mock },
    "../mock-origin": { mock },
  };
  function file(name: string): Record<string, unknown> {
    const known = modules.get(name);
    if (known) return known;
    const exports = {};
    modules.set(name, exports);
    const module = { exports };
    const { code } = transformSync(
      readFileSync(new URL(`../shop/${name}`, import.meta.url), "utf8"),
      { loader: "tsx", jsx: "automatic", format: "cjs" },
    );
    new Function("require", "module", "exports", code)(
      (id: string) => {
        if (id in stubs) {
          const stub = stubs[id] as { default?: unknown };
          return stub.default ? { __esModule: true, ...stub } : stub;
        }
        if (id.startsWith("./"))
          return file(
            /\.ts$/.test(id)
              ? id.slice(2)
              : `${id.slice(2)}${/^\.\/[A-Z]/.test(id) ? ".tsx" : ".ts"}`,
          );
        return require(
          id.startsWith("../") && !id.endsWith(".ts") ? `${id}.ts` : id,
        );
      },
      module,
      exports,
    );
    modules.set(name, module.exports);
    return module.exports;
  }
  return { file, back, stored };
}

type Page = { url: string; name: string; sender?: string };
type Props = Record<string, (event: unknown) => unknown> & {
  source: { uri: string };
  accessibilityLabel: string;
  onPress: () => void;
};

/** Runs what the app injected in a saved page, and hands its message back. */
function say(code: string, { url, name }: Page, top?: object) {
  const { document } = parseHTML(saved(name));
  const said: string[] = [];
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (data: string) => said.push(data) },
  };
  runInNewContext(code, {
    window,
    top: top ?? window,
    document,
    location: new URL(url),
    URL,
  });
  return said;
}

async function screen(t: TestContext, mock?: string) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const app = load(mock);
  const { Shopping } = app.file("Shopping.tsx") as { Shopping: ComponentType };
  const run = app.file("run.ts") as unknown as typeof import("../shop/run.ts");
  const heard: (readonly Offer[])[] = [];
  const injected: string[] = [];
  const calls: string[] = [];
  let loads = 0;
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      createElement(Shopping, {
        onOffers: (offers: readonly Offer[]) => heard.push(offers),
      } as never),
      {
        createNodeMock: (node) => {
          if (node.type !== "web") return null;
          loads++;
          return {
            injectJavaScript: (code: string) => injected.push(code),
            goBack: () => calls.push("back"),
          };
        },
      },
    );
  });
  const webs = () =>
    renderer.root
      .findAll((node) => String(node.type) === "web")
      .map((node) => node.props as Props);
  const web = () => {
    const [only, ...more] = webs();
    assert.ok(only && !more.length, `${webs().length} pages`);
    return only;
  };
  const fire = (event: string, nativeEvent: unknown) =>
    act(async () => void web()[event]?.({ nativeEvent }));
  const text = () => {
    const words = (node: unknown): string =>
      typeof node === "string"
        ? node
        : ((node as { children?: unknown[] } | null)?.children ?? [])
            .map(words)
            .join(
              (node as { type?: string } | null)?.type === "Text" ? "" : "\n",
            );
    const tree = renderer.toJSON();
    return (Array.isArray(tree) ? tree : [tree]).map(words).join("\n");
  };
  const press = (label: string | RegExp) =>
    act(async () => {
      const [found] = renderer.root.findAll(
        ({ type, props }) =>
          String(type) === "button" &&
          (typeof label === "string"
            ? props.accessibilityLabel === label
            : label.test(props.accessibilityLabel)),
      );
      assert.ok(found, `no button ${label}`);
      (found.props as Props).onPress();
    });
  const search = async (words = "phone") => {
    await act(async () => {
      renderer.root
        .find((node) => String(node.type) === "TextInput")
        .props.onChangeText(words);
    });
    await press("Search");
  };
  /** The whole life of one page: loaded, script put in, message sent. */
  const answer = async (page: Page) => {
    const seen = web();
    await fire("onLoad", { url: page.url });
    const [data] = say(injected.at(-1) ?? "", page);
    await act(
      async () =>
        void seen.onMessage?.({
          nativeEvent: { url: page.sender ?? page.url, data },
        }),
    );
  };
  return {
    app,
    run,
    renderer,
    heard,
    injected,
    calls,
    loads: () => loads,
    webs,
    web,
    fire,
    text,
    press,
    search,
    answer,
  };
}

test("a search reads one page and shows what it says", async (t) => {
  const s = await screen(t);
  assert.match(s.text(), /What are you looking for/);
  assert.equal(s.loads(), 0);
  await s.search();
  assert.equal(s.web().source.uri, SEARCH);
  assert.match(s.text(), /Searching Amazon/);
  // Android names only the sender's origin.
  await s.answer({
    url: SEARCH,
    name: "search",
    sender: "https://www.amazon.in",
  });
  assert.equal(s.webs().length, 0);
  assert.equal(s.loads(), 1);
  const text = s.text();
  assert.match(text, /4 results at Amazon/);
  assert.match(text, /₹16,499 Amazon\nMRP ₹26,999/);
  assert.match(text, /₹99 delivery Tomorrow 12 pm - 4 pm, PIN 400017/);
  assert.match(text, /Out of stock Amazon/);
  assert.match(text, /Seen just now/);
  assert.doesNotMatch(text, /lowest|best|sponsored/i);
  assert.equal(s.heard.length, 1);
  // The time is the app's, not the page's.
  assert.ok(
    s.heard[0]?.every((o) => o.seen.at === new Date(NOW).toISOString()),
  );
});

for (const [name, title, open] of [
  ["empty", /Amazon found nothing/, false],
  ["signin", /Amazon asks you to sign in/, true],
  ["blocked", /Amazon refused this request/, true],
  ["changed", /We can’t read Amazon’s page/, true],
] as const)
  test(`the ${name} page gives no price and no second load`, async (t) => {
    const s = await screen(t);
    await s.search();
    await s.answer({ url: SEARCH, name });
    await act(async () => t.mock.timers.tick(10 * 60_000));
    assert.match(s.text(), title);
    assert.doesNotMatch(s.text(), /₹/);
    assert.equal(s.loads(), 1);
    assert.equal(s.heard.length, 0);
    if (!open) return;
    await s.press("Open Amazon");
    assert.equal(s.web().source.uri, SEARCH);
    assert.equal(s.injected.length, 1);
  });

test("a check page on its own address asks for the user", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.answer({
    url: "https://www.amazon.in/errors/validateCaptcha?x=1",
    name: "blocked",
  });
  assert.match(s.text(), /wants a quick check from you/);
});

test("offline, no answer, refusals by status, and a slow page", async (t) => {
  for (const [event, detail, title] of [
    ["onError", { code: -1009, description: "" }, /You’re offline/],
    [
      "onError",
      { code: -2, description: "net::ERR_INTERNET_DISCONNECTED" },
      /You’re offline/,
    ],
    [
      "onError",
      { code: -8, description: "net::ERR_TIMED_OUT" },
      /didn’t answer in time/,
    ],
    ["onHttpError", { statusCode: 404 }, /can’t read/],
  ] as const) {
    const s = await screen(t);
    await s.search();
    await s.fire(event, detail);
    assert.match(s.text(), title);
    assert.equal(s.webs().length, 0);
    t.mock.timers.reset();
  }
  const s = await screen(t);
  await s.search();
  await act(async () => t.mock.timers.tick(s.run.LOAD_MS - 1));
  assert.equal(s.webs().length, 1);
  await act(async () => t.mock.timers.tick(1));
  assert.equal(s.webs().length, 0);
  assert.match(s.text(), /didn’t answer in time/);
  assert.equal(s.loads(), 1);
});

test("a refused shop is not asked again before its pause is over", async (t) => {
  for (const statusCode of [403, 429, 503]) {
    const s = await screen(t);
    await s.search();
    await s.fire("onHttpError", { statusCode });
    assert.match(s.text(), /refused this request/);
    await s.press("Try Amazon again");
    assert.equal(s.loads(), 1);
    assert.match(s.text(), /refused this request/);
    await act(async () => t.mock.timers.tick(60_001));
    assert.equal(s.loads(), 1);
    await s.press("Try Amazon again");
    assert.equal(s.loads(), 2);
    t.mock.timers.reset();
  }
});

test("double search, a new search, and leaving in the middle", async (t) => {
  const s = await screen(t);
  await s.search("phone");
  await s.search("phone");
  assert.equal(s.loads(), 1);
  const first = s.web();
  await s.fire("onLoad", { url: SEARCH });
  const [late] = say(s.injected[0] ?? "", { url: SEARCH, name: "search" });
  await s.search("kettle");
  assert.equal(s.loads(), 2);
  assert.equal(s.web().source.uri, "https://www.amazon.in/s?k=kettle");
  // The first page speaks after its search is over.
  await act(
    async () =>
      void first.onMessage?.({ nativeEvent: { url: SEARCH, data: late } }),
  );
  assert.doesNotMatch(s.text(), /₹/);
  assert.equal(s.heard.length, 0);
  assert.equal(s.run.mountedLoads().length, 1);
  await act(async () => s.renderer.unmount());
  assert.equal(s.run.mountedLoads().length, 0);
  assert.deepEqual(s.run.limiter.pages(), []);
});

test("the hidden page stays in the shop and gets one script", async (t) => {
  const s = await screen(t);
  await s.search();
  const may = (url: string, isTopFrame?: boolean) =>
    s.web().onShouldStartLoadWithRequest?.({ url, isTopFrame } as never);
  assert.equal(may(SEARCH, true), true);
  for (const url of [
    "https://amazon.in.evil.test/",
    "http://www.amazon.in/",
    "https://www.amazon.in:8443/",
    "https://x@www.amazon.in/",
    "intent://www.amazon.in/#Intent;end",
  ])
    assert.equal(may(url, true), false, url);
  assert.equal(may("https://www.amazon.in/ad", false), false);
  await s.fire("onLoad", { url: SEARCH });
  await s.fire("onLoad", { url: SEARCH });
  assert.equal(s.injected.length, 1);
});

test("a page on another host gets no script and gives no price", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.fire("onLoad", { url: "https://amazon.in.evil.test/s?k=phone" });
  assert.equal(s.injected.length, 0);
  assert.match(s.text(), /can’t read/);
});

const amazonLoad = (run: typeof import("../shop/run.ts"), url = SEARCH) =>
  ({
    id: "code",
    source: run.shops[0],
    page: url === SEARCH ? "search" : "product",
    url,
    end() {},
  }) as Load;

test("the script answers only on the shop's own top page", () => {
  const run = load().file(
    "run.ts",
  ) as unknown as typeof import("../shop/run.ts");
  const code = run.pageCode(amazonLoad(run));
  assert.equal(say(code, { url: SEARCH, name: "search" }).length, 1);
  assert.equal(say(code, { url: SEARCH, name: "search" }, {}).length, 0);
  for (const url of [
    "https://evil.test/s?k=phone",
    "http://www.amazon.in/s?k=phone",
  ])
    assert.equal(say(code, { url, name: "search" }).length, 0, url);
});

test("hostile messages give no price", () => {
  const run = load().file(
    "run.ts",
  ) as unknown as typeof import("../shop/run.ts");
  const mine = amazonLoad(run);
  const [good = ""] = say(run.pageCode(mine), { url: SEARCH, name: "search" });
  const at = new Date(NOW);
  const hear = (message: string, sender = SEARCH, load = mine) =>
    run.pageAnswer(load, sender, message, at);
  assert.equal(hear(good)?.state, "ok");
  const change = (edit: (said: Json) => void, from = good) => {
    const said = JSON.parse(from);
    edit(said);
    return JSON.stringify(said);
  };
  // Not from our page or our script: it counts for nothing, and the load goes on.
  for (const sender of [
    "https://evil.test/",
    "http://www.amazon.in/",
    "https://www.amazon.in.evil.test/",
    "",
  ])
    assert.equal(hear(good, sender), undefined, sender);
  for (const message of [
    "",
    "null",
    "[]",
    "{",
    change((said) => delete said.id),
    change((said) => {
      said.id = "guess";
    }),
  ])
    assert.equal(hear(message), undefined, message.slice(0, 40));
  const first = (edit: (offer: Json) => void) =>
    change((said) => edit(said.answer.data.offers[0]));
  for (const [message, code] of [
    [change((said) => delete said.answer), "badAnswer"],
    [change((said) => (said.answer = { state: "ok" })), "badAnswer"],
    [change((said) => (said.answer.data.offers = [])), "badAnswer"],
    [change((said) => (said.answer.extra = 1)), "badAnswer"],
    [first((o) => (o.pricePaise = "1")), "badAnswer"],
    [first((o) => (o.pricePaise = 0)), "badAnswer"],
    [first((o) => (o.pricePaise = 10.5)), "badAnswer"],
    [first((o) => (o.title = "x".repeat(301))), "badAnswer"],
    [first((o) => (o.title = "a\u202eb")), "badAnswer"],
    [first((o) => (o.url = "https://evil.test/dp/B0G2B1S4YL")), "badAnswer"],
    [first((o) => (o.key.store = "flipkart")), "badAnswer"],
    [
      first((o) => {
        o.key.store = "flipkart";
        o.url = "https://www.flipkart.com/";
      }),
      "badAnswer",
    ],
    [first((o) => (o.seen.page = "product")), "badAnswer"],
    [first((o) => (o.seen.by = "feed")), "badAnswer"],
    [
      change((said) =>
        said.answer.data.offers.push(said.answer.data.offers[0]),
      ),
      "badAnswer",
    ],
    [
      change(
        (said) => (said.answer = { state: "needs-user", why: "location" }),
      ),
      "badAnswer",
    ],
    [
      change((said) => (said.answer = { state: "closed", opensAt: null })),
      "badAnswer",
    ],
    [
      change((said) => (said.href = "https://evil.test/s?k=phone")),
      "otherPage",
    ],
    [
      change((said) => (said.href = "https://www.amazon.in/s?k=tv")),
      "otherPage",
    ],
    [change((said) => (said.href = "https://www.amazon.in/")), "otherPage"],
    [change((said) => delete said.href), "otherPage"],
    [change((said) => (said.pad = "x".repeat(1_000_000))), "tooLong"],
  ] as const)
    assert.deepEqual(hear(message), { state: "changed", code }, code);
  // A longer address of the same search is the same page.
  const longer = change((said) => {
    said.href = "https://www.amazon.in/s/ref=nb_sb_noss?k=phone&crid=1";
  });
  assert.equal(hear(longer)?.state, "ok");
});

test("a product answer must be the product asked for", () => {
  const run = load().file(
    "run.ts",
  ) as unknown as typeof import("../shop/run.ts");
  const mine = amazonLoad(run, PHONE);
  const [good = ""] = say(run.pageCode(mine), { url: PHONE, name: "product" });
  const hear = (message: string) => run.pageAnswer(mine, PHONE, message);
  assert.equal(hear(good)?.state, "ok");
  const other = good.replaceAll(
    "https://www.amazon.in/dp/B0G2B1S4YL",
    "https://www.amazon.in/dp/B0G2B2QVLL",
  );
  assert.deepEqual(hear(other), { state: "changed", code: "otherPage" });
  const said = JSON.parse(good);
  said.answer.data.offers[0].url = "https://www.amazon.in/dp/B0G2B2QVLL";
  assert.deepEqual(hear(JSON.stringify(said)), {
    state: "changed",
    code: "badAnswer",
  });
  said.answer = { state: "empty" };
  assert.deepEqual(hear(JSON.stringify(said)), {
    state: "changed",
    code: "badAnswer",
  });
});

test("a product: the row at once, then its page, once", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.answer({ url: SEARCH, name: "search" });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  assert.equal(s.web().source.uri, PHONE);
  assert.match(s.text(), /Back to results|₹16,499/);
  assert.doesNotMatch(s.text(), /Sold by/);
  await s.answer({ url: `${PHONE}?th=1`, name: "product" });
  const text = s.text();
  assert.match(text, /Stock\nIn stock/);
  assert.match(text, /Sold by\n\S/);
  assert.match(text, /This option\nDusk Purple, 4GB\+128GB/);
  assert.match(text, /Other options\nDusk Purple, 6GB\+128GB/);
  assert.match(text, /With offers\nNot in the price above[\s\S]*Save ₹494/);
  assert.equal(s.loads(), 2);
  assert.equal(s.heard.length, 2);
  await act(async () => void s.app.back.at(-1)?.());
  assert.doesNotMatch(s.text(), /Sold by/);
  await s.press(/^Redmi 15C 5G Prime Edition/);
  assert.match(s.text(), /Sold by/);
  assert.equal(s.loads(), 2);
});

test("a product page that fails keeps the row and says so", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.answer({ url: SEARCH, name: "search" });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  await s.answer({ url: PHONE, name: "signin" });
  assert.match(s.text(), /₹16,499/);
  assert.match(s.text(), /asks you to sign in/);
  await s.press("Check Amazon again");
  assert.equal(s.loads(), 3);
  // Leaving stops the load.
  await s.press("Back to results");
  assert.equal(s.webs().length, 0);
});

test("the shop's own page: nothing is put in, back and close work", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.answer({ url: SEARCH, name: "search" });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  await s.answer({ url: PHONE, name: "product" });
  await s.press("Open on Amazon");
  // Search, product and shop page each keep clear of the status bar.
  const areas = s.renderer.root.findAll(
    (node) => String(node.type) === "SafeArea",
  );
  assert.equal(areas.length, 3);
  const page = s.web();
  assert.equal(page.source.uri, PHONE);
  assert.equal(s.injected.length, 2);
  for (const name of Object.keys(page))
    assert.doesNotMatch(name, /inject|onMessage/i);
  await act(
    async () => void page.onNavigationStateChange?.({ canGoBack: true }),
  );
  await s.press("Back");
  assert.deepEqual(s.calls, ["back"]);
  assert.equal(s.webs().length, 1);
  await act(
    async () => void page.onNavigationStateChange?.({ canGoBack: false }),
  );
  await act(async () => void s.app.back.at(-1)?.());
  assert.equal(s.webs().length, 0);
  assert.match(s.text(), /Sold by/);
  await s.press("Open on Amazon");
  await s.fire("onError", { code: -2, description: "" });
  assert.match(s.text(), /Amazon’s page didn’t load/);
  await s.press("Close Amazon");
  assert.deepEqual(s.run.limiter.pages(), []);
});

test("readProduct for the tracker", async (t) => {
  const s = await screen(t);
  const key = { store: "amazon", storeProductId: "B0G2B1S4YL", variantKey: "" };
  let read: ShopRead | undefined;
  const ask = (over = {}) =>
    act(async () => {
      void s.run.readProduct({ ...key, ...over } as never).then((r) => {
        read = r;
      });
    });
  await ask();
  await s.answer({ url: PHONE, name: "product" });
  assert.equal(
    read?.state === "ok" && read.data.offers[0]?.pricePaise,
    1649900,
  );
  await ask();
  await act(async () => t.mock.timers.tick(s.run.LOAD_MS));
  assert.deepEqual(read, { state: "unreached", why: "timeout" });
  for (const over of [
    { store: "flipkart" },
    { storeProductId: "../cart" },
    { storeProductId: "" },
  ]) {
    await ask(over);
    assert.deepEqual(read, { state: "changed", code: "badKey" });
  }
  assert.equal(s.loads(), 2);
});

test("development: the saved pages stand in, and nothing else opens", async (t) => {
  const mock = "http://127.0.0.1:9089";
  const s = await screen(t, mock);
  await s.search();
  const uri = `${mock}/shop/${encodeURIComponent(SEARCH)}`;
  assert.equal(s.web().source.uri, uri);
  const may = (url: string) =>
    s.web().onShouldStartLoadWithRequest?.({ url, isTopFrame: true } as never);
  assert.equal(may(uri), true);
  assert.equal(may(SEARCH), false);
  await s.fire("onLoad", { url: uri });
  // The page's real address is the mock's; the script sees the shop's.
  const [data] = say(s.injected[0] ?? "", { url: uri, name: "search" });
  await s.fire("onMessage", { url: mock, data });
  assert.match(s.text(), /4 results at Amazon/);
});

test("prices are written the Indian way", () => {
  const { rupees } = load().file(
    "words.ts",
  ) as unknown as typeof import("../shop/words.ts");
  assert.deepEqual([100, 9950, 1649900, 12349950, 1000000000].map(rupees), [
    "₹1",
    "₹99.50",
    "₹16,499",
    "₹1,23,499.50",
    "₹1,00,00,000",
  ]);
});
