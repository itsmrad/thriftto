import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { transformSync } from "esbuild";
import { type ComponentType, createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { sources } from "../capture.bundle.ts";
import { lookAt, scrub, stops } from "../shop/look-page.ts";
import {
  keyOf,
  type Look,
  type Looks,
  leaves,
  nextStep,
  type PageKind,
  productOf,
  type Shop,
  stopOf,
} from "../shop/look-steps.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const one = (more: Partial<Look> = {}) => ({ asked: "x", ...more }) as Look;

test("the shops come one after the other, and no page twice", () => {
  const looks: Looks = {};
  const steps: string[] = [];
  const take = (more: Partial<Look>) => {
    const step = nextStep(looks) as { shop: Shop; page: PageKind };
    steps.push(`${step.shop} ${step.page}`);
    looks[keyOf(step.shop, step.page)] = one(more);
  };
  take({ product: "zz11aa" });
  // The app ended before an answer: the load is used up all the same.
  take({});
  // Refused, although a product was seen.
  take({ product: "1234567", stopped: "refused" });
  take({ leftOut: true });
  take({ product: "B000000001" });
  take({ leftOut: true });
  assert.deepEqual(steps, [
    "meesho search",
    "meesho product",
    "myntra search",
    "flipkart search",
    "amazon search",
    "amazon product",
  ]);
  assert.equal(nextStep(looks), undefined);
});

test("a refusal, a check, a sign-in and an app end the shop", () => {
  assert.ok(stopOf({ state: "blocked" }));
  assert.ok(stopOf({ state: "needs-user" }));
  assert.equal(stopOf({ state: "changed" }), undefined);
  assert.ok(leaves("https://other.test/"));
  assert.ok(leaves("someapp://open"));
  assert.equal(leaves("about:blank"), undefined);
  for (const path of [
    "/account/login",
    "/ap/signin",
    "/errors/validateCaptcha",
  ])
    assert.ok(stops(path, ""), path);
  assert.ok(stops("/search", "Are you a human?"));
  assert.ok(!stops("/search", "Made-up kurti ₹111"));
});

test("the product is the first that is no ad, else the first link of that shop", () => {
  const offer = (id: string, sponsored: boolean | null) =>
    ({ key: { storeProductId: id }, sponsored }) as never;
  const offers = [offer("aa11", true), offer("bb22", null)];
  assert.equal(
    productOf("meesho", { state: "ok", data: { offers } }, []),
    "bb22",
  );
  const links = [
    "https://www.meesho.com/x/p/zz11aa",
    "https://www.flipkart.com/help",
    "https://www.flipkart.com/made-up/p/itm0123456789abc?pid=ABCDEFGH12345678&lid=x",
  ];
  assert.equal(
    productOf("flipkart", { state: "changed" }, links),
    "ABCDEFGH12345678",
  );
  assert.equal(productOf("amazon", undefined, links), undefined);
});

test("nothing that may be a token leaves the page, and prices do", () => {
  const kept =
    '{"name":"Made-up kurti","price":111,"mrp":"222","token":"KEEP"}';
  const json = scrub(kept.replace("KEEP", "s3cr3t"));
  assert.deepEqual(JSON.parse(json), {
    ...JSON.parse(kept),
    token: "[removed]",
  });
  for (const text of [
    '{"sessionId":"s3cr3t\\"s3cr3t"}',
    '{"user_id":5333333,"a":1}',
    '{"session":{"id":"s3cr3t"}}',
    '"{\\"accessToken\\":\\"s3cr3t\\"}"',
    "csrfToken = 's3cr3t';",
    '<i data-a="{&quot;deviceId&quot;:&quot;s3cr3t&quot;}"></i>',
    '<input type="hidden" name="anti-csrftoken-a2z" value="s3cr3t">',
    '<meta name="csrf-token" content="s3cr3t">',
    "https://shop.test/x?a=1&amp;visitorId=s3cr3t&amp;b=2",
    "var ue_sid = 's3cr3t'",
    "262-5333333-5333333",
    "eyJhbGciOiJI.eyJzM2NyM3Q.s3cr3t",
  ])
    assert.doesNotMatch(scrub(text), /s3cr3t|5333333/, text);
  assert.equal(JSON.parse(scrub('{"user_id":5333333,"a":1}')).a, 1);
  assert.match(scrub("?a=1&amp;visitorId=s3cr3t&amp;b=2"), /b=2$/);
});

test("scrubbing a long page takes no long time", () => {
  const page = `${"eyJ".repeat(300_000)} ${'"token":"'.repeat(5_000)}`;
  const start = performance.now();
  scrub(page);
  assert.ok(performance.now() - start < 5_000);
});

test("the record holds the source and the page data, never a getter's or a secret", () => {
  const script = (id: string, type: string | null, textContent: string) => ({
    id,
    textContent,
    getAttribute: () => type,
  });
  const doc = {
    title: "Made-up page",
    body: { innerText: "Made-up kurti" },
    documentElement: { outerHTML: "<html><h5>₹111</h5></html>" },
    querySelectorAll: (of: string) =>
      of === "script"
        ? [
            script("__NEXT_DATA__", "application/json", '{"a":1}'),
            script("", "application/ld+json", '{"@type":"Product"}'),
            script("", null, 'window.__INITIAL_STATE__ = {"b":2};'),
            script("", null, "other()"),
          ]
        : [{ href: "https://www.meesho.com/x/p/zz11aa" }],
  };
  const win = {
    location: new URL("https://www.meesho.com/search?q=x"),
    performance: { getEntriesByType: () => [{ responseStatus: 200 }] },
    innerWidth: 390,
    innerHeight: 700,
    devicePixelRatio: 3,
    navigator: { userAgent: "test" },
    __myx: { price: 111, session: { deep: { id: "s3cr3t" } } },
    get __INITIAL_STATE__() {
      return assert.fail("a getter was run");
    },
  };
  const page = lookAt(win as never, doc as never);
  assert.equal(page.status, 200);
  assert.equal(page.stop, false);
  assert.equal(page.source?.text, "<html><h5>₹111</h5></html>");
  assert.deepEqual(Object.keys(page.data), [
    "window.__myx",
    "script 0 #__NEXT_DATA__",
    "script 1 ld+json",
    "script 2 __INITIAL_STATE__",
  ]);
  assert.equal(
    page.data["window.__myx"]?.text,
    '{"price":111,"session":"[removed]"}',
  );
});

/** The kit's screen as the app runs it, around stand-ins for the phone's own parts. */
async function screen(
  t: TestContext,
  stored = new Map<string, string>(),
  { build = "abc1234", mock }: { build?: string; mock?: string } = {},
) {
  const modules = new Map<string, unknown>();
  const injected: string[] = [];
  let ids = 0;
  const stubs: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      ScrollView: "ScrollView",
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
    },
    "react-native-safe-area-context": {
      SafeAreaProvider: "Area",
      SafeAreaView: "Area",
    },
    "react-native-webview": { WebView: "web" },
    "expo-crypto": { randomUUID: () => `code-${++ids}` },
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: {
        getItem: async (key: string) => stored.get(key) ?? null,
        setItem: async (key: string, value: string) =>
          void stored.set(key, value),
      },
    },
    "../ui": { palette: {}, Button: "button" },
    "../capture.bundle.ts": {
      sources,
      pageScripts: { meesho: "READER", look: "LOOK" },
    },
    "../mock-origin.ts": { mock },
  };
  function file(name: string): unknown {
    if (modules.has(name)) return modules.get(name);
    const module = { exports: {} };
    const { code } = transformSync(
      readFileSync(new URL(`../shop/${name}`, import.meta.url), "utf8"),
      {
        loader: "tsx",
        jsx: "automatic",
        format: "cjs",
        define: {
          "process.env.EXPO_PUBLIC_LOOK_SHA": JSON.stringify(build),
        },
      },
    );
    new Function("require", "module", "exports", code)(
      (id: string) => {
        if (id in stubs) return stubs[id];
        if (id === "../WebView") return file("../WebView.tsx");
        if (id.startsWith("./")) return file(`${id.slice(2)}.ts`);
        return require(id === "../tokens" ? "../tokens.ts" : id);
      },
      module,
      module.exports,
    );
    modules.set(name, module.exports);
    return module.exports;
  }
  const { LookScreen } = file("LookScreen.tsx") as {
    LookScreen: ComponentType;
  };
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(LookScreen), {
      createNodeMock: ({ type }) =>
        type === "web"
          ? { injectJavaScript: (code: string) => injected.push(code) }
          : null,
    });
  });
  t.after(() => act(async () => renderer.unmount()));
  const all = (type: string) =>
    renderer.root.findAll((node) => String(node.type) === type);
  const web = () => {
    assert.equal(all("web").length, 1);
    return all("web")[0]?.props as Record<string, (event: unknown) => unknown>;
  };
  const fire = (event: string, nativeEvent: unknown) =>
    act(async () => void web()[event]?.({ nativeEvent }));
  return {
    injected,
    all,
    fire,
    buttons: () => all("button").map((b) => b.props.accessibilityLabel),
    text: () => JSON.stringify(renderer.toJSON()),
    url: () => (web().source as unknown as { uri: string }).uri,
    may: (url: string) =>
      web().onShouldStartLoadWithRequest?.({ url, isTopFrame: true }),
    press: (label: string, times = 1) =>
      act(async () => {
        const button = all("button").find(
          (b) => b.props.accessibilityLabel === label,
        );
        assert.ok(button, label);
        for (let i = 0; i < times; i++) button.props.onPress();
      }),
    say: (message: object) =>
      fire("onMessage", {
        url: SEARCH,
        data: JSON.stringify({ id: "code-1", ...message }),
      }),
  };
}
const SEARCH = "https://www.meesho.com/search?q=cotton%20kurti";
const page = (more: object = {}) => ({ href: SEARCH, links: [], ...more });

test("one tap, one page, in sight until Done, and its product after it", async (t) => {
  const stored = new Map<string, string>();
  const s = await screen(t, stored);
  assert.equal(s.all("web").length, 0);
  await s.press("Open Meesho search", 2);
  assert.equal(s.url(), SEARCH);
  // Used up before anything came back.
  assert.ok(stored.has(keyOf("meesho", "search")));
  assert.equal(s.may(`${SEARCH}&page=2`), true);
  await s.fire("onLoad", { url: SEARCH });
  await s.fire("onLoad", { url: SEARCH });
  assert.equal(s.injected.filter((code) => /READER/.test(code)).length, 1);
  await s.say({ href: SEARCH, answer: { state: "changed", code: "noCards" } });
  assert.match(s.injected.at(-1) ?? "", /LOOK/);
  assert.equal(s.url(), SEARCH);
  assert.equal(s.may(`${SEARCH}&page=2`), false);
  await s.say({ look: "afterAnswer", page: page() });
  await s.press("Done");
  const links = ["https://www.meesho.com/x/p/zz11aa"];
  await s.say({ look: "atDone", page: page({ links }) });
  assert.equal(s.all("web").length, 0);
  assert.deepEqual(s.buttons(), [
    "Open Meesho product",
    "Leave out Meesho product",
  ]);
  const look = JSON.parse(stored.get(keyOf("meesho", "search")) ?? "");
  assert.equal(look.build, "abc1234");
  assert.deepEqual(look.said, { state: "changed", code: "noCards" });
  for (const part of ["afterAnswer", "atDone"])
    assert.ok(stored.has(`${keyOf("meesho", "search")}:${part}`), part);
  await s.press("Open Meesho product");
  assert.equal(s.url(), "https://www.meesho.com/s/p/zz11aa");
});

test("a refusal ends the shop, also after a new start", async (t) => {
  const stored = new Map<string, string>();
  const s = await screen(t, stored);
  await s.press("Open Meesho search");
  await s.fire("onHttpError", { statusCode: 403 });
  assert.match(s.text(), /Stopped: refused with status 403/);
  assert.deepEqual(s.buttons(), ["Done"]);
  await s.press("Done");
  await s.say({ look: "atDone", page: page() });
  for (const at of [s, await screen(t, stored)])
    assert.deepEqual(at.buttons(), [
      "Open Myntra search",
      "Leave out Myntra search",
    ]);
});

test("a page sent to an app or another site ends the shop", async (t) => {
  for (const url of ["someapp://open", "https://other.test/"]) {
    const s = await screen(t);
    await s.press("Open Meesho search");
    await act(async () => void s.may(url));
    assert.match(s.text(), /Stopped: sent to/, url);
  }
});

test("without its commit or with the made-up server on, nothing can be opened", async (t) => {
  for (const wrong of [{ build: "" }, { mock: "http://127.0.0.1:9089" }]) {
    const s = await screen(t, undefined, wrong);
    assert.deepEqual(s.buttons(), []);
  }
});
