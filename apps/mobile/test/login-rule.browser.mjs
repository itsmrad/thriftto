// The content rule by itself: no other layer is loaded, so only the rule can
// stop a call. Every try is made twice, without the rule (it must be sent) and
// with it (it must not). Run by hand with LOGIN_ENGINE=chromium or webkit.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as bundle from "../capture.bundle.ts";
import {
  ALL,
  atForm,
  browser,
  deadEnd,
  pooled,
  RULE_PROOF,
  sleep,
} from "./login-harness.mjs";
import { BOOK, isBookingCall, SIGN_IN } from "./login-pages.mjs";

const U = `${SIGN_IN}/web-api/book`;
const POST = `fetch(${JSON.stringify(U)},{method:"POST",body:"{}",mode:"no-cors"}).catch(()=>{})`;
const XHR = `const x=new XMLHttpRequest();x.open("POST",${JSON.stringify(U)});x.send("{}")`;
const worker = (kind = "Worker", w = "window") =>
  `window.kept=new ${w}.${kind}(${w}.URL.createObjectURL(new ${w}.Blob([${JSON.stringify(POST)}],{type:"text/javascript"})))`;
const image = (d = "document") =>
  `const i=${d}.createElement("img");i.src=${JSON.stringify(U)};${d}.body.append(i)`;
const script = (d = "document") =>
  `const s=${d}.createElement("script");s.src=${JSON.stringify(U)};${d}.body.append(s)`;
const form = (d = "document") =>
  `const o=${d}.createElement("form");o.method="post";o.action=${JSON.stringify(U)};${d}.body.append(o);o.submit()`;
const blank = (then, src = "") =>
  `const f=document.createElement("iframe");${src}document.body.append(f);const w=f.contentWindow,d=f.contentDocument;${then}`;
const srcdoc = (code) =>
  `const f=document.createElement("iframe");f.srcdoc=${JSON.stringify(`<body><script>${code}</script>`)};document.body.append(f)`;

// Run in the finished page.
const LATER = {
  fetch: POST,
  XHR,
  beacon: `navigator.sendBeacon(${JSON.stringify(U)},"{}")`,
  worker: worker(),
  "shared worker": worker("SharedWorker"),
  "image tag": image(),
  "script tag": script(),
  "form post": form(),
  frame: `const f=document.createElement("iframe");f.src=${JSON.stringify(U)};document.body.append(f)`,
  stylesheet: `const l=document.createElement("link");l.rel="stylesheet";l.href=${JSON.stringify(U)};document.head.append(l)`,
  "blank frame's fetch, same moment": blank(`w.${POST}`),
  "blank frame's fetch, later": blank(
    `setTimeout(()=>f.contentWindow.${POST},300)`,
  ),
  "blank frame's fetch, about:blank asked for": blank(
    `setTimeout(()=>f.contentWindow.${POST},300)`,
    `f.src="about:blank";`,
  ),
  "blank frame, script inside": blank(
    `const s=d.createElement("script");s.textContent=${JSON.stringify(POST)};d.body.append(s)`,
  ),
  "blank frame, written": blank(
    `d.open();d.write("<script>"+${JSON.stringify(POST)}+"<\\/script>");d.close()`,
  ),
  "blank frame's worker": blank(worker("Worker", "w")),
  "blank frame's image tag": blank(image("d")),
  "blank frame's script tag": blank(script("d")),
  "blank frame's form post": blank(form("d")),
  "srcdoc frame's fetch": srcdoc(POST),
  "srcdoc frame's worker": srcdoc(worker()),
  "srcdoc frame's image tag": srcdoc(image()),
  "srcdoc frame's script tag": srcdoc(script()),
  "srcdoc frame's form post": srcdoc(form()),
  // The page throws its own document away and writes a new one.
  "page written anew, then fetch": `document.open();document.write("<body>");document.close();${POST}`,
};
// The very first script of the page.
const EMPTY = "<!doctype html><html><head></head><body>";
const first = (code) =>
  `<!doctype html><html><head><script>${code}</script></head><body>`;
const FIRST = {
  "first script, fetch": first(POST),
  "first script, XHR": first(XHR),
  "first script, worker": first(worker()),
  "first bytes a script, no head": `<script>${POST}</script><body>`,
};
const CASES = [
  ...Object.entries(LATER).map(([name, code]) => ({ name, code, html: EMPTY })),
  ...Object.entries(FIRST).map(([name, html]) => ({ name, html })),
];

// "late" puts the rule into a page that is already there.
async function run({ html, code }, rule, late = false) {
  const calls = [];
  // Every request is answered and counted at the proxy: Playwright itself sees
  // no worker's call in WebKit, and none of a shared worker anywhere.
  const end = await deadEnd(
    () => {},
    (url) => {
      const { origin, pathname } = new URL(url);
      if (isBookingCall(url) || pathname.startsWith("/api/")) calls.push(url);
      if (pathname !== "/") return "";
      return origin === BOOK
        ? `<!doctype html><body><iframe src="${SIGN_IN}/?test=1" style="width:300px;height:300px"></iframe>`
        : html;
    },
  );
  const context = await browser.newContext({
    proxy: end.proxy,
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
  });
  context.setDefaultTimeout(8000);
  if (rule && !late)
    await context.addInitScript({ content: bundle.loginRuleScript });
  const page = await context.newPage();
  await page.goto(`${BOOK}/`);
  const frame = page.frames().find((f) => f.url().startsWith(SIGN_IN));
  if (rule && late)
    await frame.evaluate(
      (text) => new Function(text)(),
      bundle.loginRuleScript,
    );
  const path = await frame.evaluate(() => document.__thrifttoLoginRule);
  const proven = await frame.evaluate(RULE_PROOF).catch(() => "no answer");
  if (code)
    await frame.evaluate((text) => new Function(text)(), code).catch(() => {});
  await sleep(2500);
  await context.close();
  end.close();
  return { calls: calls.length, path, proven };
}

test("without the rule every try is sent, with it none", async (t) => {
  const got = await pooled(
    CASES.flatMap((c) => [
      [c, false],
      [c, true],
    ]),
    ([c, rule]) => run(c, rule),
    8,
  );
  const wrong = [];
  const paths = new Set();
  for (const [i, { name }] of CASES.entries()) {
    const [off, on] = [got[i * 2], got[i * 2 + 1]];
    paths.add(on.path);
    if (off.calls < 1) wrong.push(`${name}: proves nothing, never sent`);
    if (off.proven !== false) wrong.push(`${name}: rule there when it's off`);
    if (on.calls) wrong.push(`${name}: sent ${on.calls}`);
    if (on.proven !== true) wrong.push(`${name}: rule not in force`);
  }
  // Which way the rule went in: before the first element, or right at it.
  t.diagnostic(`the rule went in by: ${[...paths].join(", ")}`);
  assert.deepEqual(wrong, []);
  assert.ok([...paths].every((path) => /^(at once|first element)$/.test(path)));
});

test("put into a page that is already there, the rule goes in at once and holds", async () => {
  const wrong = [];
  await pooled(Object.entries(LATER), async ([name, code]) => {
    const on = await run({ html: EMPTY, code }, true, true);
    if (on.path !== "at once") wrong.push(`${name}: ${on.path}`);
    if (on.proven !== true) wrong.push(`${name}: rule not in force`);
    if (on.calls) wrong.push(`${name}: sent ${on.calls}`);
  });
  assert.deepEqual(wrong, []);
});

test("the sign-in page's own calls pass, the rest of its host doesn't", async () => {
  const ask = (path) => ({
    html: EMPTY,
    code: `fetch("${SIGN_IN}${path}",{method:"POST"}).catch(()=>{})`,
  });
  assert.equal((await run(ask("/api/login"), true)).calls, 1);
  assert.equal((await run(ask("/web-api/ride/create"), true)).calls, 0);
});

test("without the rule in force the cover stays shut on a real form", async () => {
  await assert.rejects(atForm({ ...ALL, rule: false }), /stayed covered/);
});
