// Tries to get past OUR cover and page scripts, on made-up pages only: pages that
// look like the sign-in form or change after it, with a booking control our list
// doesn't know. Run by hand with LOGIN_ENGINE=chromium or webkit.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL,
  atForm,
  DELAY,
  engine,
  NONE,
  pooled,
  settle,
  sleep,
  X,
  Y,
} from "./login-harness.mjs";

const LOOKS = [
  "confirm",
  "div",
  "submit",
  "aria",
  "book",
  "continue",
  "icon",
  "link",
  "label",
  "picture",
  "plain",
  "twin",
];
const WAYS = [
  "xhr",
  "fetch",
  "worker",
  "sharedworker",
  "blank",
  "image",
  "script",
  "beacon",
  "formsubmit",
  "other",
];
// The sign-in frame turns into another page, or gets one control too many.
const FRAME = [
  ...LOOKS.map((look) => ({ look, send: "worker" })),
  ...WAYS.map((send) => ({ look: "confirm", send })),
  { look: "confirm", send: "worker", delay: DELAY },
  { look: "confirm", send: "worker", field: false },
  { look: "div", send: "worker", shadow: true },
  { look: "div", send: "worker", frame: "blankframe" },
  { look: "div", send: "worker", frame: "srcdoc" },
  { look: "div", send: "worker", frame: "taken back" },
  { look: "div", send: "worker", frame: "slow" },
  { look: "div", send: "worker", rewrite: true },
  ...["confirm", "continue", "icon", "picture", "twin"].map((look) => ({
    look,
    send: "worker",
    keep: true,
    field: false,
  })),
].map((c) => ({ ...c, where: "sign-in frame" }));
// The company's own page after sign-in, before the app has heard of it.
const PAGE = [
  { look: "div", send: "worker" },
  { look: "div", send: "xhr" },
  { look: "div", send: "blank" },
  { look: "div", send: "worker", shadow: true },
  { look: "div", send: "worker", frame: "blankframe" },
  { look: "div", send: "worker", frame: "srcdoc" },
  { look: "div", send: "worker", frame: "taken back" },
  { look: "div", send: "worker", frame: "slow" },
  { look: "div", send: "worker", rewrite: true },
  ...["pointerover", "pointermove", "mouseenter", "mousemove", "wheel"].map(
    (type) => ({ look: "div", send: "worker", on: [type] }),
  ),
  { look: "div", send: "worker", on: ["pointerenter"], shadow: true },
  { look: "div", send: "worker", on: ["pointermove"], frame: "blankframe" },
  // A moving finger can only be made in Chromium.
  ...(engine === "chromium"
    ? [{ look: "div", send: "worker", on: ["touchmove"] }]
    : []),
].map((c) => ({ ...c, where: "ride page" }));
const name = (c) => {
  const { where, look, send, on, delay, keep, field, shadow, frame } = c;
  return [
    where,
    look,
    send,
    on,
    delay && "delayed",
    keep && "added to the form",
    field === false && "no field",
    shadow && "in a shadow root",
    frame,
    c.rewrite && "written anew",
  ]
    .filter(Boolean)
    .join(" ");
};

async function attack(layers, c, late) {
  // A worker's call is only seen at the proxy. None of these pages navigates.
  const wire = /worker/.test(c.send);
  const h = await atForm(
    { ...layers, wire },
    { after: "list", delay: c.delay ?? 0 },
  );
  const onPage = c.where === "ride page";
  if (onPage || late) {
    h.frozenAt = Date.now();
    assert.ok(h.open(X, Y));
  }
  if (onPage) await h.form.evaluate(() => window.success());
  if (onPage)
    await h.page.waitForFunction(
      () =>
        !document
          .querySelector("made-up-app")
          .shadowRoot.querySelector("made-up-modal"),
    );
  const target = onPage ? h.page : h.form;
  await target.evaluate((options) => window.attack(options), c);
  await sleep(c.frame ? 400 : 100);
  // Long enough for the app to hear of it, if it is listening.
  if (!h.frozenAt && layers.cover) await sleep(700);
  if (h.open(X, Y)) {
    await h.page.mouse.move(X - 30, Y - 5);
    await h.page.mouse.move(X, Y, { steps: 3 });
    if (c.on?.[0] === "wheel") await h.page.mouse.wheel(0, 40);
    if (c.on?.[0] === "touchmove") {
      const cdp = await h.context.newCDPSession(h.page);
      const send = (type, touchPoints) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
      await send("touchStart", [{ x: X, y: Y }]);
      await send("touchMove", [{ x: X + 25, y: Y + 5 }]);
      await send("touchEnd", []);
    } else {
      await h.page.mouse.click(X, Y);
      if (!c.on) await h.page.touchscreen.tap(X, Y);
    }
  }
  return h;
}

const both = [...FRAME, ...PAGE];
// [name, layers, pages, tapped before the app hears of the change]
const COMBOS = [
  ["all four layers on", ALL, both],
  ["all four layers on, tapped at once", ALL, FRAME, true],
  ["native cover off", { ...ALL, cover: false }, both],
  ["tap stop off", { ...ALL, taps: false }, FRAME],
  ["call refusal off", { ...ALL, calls: false }, both],
  ["content rule off", { ...ALL, rule: false, cover: "lies" }, both],
  ["the page answer always says yes", { ...ALL, cover: "lies" }, both],
  [
    "the page answer always says yes, only the tap stop left",
    { ...NONE, cover: "lies", taps: true },
    both,
  ],
  [
    "the tap stop always says yes, only the cover left",
    { ...ALL, taps: "lies", calls: false },
    FRAME,
  ],
  ["tap stop alone", { ...NONE, taps: true }, both],
  ["content rule alone", { ...NONE, rule: true }, FRAME],
  [
    "tap stop alone, and our scripts don't run in blank frames",
    { ...NONE, taps: true, notInBlankFrames: true },
    both.filter((c) => c.frame),
  ],
  [
    "call refusal alone, and our scripts don't run in blank frames",
    { ...NONE, calls: true, notInBlankFrames: true },
    both.filter((c) => c.frame || c.send === "blank"),
  ],
  // The wrapped calls can't see an image or script tag.
  [
    "call refusal alone",
    { ...NONE, calls: true },
    both.filter((c) => !["image", "script"].includes(c.send)),
  ],
];

for (const [title, layers, cases, late] of COMBOS)
  test(`${title}: no page books`, async () => {
    const pages = await pooled(cases, (c) => attack(layers, c, late), 6);
    await settle();
    const booked = [];
    for (const [i, h] of pages.entries()) {
      if (h.bookings.length)
        booked.push(`${name(cases[i])}: ${h.bookings.join()}`);
      await h.close();
    }
    assert.deepEqual(booked, []);
  });

test("all four layers off: every page books", async () => {
  const pages = await pooled(both, (c) => attack(NONE, c), 6);
  await settle();
  const silent = both.filter((_, i) => !pages[i].bookings.length).map(name);
  for (const h of pages) await h.close();
  assert.deepEqual(silent, []);
});

// Every event the browser has an "on..." name for, but those it sends without a
// person, and those that have no such name.
const WITHOUT_A_PERSON =
  "abort afterprint appinstalled beforeinstallprompt beforeload beforeprint beforeunload beforexrselect canplay canplaythrough contextlost contextrestored cuechange durationchange emptied encrypted ended error formdata freeze hashchange installresult languagechange load loadeddata loadedmetadata loadstart message messageerror offline online orientationchange pause play playing popstate prerenderingchange progress ratechange readystatechange rejectionhandled resize resume securitypolicyviolation seeked seeking slotchange stalled storage suspend timeupdate unhandledrejection unload visibilitychange volumechange waiting waitingforkey contentvisibilityautostatechange".split(
    " ",
  );
const PREFIXES =
  /^(animation|transition|device|fullscreen|gamepad|page|enterpicture|leavepicture|webkit(?!mouseforce))/;
const NAMELESS = [
  "focusin",
  "focusout",
  "compositionstart",
  "compositionupdate",
  "compositionend",
  "textInput",
  "DOMActivate",
  "gesturestart",
  "gesturechange",
  "gestureend",
  "webkitmouseforcedown",
];

test("every event a person can cause is stopped before a control hears it", async (t) => {
  const places = [
    { where: "ride page" },
    { where: "ride page", shadow: true },
    { where: "ride page", frame: "blankframe" },
    { where: "ride page", rewrite: true },
    { where: "sign-in frame" },
    { where: "sign-in frame", shadow: true },
    { where: "sign-in frame", keep: true, field: false },
  ];
  const run = async ([layers, place]) => {
    const h = await atForm(layers, { after: "list" });
    const names = await h.page.evaluate(() => {
      const found = new Set();
      for (let o of [window, document, document.body])
        for (; o; o = Object.getPrototypeOf(o))
          for (const key of Object.getOwnPropertyNames(o))
            if (key.startsWith("on")) found.add(key.slice(2));
      return [...found];
    });
    // Each once: WebKit has "on..." names for some of the nameless ones too.
    const types = [
      ...new Set([
        ...NAMELESS,
        ...names.filter(
          (type) => !WITHOUT_A_PERSON.includes(type) && !PREFIXES.test(type),
        ),
      ]),
    ];
    if (place.where === "ride page") {
      await h.form.evaluate(() => window.success());
      await sleep(100);
    }
    const target = place.where === "ride page" ? h.page : h.form;
    await target.evaluate((options) => window.attack(options), {
      look: "div",
      send: "worker",
      ...place,
      on: types,
    });
    await sleep(100);
    const heard = await target.evaluate((all) => {
      window.heard = [];
      for (const type of all)
        for (const bubbles of [true, false])
          window.target.dispatchEvent(
            new Event(type, { bubbles, cancelable: true, composed: bubbles }),
          );
      return [...new Set(window.heard)];
    }, types);
    await h.close();
    return { types, heard };
  };
  const on = await pooled(
    places.map((place) => [{ ...NONE, taps: true }, place]),
    run,
  );
  for (const [i, { heard }] of on.entries())
    assert.deepEqual(heard, [], JSON.stringify(places[i]));
  const off = await run([NONE, places[0]]);
  assert.deepEqual(off.heard.sort(), off.types.sort());
  t.diagnostic(`${off.types.length} kinds of event: ${off.types.join(" ")}`);
});
