import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { act } from "react-test-renderer";
import { launch, platform } from "./journey.mjs";

/**
 * A store page in Android's web view, with the events in the order Chromium's AwWebContentsObserver and
 * react-native-webview give them. What differs from an iPhone:
 * - a page that changes its own address starts a "load" that never ends;
 * - a load the app says no to still ends, under the address that never opened;
 * - no question about a load says whether it is for a frame;
 * - a "load" ends only once every picture and frame is there;
 * - a message names only the sender's origin.
 */
export async function phone(t, stores, { ios = false, cart } = {}) {
  platform.OS = ios ? "ios" : "android";
  t.after(() => {
    platform.OS = "ios";
  });
  const scripts = [];
  /** The app's questions to the page about itself. They run in it at once. */
  const asked = [];
  let page;
  if (cart)
    t.mock.timers.enable({
      apis: ["setTimeout", "setInterval", "Date"],
      now: Date.parse("2026-01-01T09:00:00Z"),
    });
  const place = { pin: "560001", locality: "Test City", scope: "s" };
  const kept =
    cart &&
    new Map(
      Object.entries({
        "thriftto.confirmedPin": place,
        "thriftto.storeAccess": {
          scope: "s",
          placeRule: 3,
          unshown: [],
          ...Object.fromEntries(stores.map((store) => [store, "connected"])),
        },
        "thriftto.cart": cart,
      }).map(([key, value]) => [key, JSON.stringify(value)]),
    );
  const ui = await launch(t, false, stores, undefined, {
    kept,
    restarted: false,
    injected: (code) => {
      if (/const (?:context|target)=/.test(code)) scripts.push(code);
      else if (code.includes("__thrifttoDocument")) {
        asked.push(code);
        page?.run(code);
      } else scripts.push(code);
    },
  });
  const web = (part) => ui.webs().find((w) => w.source.uri?.includes(part));
  const tell = async (part, name, event) => {
    const props = web(part);
    await act(async () => props?.[name]?.({ nativeEvent: event }));
    // react-native-webview passes both on to this one too.
    if (/^onLoad(?:Start)?$/.test(name))
      await act(async () => web(part)?.onNavigationStateChange?.(event));
  };
  return {
    ui,
    web,
    scripts,
    asked,
    tell,
    /** A new document: its start is told once it is there. */
    async open(part, url = web(part).source.uri) {
      const said = [];
      const ready = [];
      const listen = (name, run) =>
        name === "DOMContentLoaded" && ready.push(run);
      const window = {
        location: { href: url, origin: new URL(url).origin },
        CustomEvent: class {},
        addEventListener: listen,
        dispatchEvent() {},
        navigator: {},
        XMLHttpRequest: class {
          open() {}
        },
        setTimeout,
        URL,
        document: {
          readyState: "loading",
          addEventListener: listen,
          querySelectorAll: () => [],
        },
        ReactNativeWebView: { postMessage: (data) => said.push(data) },
      };
      Object.assign(window, { window, top: window });
      const flush = async () => {
        while (said.length)
          await tell(part, "onMessage", {
            url: ios ? window.location.href : window.location.origin,
            data: said.shift(),
          });
      };
      page = { run: (code) => runInNewContext(code, window) };
      const early = web(part).injectedJavaScriptBeforeContentLoaded;
      await tell(part, "onLoadStart", { url });
      if (early) page.run(early);
      await flush();
      const after = () => {
        const code = web(part)?.injectedJavaScript;
        if (code?.includes("const context=")) scripts.push(code);
        else if (code) page.run(code);
      };
      return {
        /** The page's own mark, by which the app knows it again. */
        mark: () => window.__thrifttoDocument,
        /** Everything the page itself is made of is there; pictures and frames may not be. */
        async drawn() {
          window.document.readyState = "interactive";
          for (const run of ready.splice(0)) run();
          await flush();
          // An iPhone puts this in now, Android at the end of the load.
          if (ios) after();
          await flush();
        },
        async loaded() {
          window.document.readyState = "complete";
          await tell(part, "onLoad", { url: window.location.href });
          if (!ios) after();
          await flush();
        },
        /** history.pushState or replaceState: Android tells a start without an end, an iPhone an end without a start. */
        async push(next) {
          window.location.href = next;
          await tell(part, ios ? "onLoad" : "onLoadStart", { url: next });
          await flush();
        },
        say: (data) =>
          tell(part, "onMessage", {
            url: ios ? window.location.href : window.location.origin,
            data,
          }),
      };
    },
    /** The page wants to go somewhere. When the app says no, the web view ends that "load" all the same. */
    async go(part, url) {
      let yes;
      await act(async () => {
        yes = web(part).onShouldStartLoadWithRequest({
          url,
          ...(ios && { isTopFrame: true }),
        });
      });
      if (!yes && !ios) await tell(part, "onLoad", { url });
      return yes;
    },
    /** A frame in the page wants an address that is no web page: the only ones Android asks about. */
    async frame(part, url) {
      let yes;
      await act(async () => {
        yes = web(part).onShouldStartLoadWithRequest({
          url,
          ...(ios && { isTopFrame: false }),
        });
      });
      return yes;
    },
    async until(part) {
      for (let i = 0; i < 400 && !web(part); i++) await ui.tick(1_000);
      assert.ok(web(part), `${part} never opened`);
    },
  };
}
export const stores = [
  ["bigbasket", "bigbasket.com"],
  ["amazon-now", "amazon.in"],
  ["flipkart-minutes", "flipkart.com"],
];
/** One of the store's goods in the cart, perhaps already in the store's own. */
export const line = (provider) => ({
  key: `${provider}:123`,
  provider,
  label: "Milk",
  pack: "500 ml",
  variant: "Toned",
  storeId: "branch-a",
  priceInr: "30",
  productId: "123",
  productUrl: {
    bigbasket: "https://www.bigbasket.com/pd/123/milk/",
    "amazon-now": "https://www.amazon.in/dp/B000000123",
    "flipkart-minutes":
      "https://www.flipkart.com/milk/p/itm0000000000123?pid=MLK0000000000123&marketplace=HYPERLOCAL",
  }[provider],
  pin: "560001",
  observedAt: "2026-01-01T09:00:00.000Z",
  quantity: 1,
  added: 1,
  uncertain: true,
});
export const sync = async (ui) => {
  await ui.press(/^Connect your stores\./);
  await ui.press("Sync location to all stores");
};
/** Whether the button can be pressed. */
export const button = (ui, label) => !ui.label(label).disabled;
export const named = {
  bigbasket: "BigBasket",
  "amazon-now": "Amazon Now",
  "flipkart-minutes": "Flipkart Minutes",
};
export const targetOf = (scripts) =>
  JSON.parse(/const target=(.*?);/.exec(scripts.at(-1))[1]);
