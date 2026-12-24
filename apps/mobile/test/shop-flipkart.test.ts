import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseHTML } from "linkedom";
import { pageScripts } from "../scripts/page-scripts.mjs";
import flipkart from "../shop/flipkart-source.ts";
import type { Load } from "../shop/run.ts";

const require = createRequire(import.meta.url);
/** The address of a search these words can make. */
const asks = (words: string) => flipkart.search(words) as string;
const SEARCH = asks("demo earbuds");
const PID = "ACCDEMO000000001";
const PRODUCT = flipkart.product(PID);

/** run.ts around stand-ins, with this shop's source and bundled page script. */
function runner() {
  const stubs: Record<string, unknown> = {
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: { getItem: async () => null },
    },
    "expo-crypto": { randomUUID: () => "code" },
    "../capture.bundle.ts": {
      pageScripts: pageScripts(fileURLToPath(new URL("..", import.meta.url))),
      sources: [flipkart],
    },
  };
  const module = { exports: {} };
  const { code } = transformSync(
    readFileSync(new URL("../shop/run.ts", import.meta.url), "utf8"),
    { loader: "ts", format: "cjs" },
  );
  new Function("require", "module", "exports", code)(
    (id: string) =>
      stubs[id] ??
      require(id.startsWith("../") && !id.endsWith(".ts") ? `${id}.ts` : id),
    module,
    module.exports,
  );
  return module.exports as typeof import("../shop/run.ts");
}
const app = runner();

/** A made-up page with the app's script in it. `tick` lets one of its waits pass. */
function open(page: Load["page"], html: string, href: string, state?: unknown) {
  const load: Load = {
    id: "one",
    source: flipkart,
    page,
    url: page === "search" ? SEARCH : PRODUCT,
    end() {},
  };
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const said: string[] = [];
  const waits: (() => void)[] = [];
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (data: string) => said.push(data) },
    __INITIAL_STATE__: state,
  };
  runInNewContext(app.pageCode(load), {
    window,
    top: window,
    document,
    location: new URL(href),
    URL,
    setTimeout: (next: () => void) => waits.push(next),
  });
  return {
    document,
    said,
    tick() {
      const next = waits.shift();
      next?.();
      return !!next;
    },
    /** What the app makes of the one message. */
    answer() {
      assert.equal(said.length, 1);
      return app.pageAnswer(load, href, said[0] ?? "");
    },
  };
}

const LINK = `/demo/p/itm0123456789abc?pid=${PID}`;
const CARD = `<div data-id="${PID}"><a title="Demo Earbuds" href="${LINK}">Demo...</a><a href="${LINK}"><div>₹111</div><div>₹222</div><div>50% off</div></a></div>`;
const STATE = {
  multiWidgetState: {
    widgetsData: {
      slots: [
        {
          slotData: {
            widget: {
              data: {
                products: [
                  {
                    productInfo: {
                      value: {
                        baseUrl: LINK,
                        titles: { title: "Demo Earbuds" },
                        pricing: { displayPrice: 111 },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      ],
    },
  },
};
const LD = JSON.stringify({
  "@type": "Product",
  name: "Demo Earbuds",
  sku: PID,
  offers: { price: 111, priceCurrency: "INR" },
});

test("each layout's answer passes the app's checks", () => {
  for (const page of [
    open("search", CARD, SEARCH),
    open("search", "", SEARCH, STATE),
    open(
      "product",
      `<h1>Demo Earbuds</h1><div>₹111</div><script type="application/ld+json">${LD}</script>`,
      `https://www.flipkart.com${LINK}`,
    ),
  ]) {
    assert.equal(page.said.length, 0);
    page.tick();
    const answer = page.answer();
    assert.ok(answer?.state === "ok", JSON.stringify(answer));
    const [offer] = answer.data.offers;
    assert.equal(offer?.pricePaise, 11100);
    assert.equal(offer?.url, PRODUCT);
    assert.equal(page.tick(), false);
  }
});

test("one answer, after the drawn page stands still", () => {
  const page = open("search", "", SEARCH);
  page.tick();
  page.document.body.innerHTML = CARD;
  page.tick();
  assert.equal(page.said.length, 0);
  // A change on the page starts the wait again.
  page.document.querySelector("a")?.setAttribute("title", "Demo Earbuds 2");
  page.tick();
  assert.equal(page.said.length, 0);
  page.tick();
  assert.equal(page.answer()?.state, "ok");
});

test("a page that never shows goods is answered at the time limit", () => {
  const page = open("search", "<p>Other</p>", SEARCH);
  let ticks = 0;
  while (page.tick()) ticks++;
  assert.equal(ticks, 30);
  assert.deepEqual(page.answer(), { state: "changed", code: "noCards" });
});

test("a sign-in is answered at once", () => {
  const page = open("search", "", "https://www.flipkart.com/account/login");
  assert.deepEqual(page.answer(), { state: "needs-user", why: "sign-in" });
});

test("addresses: the words and the product code must be the ones asked for", () => {
  assert.equal(SEARCH, "https://www.flipkart.com/search?q=demo%20earbuds");
  for (const href of [
    SEARCH,
    "https://www.flipkart.com/search?q=demo+earbuds&otracker=search",
    `${SEARCH}&marketplace=FLIPKART`,
  ])
    assert.ok(flipkart.shows(SEARCH, href), href);
  for (const href of [
    asks("demo lamp"),
    "https://www.flipkart.com/audio?q=demo+earbuds",
    `${SEARCH}&q=lamp`,
    `${SEARCH}&p%5B%5D=facets.x`,
    `${SEARCH}&sort=price_asc`,
    `${SEARCH}&page=2`,
    `${SEARCH}&marketplace=GROCERY`,
  ])
    assert.ok(!flipkart.shows(SEARCH, href), href);
  assert.ok(flipkart.shows(PRODUCT, `https://www.flipkart.com${LINK}`));
  assert.ok(
    !flipkart.shows(PRODUCT, flipkart.product(PID.replace("1", "2"))),
  );
  assert.ok(!flipkart.shows(PRODUCT, SEARCH));
  // A page that is neither is never "the same" as another such page.
  assert.ok(
    !flipkart.shows("https://www.flipkart.com/a", "https://www.flipkart.com/b"),
  );
});
