import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { act } from "react-test-renderer";
import { searchDestinations } from "../bridge.ts";
import { phone, sync, targetOf, stores as three } from "./android-web.mjs";
import { withInstamart } from "./journey.mjs";

const stores = [
  ...three,
  ["blinkit", "blinkit.com"],
  ["zepto", "zepto.com"],
  ["jiomart", "jiomart.com"],
];
/** Its results page is kept for an add, so it is read at the end of the load alone. */
const instamart = ["instamart", "swiggy.com"];
const now = "amazon-now";

/** Whether a script does anything in a page with this mark: past its own checks it finds no store page here, and fails. */
const acts = (code, mark, href) => {
  const window = { location: { href }, __thrifttoDocument: mark };
  Object.assign(window, { window, top: window });
  try {
    runInNewContext(code, window);
    return false;
  } catch {
    return true;
  }
};
const reads = (scripts) =>
  scripts.filter((code) => code.includes("const context="));
/** The reader that says prices or nothing, and the usual one. */
const early = (scripts) =>
  reads(scripts).filter((code) => code.includes("__thrifttoEarly=true"));
const usual = (scripts) =>
  reads(scripts).filter((code) => !code.includes("__thrifttoEarly=true"));
const contextOf = (code) => JSON.parse(/const context=(.*?);/.exec(code)[1]);
const addresses = (code) =>
  JSON.parse(/const allowed=(\[.*?\]);/.exec(code)[1]);
const drawnQuestion = (asked) =>
  asked.findLast((code) => code.includes("thriftto-drawn"));
const nothing = (code) =>
  JSON.stringify({
    ...contextOf(code),
    data: JSON.stringify({
      type: "thriftto-capture",
      page: "ok",
      candidates: [],
      diagnostic: { cards: 0, reason: "notProduct" },
    }),
  });
/** The search page. At Amazon Now the one with the results, to which its home has led. */
async function searching(t, store, part, options) {
  const phoned = await phone(t, [store], options);
  const { ui, web, open, scripts } = phoned;
  await ui.search();
  const { uri } = web(part).source;
  if (store !== now) return { ...phoned, uri, page: await open(part) };
  const home = await open(part);
  await home.drawn();
  if (!options?.ios) assert.equal(reads(scripts).length, 0, "home shows none");
  await home.loaded();
  const [code] = reads(scripts);
  scripts.length = 0;
  const [, , results] = addresses(code);
  return {
    ...phoned,
    uri: results,
    home: uri,
    page: await open(part, results),
  };
}

for (const [store, part] of stores) {
  test(`Android, ${store}: the search page is read once it is drawn, though a picture still loads`, async (t) => {
    const { ui, web, page, scripts, uri } = await searching(t, store, part);
    await ui.tick(2_000);
    assert.equal(reads(scripts).length, 0, "not before it is drawn");
    await page.drawn();
    assert.equal(early(scripts).length, 1);
    assert.equal(usual(scripts).length, 0);
    const [code] = early(scripts);
    assert.ok(acts(code, page.mark(), uri), "it runs in this page");
    assert.ok(!acts(code, "another", uri), "it does nothing in the next one");
    await page.say(nothing(code));
    assert.equal(web(part), undefined, "one answer ends it");
  });
  test(`Android, ${store}: at the end of the load the usual reader takes over, once`, async (t) => {
    const { ui, web, page, scripts, uri } = await searching(t, store, part);
    await page.drawn();
    await page.loaded();
    await page.loaded();
    await page.drawn();
    assert.equal(early(scripts).length, 1);
    assert.equal(usual(scripts).length, 1);
    const [code] = usual(scripts);
    assert.match(
      code,
      /^window\.__thrifttoLoaded=true;/,
      "the first one stops",
    );
    assert.ok(acts(code, page.mark(), uri));
    assert.equal(ui.webs().length, 1);
    await page.say(nothing(code));
    assert.equal(web(part), undefined, "one answer ends it");
  });
  test(`Android, ${store}: a page that never says it is drawn is read at the end of its load, as before`, async (t) => {
    const { ui, page, scripts } = await searching(t, store, part);
    await ui.tick(2_000);
    await page.loaded();
    assert.equal(early(scripts).length, 0);
    assert.equal(usual(scripts).length, 1);
    if (store !== now) assert.ok(usual(scripts)[0].startsWith("(()=>{"));
  });
  test(`Android, ${store}: a refused search page gets no script, drawn or loaded`, async (t) => {
    const { web, page, scripts, uri } = await searching(t, store, part);
    const { onHttpError } = web(part);
    await act(async () =>
      onHttpError({ nativeEvent: { url: uri, statusCode: 403 } }),
    );
    await page.drawn();
    await page.loaded();
    assert.equal(reads(scripts).length, 0);
  });
  test(`Android, ${store}: only the page itself is asked, no frame and no page of another address`, async (t) => {
    const { asked } = await searching(t, store, part);
    const code = drawnQuestion(asked);
    const said = (window) => {
      const heard = [];
      Object.assign(window, {
        location: { href: "https://other.example/" },
        document: { readyState: "complete" },
        ReactNativeWebView: { postMessage: (data) => heard.push(data) },
      });
      window.window = window;
      window.top ??= window;
      runInNewContext(code, window);
      return heard.length;
    };
    assert.equal(said({ __thrifttoDocument: "a" }), 1, "control");
    assert.equal(said({ __thrifttoDocument: "a", top: {} }), 0, "a frame");
    assert.equal(said({}), 0, "a page without our mark");
  });
}
for (const [store, part] of [...stores, instamart]) {
  test(`Android, ${store}: the place step still waits for the end of the load`, async (t) => {
    if (store === "instamart") withInstamart(t);
    const { ui, open, until, scripts } = await phone(t, []);
    await sync(ui);
    await until(part);
    const page = await open(part);
    await page.drawn();
    await ui.tick(2_000);
    assert.equal(scripts.length, 0);
    await page.loaded();
    assert.equal(targetOf(scripts).provider, store);
    assert.equal(scripts.length, 1);
  });
  test(`iPhone, ${store}: its page is asked nothing, and gets the usual reader alone`, async (t) => {
    if (store === "instamart") withInstamart(t);
    const phoned = await phone(t, [store], { ios: true });
    await phoned.ui.search();
    const page = await phoned.open(part);
    await page.drawn();
    await page.loaded();
    assert.equal(phoned.asked.length, 0);
    assert.equal(early(phoned.scripts).length, 0);
    assert.equal(usual(phoned.scripts).length, 1);
  });
}

test("Android, Amazon Now: the page that was left may still end its load, and the search goes on", async (t) => {
  const { web, page, tell, scripts, uri, home } = await searching(
    t,
    now,
    "amazon.in",
  );
  await page.drawn();
  await page.loaded();
  assert.ok(web("amazon.in"), "the search ended");
  assert.ok(acts(usual(scripts)[0], page.mark(), uri));
  await tell("amazon.in", "onLoad", { url: home });
  assert.equal(usual(scripts).length, 1);
});

/** JioMart's search and its second address: the store may write a space as %20 or +. */
async function twoAddresses(t, options) {
  const phoned = await phone(t, ["jiomart"], options);
  await phoned.ui.search("sample milk");
  const { uri } = phoned.web("jiomart.com").source;
  const [, next] = searchDestinations(uri);
  assert.ok(next);
  return { ...phoned, uri, next };
}

test("Android, JioMart: a search that moved on to its second address isn't ended by the first one's late end of load", async (t) => {
  const { web, open, tell, scripts, uri, next } = await twoAddresses(t);
  await open("jiomart.com");
  const page = await open("jiomart.com", next);
  await page.drawn();
  assert.equal(early(scripts).length, 1);
  await tell("jiomart.com", "onLoad", { url: uri });
  assert.ok(web("jiomart.com"), "the search ended");
  assert.equal(usual(scripts).length, 0);
  await page.loaded();
  assert.equal(usual(scripts).length, 1);
  assert.ok(acts(usual(scripts)[0], page.mark(), next));
});

for (const says of [true, false])
  test(`Android, JioMart: the page that follows one with an early reader gets both readers of its own, or at least the usual one (it says that it is drawn: ${says})`, async (t) => {
    const { open, scripts, next } = await twoAddresses(t);
    const first = await open("jiomart.com");
    await first.drawn();
    const page = await open("jiomart.com", next);
    if (says) await page.drawn();
    await page.loaded();
    assert.equal(early(scripts).length, says ? 2 : 1);
    assert.equal(usual(scripts).length, 1);
    assert.ok(acts(usual(scripts)[0], page.mark(), next));
  });

test("Android, JioMart: a page with an early reader that changes its own address is read once at the end of its load", async (t) => {
  const { open, scripts, next } = await twoAddresses(t);
  const page = await open("jiomart.com");
  await page.drawn();
  await page.push(next);
  await page.loaded();
  assert.equal(early(scripts).length, 1);
  assert.equal(usual(scripts).length, 1);
  assert.ok(acts(usual(scripts)[0], page.mark(), next));
});

for (const drawn of [false, true])
  test(`Android: a page with an early reader that is loaded again ends the search, as without one (drawn: ${drawn})`, async (t) => {
    const { web, open, scripts } = await twoAddresses(t);
    const page = await open("jiomart.com");
    if (drawn) await page.drawn();
    const before = scripts.length;
    await open("jiomart.com");
    assert.equal(web("jiomart.com"), undefined);
    assert.equal(scripts.length, before);
  });

test("Android: a second search after an early answer starts on a page of its own", async (t) => {
  const { ui, web, open, scripts } = await twoAddresses(t);
  const page = await open("jiomart.com");
  await page.drawn();
  await page.say(nothing(early(scripts)[0]));
  assert.equal(web("jiomart.com"), undefined);
  scripts.length = 0;
  await ui.search("sample bread");
  const next = await open("jiomart.com");
  await next.drawn();
  await next.loaded();
  assert.equal(early(scripts).length, 1);
  assert.equal(usual(scripts).length, 1);
});

test("Android, Instamart: its page is read at the end of the load alone, as before", async (t) => {
  withInstamart(t);
  const [store, part] = instamart;
  const { ui, web, open, scripts } = await phone(t, [store]);
  await ui.search();
  const page = await open(part);
  await page.drawn();
  await ui.tick(2_000);
  assert.equal(reads(scripts).length, 0);
  await page.loaded();
  const [code] = usual(scripts);
  assert.ok(code.startsWith("(()=>{"));
  assert.ok(acts(code, page.mark(), web(part).source.uri));
  assert.equal(reads(scripts).length, 1);
});
