import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { act } from "react-test-renderer";
import { phone, sync, targetOf, stores as three } from "./android-web.mjs";

const stores = [
  ...three,
  ["blinkit", "blinkit.com"],
  ["zepto", "zepto.com"],
  ["instamart", "swiggy.com"],
  ["jiomart", "jiomart.com"],
];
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
  test(`Android, ${store}: the place step still waits for the end of the load`, async (t) => {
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

test("Android, Instamart: a search that moved on to its second address isn't ended by the first one's late end of load", async (t) => {
  const { web, open, tell, scripts, ui } = await phone(t, ["instamart"]);
  await ui.search();
  const { uri } = web("swiggy.com").source;
  await open("swiggy.com");
  const { searchDestinations } = await import("../bridge.ts");
  const next = searchDestinations(uri)[1];
  const page = await open("swiggy.com", next);
  await page.drawn();
  assert.equal(early(scripts).length, 1);
  await tell("swiggy.com", "onLoad", { url: uri });
  assert.ok(web("swiggy.com"), "the search ended");
  assert.equal(usual(scripts).length, 0);
  await page.loaded();
  assert.equal(usual(scripts).length, 1);
  assert.ok(acts(usual(scripts)[0], page.mark(), next));
});
