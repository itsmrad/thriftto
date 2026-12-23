import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { searchIdentity } from "@thriftto/capture";
import { nowListing } from "../bridge.ts";
import { cartScript } from "../capture.bundle.ts";
import { layout } from "./layout.ts";

const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad01";
const milk = { label: "Milk", pack: "500 ml", priceInr: "27", quantity: 1 };
const minus =
  '<button aria-label="Decrease quantity" box="20 200 30 40"></button>';
const plus =
  '<button aria-label="Increase quantity" box="80 200 30 40"></button>';
const stepper = (count: number) =>
  `${minus}<span box="50 200 30 40">${count}</span>${plus}`;
const add = '<button box="20 200 80 40">Add</button>';

const saved = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/blinkit-product.html",
    import.meta.url,
  ),
  "utf8",
);
const results = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/live-instamart-search.html",
    import.meta.url,
  ),
  "utf8",
);
const nandini = searchIdentity(
  "instamart",
  "Nandini GoodLife Toned Milk",
  "1 l",
);
assert.ok(nandini);
const link = /<link rel="canonical" href="([^"]+)"[^>]*>/.exec(saved);
assert.ok(link?.[1]);
/** Hand-written pages with one product each. `slot` is where Add or the counter stands. */
const pages = {
  zepto: {
    href: "https://www.zepto.com/search?query=milk",
    params: { ...milk, productId: pvid },
    html: `<a data-testid="product-card" href="/pn/milk/pvid/${pvid}"><div><span>Milk</span><span>500 ml</span><span>₹27</span><div id="slot"></div></div></a>`,
    add,
    stepper,
  },
  bigbasket: {
    href: "https://www.bigbasket.com/ps/?q=milk",
    params: { ...milk, productId: "123" },
    html: '<ul><li><a href="/pd/123/milk/">Milk</a><div>10 mins</div><span>500 ml</span><span>₹27</span><div id="slot"></div></li></ul>',
    add,
    stepper,
  },
  jiomart: {
    href: "https://www.jiomart.com/products?q=milk",
    params: { ...milk, productId: "123" },
    html: '<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123"><div class="productCard__cardWrapper quickDelivery"><h3>Milk</h3><span>500 ml</span><span class="PriceContainer__currentPrice">₹27</span><div id="slot"></div></div></div></div>',
    add,
    stepper,
  },
  "amazon-now": {
    href: nowListing("milk"),
    params: { ...milk, productId: "SAMPLE1234" },
    html: '<div data-csa-c-search-result-count="1"><div role="button"><img alt="Milk"><p>500 ml</p><p>₹<span>27</span></p><div id="slot"></div></div></div>',
    add: '<button box="20 200 80 40" data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE1234">Add</button>',
    stepper,
  },
  "flipkart-minutes": {
    href: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
    params: { ...milk, productId: "SAMPLE1234567890" },
    html: '<a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890"><span>Milk</span><span>500 ml</span><span>₹27</span><div id="slot"></div></a>',
    add: '<div box="20 200 80 40">ADD</div>',
    stepper: (count: number) =>
      `<svg></svg><div><div><div>${count}</div></div></div><svg></svg>`,
  },
  instamart: {
    href: nandini.productUrl,
    params: {
      productId: nandini.productId,
      pack: "1 l",
      priceInr: "80",
      quantity: 1,
      searchOnly: true,
    },
    // Only the first card, which is ours. Its picture and words have no box, so its button must lie above them.
    html: (/<body>\s*(.*)/.exec(results)?.[1] ?? "").replace(
      /<button.*?<\/button>/,
      '<div id="slot" style="z-index:1"></div>',
    ),
    add: '<button type="button" aria-label="Add item to cart" data-testid="buttonpair-add" box="20 200 80 40"></button>',
    stepper,
  },
  blinkit: {
    href: link[1],
    params: { productId: "561270", pack: "1 l", priceInr: "61", quantity: 1 },
    html: `${link[0]}${saved.match(/<script[\s\S]*?<\/script>/g)?.join("")}<div data-pf="" box="0 60 400 300"><div data-pf=""><div>1 ltr</div><div><span>₹61</span></div><div><div data-pf="">(Inclusive of all taxes)</div></div></div><div id="slot"></div></div>`,
    add: '<div role="button" data-pf="" box="20 200 80 40"><div>Add to cart</div></div>',
    stepper,
  },
};
type Page = (typeof pages)[keyof typeof pages];

/** The store's own basket holds `held` of the product; the page hears of it `heard` ms after our script began. */
async function basket(page: Page, held: number, heard: number) {
  const screen = layout(page.html);
  const document = screen.document as unknown as Document;
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  let now = 0;
  let store = held;
  let presses = 0;
  let shown = "";
  const draw = () => {
    const slot = document.getElementById("slot");
    const count = now >= heard ? store : store - held;
    const next = count ? page.stepper(count) : page.add;
    if (!slot || next === shown) return;
    shown = next;
    slot.innerHTML = next;
  };
  draw();
  document.addEventListener("click", (event) => {
    const el = event.target as HTMLElement;
    if (!el.closest("#slot")) return;
    presses++;
    store += el.closest('[aria-label^="Dec"]') ? -1 : 1;
    draw();
  });
  const answer = await new Promise<Record<string, unknown>>((resolve) => {
    runInNewContext(cartScript, {
      ...screen,
      URL,
      URLSearchParams,
      Date: { now: () => now },
      setTimeout: (fn: () => void, ms: number) => {
        now += ms;
        draw();
        queueMicrotask(fn);
      },
      location: { href: page.href, pathname: new URL(page.href).pathname },
      addEventListener: (_: string, fn: () => void) => queueMicrotask(fn),
      window: {
        __thrifttoCart: page.params,
        ReactNativeWebView: {
          postMessage: (raw: string) => {
            const message = JSON.parse(raw);
            if (message.status !== "progress") resolve(message);
          },
        },
      },
    });
  });
  return { presses, store, answer };
}

for (const [name, page] of Object.entries(pages)) {
  test(`${name}: an empty store basket gets one`, async () => {
    const { presses, store, answer } = await basket(page, 0, 1000);
    assert.equal(answer.status, "added", JSON.stringify(answer));
    assert.deepEqual([presses, store], [1, 1]);
  });
  test(`${name}: what the store's basket already holds is left alone, also when the page hears of it a second later`, async () => {
    for (const heard of [0, 500, 1000]) {
      const { presses, store, answer } = await basket(page, 2, heard);
      assert.deepEqual(
        [presses, store],
        [0, 2],
        `heard after ${heard} ms: ${JSON.stringify(answer)}`,
      );
    }
  });
}
