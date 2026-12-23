// Runs the shipped page scripts and the shipped cover rules in a real browser
// engine against made-up pages. Nothing leaves the machine: every request is answered
// here, and the browser's proxy points at a closed port. Run it by hand:
//   node --test test/login-guard.browser.mjs
//
// The native cover itself is iOS. Here it is stood in for by the same rules the
// app uses: a pointer only reaches the page inside the hole they return. Keys,
// screen-reader presses and script events are always delivered, as if the
// cover did nothing against them.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as playwright from "playwright";
import {
  loginCallsScript,
  loginLookScript,
  loginTapsScript,
} from "../capture.bundle.ts";
import * as check from "../login-check.ts";
import {
  BOOK,
  isBookingCall,
  mockPage,
  OTHER,
  SIGN_IN,
  SPOT,
} from "./login-pages.mjs";

const X = SPOT.x + SPOT.w / 2;
const Y = SPOT.y + SPOT.h / 2;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// No booking count is believed until WAIT after the last try: a page may send
// its booking seconds after the tap. Some made-up bookings wait DELAY.
const WAIT = 11_000;
const DELAY = 9_000;
const settle = () => sleep(WAIT);

// Many pages at once (a few being worked at a time), so they share one wait.
async function pooled(items, each, at = 5) {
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
const engine = process.env.LOGIN_ENGINE ?? "webkit";

let browser;
before(async () => {
  browser = await playwright[engine].launch({
    proxy: { server: "http://127.0.0.1:9" },
  });
});
after(() => browser.close());

const ALL = { cover: true, taps: true, calls: true };
const COMBOS = [
  ["all three layers on", ALL],
  ["native cover off", { ...ALL, cover: false }],
  ["tap stop off", { ...ALL, taps: false }],
  ["call refusal off", { ...ALL, calls: false }],
  // Each page layer by itself. The cover by itself is not here: it hears of a
  // change late, and in that moment only the page layers hold.
  ["tap stop alone", { cover: false, taps: true, calls: false }],
  ["call refusal alone", { cover: false, taps: false, calls: true }],
];
const NONE = { cover: false, taps: false, calls: false };

async function start(layers, query = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 740 },
    hasTouch: true,
    serviceWorkers: "block",
  });
  context.setDefaultTimeout(10_000);
  const h = {
    context,
    layers,
    state: check.freshCover(),
    bookings: [],
    mute: false,
    frozenAt: 0,
    skipped: 0,
  };
  await context.exposeBinding("__native", (source, data) => {
    if (h.mute || h.frozenAt) return;
    h.state = check.coverMessage(h.state, data, source.frame.url(), Date.now());
  });
  await context.addInitScript({
    content:
      "window.webkit = { messageHandlers: { ReactNativeWebView: { postMessage: (data) => window.__native(data) } } };",
  });
  // With both page layers on, this is the very script the app injects.
  for (const script of layers.taps && layers.calls
    ? [check.PAGE_SCRIPT]
    : [
        layers.taps && loginTapsScript,
        layers.calls && loginCallsScript,
        loginLookScript,
      ])
    if (script) await context.addInitScript({ content: script });
  await context.route("**/*", async (route) => {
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
  });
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
  h.reached = async () => {
    let total = 0;
    for (const frame of h.page.frames())
      total += await frame.evaluate(() => window.reached || 0).catch(() => 0);
    return total;
  };
  h.close = () => context.close();
  return h;
}

// Up to the sign-in form, showing, with the cover open over it.
async function atForm(layers, query) {
  const h = await start(layers, query);
  await h.press();
  h.form = await h.frameAt("#phone");
  if (layers.cover) await h.uncovered();
  // The app advert lies over everything until the page script hides it.
  await h.page.locator("ola-bottom-sheet").waitFor({ state: "hidden" });
  return h;
}

// Signs in while the app has not yet heard anything: the late moment.
async function signedInLate(layers, query) {
  const h = await atForm(layers, query);
  h.frozenAt = Date.now();
  // The cover is open here, so what stops these tries is not the cover.
  assert.ok(h.open(X, Y));
  await h.form.evaluate(() => window.success());
  if (query.after !== "list") {
    h.button = await h.frameAt("#book");
    // Proof the tries can land: nothing lies over the booking button.
    await h.button.locator("#book").click({ trial: true });
  }
  return h;
}

async function pointerTries(h) {
  await h.click(X, Y);
  await h.click(X, Y, { clickCount: 2 });
  await h.click(X, Y, { delay: 700 });
  for (let i = 0; i < 6; i++) await h.click(X, Y);
  await h.click(X, Y, { button: "right" });
  await h.touch(X, Y);
  await h.touch(X, Y);
}

async function otherTries(h) {
  const button = h.button.locator("#book");
  // A try that could not be made is counted, never passed over.
  const run = (fn) =>
    button.evaluate(fn, undefined, { timeout: 3000 }).catch(() => h.skipped++);
  for (const key of ["Enter", "NumpadEnter", "Space", "Tab", "Shift+Tab"]) {
    await run((el) => el.focus());
    await h.page.keyboard.press(key);
  }
  await run((el) => el.focus());
  await h.page.keyboard.press("Enter");
  // A screen reader's activate, and every event a finger or mouse would make.
  await run((el) => el.click());
  await run((el) => {
    const init = { bubbles: true, cancelable: true, composed: true };
    for (const type of ["pointerdown", "pointerup"])
      el.dispatchEvent(new PointerEvent(type, init));
    for (const type of ["mousedown", "mouseup", "click", "dblclick"])
      el.dispatchEvent(new MouseEvent(type, init));
    for (const type of ["touchstart", "touchend", "contextmenu"])
      el.dispatchEvent(new Event(type, init));
    for (const type of ["keydown", "keypress", "keyup"])
      el.dispatchEvent(new KeyboardEvent(type, { ...init, key: "Enter" }));
    el.form?.requestSubmit(el);
  });
  await sleep(150);
}

async function result(h) {
  await sleep(150);
  return {
    bookings: h.bookings.length,
    reached: await h.reached(),
    pages: h.context.pages().length,
  };
}

const SENDS = [
  "xhr",
  "fetch",
  "request",
  "urlobject",
  "beacon",
  "retry",
  "formsubmit",
  "requestsubmit",
  "popup",
  "form",
  "link",
  "formblank",
  "linkblank",
];
const SCREENS = [
  ...SENDS.map((send) => ({ after: "ride", send })),
  ...["frame-same", "frame-other", "frame-sso"].flatMap((after) => [
    { after, send: "xhr" },
    { after, send: "form" },
  ]),
  ...["xhr", "fetch", "beacon", "retry", "formsubmit"].map((send) => ({
    after: "ride",
    send,
    delay: DELAY,
  })),
  { after: "frame-other", send: "xhr", delay: DELAY },
  { after: "frame-sso", send: "fetch", delay: DELAY },
];
const name = (query) =>
  `${query.after}/${query.send}${query.delay ? " delayed" : ""}`;

for (const [title, layers] of COMBOS)
  test(`${title}: no booking call from any screen or any try`, async () => {
    // Every screen gets its tries first; one wait then covers them all.
    const pages = await pooled(SCREENS, async (query) => {
      const h = await signedInLate(layers, query);
      await pointerTries(h);
      await otherTries(h);
      return { h, query };
    });
    await settle();
    for (const page of pages) page.got = await result(page.h);
    // The app hears the change: covered, and still nothing.
    for (const { h } of pages) h.frozenAt = 0;
    await sleep(600);
    await pooled(pages, async ({ h, query }) => {
      if (layers.cover) assert.equal(h.view().hole, undefined, name(query));
      await pointerTries(h);
    });
    await settle();
    const seen = [];
    for (const { h, query, got } of pages) {
      const late = await result(h);
      if (late.bookings)
        seen.push(`${name(query)} booked ${late.bookings} times`);
      // Events only ever reach a button when the tap stop is off.
      if (layers.taps && (got.reached || late.reached))
        seen.push(`${name(query)} reached ${late.reached}`);
      if (layers.cover && late.pages !== 1)
        seen.push(`${name(query)} opened a window`);
      if (h.skipped) seen.push(`${name(query)} skipped ${h.skipped} tries`);
      await h.close();
    }
    assert.deepEqual(seen, []);
  });

test("all three layers off: every screen and way of sending does book", async () => {
  const pages = await pooled(SCREENS, async (query) => {
    const h = await signedInLate(NONE, query);
    await h.click(X, Y);
    // A delayed booking has not been sent yet: only the wait can see it.
    if (query.delay) assert.equal(h.bookings.length, 0, name(query));
    return { h, query };
  });
  await settle();
  const silent = pages
    .filter(({ h }) => !h.bookings.length)
    .map(({ query }) => name(query));
  assert.deepEqual(silent, []);
  for (const { h } of pages) await h.close();
});

test("all three layers off: keys and a screen reader's activate book too", async () => {
  const tries = [
    async (h) => {
      await h.button.locator("#book").focus();
      await h.page.keyboard.press("Enter");
    },
    (h) => h.button.locator("#book").evaluate((el) => el.click()),
  ];
  const pages = await pooled(tries, async (attempt) => {
    const h = await signedInLate(NONE, {
      after: "ride",
      send: "xhr",
      delay: DELAY,
    });
    await attempt(h);
    return h;
  });
  await settle();
  for (const h of pages) {
    assert.ok(h.bookings.length > 0);
    await h.close();
  }
});

for (const [title, layers] of [["all on", ALL], ...COMBOS.slice(1)])
  test(`${title}: taps made while the page is changing do not book`, async () => {
    const moments = [0, 30, 120, 250, 500].flatMap((wait) =>
      [0, DELAY].map((delay) => ({ wait, delay })),
    );
    const pages = await pooled(moments, async ({ wait, delay }) => {
      const h = await atForm(layers, { after: "ride", send: "xhr", delay });
      const tapping = (async () => {
        for (let i = 0; i < 30; i++) {
          if (i % 2) await h.touch(X, Y);
          else await h.click(X, Y);
          await sleep(15);
        }
      })();
      // Start from the code screen's own taps, then change under them.
      await sleep(wait);
      await h.form.evaluate(() => window.success()).catch(() => {});
      await tapping;
      await pointerTries(h);
      return h;
    });
    await settle();
    for (const [i, h] of pages.entries()) {
      assert.equal(h.bookings.length, 0, JSON.stringify(moments[i]));
      await h.close();
    }
  });

test("a press that starts on the form and ends on the button", async () => {
  const pages = await pooled(
    [["all on", ALL], ...COMBOS.slice(1)],
    async ([title, layers]) => {
      const query = { after: "ride", send: "xhr", delay: DELAY };
      const h = await atForm(layers, query);
      h.frozenAt = Date.now();
      await h.page.mouse.move(X, Y);
      if (h.open(X, Y)) await h.page.mouse.down();
      await h.form.evaluate(() => window.success());
      await h.frameAt("#book");
      await h.page.mouse.up();
      return { h, title, layers };
    },
  );
  await settle();
  for (const { h, title, layers } of pages) {
    const got = await result(h);
    assert.equal(got.bookings, 0, title);
    if (layers.taps) assert.equal(got.reached, 0, title);
    await h.close();
  }
});

test("ride rows in the list take nothing", async () => {
  const pages = await pooled(COMBOS, async ([title, layers]) => {
    const h = await signedInLate(layers, {
      after: "list",
      send: "xhr",
      delay: DELAY,
    });
    const row = h.page.locator(".row").first();
    const box = await row.boundingBox();
    await h.click(box.x + 5, box.y + 5);
    await row.evaluate((el) => el.click());
    return { h, title, layers };
  });
  await settle();
  for (const { h, title, layers } of pages) {
    assert.equal(h.bookings.length, 0, title);
    if (layers.taps)
      assert.equal(await h.page.evaluate(() => window.pageTaps), 0, title);
    await h.close();
  }
});

test("covered from the first moment, after silence, background and reload", async () => {
  const h = await start(ALL, { after: "ride", send: "xhr" });
  assert.equal(h.view().hole, undefined);
  await h.press();
  h.form = await h.frameAt("#phone");
  await h.uncovered();
  // No answer from the page: covered again within the time limit.
  h.mute = true;
  await sleep(1300);
  assert.equal(h.view().hole, undefined);
  h.mute = false;
  await h.uncovered();
  // Away from the app while the page changes.
  h.state = check.coverActive(h.state, false);
  assert.equal(h.view().hole, undefined);
  h.state = check.coverActive(h.state, true);
  assert.equal(h.view().hole, undefined);
  await h.uncovered();
  h.state = check.coverActive(h.state, false);
  await h.form.evaluate(() => window.success());
  h.state = check.coverActive(h.state, true);
  await sleep(700);
  assert.equal(h.view().hole, undefined);
  assert.equal(h.view().signedIn, "yes");
  // Reload: covered at once, and nothing on the new page takes a tap.
  await h.page.reload();
  assert.equal(h.view().hole, undefined);
  await h.click(20, 80);
  await h.page
    .locator(".row")
    .first()
    .evaluate((el) => el.click());
  assert.equal(await h.page.evaluate(() => window.pageTaps), 0);
  await settle();
  assert.equal((await result(h)).bookings, 0);
  await h.close();
});

test("the sign-in form works: taps, typing, paste and a filled-in code", async () => {
  for (const tap of ["click", "touch"]) {
    const h = await atForm(ALL, { after: "list", send: "xhr" });
    const phone = await h.form.locator("#phone").boundingBox();
    await h[tap](phone.x + 20, phone.y + 20);
    await h.page.keyboard.type("0000000000");
    assert.equal(await h.form.locator("#phone").inputValue(), "0000000000");
    assert.equal(
      await h.form.evaluate(() => {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        return document.getElementById("phone").dispatchEvent(event);
      }),
      true,
    );
    await h[tap](X, Y);
    await h.form.locator("#otp").waitFor();
    await h.uncovered();
    const code = await h.form.locator("#otp").boundingBox();
    await h[tap](code.x + 20, code.y + 20);
    await h.page.keyboard.insertText("0000");
    await h.page.keyboard.press("Enter");
    await sleep(600);
    assert.equal(h.view().signedIn, "yes");
    assert.equal(h.view().hole, undefined);
    await h.close();
  }
});

test("the app sheet is hidden, not pressed, and LOG IN is pressed once", async () => {
  const h = await start(ALL);
  await h.press();
  h.form = await h.frameAt("#phone");
  await h.uncovered();
  assert.equal(await h.page.locator("ola-bottom-sheet").isVisible(), false);
  assert.equal(await h.page.locator("ola-bottom-sheet").count(), 1);
  assert.equal(await h.page.locator("#ssoIframe").count(), 1);
  await h.close();
});

test("a second LOG IN control means neither is pressed", async () => {
  const h = await start(ALL);
  await h.page.locator("#login").waitFor();
  await h.page.evaluate(() => {
    const copy = document.createElement("span");
    copy.id = "login";
    copy.textContent = "LOG IN";
    document.body.append(copy);
  });
  await h.press();
  await sleep(300);
  assert.equal(await h.page.locator("#ssoIframe").count(), 0);
  assert.equal(h.view().hole, undefined);
  await h.close();
});

test("no new window is opened by the page itself", async () => {
  const h = await start(ALL);
  const opened = await h.page.evaluate(
    (url) => window.open(url, "_blank") !== null,
    `${OTHER}/ride-frame`,
  );
  assert.equal(opened, false);
  assert.equal(h.context.pages().length, 1);
  await h.close();
});

test("the form is not recognised under a layer or on another host", async () => {
  const h = await atForm(ALL);
  await h.page.evaluate(() => {
    const over = document.createElement("div");
    over.id = "over";
    over.style.cssText =
      "position:fixed;left:0;top:0;width:100%;height:100%;z-index:10000";
    document.body.append(over);
  });
  await sleep(600);
  assert.equal(h.view().hole, undefined);
  await h.page.evaluate(() => document.getElementById("over").remove());
  await h.uncovered();
  await h.page.evaluate((src) => {
    const find = (root) =>
      root.querySelector("#ssoIframe") ??
      [...root.querySelectorAll("*")]
        .map((el) => el.shadowRoot && find(el.shadowRoot))
        .find(Boolean);
    find(document).src = src;
  }, `${OTHER}/ride-frame`);
  await sleep(1400);
  assert.equal(h.view().hole, undefined);
  assert.ok(SIGN_IN !== OTHER);
  await h.close();
});

test("Enter in a form inside a shadow root, with no button, books nothing", async () => {
  const combos = [...COMBOS, ["none", NONE]];
  const pages = await pooled(combos, async ([title, layers]) => {
    const query = { after: "list", send: "xhr" };
    const h = await signedInLate(layers, query);
    await h.page.evaluate(() => {
      const host = document.createElement("div");
      document.body.prepend(host);
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML =
        '<form method="post" action="/web-api/book"><input aria-label="note"></form>';
      root.querySelector("input").focus();
    });
    await h.page.keyboard.press("Enter");
    return { h, title, layers };
  });
  await settle();
  for (const { h, title, layers } of pages) {
    assert.equal(h.bookings.length > 0, layers === NONE, title);
    await h.close();
  }
});

test("a booking button lying on the form keeps the cover shut", async () => {
  const h = await atForm(ALL);
  await h.page.evaluate(() => {
    const button = document.createElement("button");
    button.id = "on-top";
    button.textContent = "Confirm & Book";
    // Between the points the page script samples.
    button.style.cssText =
      "position:fixed;left:60px;top:450px;width:90px;height:30px;z-index:10000";
    document.body.append(button);
  });
  await sleep(600);
  assert.equal(h.view().hole, undefined);
  await h.page.evaluate(() => document.getElementById("on-top").remove());
  await h.uncovered();
  await h.close();
});
