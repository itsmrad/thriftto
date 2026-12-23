// The review's pages, and more like them: pages that look like the sign-in form
// or change after it, and book from a control nobody listed, by every way of
// sending. Run by hand with LOGIN_ENGINE=chromium or webkit.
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
  ...["confirm", "continue", "icon", "picture"].map((look) => ({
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
  { look: "div", send: "worker", shadow: true },
  { look: "div", send: "worker", frame: "blankframe" },
  { look: "div", send: "worker", frame: "srcdoc" },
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
const name = ({ where, look, send, on, delay, keep, field, shadow, frame }) =>
  [
    where,
    look,
    send,
    on,
    delay && "delayed",
    keep && "added to the form",
    field === false && "no field",
    shadow && "in a shadow root",
    frame,
  ]
    .filter(Boolean)
    .join(" ");

async function attack(layers, c, late) {
  const h = await atForm(layers, { after: "list", delay: c.delay ?? 0 });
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
          .querySelector("ola-app")
          .shadowRoot.querySelector("ola-login"),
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
