import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { searchDestinations } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import { sensitivePath } from "../paths.ts";
import { SEARCH_PAGES, searchUrl } from "../search.ts";

test("sensitive paths include extensions, address books, fragments and encoded routes", () => {
  for (const path of [
    "/cart.html",
    "/myaccount/addressbook",
    "/#/checkout",
    "/s/?q=milk#%2Fpayment",
    "/%63art",
    "/foo%252Faddresses",
    "/location",
    "/%ZZ",
  ])
    assert.equal(sensitivePath(`https://blinkit.com${path}`), true, path);
});

function inject(href: string) {
  const timers: (() => void)[] = [];
  const messages: string[] = [];
  const context = {
    URL,
    URLSearchParams,
    location: { href },
    document: parseHTML("<html><body></body></html>").document,
    setTimeout: (fn: () => void) => timers.push(fn),
    window: {
      __thrifttoSettle: 8000,
      ReactNativeWebView: {
        postMessage: (text: string) => messages.push(text),
      },
    },
  };
  let reads = 0;
  Object.defineProperty(context.document, "body", {
    get() {
      reads++;
      return null;
    },
  });
  runInNewContext(captureScript, context);
  return { context, timers, messages, reads: () => reads };
}

test("mobile capture reads only supported provider search and product routes", () => {
  for (const href of [
    "https://blinkit.com/myaccount/addressbook",
    "https://www.swiggy.com/instamart/profile",
    "https://blinkit.com/s/?q=milk#/checkout",
    "https://www.zepto.com/s/?q=milk",
    "https://other.example/search",
    "http://blinkit.com/s/?q=milk",
  ]) {
    const run = inject(href);
    assert.equal(run.reads(), 0, href);
    assert.equal(run.timers.length + run.messages.length, 0, href);
  }
  for (const provider of Object.keys(
    SEARCH_PAGES,
  ) as (keyof typeof SEARCH_PAGES)[]) {
    const run = inject(searchUrl(provider, "milk"));
    if (provider === "amazon-now")
      assert.equal(run.reads() + run.timers.length + run.messages.length, 0);
    else assert.ok(run.reads(), provider);
  }
});

test("BigBasket's search is read as thriftto opens it, and with no other part in its address", () => {
  const url = searchUrl("bigbasket", "farm eggs");
  assert.equal(
    url,
    "https://www.bigbasket.com/ps/?q=farm%20eggs&sorted_on=relevance&page=1",
  );
  assert.ok(inject(url).reads());
  assert.ok(inject("https://www.bigbasket.com/ps/?q=farm%20eggs").reads());
  for (const other of [
    url.replace("page=1", "page=2"),
    url.replace("relevance", "price"),
    url.replace("&page=1", ""),
    url.replace("&page=1", "&page=1&page=1"),
    `${url}&nc=as`,
    `${url}&q=milk`,
    url.replace("q=farm%20eggs&", ""),
  ])
    assert.equal(inject(other).reads(), 0, other);
});

test("BigBasket's page may write the same search in another way, but no other word and no other part", () => {
  for (const words of ["farm eggs", "lay's chips", "अंडे", "50% milk & tea"]) {
    const url = searchUrl("bigbasket", words);
    const known = searchDestinations(url);
    const q = new URLSearchParams({ q: words }).toString();
    const base = "https://www.bigbasket.com/ps/?";
    for (const same of [
      url,
      `${base}${q}`,
      `${base}${q}&sorted_on=relevance&page=1`,
      `${base}page=1&${q}&sorted_on=relevance`,
      `${base}sorted_on=relevance&page=1&q=${encodeURIComponent(words)}`,
    ])
      assert.ok(known.includes(same), same);
    for (const href of known) {
      const { pathname, searchParams } = new URL(href);
      assert.equal(pathname, "/ps/");
      assert.deepEqual(searchParams.getAll("q"), [words]);
      assert.ok(inject(href).reads(), href);
    }
    assert.ok(!known.includes(searchUrl("bigbasket", `${words} x`)));
    assert.ok(!known.includes(`${url}&nc=as`));
    assert.ok(!known.includes(url.replace("page=1", "page=2")));
  }
});

test("settling capture stops before reads after URL or document replacement", () => {
  for (const change of ["url", "document"]) {
    const run = inject("https://blinkit.com/s/?q=milk");
    const first = run.reads();
    const poll = run.timers.shift();
    assert.ok(poll);
    if (change === "url")
      run.context.location.href = "https://blinkit.com/s/?q=tea";
    else
      run.context.document = parseHTML("<html><body></body></html>").document;
    poll();
    assert.equal(run.reads(), first);
    assert.equal(run.timers.length + run.messages.length, 0);
  }
});
