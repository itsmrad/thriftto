import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { STILL_LOADING } from "../bridge.ts";
import { captureDebugScript, captureScript } from "../capture.bundle.ts";
import { acceptCapture } from "../capture.ts";
import { searchUrl } from "../search.ts";
import { layout } from "./layout.ts";

const white = "background-color:rgb(255, 255, 255)";
const dark = "background-color:rgba(0, 0, 0, 0.5)";
const PHONE = 800;
/** Minutes' hidden page, so high that its list draws more products. */
const HIGH = 4600;

/** Minutes' results with what may lie over them, on a page of this height: what thriftto's reader answers. Under a window that may be a loading screen it waits, and the app ends that. */
function read(
  t: TestContext,
  high: number,
  over: string,
  script = captureScript,
) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const cards = [0, 0.3, 0.6].map((part, i) => {
    const id = `SAMPLE${1000000000 + i}`;
    const top = 140 + Math.round(high * part);
    return `<article data-id="${id}" box="10 ${top} 180 190"><a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=${id}" aria-label="Sample Milk ${i}" box="10 ${top} 180 100">Milk</a><span box="10 ${top + 110} 60 20">500 ml</span><span box="10 ${top + 140} 60 20">₹27</span><button box="100 ${top + 140} 60 30">Add</button></article>`;
  });
  const made = layout(
    `<main box="0 0 400 ${high}">${cards.join("")}</main>${over}`,
  );
  const posted: string[] = [];
  const window = {
    __thrifttoSettle: 8_000,
    ReactNativeWebView: {
      postMessage: (text: string) => {
        if (!text.startsWith(STILL_LOADING)) posted.push(text);
      },
    },
  };
  runInNewContext(
    `(()=>{const target=${JSON.stringify({ provider: "flipkart-minutes", pin: "560001", locality: "Sample Nagar, Bengaluru" })};${script}})();`,
    {
      ...made,
      innerHeight: high,
      screen: { height: PHONE },
      DOMParser: made.document.defaultView?.DOMParser,
      getComputedStyle: (el: Element) => ({
        ...made.getComputedStyle(el),
        textDecorationLine: "none",
      }),
      location: new URL(searchUrl("flipkart-minutes", "milk")),
      window,
      top: window,
      URL,
      URLSearchParams,
      Date,
      setTimeout,
    },
  );
  for (let ms = 0; ms < 20_000 && !posted.length; ms += 250)
    t.mock.timers.tick(250);
  const [text] = posted;
  if (!text) return { page: "waits", prices: 0, text: "" };
  const { page, candidates } = JSON.parse(text);
  return { page, prices: candidates.length, text };
}

for (const high of [PHONE, HIGH]) {
  /** A box of this height at the lower end of the page. */
  const low = (height: number, words: string, more = "", ground = white) =>
    `<div ${more} box="0 ${high - height} 400 ${height}" style="position:fixed;${ground}">${words}</div>`;
  const words = "Tell us more about you";

  test(`Minutes, ${high} high: no price counts under a window of the store`, (t) => {
    for (const [name, over, page] of [
      ["a sheet", low(500, words), "waits"],
      ["a marked sheet", low(500, words, 'role="dialog"'), "waits"],
      [
        "a sheet that dims the page",
        low(high, "", "", dark) + low(200, words),
        "waits",
      ],
      ["a password", low(500, '<input type="password">'), "login"],
      ["a sign-in sheet", low(500, '<input type="tel">Log in'), "login"],
      [
        "a marked sheet from the top",
        `<div role="dialog" box="0 0 400 500" style="position:fixed;${white}">${words}</div>`,
        "waits",
      ],
      [
        "a sign-in window that isn't fixed",
        `<div box="0 0 400 700" style="position:absolute;${white}"><input type="tel">Log in</div>`,
        "login",
      ],
      [
        "one at the page's end",
        low(700, '<input type="tel">Log in').replace("fixed", "absolute"),
        "login",
      ],
      [
        "a marked sheet in the middle",
        `<div role="dialog" box="0 ${high / 2 - 150} 400 300" style="position:fixed;${white}">${words}</div>`,
        "waits",
      ],
    ] as const) {
      const answer = read(t, high, over);
      assert.deepEqual([answer.page, answer.prices], [page, 0], name);
    }
  });

  test(`Minutes, ${high} high: the store's own bars are no window`, (t) => {
    const header = `<header box="0 0 400 120" style="position:fixed;${white}">Flipkart Minutes</header>`;
    for (const [name, over] of [
      ["nothing", ""],
      ["header", header],
      ["header and cart bar", header + low(64, "2 items View cart")],
      ["a high cart bar", header + low(150, "2 items View cart")],
      ["a marked cart bar", low(64, "2 items View cart", 'role="dialog"')],
      [
        "a high header",
        `<div box="0 0 400 300" style="position:fixed;${white}">Flipkart Minutes</div>`,
      ],
      [
        "a sheet that waits below the page",
        `<div role="dialog" box="0 ${high} 400 500" style="position:fixed;${white}">${words}</div>`,
      ],
    ] as const) {
      const answer = read(t, high, over);
      assert.deepEqual([answer.page, answer.prices], ["ok", 3], name);
    }
  });
}

test("Minutes: only development learns how many links, adverts and how high a page there were", (t) => {
  const advert = '<div box="0 300 40 20">AD</div>';
  assert.doesNotMatch(read(t, HIGH, advert).text, /links-/);
  const { text, prices } = read(t, HIGH, advert, captureDebugScript);
  assert.equal(prices, 3);
  const answer = acceptCapture(text, "flipkart-minutes", new Date());
  assert.match(JSON.stringify(answer), /"none rupee links-3 ads-1 high-4600"/);
});
