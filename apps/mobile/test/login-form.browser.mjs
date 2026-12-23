// What opens the cover and the tap stop: the two known steps of the sign-in page
// and nothing else. Each decides in its own code, so each is asked by itself.
// Run by hand with LOGIN_ENGINE=chromium or webkit.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL,
  atForm,
  NONE,
  pooled,
  sleep,
  start,
  X,
  Y,
} from "./login-harness.mjs";
import { SPOT } from "./login-pages.mjs";

// Changes to the number step. Each makes it a page we don't know.
const CHANGES = {
  "a header with a back arrow, as the real page has": [
    `const b=document.createElement("div");b.className="sso__back";b.style.cssText="position:absolute;left:20px;top:18px;width:24px;height:24px";b.innerHTML='<svg width="24" height="24"></svg>';b.addEventListener("click",()=>{});document.querySelector(".sso").prepend(b)`,
    /no text \(div sso__back\)/,
  ],
  "one more button": [
    `const b=document.createElement("button");b.textContent="Continue 98";document.body.append(b)`,
    /Continue •• \(button\)/,
  ],
  "one more text, no control we can see": [
    `const b=document.createElement("div");b.textContent="Ride now";document.body.append(b)`,
    /Ride now \(div\)/,
  ],
  "one more picture": [
    `const b=document.createElement("img");b.style.cssText="width:40px;height:40px;background:red";document.querySelector(".sso").append(b)`,
    /no text \(img\)/,
  ],
  "a second Next": [
    `const n=document.querySelector(".sso__cta");n.after(n.cloneNode(true))`,
  ],
  "a second number field": [
    `const n=document.querySelector(".sso__phone");n.after(n.cloneNode(true))`,
  ],
  "another text on the button": [
    `document.querySelector(".sso__cta").textContent="Confirm ride"`,
    /Confirm ride \(div sso__cta\)/,
  ],
  "another name on the button": [
    `document.querySelector(".sso__cta").setAttribute("aria-label","Confirm ride")`,
    /Confirm ride \(div sso__cta\)/,
  ],
  "another title": [
    `document.querySelector(".sso__title").textContent="Where to?"`,
    /Where to\? \(div sso__title\)/,
  ],
  "a text that isn't there": [`document.querySelector(".sso__title").remove()`],
  "a tap listener on a plain part": [
    `document.querySelector(".sso__title").addEventListener("click",()=>{})`,
    /Enter your mobile number \(div sso__title\)/,
  ],
  "something lying on the button": [
    `const b=document.createElement("div");b.style.cssText="position:fixed;z-index:99;left:${SPOT.x}px;top:${SPOT.y}px;width:${SPOT.w}px;height:${SPOT.h}px";document.body.append(b)`,
    /no text \(div\)/,
  ],
  "another path": [`history.replaceState({},"","/partner")`, /another page/],
};

test("the cover shuts on every page that isn't the list, and says why", async () => {
  await pooled(Object.entries(CHANGES), async ([name, [code, why]]) => {
    const h = await atForm(ALL);
    await h.form.evaluate((text) => new Function(text)(), code);
    await sleep(600);
    assert.equal(h.view().hole, undefined, name);
    if (why) assert.match(h.view().reason, why, name);
    await h.close();
  });
});

const count = (h) => h.form.evaluate(() => window.typed.length);
test("the tap stop by itself shuts the button on a page that isn't the list", async () => {
  // Without a change the button does work.
  const ok = await atForm({ ...NONE, taps: true });
  await ok.click(X, Y);
  await sleep(200);
  assert.ok(await count(ok));
  await ok.close();
  for (const name of [
    "a second Next",
    "a second number field",
    "another text on the button",
    "another name on the button",
    "something lying on the button",
    "another path",
  ]) {
    const h = await atForm({ ...NONE, taps: true });
    await h.form.evaluate((text) => new Function(text)(), CHANGES[name][0]);
    await h.click(X, Y);
    await h.touch(X, Y);
    await sleep(200);
    assert.equal(await count(h), 0, name);
    await h.close();
  }
});

// The code step: [options, opens, the line says]
const CODE_STEPS = [
  ["one field and Next", {}, true],
  ["four single-digit fields", { fields: 4 }, true],
  ["two fields", { fields: 2 }, false, /field tel/],
  [
    "a button text the saved files don't show",
    { button: "Verify 1234" },
    false,
    /Verify •••• \(button\)/,
  ],
];
test("the code step opens only after the number step, with known buttons", async () => {
  for (const [name, options, opens, why] of CODE_STEPS) {
    const h = await atForm(ALL);
    await h.form.evaluate((o) => window.code(o), options);
    await sleep(600);
    assert.equal(!!h.view().hole, opens, name);
    if (why) assert.match(h.view().reason, why, name);
    await h.close();
  }
  // The cover and the tap stop each forget the number step with the document.
  const h = await atForm(ALL);
  await h.form.evaluate(() => {
    location.href = "/?then=list&code=1";
  });
  await sleep(1200);
  assert.equal(h.view().hole, undefined);
  await h.close();
});

test("the tap stop by itself: a code step's button works only if its text is known", async () => {
  for (const [name, options, opens] of CODE_STEPS) {
    const h = await atForm({ ...NONE, taps: true });
    await h.form.locator("#phone-number").click();
    await h.form.evaluate((o) => window.code(o), options);
    await h.click(X, Y);
    await sleep(300);
    assert.equal((await count(h)) > 0, opens, name);
    await h.close();
  }
  // And only after the number step, in the same document.
  const h = await atForm({ ...NONE, taps: true });
  await h.form.evaluate(() => {
    location.href = "/?then=list&code=1";
  });
  await h.form.locator("#verify").waitFor();
  await h.click(X, Y);
  await sleep(300);
  assert.equal(await count(h), 0);
  await h.close();
});

test("an event aimed at the button while something lies on it is stopped", async () => {
  const h = await atForm({ ...NONE, taps: true });
  // Counted, but the page stays as it is.
  await h.form.evaluate(() => {
    window.next = () => window.typed.push("next");
  });
  const aim = ({ x, y }) => {
    document.querySelector(".sso__cta").dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        detail: 1,
        clientX: x,
        clientY: y,
      }),
    );
    return window.typed.length;
  };
  assert.equal(await h.form.evaluate(aim, { x: X, y: Y }), 1);
  await h.form.evaluate(
    (text) => new Function(text)(),
    CHANGES["something lying on the button"][0],
  );
  assert.equal(await h.form.evaluate(aim, { x: X, y: Y }), 1);
  await h.close();
});

test("a person's tap on LOG IN is stopped, only our own press gets through", async () => {
  const h = await start({ ...NONE, taps: true });
  await h.page.locator("ola-bottom-sheet").waitFor({ state: "hidden" });
  const box = await h.page.locator("#login").boundingBox();
  await h.click(box.x + 5, box.y + 5);
  await h.touch(box.x + 5, box.y + 5);
  await sleep(200);
  assert.equal(await h.page.locator("#ssoIframe").count(), 0);
  await h.press();
  assert.equal(await h.page.locator("#ssoIframe").count(), 1);
  await h.close();
});
