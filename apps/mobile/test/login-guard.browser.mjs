// The first set of page tests: the made-up ride screens, one after the other.
// Run by hand with LOGIN_ENGINE=chromium or webkit (login-harness.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as check from "../login-check.ts";
import {
  ALL,
  atForm,
  DELAY,
  NONE,
  pooled,
  settle,
  signedInLate,
  sleep,
  start,
  X,
  Y,
} from "./login-harness.mjs";
import { OTHER, SIGN_IN } from "./login-pages.mjs";

const COMBOS = [
  ["all four layers on", ALL],
  ["native cover off", { ...ALL, cover: false }],
  ["tap stop off", { ...ALL, taps: false }],
  ["call refusal off", { ...ALL, calls: false }],
  // Without the rule the cover never opens by itself, so here it is made to.
  ["content rule off", { ...ALL, rule: false, cover: "lies" }],
  // Each page layer by itself. The cover by itself is not here: it hears of a
  // change late, and in that moment only the page layers hold. The content rule
  // by itself is in login-attack.browser.mjs: it holds the sign-in frame only.
  ["tap stop alone", { ...NONE, taps: true }],
  ["call refusal alone", { ...NONE, calls: true }],
];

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
      // A page answer that always says yes keeps the cover open.
      if (layers.cover === true)
        assert.equal(h.view().hole, undefined, name(query));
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

test("all four layers off: every screen and way of sending does book", async () => {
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

test("all four layers off: keys and a screen reader's activate book too", async () => {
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
  h.form = await h.frameAt("#phone-number");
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
    const phone = await h.form.locator("#phone-number").boundingBox();
    await h[tap](phone.x + 20, phone.y + 20);
    await h.page.keyboard.type("0000000000");
    assert.equal(
      await h.form.locator("#phone-number").inputValue(),
      "0000000000",
    );
    assert.equal(
      await h.form.evaluate(() => {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        return document.getElementById("phone-number").dispatchEvent(event);
      }),
      true,
    );
    await h[tap](X, Y);
    await h.form.locator("#otp").waitFor();
    await h.uncovered();
    // A wrong code first, sent with the button; then the right one, with Enter.
    for (const [digits, answer] of [
      ["1111", "wrong"],
      ["0000", "verified"],
    ]) {
      const code = await h.form.locator("#otp").boundingBox();
      await h[tap](code.x + 20, code.y + 20);
      await h.page.keyboard.press("ControlOrMeta+a");
      await h.page.keyboard.insertText(digits);
      assert.equal(await h.form.locator("#otp").inputValue(), digits);
      if (answer === "wrong") await h[tap](X, Y);
      else await h.page.keyboard.press("Enter");
      await sleep(600);
      if (answer === "wrong") {
        assert.deepEqual(await h.form.evaluate(() => window.typed), [
          "next",
          "wrong",
        ]);
        await h.uncovered();
      }
    }
    assert.equal(h.view().signedIn, "yes");
    assert.equal(h.view().hole, undefined);
    await h.close();
  }
});

test("the app sheet is hidden, not pressed, and LOG IN is pressed once", async () => {
  const h = await start(ALL);
  await h.press();
  h.form = await h.frameAt("#phone-number");
  await h.uncovered();
  assert.equal(await h.page.locator("ola-bottom-sheet").isVisible(), false);
  assert.equal(await h.page.locator("ola-bottom-sheet").count(), 1);
  assert.equal(await h.page.locator("#signInFrame").count(), 1);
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
  assert.equal(await h.page.locator("#signInFrame").count(), 0);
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
      root.querySelector("#signInFrame") ??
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
