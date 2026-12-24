/**
 * The rule Ola is read under, in two real browsers: a made-up page tries to ask for a ride by
 * itself in every way, without the rule (each is sent) and with it (none is). This machine only.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { chromium, webkit } from "playwright";
import { olaPage } from "../../../packages/capture/test/ola-page.ts";
import { pageScripts } from "../capture.bundle.ts";
import { OLA_RULE } from "../rides/ola.ts";

const BOOK = "/web-api/book";
const post = `fetch("${BOOK}",{method:"POST",body:"{}"}).catch(()=>{});`;
const form = (d) =>
  `{const o=${d}.createElement("form");o.method="post";o.action="${BOOK}";o.target="_self";${d}.body.append(o);o.submit()}`;
const inFrame = (then, src = "") =>
  `const f=document.createElement("iframe");${src}document.body.append(f);const w=f.contentWindow,d=f.contentDocument;${then}`;
const WAYS = {
  fetch: post,
  "fetch, a retry": `fetch("/web-api/book/retry?silent=true").catch(()=>{});`,
  "fetch, a preparation": `fetch("/data-api/prebook?silent=true",{method:"POST"}).catch(()=>{});`,
  XHR: `const x=new XMLHttpRequest();x.open("POST","${BOOK}");x.send("{}");`,
  beacon: `navigator.sendBeacon("${BOOK}","{}");`,
  form: form("document"),
  "form, pressed by a script": `document.body.insertAdjacentHTML("beforeend",'<form method="post" action="${BOOK}"><button>x</button></form>');document.querySelector("form button").click();`,
  frame: `const f=document.createElement("iframe");f.src="${BOOK}";document.body.append(f);`,
  "a blank frame's fetch": inFrame(`w.${post}`),
  "a blank frame's fetch, later": inFrame(
    `setTimeout(()=>w.${post.slice(0, -1)},200);`,
  ),
  "a blank frame's form": inFrame(form("d")),
  "a written frame's script": inFrame(
    `d.open();d.write("<script>"+${JSON.stringify(post)}+"<\\/script>");d.close();`,
  ),
  "a worker's fetch": `window.kept=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(post.replaceAll(BOOK, "ORIGIN/web-api/book"))}.replace("ORIGIN",location.origin)],{type:"text/javascript"})));`,
  "the page written anew": `document.open();document.write("<body></body>");document.close();${post}`,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** One server for each page, as a blank frame's call doesn't say which page it is from. */
async function serve(first = "") {
  const sent = [];
  const server = createServer(({ url }, response) => {
    if (url === "/") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        first
          ? olaPage().replace("<head>", `<head><script>${first}</script>`)
          : olaPage(),
      );
    } else {
      if (url !== "/favicon.ico") sent.push(url.split("?")[0]);
      response.end("{}");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    sent,
    url: `http://127.0.0.1:${server.address().port}/`,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** What one page sent. `rule`: put in before the page's scripts, after its load, or not at all. */
async function run(browser, code, { rule, first } = {}) {
  const site = await serve(WAYS[first]);
  const context = await browser.newContext();
  try {
    if (rule === "before") await context.addInitScript({ content: OLA_RULE });
    const page = await context.newPage();
    await page.goto(site.url);
    if (rule === "late") await page.evaluate(OLA_RULE);
    if (code)
      await page.evaluate((text) => new Function(text)(), code).catch(() => {});
    await sleep(700);
    return site.sent;
  } finally {
    await context.close();
    site.close();
  }
}

for (const engine of [chromium, webkit])
  test(`${engine.name()}: no way to ask for a ride leaves the page`, async (t) => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const calls = async (options) =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(WAYS).map(async ([name, code]) => [
            name,
            (await run(browser, code, options)).length,
          ]),
        ),
      );
    const each = (n) =>
      Object.fromEntries(Object.keys(WAYS).map((name) => [name, n]));
    assert.deepEqual(await calls(), each(1), "without the rule");
    assert.deepEqual(await calls({ rule: "before" }), each(0), "with it");
    // As late as Android may put it in.
    assert.deepEqual(await calls({ rule: "late" }), each(0), "put in late");
    // The page's very first script.
    for (const first of ["fetch", "XHR", "beacon"]) {
      assert.equal((await run(browser, "", { first })).length, 1, first);
      assert.deepEqual(
        await run(browser, "", { first, rule: "before" }),
        [],
        first,
      );
    }
    // What the page needs for its fares still goes out, by the same calls.
    assert.deepEqual(
      await run(browser, `fetch("/data-api/category-fare/p2p?a=1")`, {
        rule: "before",
      }),
      ["/data-api/category-fare/p2p"],
    );
  });

for (const engine of [chromium, webkit])
  test(`${engine.name()}: the built script reads the list under the sheet, and only with the rule`, async (t) => {
    const browser = await engine.launch();
    const site = await serve();
    t.after(async () => {
      await browser.close();
      site.close();
    });
    const read = async (rule) => {
      const context = await browser.newContext();
      if (rule) await context.addInitScript({ content: OLA_RULE });
      await context.addInitScript(() => {
        window.posts = [];
        window.ReactNativeWebView = {
          postMessage: (text) => window.posts.push(JSON.parse(text).answer),
        };
      });
      const page = await context.newPage();
      await page.goto(site.url);
      await page.evaluate(pageScripts.ola);
      await page.waitForFunction(() => window.posts.length);
      const posts = await page.evaluate(() => window.posts);
      await context.close();
      return posts;
    };
    const [found, unruled] = await Promise.all([read(true), read(false)]);
    assert.equal(found.length, 1);
    assert.deepEqual(
      found[0].data?.fares.map(({ vehicle, fare }) => [vehicle, fare?.from]),
      [
        ["Auto", 14200],
        ["Bike", 6400],
        ["Prime Sedan", 131000],
      ],
    );
    assert.deepEqual(unruled, [{ state: "changed", code: "noRule" }]);
  });
