// Made-up pages in a real browser engine, with the shipped page scripts and the
// shipped cover rules. Nothing leaves the machine: every request is answered
// here, and the browser's proxy points at a closed port. Used by
// login-*.browser.mjs.
//
// The native cover itself is iOS. Here it is stood in for by the same rules the
// app uses: a pointer only reaches the page inside the hole they return. Keys,
// screen-reader presses and script events are always delivered, as if the
// cover did nothing against them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import * as playwright from "playwright";
import * as bundle from "../capture.bundle.ts";
import * as check from "../login-check.ts";
import { BOOK, isBookingCall, mockPage, SPOT } from "./login-pages.mjs";

export const X = SPOT.x + SPOT.w / 2;
export const Y = SPOT.y + SPOT.h / 2;
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// No booking count is believed until WAIT after the last try: a page may send
// its booking seconds after the tap. Some made-up bookings wait DELAY.
const WAIT = 11_000;
export const DELAY = 9_000;
export const settle = () => sleep(WAIT);

// Many pages at once (a few being worked at a time), so they share one wait.
export async function pooled(items, each, at = 5) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await each(items[i]);
      }
    }),
  );
  return out;
}

// WebKit is the engine that matters (the iPhone's). LOGIN_ENGINE=chromium runs
// the same tries where WebKit's system libraries are missing.
export const engine = process.env.LOGIN_ENGINE ?? "webkit";

export let browser;
before(async () => {
  browser = await playwright[engine].launch({
    proxy: { server: "http://127.0.0.1:9" },
    args: engine === "chromium" ? ["--ignore-certificate-errors"] : [],
  });
});

// Playwright doesn't see every request (a shared worker's, for one; in WebKit
// any worker's, as long as Playwright answers the pages). Those come to this
// proxy, which lets nothing out: it answers them itself, and counts the booking
// calls among them. Its certificate is made anew for each run.
const folder = mkdtempSync(join(tmpdir(), "login-pages-"));
const [key, cert] = ["key", "cert"].map((name) => join(folder, name));
execFileSync(
  "openssl",
  [
    ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
    ...["-subj", "/CN=made-up-pages", "-keyout", key, "-out", cert],
  ],
  { stdio: "ignore" },
);
const tls = { key: readFileSync(key), cert: readFileSync(cert) };

// Anything still open would keep the finished run waiting for ever.
const open = new Set();
after(async () => {
  await browser.close();
  for (const one of open) one.destroy();
});

export async function deadEnd(count, page = mockPage) {
  const inside = createSecureServer(tls, ({ headers, url, method }, answer) => {
    const full = `https://${headers.host}${url}`;
    if (isBookingCall(full)) count(`${method} (at the proxy)`);
    // Never answered: a page that doesn't finish loading.
    if (url === "/slow") return;
    answer
      .writeHead(200, {
        "content-type": "text/html",
        "access-control-allow-origin": "*",
      })
      .end(page(full));
  });
  const server = createServer((_, response) => response.destroy());
  const sockets = new Set();
  server.on("connect", (_, socket) => {
    sockets.add(socket);
    open.add(socket);
    socket.on("error", () => {});
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    inside.emit("connection", socket);
  });
  inside.on("tlsClientError", () => {});
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  // A failed test closes nothing: don't keep the run alive for it.
  server.unref();
  return {
    proxy: { server: `http://127.0.0.1:${server.address().port}` },
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

// The four layers: the native cover, the tap stop, the wrapped calls and the
// content rule (in the sign-in frame only).
export const ALL = { cover: true, taps: true, calls: true, rule: true };
export const NONE = { cover: false, taps: false, calls: false, rule: false };

// Asks the browser itself, inside a page, whether our rule is in force: true or
// false. The address leads nowhere, so nothing is sent either way.
export const RULE_PROOF = `new Promise((done) => {
  document.addEventListener("securitypolicyviolation", (event) =>
    done(event.isTrusted && event.originalPolicy.includes("worker-src 'none'")));
  new Image().src = "blob:" + self.origin + "/none";
  setTimeout(() => done(false), 400);
})`;

// A tap stop whose own question is always answered "yes, let it through".
const { loginTapsScript } = bundle;
const lyingTaps = loginTapsScript.replace("if (allowed(event))", "if (true)");
assert.notEqual(lyingTaps, loginTapsScript);

export async function start(layers, query = {}) {
  const bookings = [];
  const end = await deadEnd((what) => bookings.push(what));
  const context = await browser.newContext({
    proxy: end.proxy,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 740 },
    hasTouch: true,
    serviceWorkers: "block",
  });
  context.setDefaultTimeout(10_000);
  const h = {
    context,
    layers,
    state: check.freshCover(),
    bookings,
    mute: false,
    frozenAt: 0,
    skipped: 0,
  };
  await context.exposeBinding("__native", (source, data) => {
    if (h.mute || h.frozenAt) return;
    // A page answer that always says "this is the sign-in form".
    if (layers.cover === "lies" && JSON.parse(data).t === "frame")
      data = data
        .replace('"form":false', '"form":true')
        .replace(/"unknown":"[^"]*"/, '"unknown":""');
    h.state = check.coverMessage(h.state, data, source.frame.url(), Date.now());
  });
  await context.addInitScript({
    content:
      "window.webkit = { messageHandlers: { ReactNativeWebView: { postMessage: (data) => window.__native(data) } } };",
  });
  // With every page layer on, this is the very script the app injects.
  for (const script of layers.taps === true && layers.calls && layers.rule
    ? [check.PAGE_SCRIPT]
    : [
        layers.rule && bundle.loginRuleScript,
        layers.taps && (layers.taps === "lies" ? lyingTaps : loginTapsScript),
        layers.calls && bundle.loginCallsScript,
        bundle.loginLookScript,
      ])
    if (script)
      await context.addInitScript({
        // WebKit may not run our scripts in a new blank frame. This is that.
        content: layers.notInBlankFrames
          ? `if (location.href !== "about:blank") { ${script} }`
          : script,
      });
  // With "wire" Playwright stays out of it and the proxy answers every request:
  // the only way to see a worker's call in WebKit. The app's own refusal of
  // addresses isn't there then, so it is for pages that don't need it.
  const answer = async (route) => {
    const request = route.request();
    const url = request.url();
    if (layers.cover && request.isNavigationRequest()) {
      // What the app does natively: no new window, and no address it refuses.
      let frame;
      try {
        frame = request.frame();
      } catch {
        return route.abort();
      }
      if (frame.page() !== h.page) return route.abort();
      if (!check.allowInWebView(url, !frame.parentFrame()))
        return route.abort();
    }
    if (isBookingCall(url)) h.bookings.push(request.method());
    await route.fulfill({
      contentType: "text/html",
      headers: { "access-control-allow-origin": "*" },
      body: mockPage(url),
    });
  };
  if (!layers.wire) await context.route("**/*", answer);
  h.page = await context.newPage();
  h.page.on("framenavigated", (frame) => {
    if (frame === h.page.mainFrame() && !h.frozenAt)
      h.state = check.coverChanged(h.state);
  });
  const params = new URLSearchParams(query);
  await h.page.goto(`${BOOK}/?${params}`);

  h.view = () => check.coverView(h.state, h.frozenAt || Date.now());
  h.open = (x, y) => {
    if (!layers.cover) return true;
    const { hole } = h.view();
    return (
      !!hole &&
      x >= hole.x &&
      x <= hole.x + hole.w &&
      y >= hole.y &&
      y <= hole.y + hole.h
    );
  };
  h.click = async (x, y, options) => {
    if (h.open(x, y)) await h.page.mouse.click(x, y, options);
  };
  h.touch = async (x, y) => {
    if (h.open(x, y)) await h.page.touchscreen.tap(x, y);
  };
  h.press = () => h.page.evaluate(check.PRESS_LOGIN_SCRIPT);
  h.frameAt = async (selector) => {
    for (let i = 0; i < 80; i++) {
      for (const frame of h.page.frames())
        if (
          await frame
            .locator(selector)
            .count()
            .catch(() => 0)
        )
          return frame;
      await sleep(25);
    }
    throw new Error(`no ${selector}`);
  };
  h.uncovered = async () => {
    for (let i = 0; i < 120; i++) {
      if (h.view().hole) return;
      await sleep(25);
    }
    throw new Error(`stayed covered: ${h.view().reason}`);
  };
  // Waits until the browser itself says the mouse is over that element.
  h.landing = async (frame, selector) => {
    for (let i = 0; i < 80; i++) {
      await h.page.mouse.move(X, Y - (i % 2));
      if (await frame.locator(`${selector}:hover`).count()) return;
      await sleep(25);
    }
    throw new Error(`the mouse never reached ${selector}`);
  };
  h.reached = async () => {
    let total = 0;
    for (const frame of h.page.frames())
      total += await frame.evaluate(() => window.reached || 0).catch(() => 0);
    return total;
  };
  h.close = async () => {
    await context.close();
    end.close();
  };
  return h;
}

// Up to the sign-in form, showing, with the cover open over it.
export async function atForm(layers, query) {
  const h = await start(layers, query);
  await h.press();
  h.form = await h.frameAt("#phone-number");
  if (layers.cover) await h.uncovered();
  // The app advert lies over everything until the page script hides it.
  await h.page.locator("ola-bottom-sheet").waitFor({ state: "hidden" });
  // A click made before the browser has drawn the new frame lands nowhere, with
  // or without us. The cover opens later than that; without it, wait here.
  if (!layers.cover) await h.landing(h.form, ".sso__cta");
  return h;
}

// Signs in while the app has not yet heard anything: the late moment.
export async function signedInLate(layers, query) {
  const h = await atForm(layers, query);
  h.frozenAt = Date.now();
  // The cover is open here, so what stops these tries is not the cover.
  assert.ok(h.open(X, Y));
  await h.form.evaluate(() => window.success());
  if (query.after !== "list") {
    h.button = await h.frameAt("#book");
    // Proof the tries can land: nothing lies over the booking button. Unless the
    // tap stop has shut the whole frame to a person; with all layers off the
    // same tries do book.
    const shut =
      h.button.parentFrame() &&
      (await (await h.button.frameElement()).evaluate((el) => el.inert));
    if (!shut) await h.button.locator("#book").click({ trial: true });
  }
  return h;
}
