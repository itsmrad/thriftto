import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { act } from "react-test-renderer";
import { named, phone, stores, sync, targetOf } from "./android-web.mjs";

for (const ios of [true, false])
  for (const [store, part] of stores) {
    const name = `${ios ? "iPhone" : "Android"}, ${store}`;
    test(`${name}: the search page is read once it is drawn, though a picture still loads`, async (t) => {
      const { ui, open, scripts } = await phone(t, [store], { ios });
      await ui.search();
      const page = await open(part);
      await ui.tick(2_000);
      await page.drawn();
      await ui.tick(10_000);
      assert.ok(scripts.some((code) => code.includes("const context=")));
    });
    test(`${name}: the place page is read once it is drawn, though a picture still loads`, async (t) => {
      const { ui, open, scripts, until } = await phone(t, [], { ios });
      await sync(ui);
      await until(part);
      const page = await open(part);
      await ui.tick(2_000);
      await page.drawn();
      await ui.tick(10_000);
      assert.ok(scripts.some((code) => code.includes("const target=")));
    });
  }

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
const sets = (scripts) =>
  scripts.filter((code) => code.includes("const target="));
const contextOf = (code) => JSON.parse(/const context=(.*?);/.exec(code)[1]);
const drawnQuestion = (asked) =>
  asked.findLast((code) => code.includes("thriftto-drawn"));

for (const [store, part] of stores) {
  test(`Android, ${store}: drawn and then loaded, the search page gets one script and gives one answer`, async (t) => {
    const { ui, web, open, scripts } = await phone(t, [store]);
    await ui.search();
    const { uri } = web(part).source;
    const page = await open(part);
    assert.equal(reads(scripts).length, 0, "not before it is drawn");
    await page.drawn();
    assert.equal(reads(scripts).length, 1);
    const [code] = reads(scripts);
    assert.ok(acts(code, page.mark(), uri), "it runs in this page");
    assert.ok(!acts(code, "another", uri), "it does nothing in the next one");
    await page.loaded();
    await page.loaded();
    // The page can say anything, and as often as it likes.
    await page.drawn();
    assert.equal(reads(scripts).length, 1);
    assert.equal(ui.webs().length, 1);
    const answer = JSON.stringify({
      ...contextOf(code),
      data: JSON.stringify({
        type: "thriftto-capture",
        page: "ok",
        candidates: [],
        diagnostic: { cards: 0, reason: "notProduct", empty: true },
      }),
    });
    await page.say(answer);
    assert.equal(web(part), undefined, "that was the answer");
  });
  test(`Android, ${store}: drawn, moved to its own next address and then loaded, the place page gets no second step`, async (t) => {
    const { ui, web, open, until, scripts } = await phone(t, []);
    await sync(ui);
    await until(part);
    const { uri } = web(part).source;
    const page = await open(part);
    assert.equal(sets(scripts).length, 0, "not before it is drawn");
    await page.drawn();
    assert.equal(sets(scripts).length, 1);
    const [code] = sets(scripts);
    assert.ok(acts(code, page.mark(), uri), "it runs in this page");
    assert.ok(!acts(code, "another", uri), "it does nothing in the next one");
    await page.push(`${uri}#top`);
    await page.push(uri);
    await page.loaded();
    for (const again of sets(scripts).slice(1))
      assert.equal(targetOf([again]).check, true, "it may only look");
    assert.equal(web(part)?.source.uri, uri);
  });
  test(`Android, ${store}: a page that never says it is drawn is read at the end of its load, as before`, async (t) => {
    const search = await phone(t, [store]);
    await search.ui.search();
    const page = await search.open(part);
    await search.ui.tick(2_000);
    assert.equal(reads(search.scripts).length, 0);
    await page.loaded();
    assert.equal(reads(search.scripts).length, 1);
    assert.ok(!reads(search.scripts)[0].startsWith("if("));
  });
  test(`Android, ${store}: a place page that never says it is drawn is read at the end of its load, as before`, async (t) => {
    const { ui, open, until, scripts } = await phone(t, []);
    await sync(ui);
    await until(part);
    const page = await open(part);
    await ui.tick(2_000);
    assert.equal(sets(scripts).length, 0);
    await page.loaded();
    assert.equal(sets(scripts).length, 1);
  });
  test(`Android, ${store}: a place page that loads itself anew is read once more, each document by its own script`, async (t) => {
    const { ui, web, open, until, scripts, asked } = await phone(t, []);
    await sync(ui);
    await until(part);
    const { uri } = web(part).source;
    const first = await open(part);
    const [, code] = /(thriftto-drawn:[^:]+:)/.exec(drawnQuestion(asked));
    await first.drawn();
    const second = await open(part);
    // What the page before still had to say.
    await second.say(code + JSON.stringify([first.mark(), uri]));
    assert.equal(sets(scripts).length, 1);
    await second.drawn();
    await second.loaded();
    const [one, two, ...more] = sets(scripts);
    assert.equal(more.length, 0);
    assert.equal(targetOf([two]).check, false, "the new page is set, too");
    assert.ok(!acts(one, second.mark(), uri));
    assert.ok(!acts(two, first.mark(), uri));
    assert.ok(acts(two, second.mark(), uri));
  });
  test(`Android, ${store}: only the page itself is asked, no frame and no page of another address`, async (t) => {
    const { ui, open, asked } = await phone(t, [store]);
    await ui.search();
    await open(part);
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
  test(`Android, ${store}: a refused search page gets no script, drawn or loaded`, async (t) => {
    const { ui, web, open, scripts } = await phone(t, [store]);
    await ui.search();
    const page = await open(part);
    const props = web(part);
    await act(async () =>
      props.onHttpError({
        nativeEvent: { url: props.source.uri, statusCode: 403 },
      }),
    );
    await page.drawn();
    await page.loaded();
    assert.equal(reads(scripts).length, 0);
  });
  test(`Android, ${store}: a refused place page gets no script, drawn or loaded`, async (t) => {
    const { ui, web, open, until, scripts } = await phone(t, []);
    await sync(ui);
    await until(part);
    const page = await open(part);
    const props = web(part);
    await act(async () =>
      props.onHttpError({
        nativeEvent: { url: props.source.uri, statusCode: 403 },
      }),
    );
    await page.drawn();
    await page.loaded();
    assert.equal(sets(scripts).length, 0);
  });
  test(`Android, ${store}: the page the user opened is not touched before its load ends`, async (t) => {
    const { ui, open, scripts } = await phone(t, []);
    await ui.press(/^Connect your stores\./);
    await ui.press(new RegExp(`^${named[store]}, Set location`));
    const page = await open(part);
    await page.drawn();
    await ui.tick(2_000);
    assert.equal(sets(scripts).length, 0);
    await page.loaded();
    assert.equal(sets(scripts).length, 1);
  });
  test(`iPhone, ${store}: its page is asked nothing`, async (t) => {
    const { ui, open, asked } = await phone(t, [store], { ios: true });
    await ui.search();
    const page = await open(part);
    await page.drawn();
    await page.loaded();
    assert.equal(asked.length, 0);
  });
}

test("Android, Amazon Now: the search goes on from its home to the results, one script each, though home still ends its load", async (t) => {
  const { ui, web, open, tell, scripts } = await phone(t, ["amazon-now"]);
  await ui.search();
  const home = web("amazon.in").source.uri;
  const first = await open("amazon.in");
  await first.drawn();
  const results = contextOf(reads(scripts)[0]).href;
  assert.equal(results, home);
  const next = JSON.parse(
    /const allowed=(\[.*?\]);/.exec(reads(scripts)[0])[1],
  )[2];
  const second = await open("amazon.in", next);
  await tell("amazon.in", "onLoad", { url: home });
  assert.ok(web("amazon.in"), "the search ended");
  assert.equal(reads(scripts).length, 1);
  await second.drawn();
  await second.loaded();
  assert.ok(web("amazon.in"), "the search ended");
  const [one, two, ...more] = reads(scripts);
  assert.equal(more.length, 0);
  assert.ok(!acts(one, second.mark(), next));
  assert.ok(acts(two, second.mark(), next));
});
test("Android, Amazon Now: the place step goes on to amazon.in, though the page it leaves still ends its load", async (t) => {
  const { ui, web, open, tell, until, scripts } = await phone(t, []);
  await sync(ui);
  await until("amazon.in");
  const home = web("amazon.in").source.uri;
  const page = await open("amazon.in");
  await page.drawn();
  await page.say(`thriftto-location:${targetOf(scripts).token}:no-control`);
  assert.equal(web("amazon.in").source.uri, "https://www.amazon.in/");
  await tell("amazon.in", "onLoad", { url: home });
  assert.equal(web("amazon.in")?.source.uri, "https://www.amazon.in/");
  const next = await open("amazon.in");
  await next.drawn();
  await next.loaded();
  assert.equal(sets(scripts).length, 2);
});
