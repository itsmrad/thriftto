import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import type { Offer } from "@thriftto/core/shop";
import { transformSync } from "esbuild";
import { parseHTML } from "linkedom";
import {
  type ComponentType,
  createElement,
  type ReactNode,
  useLayoutEffect,
} from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { pageScripts, sources } from "../capture.bundle.ts";
import { mediaUrl } from "../capture.ts";
import { priceHistory, type Tracker } from "../history/tracker.ts";
import myntraSource from "../shop/myntra-source.ts";
import type { Load, ShopRead } from "../shop/run.ts";
import { offer as phone } from "./shop-offers.ts";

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

const amazon = sources.find(({ id }) => id === "amazon") as Load["source"];
/** Made up, so these tests stay the same whatever shops are registered. */
const others = ["Myntra", "Meesho", "Flipkart"].map((name) => {
  const id = name.toLowerCase();
  const host = `www.${id}.com`;
  return {
    ...amazon,
    id,
    site: id,
    name,
    hosts: [host],
    pictures: [`pictures.${id}.com`],
    search: (words: string) => `https://${host}/${words}`,
    product: (product: string) => `https://${host}/${product}`,
    shows: () => true,
  } as Load["source"];
});

/** The shop/ files as the app runs them, around stand-ins for the phone's own parts. */
function load(
  mock?: string,
  extra: readonly object[] = others,
  sameOn = false,
) {
  /** The phone's screen. */
  const size = { width: 360, height: 720, fontScale: 1 };
  const back: (() => boolean)[] = [];
  /** Hears that the app went behind another one, or came back. */
  const state = new Set<(state: string) => void>();
  const asked: string[] = [];
  const stored = new Map<string, string>();
  const modules = new Map<string, Record<string, unknown>>();
  let ids = 0;
  const stubs: Record<string, unknown> = {
    "react-native": {
      StyleSheet: {
        create: (styles: unknown) => styles,
        absoluteFill: {},
        hairlineWidth: 1,
      },
      View: "View",
      Text: "Text",
      TextInput: "TextInput",
      ScrollView: "ScrollView",
      Keyboard: { dismiss: () => void asked.push("keyboard away") },
      useWindowDimensions: () => ({ ...size }),
      AppState: {
        addEventListener: (_: string, listener: (state: string) => void) => {
          state.add(listener);
          return { remove: () => state.delete(listener) };
        },
      },
      BackHandler: {
        addEventListener: (_: string, listener: () => boolean) => {
          back.push(listener);
          return { remove: () => back.splice(back.indexOf(listener), 1) };
        },
      },
      FlatList: (props: {
        data: object[];
        ListHeaderComponent: unknown;
        ListFooterComponent: unknown;
        keyExtractor: (item: object) => string;
        renderItem: (row: { item: object }) => unknown;
      }) =>
        createElement(
          "list",
          null,
          props.ListHeaderComponent as never,
          ...props.data.map(
            (item) =>
              createElement(
                "row",
                { key: props.keyExtractor(item) },
                props.renderItem({ item }) as never,
              ) as never,
          ),
          props.ListFooterComponent as never,
        ),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeArea" },
    "react-native-webview": { WebView: "web" },
    "react-native-svg": {},
    "expo-crypto": { randomUUID: () => `code-${++ids}` },
    "@react-native-async-storage/async-storage": {
      default: {
        getItem: async (key: string) => stored.get(key) ?? null,
        setItem: async (key: string, value: string) =>
          void stored.set(key, value),
      },
    },
    "../ui": {
      palette: { green: "green" },
      scheme: "light",
      design: { target: 44 },
      Button: "button",
      Icon: "icon",
      Skeleton: "skeleton",
      confirmExternal: (url: string) => void asked.push(url),
      useQuoteTime: () => new Date(),
    },
    "../ProductImage": { ProductImage: "image" },
    "../capture.bundle.ts": {
      pageScripts,
      sources: [amazon, ...extra],
    },
    "../mock-origin.ts": { mock },
    "../mock-origin": { mock },
  };
  function file(name: string): Record<string, unknown> {
    const known = modules.get(name);
    if (known) return known;
    const exports = {};
    modules.set(name, exports);
    const module = { exports };
    const source = readFileSync(
      new URL(`../shop/${name}`, import.meta.url),
      "utf8",
    );
    const { code } = transformSync(
      sameOn
        ? source.replace("sameOn: boolean = false", "sameOn: boolean = true")
        : source,
      { loader: "tsx", jsx: "automatic", format: "cjs" },
    );
    new Function("require", "module", "exports", code)(
      (id: string) => {
        if (id in stubs) {
          const stub = stubs[id] as { default?: unknown };
          return stub.default ? { __esModule: true, ...stub } : stub;
        }
        if (id === "../WebView") return file("../WebView.tsx");
        if (id.startsWith("./"))
          return file(
            /\.tsx?$/.test(id)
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
  return { file, back, state, stored, asked, size };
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

/** Calls `step` when what lies in it is on the screen, before anything is drawn anew. */
function Steps({ step, children }: { step: () => void; children?: ReactNode }) {
  useLayoutEffect(step);
  return children;
}

async function screen(
  t: TestContext,
  mock?: string,
  extra: readonly object[] = others.slice(0, 2),
  sameOn = false,
  tracker: Tracker | null = null,
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const app = load(mock, extra, sameOn);
  const { Shopping } = app.file("Shopping.tsx") as { Shopping: ComponentType };
  const run = app.file("run.ts") as unknown as typeof import("../shop/run.ts");
  const heard: (readonly Offer[])[] = [];
  const injected: string[] = [];
  const calls: string[] = [];
  const visited: string[] = [];
  const { asked } = app;
  const loads: string[] = [];
  let renderer!: ReactTestRenderer;
  /** How many web views stood on the screen after each step of the app around it. */
  const steps: number[] = [];
  const shell = (tab: { active?: boolean; groceriesBusy?: boolean } = {}) =>
    createElement(
      Steps,
      {
        step() {
          const tree = JSON.stringify(renderer?.toJSON() ?? null);
          steps.push(tree.split('"type":"web"').length - 1);
        },
      },
      createElement(Shopping, {
        active: true,
        groceriesBusy: false,
        tracker,
        ...tab,
        onOffers: (offers: readonly Offer[]) => {
          heard.push(offers);
          void tracker?.save(offers);
        },
        onVisit: (id: string) => visited.push(id),
      } as never),
    );
  /** What the app around the Shop tab says to it. */
  const tell = (tab: Parameters<typeof shell>[0]) =>
    act(async () => renderer.update(shell(tab)));
  await act(async () => {
    renderer = create(shell(), {
      createNodeMock: (node) => {
        if (node.type !== "web") return null;
        loads.push((node.props as Props).source.uri);
        return {
          injectJavaScript: (code: string) => injected.push(code),
          goBack: () => calls.push("back"),
        };
      },
    });
  });
  /** The pages of one shop, Amazon's unless another is named. */
  const webs = (shop = amazon) =>
    renderer.root
      .findAll((node) => String(node.type) === "web")
      .map((node) => node.props as Props)
      .filter(({ source }) => source.uri.includes(shop.hosts[0] as string));
  const web = (shop = amazon) => {
    const [only, ...more] = webs(shop);
    assert.ok(only && !more.length, `${webs(shop).length} pages`);
    return only;
  };
  const fire = (event: string, nativeEvent: unknown, shop = amazon) =>
    act(async () => void web(shop)[event]?.({ nativeEvent }));
  /** Amazon's places at the page limiter. */
  const places = () =>
    run.limiter.pages().filter(({ source }) => source === amazon.id);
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
    visited,
    steps,
    tell,
    asked,
    loads: (shop = amazon) =>
      loads.filter((uri) => uri.includes(shop.hosts[0] as string)).length,
    places,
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
  assert.deepEqual(s.asked, ["keyboard away"]);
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
  // Picture, price, name, shop.
  assert.match(text, /₹16,499\nMRP ₹26,999\nRedmi 15C 5G[^\n]*\nAmazon\n/);
  assert.match(text, /₹99 delivery Tomorrow 12 pm - 4 pm, PIN 400017/);
  assert.match(text, /Out of stock\n[^₹]*\nAmazon\n/);
  assert.match(text, /Seen just now/);
  assert.doesNotMatch(text, /lowest|best|\bAd\b/i);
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
  // The pause runs from here, also when the user finishes the check sooner.
  const at = new Date(NOW + 60_000);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  assert.ok(s.text().includes(`“Try again” works from ${time}.`));
  // It counts as a refusal: the shop is left alone for a while.
  await s.press("Try Amazon again");
  assert.equal(s.loads(), 1);
  assert.match(s.text(), /won’t ask again before/);
  await act(async () => t.mock.timers.tick(60_001));
  await s.press("Try Amazon again");
  assert.equal(s.loads(), 2);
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
      /Amazon didn’t answer in time/,
    ],
    ["onHttpError", { statusCode: 404 }, /can’t read Amazon/],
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
  assert.match(s.text(), /Amazon didn’t answer in time/);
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
  assert.match(s.text(), /Searching Amazon/);
  // The first page speaks after its search is over.
  await act(
    async () =>
      void first.onMessage?.({ nativeEvent: { url: SEARCH, data: late } }),
  );
  assert.doesNotMatch(s.text(), /₹/);
  assert.equal(s.heard.length, 0);
  assert.equal(
    s.run.mountedLoads().filter(({ source }) => source === amazon).length,
    1,
  );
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
  await s.fire("onLoad", { url: SEARCH });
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

test("a page sent to another site before it was read is given up at once", async (t) => {
  const s = await screen(t);
  await s.search();
  const may = (url: string, isTopFrame: boolean) =>
    act(async () => {
      assert.equal(
        s.web().onShouldStartLoadWithRequest?.({ url, isTopFrame } as never),
        false,
      );
    });
  // A frame, an empty page or the shop's app says nothing about this page.
  await may("https://ads.test/", false);
  await may("about:blank", true);
  await may("intent://www.amazon.in/#Intent;end", true);
  assert.match(s.text(), /Searching Amazon/);
  await may("https://evil.test/", true);
  assert.match(s.text(), /can’t read Amazon/);
  assert.equal(s.webs().length, 0);
  assert.equal(s.injected.length, 0);
});

test("a page on another host gets no script and gives no price", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.fire("onLoad", { url: "https://amazon.in.evil.test/s?k=phone" });
  assert.equal(s.injected.length, 0);
  assert.match(s.text(), /can’t read/);
});

const amazonLoad = (url = SEARCH) =>
  ({
    id: "code",
    source: amazon,
    page: url === SEARCH ? "search" : "product",
    url,
    end() {},
  }) as Load;

test("the script answers only on the shop's own top page", () => {
  const run = load().file(
    "run.ts",
  ) as unknown as typeof import("../shop/run.ts");
  const code = run.pageCode(amazonLoad());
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
  const mine = amazonLoad();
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
    ...["i=nowstore", "i=amazonfresh", "fpw=alm", "almBrandId=x"].map(
      (part) =>
        [
          change((said) => (said.href = `${SEARCH}&${part}`)),
          "otherPage",
        ] as const,
    ),
    [first((o) => (o.key.storeProductId = "B0G2B2QVLL")), "badAnswer"],
    [change((said) => delete said.href), "otherPage"],
    [change((said) => (said.pad = "x".repeat(1_000_000))), "tooLong"],
  ] as const)
    assert.deepEqual(hear(message), { state: "changed", code }, code);
  // A picture from elsewhere goes, its offer stays.
  for (const [url, kept] of [
    ["https://m.media-amazon.com/images/I/1.jpg", true],
    ["https://evil.test/1.jpg", false],
    ["https://m.media-amazon.com.evil.test/1.jpg", false],
  ] as const) {
    const read = hear(first((o) => (o.imageUrl = url)));
    assert.equal(
      read?.state === "ok" && read.data.offers[0]?.imageUrl,
      kept ? url : null,
    );
  }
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
  const mine = amazonLoad(PHONE);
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
  // The page of the product asked for, but a key of another.
  const wrongKey = JSON.parse(good);
  wrongKey.answer.data.offers[0].key.storeProductId = "B0G2B2QVLL";
  assert.deepEqual(hear(JSON.stringify(wrongKey)), {
    state: "changed",
    code: "badAnswer",
  });
  said.answer = { state: "empty" };
  assert.deepEqual(hear(JSON.stringify(said)), {
    state: "changed",
    code: "badAnswer",
  });
});

const [myntra, meesho] = others as [Load["source"], Load["source"]];
async function shopsBeside(t: TestContext, sameOn = false) {
  const s = await screen(t, undefined, undefined, sameOn);
  /** Amazon's saved results, sent by Amazon or changed into the other shop's. */
  const results = (
    shop: Load["source"],
    edit: (offer: Json, index: number) => void = () => {},
    count = 4,
  ) => {
    const load = s.run
      .mountedLoads()
      .find(({ source }) => source === shop) as Load;
    const [data = ""] = say(
      s.run.pageCode({ ...load, source: amazon, page: "search" }),
      {
        url: SEARCH,
        name: "search",
      },
    );
    const said = JSON.parse(data);
    said.href = load.url;
    const { offers } = said.answer.data;
    said.answer.data.offers = Array.from({ length: count }, (_, index) => {
      const offer = structuredClone(offers[index % offers.length]);
      if (shop !== amazon) {
        offer.key.store = shop.id;
        offer.key.storeProductId = String(10001 + index);
        offer.url = shop.product(String(10001 + index));
        offer.title = `Kurta ${index + 1}`;
      }
      offer.seen.page = load.page;
      edit(offer, index);
      return offer;
    });
    return s.fire(
      "onMessage",
      { url: load.url, data: JSON.stringify(said) },
      shop,
    );
  };
  /** The names of the results, in the list's order. */
  const tiles = () =>
    s.renderer.root
      .findAll((node) => String(node.type) === "row")
      .flatMap((row) => row.findAll((node) => String(node.type) === "button"))
      .map(
        ({ props }) =>
          String(props.accessibilityLabel).split(
            /\. (?=₹|No price|Out of stock)/,
          )[0],
      );
  return { ...s, results, tiles };
}

/** Turns a result into the one made-up phone, for this price. */
const asPhone = (pricePaise: number) => (offer: Json) => {
  const { title, attributes, audience } = phone("amazon");
  Object.assign(offer, { title, attributes, audience, pricePaise });
  Object.assign(offer, { inStock: true, mrpPaise: null, delivery: null });
  Object.assign(offer, { packText: null, variantText: null, variants: null });
};

test("one list: shops take turns, and what was seen keeps its place", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await s.results(amazon);
  const first = s.tiles();
  assert.equal(first.length, 4);
  // The first row has been on the screen.
  const [list] = s.renderer.root.findAll(
    ({ props }) => props.onViewableItemsChanged,
  );
  await act(async () =>
    list?.props.onViewableItemsChanged({
      viewableItems: [{ item: list.props.data[0] }],
    }),
  );
  await s.results(myntra, undefined, 3);
  const both = [
    ...first.slice(0, 3),
    "Kurta 1",
    first[3],
    "Kurta 2",
    "Kurta 3",
  ];
  assert.deepEqual(s.tiles(), both);
  // A shop that fails or is asked again takes nothing away.
  await s.fire("onError", { code: -8, description: "" }, meesho);
  await s.press("Try Meesho again");
  assert.deepEqual(s.tiles(), both);
  // What a shop says above the list doesn't push it down.
  assert.deepEqual(list?.props.maintainVisibleContentPosition, {
    minIndexForVisible: 0,
  });
  await s.search("kettle");
  assert.deepEqual(s.tiles(), []);
});

test("an opened product has the other shops under it, and opens theirs", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await s.results(amazon, asPhone(20_000), 1);
  await s.results(myntra, asPhone(15_000), 1);
  assert.equal(s.tiles().length, 2);
  await s.press(/^Zentra Nova 5.*at Amazon/);
  assert.match(
    s.text(),
    /Similar at other shops\. Compare them yourself\.[\s\S]*₹150\nMyntra[\s\S]*Checking Meesho/,
  );
  assert.doesNotMatch(s.text(), /same product|lowest/i);
  await s.press(/^₹150 at Myntra/);
  assert.equal(s.loads(myntra), 2);
  assert.equal(s.webs().length, 0);
  assert.match(s.text(), /Open on Myntra/);
  assert.match(s.text(), /yourself\.[\s\S]*₹200\nAmazon/);
});

test("switched on, one product of two shops is one card with both prices", async (t) => {
  const s = await shopsBeside(t, true);
  await s.search();
  await s.results(amazon, asPhone(20_000), 1);
  await s.results(myntra, asPhone(15_000), 1);
  assert.equal(s.tiles().length, 1);
  assert.match(s.text(), /₹150[\s\S]*₹200 Amazon\. Seen just now/);
  assert.doesNotMatch(s.text(), /Lowest/);
  await s.fire("onError", { code: -8, description: "" }, meesho);
  assert.match(s.text(), /Lowest of the 2 shops that answered/);
});

test("three shops: each has its own results, fault and second try", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  assert.equal(s.webs(myntra).length, 1);
  await s.results(amazon);
  assert.match(
    s.text(),
    /4 results at Amazon[\s\S]*Searching Myntra[\s\S]*₹16,499/,
  );
  await s.fire("onError", { code: -8, description: "" }, myntra);
  assert.match(s.text(), /4 results at Amazon[\s\S]*Myntra didn’t answer/);
  // Only the shop that failed is asked again.
  await s.press("Try Myntra again");
  assert.equal(s.loads(), 1);
  assert.equal(s.loads(myntra), 2);
  assert.equal(s.loads(meesho), 1);
  assert.equal(s.web(myntra).source.uri, "https://www.myntra.com/phone");
  assert.match(s.text(), /4 results at Amazon[\s\S]*Searching Myntra/);
  await s.results(myntra, undefined, 9);
  assert.match(s.text(), /9 results at Myntra[\s\S]*Kurta 9/);
  assert.doesNotMatch(s.text(), /lowest/i);
  // The last stands alone in its row, as wide as the others.
  const tiles = s.renderer.root
    .findAll((node) => String(node.type) === "button")
    .filter((node) => /^Kurta/.test(String(node.props.accessibilityLabel)));
  assert.equal(tiles.length, 9);
  for (const { props } of tiles) {
    const style = Object.assign({}, ...[props.style].flat()) as Json;
    assert.deepEqual([style.width, style.flex], [`${100 / 3}%`, undefined]);
  }
});

test("three results side by side from 360 points, fewer with large text", async (t) => {
  for (const [width, fontScale, columns] of [
    [360, 1, 3],
    [412, 1.2, 3],
    [359, 1, 2],
    [412, 1.3, 2],
    [412, 2, 1],
  ] as const) {
    const s = await shopsBeside(t);
    Object.assign(s.app.size, { width, fontScale });
    await s.search();
    await s.results(amazon);
    const [row] = s.renderer.root.findAll(
      (node) => String(node.type) === "row",
    );
    const tiles = row?.findAll((node) => String(node.type) === "button") ?? [];
    assert.equal(tiles.length, columns, `${width} ${fontScale}`);
    assert.equal(tiles[0]?.props.style[1].width, `${100 / columns}%`);
    await act(async () => s.renderer.unmount());
    t.mock.timers.reset();
  }
});

test("while a shop is read, places stand in the size of its results", async (t) => {
  const s = await shopsBeside(t);
  const places = () =>
    s.renderer.root
      .findAll(
        (node) => String(node.type) === "View" && !!node.props["aria-hidden"],
      )
      .flatMap(({ children }) => children)
      .map((node) => typeof node !== "string" && node.props.style);
  assert.equal(places().length, 0);
  await s.search();
  assert.equal(places().length, 6);
  await s.results(amazon);
  // One more row, behind what is there.
  assert.equal(places().length, 3);
  const [tile] = s.renderer.root
    .findAll((node) => String(node.type) === "row")
    .flatMap((row) => row.findAll((node) => String(node.type) === "button"));
  assert.deepEqual(places()[0], tile?.props.style);
  await s.tell({ groceriesBusy: true });
  assert.equal(places().length, 0);
  await s.tell({ groceriesBusy: false });
  await s.results(myntra, undefined, 1);
  await s.fire("onError", { code: -8, description: "" }, meesho);
  assert.equal(places().length, 0);
});

test("each shop's trouble is one row, and one button at most is filled", async (t) => {
  const s = await shopsBeside(t);
  const under = (node: { parent: unknown; props: Json } | null): boolean =>
    !!node &&
    (!!node.props.accessibilityElementsHidden || under(node.parent as never));
  const filled = () =>
    s.renderer.root
      .findAll((node) => String(node.type) === "button" && !under(node))
      .filter(({ props }) => {
        const style = Object.assign({}, ...[props.style].flat()) as Json;
        return style.backgroundColor === "green";
      })
      .map(({ props }) => props.accessibilityLabel);
  const [box] = s.renderer.root.findAll(
    (node) => String(node.type) === "TextInput",
  );
  assert.equal(box?.props.placeholder, "Search shops");
  await s.search();
  await s.answer({ url: SEARCH, name: "signin" });
  await s.fire("onHttpError", { statusCode: 403 }, myntra);
  await s.fire("onError", { code: -1009, description: "" }, meesho);
  assert.match(
    s.text(),
    /Amazon asks you to sign in[\s\S]*Myntra refused this request[\s\S]*You’re offline/,
  );
  const rows = s.renderer.root.findAll(
    ({ type, props }) =>
      String(type) === "View" && props.accessibilityLiveRegion === "polite",
  );
  assert.equal(rows.length, 3);
  for (const { props } of rows) assert.equal(props.style.flexDirection, "row");
  assert.deepEqual(filled(), ["Search"]);
  await act(async () => t.mock.timers.tick(60_001));
  await s.press("Try Amazon again");
  await s.answer({ url: SEARCH, name: "search" });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  assert.deepEqual(filled(), ["Open on Amazon"]);
});

test("an old price offers to check again, beside the shop and on the product", async (t) => {
  const s = await screen(t, undefined, []);
  await s.search();
  await s.answer({ url: SEARCH, name: "search" });
  assert.doesNotMatch(s.text(), /Check again/);
  // The clock of the screen moves on; a new word from the app draws it anew.
  const later = async () => {
    await act(async () => t.mock.timers.tick(31 * 60_000));
    await s.tell({});
  };
  await later();
  assert.match(s.text(), /Seen 31 min ago/);
  await s.press("Check Amazon again");
  assert.equal(s.loads(), 2);
  await s.answer({ url: SEARCH, name: "search" });
  assert.doesNotMatch(s.text(), /Check again/);
  await s.press(/^Redmi 15C 5G Prime Edition/);
  await s.answer({ url: PHONE, name: "product" });
  assert.doesNotMatch(s.text(), /Check again/);
  await later();
  // The list's own link lies under the product.
  const links = s.renderer.root.findAll(
    ({ type, props }) =>
      String(type) === "button" &&
      props.accessibilityLabel === "Check Amazon again",
  );
  assert.equal(links.length, 2);
  await act(async () => links[1]?.props.onPress());
  assert.equal(s.loads(), 4);
  assert.equal(s.web().source.uri, PHONE);
});

test("a product's price has the size of the design, its facts break at large text", async (t) => {
  for (const [fontScale, way] of [
    [1, "row"],
    [2, "column"],
  ] as const) {
    const s = await shopsBeside(t);
    s.app.size.fontScale = fontScale;
    await s.search();
    await s.results(amazon, asPhone(20_000), 1);
    await s.press(/^Zentra Nova 5/);
    const styles = s.renderer.root
      .findAll(({ type }) => ["View", "Text"].includes(String(type)))
      .map(({ props }) => ({
        props,
        style: Object.assign({}, ...[props.style].flat()) as Json,
      }));
    const price = styles.find(({ style }) => style.fontSize === 24)?.style;
    assert.equal(price?.lineHeight, 30);
    const facts = styles.filter(
      ({ props, style }) => props.accessible && style.borderTopWidth === 1,
    );
    assert.ok(facts.length > 0);
    assert.equal(facts[0]?.style.flexDirection, way);
    await act(async () => s.renderer.unmount());
    t.mock.timers.reset();
  }
});

test("three shops: looking at one result leaves the other shop's search alone", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await s.results(myntra, undefined, 1);
  await s.press(/^Kurta 1/);
  assert.equal(s.loads(myntra), 2);
  await s.press("Back to results");
  assert.equal(s.webs(myntra).length, 0);
  assert.equal(s.webs().length, 1);
  await s.results(amazon);
  assert.match(s.text(), /4 results at Amazon/);
  await s.press(/^Redmi 15C 5G Prime Edition/);
  assert.equal(s.web().source.uri, PHONE);
  await s.answer({ url: PHONE, name: "product" });
  await s.press("Back to results");
  await s.press(/^Kurta 1/);
  assert.equal(s.loads(myntra), 3);
  assert.doesNotMatch(s.text(), /Sold by/);
});

test("an ad and a price with offers stand beside the price, never as it", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await s.results(
    myntra,
    (offer, index) => {
      offer.sponsored = index === 0 ? true : index === 1 ? null : false;
      offer.pricePaise = index === 2 ? null : 72100;
      offer.inStock = true;
      offer.mrpPaise = null;
      offer.delivery = null;
      offer.withOffers = { paise: 55500, text: "Best price with a coupon" };
    },
    3,
  );
  const text = s.text();
  assert.match(
    text,
    /₹721\nAd\n₹555 with offers, conditions not known\nKurta 1\nMyntra/,
  );
  assert.match(text, /₹721\n₹555 with offers[^\n]*\nKurta 2\nMyntra/);
  assert.match(text, /No price shown\n₹555 with offers[^\n]*\nKurta 3\n/);
  const labels = s.renderer.root
    .findAll((node) => String(node.type) === "button")
    .map((node) => String(node.props.accessibilityLabel));
  assert.ok(
    labels.some((label) =>
      label.startsWith(
        "Ad. Kurta 1. ₹721 at Myntra. ₹555 with offers, conditions not known",
      ),
    ),
  );
  await s.press(/^Ad\. Kurta 1/);
  assert.match(s.text(), /₹721\nAd\nSeen just now at Myntra/);
});

test("the search's price with offers stays when the product page has none", async (t) => {
  for (const [price, inStock, kept] of [
    [72100, true, true],
    [null, null, true],
    // A page price this low leaves the old offer price saying nothing.
    [55500, true, false],
    [null, false, false],
  ] as const) {
    const s = await shopsBeside(t);
    await s.search();
    await s.results(
      myntra,
      (offer) => {
        offer.withOffers = { paise: 55500, text: "Best price with a coupon" };
      },
      1,
    );
    await s.press(/^Kurta 1/);
    await s.results(
      myntra,
      (offer) => {
        offer.pricePaise = price;
        offer.inStock = inStock;
        offer.withOffers = null;
      },
      1,
    );
    const said =
      /With offers\nNot in the price above\. Conditions not known[^\n]*\n₹555, Best price with a coupon\nSeen just now in the search/;
    if (kept) assert.match(s.text(), said, `${price}`);
    else assert.doesNotMatch(s.text(), /With offers\n/, `${price}`);
    await act(async () => s.renderer.unmount());
    t.mock.timers.reset();
  }
});

test("other options: sold out is said, not known is not", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await s.results(myntra, undefined, 1);
  await s.press(/^Kurta 1/);
  await s.results(
    myntra,
    (offer) => {
      offer.variants = [
        { key: null, options: { Size: "S" }, inStock: true },
        { key: null, options: { Size: "M" }, inStock: false },
        { key: null, options: { Size: "L" }, inStock: null },
      ];
    },
    1,
  );
  assert.match(s.text(), /Other options\nS\nM \(sold out\)\nL(?:\n|$)/);
});

test("a shop's own page opens inside, others are asked about first", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await s.results(amazon);
  await s.fire("onHttpError", { statusCode: 403 }, myntra);
  await s.press("Open Myntra");
  const may = (url: string, isTopFrame?: boolean) =>
    s.web(myntra).onShouldStartLoadWithRequest?.({ url, isTopFrame } as never);
  assert.equal(may("https://www.myntra.com/login", true), true);
  assert.equal(may("https://www.google.com/recaptcha/", false), true);
  s.asked.length = 0;
  // Also another store thriftto knows: the bar above names Myntra.
  for (const url of ["https://blinkit.com/", "https://evil.test/"])
    assert.equal(may(url, true), false);
  assert.deepEqual(s.asked, ["https://blinkit.com/", "https://evil.test/"]);
  assert.equal(may("intent://www.myntra.com/#Intent;end", true), false);
  assert.equal(s.asked.length, 2);
});

test("a store's picture is checked as before, a shop's was checked already", () => {
  const { code } = transformSync(
    readFileSync(new URL("../ProductImage.tsx", import.meta.url), "utf8"),
    { loader: "tsx", jsx: "automatic", format: "cjs" },
  );
  const module = { exports: {} as Record<string, unknown> };
  new Function("require", "module", "exports", code)(
    (id: string) =>
      ({
        "react-native": {
          View: "View",
          Image: "Image",
          StyleSheet: { create: (styles: unknown) => styles },
        },
        "./capture": { mediaUrl },
        "./mock-origin": {},
        "./tokens": { radius: {}, space: {} },
        "./ui": { palette: {}, Icon: "icon" },
      })[id] ?? require(id),
    module,
    module.exports,
  );
  const shown = (provider: string | undefined, uri: string | undefined) => {
    let made!: ReactTestRenderer;
    act(() => {
      made = create(
        createElement(
          module.exports.ProductImage as ComponentType,
          {
            provider,
            uri,
          } as never,
        ),
      );
    });
    const [image] = made.root.findAll((node) => String(node.type) === "Image");
    return image?.props.source.uri;
  };
  const amazon = "https://m.media-amazon.com/images/I/1.jpg";
  const myntra = "https://assets.myntassets.com/1.jpg";
  assert.equal(shown("amazon-now", amazon), amazon);
  assert.equal(shown("amazon-now", myntra), undefined);
  assert.equal(shown("blinkit", amazon), undefined);
  assert.equal(shown(undefined, amazon), undefined);
  assert.equal(shown("shop", myntra), myntra);
  assert.equal(shown("shop", undefined), undefined);
});

test("a read that waits behind a refusal or a check loads no page", async (t) => {
  for (const [url, name] of [
    [SEARCH, "blocked"],
    ["https://www.amazon.in/errors/validateCaptcha?x=1", "blocked"],
    [SEARCH, "search"],
  ] as const) {
    const s = await screen(t, undefined, []);
    await s.search();
    let read: ShopRead | undefined;
    const key = { store: "amazon", storeProductId: "B0G2B1S4YL" };
    await act(async () => {
      void s.run.readProduct(key as never).then((r) => {
        read = r;
      });
    });
    assert.equal(s.loads(), 1);
    await s.answer({ url, name });
    // A good answer frees the place for it.
    const good = name === "search";
    assert.equal(s.loads(), good ? 2 : 1, url);
    assert.equal(s.webs().length, good ? 1 : 0);
    assert.equal(read?.state, good ? undefined : "blocked");
    await act(async () => s.renderer.unmount());
    assert.deepEqual(s.run.limiter.pages(), []);
    t.mock.timers.reset();
  }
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
  await s.press("Try Amazon again");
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
  assert.deepEqual(s.visited, []);
  await s.press("Open on Amazon");
  // Amazon Now goes by the same place and sign-in, so the app must hear of it.
  assert.deepEqual(s.visited, ["amazon"]);
  // Search, product and shop page each keep clear of the status bar.
  const areas = s.renderer.root.findAll(
    (node) => String(node.type) === "SafeArea",
  );
  assert.equal(areas.length, 3);
  // A screen reader hears only the page on top.
  const silent = s.renderer.root.findAll(
    (node) =>
      String(node.type) === "View" &&
      node.props.accessibilityElementsHidden &&
      // Not the pages being read, which are never seen.
      node.props.pointerEvents !== "none" &&
      node.props.importantForAccessibility === "no-hide-descendants",
  );
  assert.equal(silent.length, 2);
  const page = s.web();
  assert.equal(page.source.uri, PHONE);
  assert.equal(s.injected.length, 2);
  for (const name of Object.keys(page))
    assert.doesNotMatch(name, /inject|onMessage/i);
  await act(
    async () =>
      void page.onNavigationStateChange?.({ url: PHONE, canGoBack: true }),
  );
  await s.press("Back");
  assert.deepEqual(s.calls, ["back"]);
  assert.equal(s.webs().length, 1);
  await act(
    async () =>
      void page.onNavigationStateChange?.({ url: PHONE, canGoBack: false }),
  );
  await act(async () => void s.app.back.at(-1)?.());
  assert.equal(s.webs().length, 0);
  assert.match(s.text(), /Sold by/);
  await s.press("Open on Amazon");
  await s.fire("onError", { code: -2, description: "" });
  assert.deepEqual(s.visited, ["amazon", "amazon"]);
  assert.match(s.text(), /Amazon’s page didn’t load/);
  assert.match(s.text(), /If you were ordering, look at your orders/);
  assert.doesNotMatch(s.text(), /Nothing was sent/);
  await s.press("Close Amazon");
  assert.deepEqual(s.places(), []);
});

test("the bar names another site when the shop's page has moved there", async (t) => {
  const s = await screen(t);
  await s.search();
  await s.answer({ url: SEARCH, name: "blocked" });
  await s.press("Open Amazon");
  assert.deepEqual(s.visited, ["amazon"]);
  const moved = (url: string) =>
    act(
      async () =>
        void s
          .web()
          .onNavigationStateChange?.({ url, canGoBack: true } as never),
    );
  assert.match(s.text(), /Amazon\nIts own page/);
  const own = s.renderer.root.find(
    ({ type, children }) =>
      String(type) === "Text" && children[0] === "Its own page",
  );
  assert.equal(own.props.numberOfLines, undefined);
  await moved("https://www.amazon.in.evil.test/ap/signin");
  assert.match(s.text(), /www\.amazon\.in\.evil\.test\nNot Amazon’s own page/);
  assert.doesNotMatch(s.text(), /Its own page/);
  // Cut off, it would read like the shop's own.
  const [host] = s.renderer.root.findAll(
    ({ type, props }) =>
      String(type) === "Text" && props.accessibilityRole === "header",
  );
  assert.equal(host?.props.numberOfLines, undefined);
  for (const url of ["https://www.amazon.in/ap/signin", "about:blank"]) {
    await moved(url);
    assert.match(s.text(), /Amazon\nIts own page/, url);
  }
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
  await s.fire("onLoad", { url: uri });
  assert.equal(may(SEARCH), false);
  // The page's real address is the mock's; the script sees the shop's.
  const [data] = say(s.injected[0] ?? "", { url: uri, name: "search" });
  await s.fire("onMessage", { url: mock, data });
  assert.match(s.text(), /4 results at Amazon/);
  await s.press(/^Redmi 15C 5G Prime Edition/);
  await s.press("Back to results");
  await s.press(/^Redmi 15C 5G Prime Edition/);
  await s.fire("onError", { code: -8, description: "" });
  await s.press("Open on Amazon");
  assert.equal(may(`${mock}/shop/${encodeURIComponent(PHONE)}`), true);
  assert.equal(may(PHONE), false);
});

test("leaving also ends the searches that still wait for a place", async (t) => {
  const s = await screen(t, undefined, others);
  await s.search();
  const waiting = s.run.limiter.pages().filter(({ mounted }) => !mounted);
  assert.equal(waiting.length, 1);
  await act(async () => s.renderer.unmount());
  assert.deepEqual(s.run.limiter.pages(), []);
  assert.equal(s.run.mountedLoads().length, 0);
});

test("a grocery search clears the shops' hidden pages, and each loads once after it", async (t) => {
  const s = await shopsBeside(t);
  await s.search();
  await act(async () => t.mock.timers.tick(20_000));
  const first = s.web();
  await s.fire("onLoad", { url: SEARCH });
  const [late] = say(s.injected[0] ?? "", { url: SEARCH, name: "search" });
  assert.equal(s.webs(myntra).length + s.webs(meesho).length, 2);
  s.steps.length = 0;
  await s.tell({ groceriesBusy: true });
  // Gone in the step the search starts, not one later.
  assert.deepEqual(s.steps, [0]);
  assert.deepEqual(s.run.mountedLoads(), []);
  assert.ok(s.run.limiter.pages().every(({ mounted }) => !mounted));
  // The ended page can still speak: it is no answer and no refusal.
  await act(async () => {
    first.onMessage?.({ nativeEvent: { url: SEARCH, data: late } });
    first.onHttpError?.({ nativeEvent: { statusCode: 503 } });
  });
  // Longer than a page may take. Waiting is no timeout.
  await act(async () => t.mock.timers.tick(60_000));
  for (const shop of [amazon, myntra, meesho]) {
    assert.match(
      s.text(),
      new RegExp(`${shop.name} is read when your grocery search is done`),
    );
    assert.equal(s.loads(shop), 1);
  }
  assert.doesNotMatch(s.text(), /answer|refused|Searching|₹/);
  assert.equal(s.app.stored.size, 0);
  await s.tell({ groceriesBusy: false });
  // The 30 seconds count from this start.
  await act(async () => t.mock.timers.tick(s.run.LOAD_MS - 1));
  for (const shop of [amazon, myntra, meesho]) {
    assert.match(s.text(), new RegExp(`Searching ${shop.name}`));
    const { id, url } = s.run
      .mountedLoads()
      .find(({ source }) => source === shop) as Load;
    if (shop !== meesho) await s.results(shop);
    else
      await s.fire(
        "onMessage",
        {
          url,
          data: JSON.stringify({ id, href: url, answer: { state: "empty" } }),
        },
        shop,
      );
    assert.equal(s.loads(shop), 2);
  }
  assert.match(
    s.text(),
    /4 results at Amazon[\s\S]*4 results at Myntra[\s\S]*Meesho found nothing/,
  );
  assert.equal(s.webs().length, 0);
  assert.equal(s.heard.length, 2);
  assert.deepEqual(s.run.limiter.pages(), []);
});

test("nothing starts during a grocery search, and the open shop page stays", async (t) => {
  const s = await screen(t, undefined, []);
  await s.search();
  await s.answer({ url: SEARCH, name: "search" });
  await s.tell({ groceriesBusy: true });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  assert.match(s.text(), /Amazon is read when your grocery search is done/);
  assert.equal(s.webs().length, 0);
  await s.press("Open on Amazon");
  const page = s.web();
  assert.equal(page.source.uri, PHONE);
  await s.tell({ groceriesBusy: false });
  await s.tell({ groceriesBusy: true });
  assert.equal(s.web().source.uri, PHONE);
  // Results, the shop's page, and the hidden page between the two grocery searches.
  assert.equal(s.loads(), 3);
  await s.press("Close Amazon");
  await s.press("Back to results");
  await s.search("kettle");
  let read: ShopRead | undefined;
  const track = () =>
    act(async () => {
      const key = { store: "amazon", storeProductId: "B0G2B1S4YL" };
      void s.run.readProduct(key as never).then((r) => {
        read = r;
      });
    });
  await track();
  assert.equal(s.webs().length, 0);
  assert.equal(s.loads(), 3);
  await s.tell({ groceriesBusy: false });
  assert.equal(s.web().source.uri, "https://www.amazon.in/s?k=kettle");
  await s.fire("onError", { code: -8, description: "" });
  await s.answer({ url: PHONE, name: "product" });
  assert.equal(read?.state, "ok");
  // Leaving during a grocery search leaves nothing behind that waits.
  await s.search("phone");
  await s.tell({ groceriesBusy: true });
  await track();
  await act(async () => s.renderer.unmount());
  assert.deepEqual(read, { state: "unreached", why: "timeout" });
  assert.deepEqual(s.run.limiter.pages(), []);
});

test("one tap costs three loads at most, however often the groceries search", async (t) => {
  const s = await screen(t, undefined, []);
  await s.search();
  for (let i = 0; i < 12; i++) {
    await s.tell({ groceriesBusy: true });
    await s.tell({ groceriesBusy: false });
  }
  assert.equal(s.loads(), 3);
  assert.match(s.text(), /Amazon was not read/);
  assert.doesNotMatch(s.text(), /refused|in time|₹/);
  assert.deepEqual(s.run.limiter.pages(), []);
  // The shop refused nothing, so there is no pause.
  await s.press("Try Amazon again");
  assert.equal(s.loads(), 4);
  await s.answer({ url: SEARCH, name: "search" });
  assert.match(s.text(), /4 results at Amazon/);
});

test("a read still waiting for a place loses no load to a grocery search", async (t) => {
  const s = await screen(t, undefined, []);
  // The search holds Amazon's one place, so the product waits.
  await s.search();
  let read: ShopRead | undefined;
  const key = { store: "amazon", storeProductId: "B0G2B1S4YL" };
  await act(async () => {
    void s.run.readProduct(key as never).then((r) => {
      read = r;
    });
  });
  const groceries = async () => {
    await s.tell({ groceriesBusy: true });
    await s.tell({ groceriesBusy: false });
  };
  // The two take turns: five grocery searches end the search three times,
  // and the product, which waited through three of them, only twice.
  for (let i = 0; i < 5; i++) await groceries();
  assert.match(s.text(), /Amazon was not read/);
  assert.equal(read, undefined);
  assert.equal(s.web().source.uri, PHONE);
  await s.answer({ url: PHONE, name: "product" });
  assert.equal((read as ShopRead | undefined)?.state, "ok");
  assert.equal(s.loads(), 6);
});

test("a search the shop's address can't carry loads nothing and offers the shop", async (t) => {
  const s = await screen(t, undefined, [myntraSource]);
  await s.search("login");
  assert.equal(s.loads(myntraSource), 0);
  assert.equal(s.loads(), 1);
  assert.match(s.text(), /Myntra can’t be searched for this/);
  assert.doesNotMatch(s.text(), /Searching Myntra|Try again/);
  await s.press("Open Myntra");
  assert.equal(s.web(myntraSource).source.uri, "https://www.myntra.com/");
});

test("a read that was ended before it began answers and loads nothing", async (t) => {
  const s = await screen(t);
  const key = { store: "amazon", storeProductId: "B0G2B1S4YL" };
  assert.deepEqual(await s.run.readProduct(key as never, AbortSignal.abort()), {
    state: "unreached",
    why: "timeout",
  });
  assert.equal(s.loads(), 0);
  assert.deepEqual(s.run.limiter.pages(), []);
});

test("behind another tab everything goes on, and Back is let through", async (t) => {
  const s = await screen(t, undefined, []);
  const back = async () => {
    let taken: boolean | undefined;
    await act(async () => {
      taken = s.app.back.at(-1)?.();
    });
    return taken;
  };
  await s.search();
  await s.tell({ active: false });
  await s.answer({ url: SEARCH, name: "search" });
  assert.match(s.text(), /4 results at Amazon/);
  await s.tell({ active: true });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  await s.tell({ active: false });
  assert.equal(s.webs().length, 1);
  assert.equal(await back(), false);
  await s.answer({ url: PHONE, name: "product" });
  await s.tell({ active: true });
  await s.press("Open on Amazon");
  await s.tell({ active: false });
  assert.equal(await back(), false);
  await s.tell({ active: true });
  assert.equal(s.webs().length, 1);
  assert.equal(s.loads(), 3);
  assert.equal(await back(), true);
  assert.equal(s.webs().length, 0);
  assert.match(s.text(), /Sold by/);
  assert.equal(await back(), true);
  assert.doesNotMatch(s.text(), /Sold by/);
});

const DAY = 86_400_000;
/** A tracker that watches these products since yesterday, each at ₹20,000. */
async function watching(...ids: string[]) {
  const kept = new Map<string, string>();
  let now = NOW - DAY;
  const tracker = priceHistory(
    {
      getItem: async (key) => kept.get(key) ?? null,
      setItem: async (key, value) => void kept.set(key, value),
      multiGet: async (keys) => keys.map((k) => [k, kept.get(k) ?? null]),
      multiSet: async (pairs) => {
        for (const [key, value] of pairs) kept.set(key, value);
      },
      multiRemove: async (keys) => {
        for (const key of keys) kept.delete(key);
      },
      getAllKeys: async () => [...kept.keys()],
    },
    () => now || Date.now(),
  );
  for (const id of ids)
    await tracker.watch({
      ...phone("amazon", id, { title: `Watched ${id}`, pricePaise: 2_000_000 }),
      seen: {
        at: new Date(now).toISOString(),
        by: "this-phone",
        page: "product",
        method: "dom",
      },
    });
  // From here on the phone's clock.
  now = 0;
  return tracker;
}
const settled = () =>
  act(async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve();
  });
const opened = async (
  t: TestContext,
  ids: string[],
  extra: readonly object[] = [],
) => {
  const tracker = await watching(...ids);
  const s = await screen(t, undefined, extra, false, tracker);
  await settled();
  const answer = async (page: Page) => {
    await s.answer(page);
    await settled();
  };
  const tell = async (tab: Parameters<typeof s.tell>[0]) => {
    await s.tell(tab);
    await settled();
  };
  return { ...s, tracker, answer, tell };
};
const PRODUCT = { url: PHONE, name: "product" };

test("Shop in front checks a watched price once, and says a fall once", async (t) => {
  const s = await opened(t, ["B0G2B1S4YL"]);
  assert.equal(s.web().source.uri, PHONE);
  await s.answer(PRODUCT);
  assert.match(s.text(), /Prices you watch[\s\S]*₹3,501 less than on 22 Dec/);
  await s.tell({ active: false });
  await s.tell({ active: true });
  assert.equal(s.loads(), 1);
  await s.press(/^Prices you watch\. .*₹3,501 less/);
  await settled();
  assert.match(s.text(), /Watchlist[\s\S]*Checked at/);
  await s.press("Back");
  assert.match(s.text(), /Prices you watch/);
  assert.doesNotMatch(s.text(), /less than/);
  // The next look finds the same price: no news.
  await s.tell({ active: false });
  await act(async () => t.mock.timers.tick(6 * 3_600_000));
  assert.equal(s.loads(), 1);
  await s.tell({ active: true });
  assert.equal(s.loads(), 2);
  await s.answer(PRODUCT);
  assert.doesNotMatch(s.text(), /less than/);
});

test("no watched price is checked behind another tab, app or grocery search", async (t) => {
  const s = await opened(t, ["B0G2B1S4YL"]);
  const app = async (state: string) => {
    await act(async () => {
      for (const listener of s.app.state) listener(state);
    });
    await settled();
  };
  const looks = async (
    away: () => Promise<void>,
    home: () => Promise<void>,
  ) => {
    await away();
    assert.equal(s.webs().length, 0);
    await act(async () => t.mock.timers.tick(60_000));
    assert.equal(s.webs().length, 0);
    await home();
  };
  await looks(
    () => s.tell({ active: false }),
    () => s.tell({}),
  );
  assert.equal(s.loads(), 2);
  await looks(
    () => app("background"),
    () => app("active"),
  );
  assert.equal(s.loads(), 3);
  // Three loads are what one look may cost.
  await looks(
    () => s.tell({ groceriesBusy: true }),
    () => s.tell({}),
  );
  assert.equal(s.loads(), 3);
  assert.deepEqual(s.run.limiter.pages(), []);
  await s.press("Prices you watch");
  await settled();
  assert.match(s.text(), /was cut short/);
});

test("a search goes before the watched prices, and is kept once", async (t) => {
  const s = await opened(t, ["B0G2B1S4YL"]);
  const saves: number[] = [];
  const { save } = s.tracker;
  s.tracker.save = (offers) => {
    saves.push(offers.length);
    return save(offers);
  };
  assert.equal(s.web().source.uri, PHONE);
  await s.search();
  assert.equal(s.web().source.uri, SEARCH);
  await s.answer({ url: SEARCH, name: "search" });
  assert.deepEqual(saves, [4]);
  // Then the round goes on.
  assert.equal(s.web().source.uri, PHONE);
  await s.answer(PRODUCT);
  assert.equal(s.loads(), 3);
  assert.deepEqual(saves, [4]);
  assert.equal((await s.tracker.watched())?.[0]?.check?.state, "ok");
});

test("a refusal ends the round for that shop, also for the next opening", async (t) => {
  const s = await opened(t, ["B0G2B1S4YL", "B0G2B1S4YM"]);
  await s.fire("onHttpError", { statusCode: 503 });
  await settled();
  assert.equal(s.webs().length, 0);
  await act(async () => t.mock.timers.tick(3_600_000));
  await s.tell({ active: false });
  await s.tell({ active: true });
  assert.equal(s.loads(), 1);
});

test("without a tracker nothing is watched, checked or shown of it", async (t) => {
  const s = await screen(t, undefined, []);
  assert.equal(s.loads(), 0);
  await s.search();
  await s.answer({ url: SEARCH, name: "search" });
  await s.press(/^Redmi 15C 5G Prime Edition/);
  assert.doesNotMatch(s.text(), /watch|Price history/i);
});

test("the watchlist opens a product, without a comparison nobody searched for", async (t) => {
  const s = await opened(t, ["B0G2B1S4YL"], others.slice(0, 1));
  await s.answer(PRODUCT);
  await s.press(/^Prices you watch/);
  await settled();
  await s.press(/^Redmi 15C/);
  await settled();
  // At once what was known, then its page.
  assert.match(s.text(), /₹16,499[\s\S]*Price history/);
  assert.equal(s.web().source.uri, PHONE);
  await s.answer(PRODUCT);
  assert.match(s.text(), /Sold by/);
  assert.doesNotMatch(s.text(), /Same product|Similar|other shops|Myntra/i);
  const back = () => act(async () => void s.app.back.at(-1)?.());
  await back();
  assert.doesNotMatch(s.text(), /Sold by/);
  assert.match(s.text(), /Watchlist/);
  await back();
  assert.doesNotMatch(s.text(), /Watchlist/);
  assert.equal(s.loads(), 2);
});

test("the rest of the app takes nothing from shop/ but its index", () => {
  const app = new URL("../", import.meta.url);
  const files = globSync("{*,basket/**/*,engine/**/*,shell/**/*}.{ts,tsx}", {
    cwd: app,
    // Made by a script; it holds each shop's addresses for shop/ itself.
    exclude: ["capture.bundle.ts"],
  });
  for (const name of ["App.tsx", "engine/limiter.ts", "shell/modes.ts"])
    assert.ok(files.includes(name), name);
  for (const name of files)
    assert.doesNotMatch(
      readFileSync(new URL(name, app), "utf8"),
      /["'](?:\.\.?\/)+shop\/(?!index)/,
      name,
    );
});

test("a refused shop is asked again at the time that was said, not before", () => {
  const { problem } = load().file(
    "words.ts",
  ) as unknown as typeof import("../shop/words.ts");
  const said = (retryAt: Date) =>
    problem({ state: "blocked", retryAt: retryAt.toISOString() }, "Amazon")
      .text;
  assert.match(said(new Date(2026, 11, 23, 11, 55, 20)), /before 11:56/);
  assert.match(said(new Date(2026, 11, 23, 11, 59, 1)), /before 12:00/);
  assert.match(said(new Date(2026, 11, 23, 9, 5)), /before 9:05/);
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
