import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createElement,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { PROVIDERS, STORES } from "../capture.ts";
import { launch, platform } from "./journey.mjs";

/**
 * The whole app on a phone whose web views are real browser pages, and whose stores are made up: every request
 * ends in `site`, nothing leaves this machine. What a web view does beside loading a page is written after
 * react-native-webview 14 (RNCWebViewImpl.m and RNCWebViewClient.java), each time where it is done.
 */

/** Runs in every frame before the store's own scripts. */
function inPage(ios) {
  const say = window.__phone;
  delete window.__phone;
  window.ReactNativeWebView = {
    postMessage: (data) => say("message", String(data), location.href),
  };
  // A press by a script is thriftto's or the page's own; the user's is trusted. Pages mark what matters with data-is.
  addEventListener(
    "click",
    ({ target, isTrusted }) => {
      if (isTrusted) return;
      const marked = target.closest?.("[data-is]");
      const words = (target.innerText ?? target.value ?? "").trim();
      say(
        "press",
        marked?.dataset.is ?? `${target.tagName} ${words.slice(0, 60)}`,
        location.href,
      );
    },
    true,
  );
  const full = (to) => (to ? new URL(to, location.href).href : "about:blank");
  window.open = (to) => {
    if (ios) {
      // createWebViewWithConfiguration tells the app and gives the page no window.
      say("window", full(to), location.href);
      return null;
    }
    // onCreateWindow makes a window nobody sees; only an address given to it reaches the app.
    const go = (address) => say("window", full(address), location.href);
    if (to && to !== "about:blank") go(to);
    return {
      closed: false,
      close() {},
      focus() {},
      get location() {
        return { href: "about:blank", assign: go, replace: go };
      },
      set location(address) {
        go(address);
      },
    };
  };
}

class Web {
  constructor(phone, props) {
    this.phone = phone;
    this.props = props;
    this.pending = undefined;
    this.closed = false;
  }
  /** An event for the app. The phone would close the app on an error in it. */
  tell(name, event) {
    if (this.closed) return;
    try {
      return this.props[name]?.(event);
    } catch (error) {
      this.phone.crashed ??= `${name}: ${error.stack}`;
    }
  }
  started(url) {
    this.tell("onLoadStart", { nativeEvent: { url } });
    this.tell("onNavigationStateChange", { url });
  }
  async open() {
    const { phone, props } = this;
    const page = await phone.context.newPage();
    page.setDefaultTimeout(15_000);
    phone.webs.set(page, this);
    this.page = page;
    await page.addInitScript(
      `(${inPage})(${phone.ios});${props.injectedJavaScriptBeforeContentLoaded ?? ""}`,
    );
    // WKUserScript at document end; Android runs it when the page has finished.
    if (phone.ios && props.injectedJavaScript)
      await page.addInitScript(
        `if(window===top)document.addEventListener("DOMContentLoaded",()=>{${props.injectedJavaScript}});`,
      );
    await page.route("**/*", (route) => this.serve(route));
    page.on("response", (answer) => {
      const request = answer.request();
      if (
        answer.status() >= 400 &&
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame()
      )
        this.tell("onHttpError", {
          nativeEvent: { statusCode: answer.status(), url: answer.url() },
        });
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = frame.url();
      const loads = this.pending !== undefined;
      this.pending = undefined;
      // doUpdateVisitedHistory: Android reports a load's start twice, and a change of address as one.
      if (!phone.ios) return this.started(url);
      if (loads || url === "about:blank") return;
      // iOS reports the end of a load for a mere change of address.
      this.tell("onLoad", { nativeEvent: { url } });
      this.tell("onNavigationStateChange", { url });
    });
    page.on("load", () => {
      const url = page.url();
      if (url === "about:blank" && this.uri !== url) return;
      if (!phone.ios && this.props.injectedJavaScript)
        this.inject(this.props.injectedJavaScript);
      this.tell("onLoad", { nativeEvent: { url } });
      this.tell("onNavigationStateChange", { url });
    });
  }
  async go(uri) {
    this.uri = uri;
    this.phone.addresses.push(uri);
    // Copying cookies for an address without a host ends the app: seen on an iPhone.
    if (this.phone.ios && !URL.parse(uri)?.host)
      this.phone.crashed ??= `a web view got the address "${uri}"`;
    this.opening ??= this.open();
    await this.opening;
    if (this.closed || this.uri !== uri) return;
    this.own = uri;
    await this.page.goto(uri, { waitUntil: "commit" }).catch(() => {});
  }
  async serve(route) {
    const request = route.request();
    const url = request.url();
    if (request.isNavigationRequest()) {
      const isTopFrame = request.frame() === this.page.mainFrame();
      // Android doesn't ask for an address the app gave itself.
      const asks = this.phone.ios || this.own !== url;
      if (isTopFrame) this.own = undefined;
      if (
        asks &&
        this.tell("onShouldStartLoadWithRequest", { url, isTopFrame }) === false
      )
        return route.abort("aborted").catch(() => {});
      if (isTopFrame) {
        this.pending = url;
        this.started(url);
      }
    }
    const answer = await this.phone.site.answer(request, this.phone);
    if (!answer) {
      this.phone.strangers.push(url);
      return route.abort().catch(() => {});
    }
    await route.fulfill(answer).catch(() => {});
  }
  async inject(code) {
    await this.opening;
    if (!this.closed) await this.page.evaluate(code).catch(() => {});
  }
  heard(kind, data, href) {
    const { phone } = this;
    if (kind === "press") return phone.presses.push({ what: data, href });
    if (kind === "message")
      // Android names only the sender's origin.
      return this.tell("onMessage", {
        nativeEvent: { data, url: phone.ios ? href : new URL(href).origin },
      });
    // Without this handler iOS loads the address in the same view.
    if (this.props.onOpenWindow)
      this.tell("onOpenWindow", { nativeEvent: { targetUrl: data } });
    else if (data !== "about:blank" || phone.ios)
      void this.page.goto(data, { waitUntil: "commit" }).catch(() => {});
  }
  async close() {
    this.closed = true;
    await this.opening;
    await this.page?.close().catch(() => {});
  }
}

const hold = (props) => {
  const { ref, phone, ...rest } = props;
  const web = useRef(undefined);
  web.current ??= new Web(phone, rest);
  useLayoutEffect(() => {
    web.current.props = rest;
  });
  useImperativeHandle(ref, () => ({
    injectJavaScript: (code) => void web.current.inject(code),
  }));
  const { uri } = rest.source;
  useEffect(() => {
    if (uri !== undefined) void web.current.go(uri);
  }, [uri]);
  useEffect(() => () => void web.current.close(), []);
  return createElement("Web", rest);
};

/** Starts the app on a phone. `saved` is what an earlier start left on it. */
export async function phone(t, { context, site, ios, saved, only }) {
  const self = {
    context,
    site,
    ios,
    webs: new Map(),
    /** Every address the app gave a web view. */
    addresses: [],
    /** What a script pressed, on which page. */
    presses: [],
    /** Requests to a host that is no made-up store. */
    strangers: [],
    crashed: undefined,
  };
  context.phone = self;
  if (!context.phoneBound) {
    context.phoneBound = true;
    await context.exposeBinding("__phone", ({ page }, ...said) =>
      context.phone.webs.get(page)?.heard(...said),
    );
  }
  platform.OS = ios ? "ios" : "android";
  // The other stores were disconnected by the user, so that this one is alone.
  saved ??= new Map([
    [
      "thriftto.storeAccess",
      JSON.stringify({ off: PROVIDERS.filter((store) => store !== only) }),
    ],
  ]);
  const picked = {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const ui = await launch(
    t,
    false,
    [],
    {
      list: (products) => {
        self.products = products;
      },
      WebView: (props) => createElement(hold, { ...props, phone: self }),
    },
    undefined,
    { kept: saved, picked },
  );
  // From here on the app runs by its own clock, as on a phone.
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  const name = STORES[only].name;
  const labels = () => ui.labels();
  const has = (pattern) => labels().some((label) => pattern.test(label));
  Object.assign(self, {
    ui,
    saved,
    labels,
    has,
    /** Waits until `ready` gives something, and says what stood there if it never does. */
    async until(what, ready, ms = 20_000) {
      const end = Date.now() + ms;
      for (;;) {
        assert.equal(self.crashed, undefined, "the app ended itself");
        const got = ready();
        if (got) return got;
        if (Date.now() > end)
          assert.fail(
            `${what}: not within ${ms / 1000} s. ${self.row() ?? ""} | ${ui.text().slice(0, 900)} | pressed: ${self.presses.map(({ what }) => what).join(", ")}`,
          );
        await sleep(25);
      }
    },
    async press(pattern) {
      const matches = (label) =>
        typeof pattern === "string" ? label === pattern : pattern.test(label);
      await self.until(`${pattern}`, () => {
        if (!labels().some(matches)) return false;
        return !ui.label(pattern).disabled;
      });
      try {
        ui.label(pattern).onPress();
      } catch (error) {
        self.crashed ??= error.stack;
      }
      await sleep(0);
    },
    async type(label, text) {
      ui.label(label).onChangeText(text);
      await sleep(0);
    },
    /** What the store list says of the store. */
    row: () => labels().find((label) => label.startsWith(`${name}, `)),
    /** Whether the app shows the store with its place set. */
    ticked: () =>
      /, Connected(?!.*(?:Location not confirmed|You confirmed))/.test(
        self.row() ?? "",
      ),
    /** The open store page the user sees. */
    seen: () => [...self.webs.values()].filter((web) => !web.closed).at(-1),
    async openStores() {
      if (!has(/^Close store list$/))
        await self.press(/^Connect your stores\./);
    },
    /** The user sets a place on the map, which starts the set-up of the stores. */
    async choose(place) {
      for (const key of Object.keys(picked)) delete picked[key];
      Object.assign(picked, {
        suburb: place.area,
        city: place.city,
        postcode: place.pin,
      });
      await self.openStores();
      await self.press(/^Edit default delivery location/);
      const map = () => ui.webs().find(({ source }) => source.html);
      await self.until("the map", map);
      const { lat, lng } = place;
      map().onMessage({
        nativeEvent: {
          url: map().source.baseUrl,
          data: JSON.stringify({ lat, lng }),
        },
      });
      await sleep(450);
      await self.press("Confirm location");
      await self.openStores();
    },
    async quit() {
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      await ui.quit();
      globalThis.IS_REACT_ACT_ENVIRONMENT = false;
      await Promise.all([...self.webs.values()].map((web) => web.close()));
    },
  });
  return self;
}
