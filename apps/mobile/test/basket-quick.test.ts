import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readBigbasket, readJiomart } from "@thriftto/capture";
import { parseHTML } from "linkedom";
import { cartScript } from "../capture.bundle.ts";
import { type ListingMap, listingRows } from "../listing.ts";

// Redacted from a hydrated www.bigbasket.com/ps/ card, as in packages/capture/test/bigbasket.test.ts.
const bigbasketCard = (
  id: string,
  name: string,
  { price = "83", pack = "1 L", eta = "10 mins" } = {},
) =>
  `<li><div><a href="/pd/${id}/amul-milk/"><div><div><img alt="${name} ${pack} " src="https://www.bbassets.com/media/uploads/p/s/${id}_8-amul-milk.jpg"></div><span>₹1 OFF</span></div></a></div><div><h3><a href="/pd/${id}/amul-milk/"><div><div>Amul</div><div>${eta}</div></div><div>${name}</div></a><div><p>${pack} </p><button></button></div></h3></div><div><span>₹${price}</span><s>₹86</s></div><div><span>Har Din Sasta!</span><div role="group"><button><p>Add</p></button></div></div></li>`;
const GOLD = "40175764";
const TAAZA = "40114416";
const gold = (options = {}) =>
  bigbasketCard(GOLD, "Amul Gold Homogenised Milk", options);
const taaza = bigbasketCard(TAAZA, "Amul Taaza Toned Milk", { price: "72" });

const jiomartPage = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/live-jiomart-search.html",
    import.meta.url,
  ),
  "utf8",
).match(/<body>([\s\S]+)<\/body>/)?.[1] as string;
const jiomartCards = jiomartPage.split(/(?=<div class="productContainer")/);

const stores = {
  bigbasket: {
    href: "https://www.bigbasket.com/ps/?q=milk",
    html: gold() + taaza,
    read: readBigbasket,
    later: (html: string) => html.replace("10 mins", "5 hrs"),
    unmarked: (html: string) => html.replace("<div>10 mins</div>", ""),
  },
  jiomart: {
    href: "https://www.jiomart.com/products?q=milk",
    html: jiomartPage,
    read: readJiomart,
    later: (html: string) =>
      html
        .replace("cardWrapper quickDelivery", "cardWrapper")
        .replace("Delivery Before 8:00 AM", "Delivery in 2 days"),
    unmarked: (html: string) =>
      html.replace("cardWrapper quickDelivery", "cardWrapper"),
  },
};
type Store = keyof typeof stores;
const names = Object.keys(stores) as Store[];

/** The first product as the search saves it. */
function saved(store: Store) {
  const { href, html, read } = stores[store];
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const row = read(document as unknown as Document, new URL(href))
    .candidates[0];
  assert.ok(row?.quickService);
  const { productId, label, pack, priceInr } = row;
  return { productId, label, pack, priceInr, quantity: 1 };
}

/** Runs the add on a page that shows `html` after `comes` ms, and counts every press on every button. */
async function add(
  store: Store,
  options: {
    html?: string;
    comes?: number;
    before?: string;
    params?: object;
    listing?: ListingMap;
    /** Called at every step of the clock. */
    tick?: (elapsed: number, document: Document) => void;
  } = {},
) {
  const { href, html } = stores[store];
  const { document } = parseHTML(
    `<html><body><main>${options.before ?? ""}</main></body></html>`,
  );
  for (const tag of ["div", "button", "span"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  for (const el of parseHTML(
    `<html><body>${html}</body></html>`,
  ).document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  const pressed: string[] = [];
  let shown = false;
  let elapsed = 0;
  const step = () => {
    if (!shown && elapsed >= (options.comes ?? 0)) {
      shown = true;
      const main = document.querySelector("main") as unknown as HTMLElement;
      main.innerHTML = options.html ?? html;
      for (const button of main.querySelectorAll("button"))
        button.onclick = () => {
          const card = button.closest("li,[data-product-slug]");
          pressed.push(
            card?.getAttribute("data-product-slug") ??
              card?.querySelector("a")?.getAttribute("href") ??
              "",
          );
          button.outerHTML =
            "<div><button>-</button><button>1</button><button>+</button></div>";
        };
    }
    options.tick?.(elapsed, document as unknown as Document);
  };
  step();
  let coded = false;
  const result = await new Promise<Record<string, unknown>>((resolve) => {
    runInNewContext(cartScript, {
      URL,
      URLSearchParams,
      Date: class extends Date {
        static override now() {
          return elapsed;
        }
      },
      setTimeout: (fn: () => void, ms: number) => {
        elapsed += ms;
        step();
        queueMicrotask(fn);
      },
      document,
      location: { href, pathname: new URL(href).pathname },
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
      addEventListener: (_: string, fn: () => void) => queueMicrotask(fn),
      __thrifttoListing: options.listing,
      window: {
        __thrifttoCart: { ...saved(store), ...options.params },
        __thrifttoUntapped: "untapped:",
        ReactNativeWebView: {
          postMessage: (message: string) => {
            coded = message.startsWith("untapped:");
            resolve(JSON.parse(message.replace(/^untapped:/, "")));
          },
        },
      },
    });
  });
  // The code that frees a line never goes out after a press.
  assert.ok(!coded || !pressed.length);
  return { result, pressed, elapsed, coded };
}

const first = {
  bigbasket: `/pd/${GOLD}/amul-milk/`,
  jiomart:
    "nandini-shubham-pasteurised-standardised-milk-500-ml-pouch-mffn44-7529451",
};

for (const store of names)
  test(`${store}: the saved real card is added with one press, on that product alone`, async () => {
    const { result, pressed } = await add(store);
    assert.equal(result.status, "added", JSON.stringify(result));
    assert.deepEqual(pressed, [first[store]]);
  });

test("BigBasket's list answer names the product without its brand, and the id still finds it", async () => {
  const listing = listingRows("bigbasket", {
    tabs: [
      {
        product_info: {
          products: [
            {
              id: GOLD,
              desc: "Gold Homogenised Milk",
              brand: { name: "Amul" },
              w: "1 L",
              pricing: { discount: { prim_price: { sp: "83" }, mrp: "86" } },
              availability: { avail_status: "001" },
            },
          ],
        },
      },
    ],
  });
  assert.equal(listing.size, 1);
  for (const label of [
    "Gold Homogenised Milk",
    "Amul Gold Homogenised Milk 1 L",
  ]) {
    const { result, pressed } = await add("bigbasket", {
      listing,
      params: { label },
    });
    assert.equal(result.status, "added", label);
    assert.deepEqual(pressed, [first.bigbasket], label);
  }
  // Its pack and price still have to agree.
  for (const change of [{ pack: "500 ml" }, { priceInr: "72" }]) {
    const row = listing.get(GOLD);
    assert.ok(row);
    const { pressed } = await add("bigbasket", {
      listing: new Map([[GOLD, { ...row, ...change }]]),
    });
    assert.deepEqual(pressed, [], JSON.stringify(change));
  }
});

test("a neighbour of the same brand is never pressed: another flavour, pack or price", async () => {
  for (const [html, params] of [
    // Another flavour, at the same pack and price.
    [bigbasketCard(TAAZA, "Amul Taaza Toned Milk"), {}],
    // The very same words under another product's link.
    [bigbasketCard(TAAZA, "Amul Gold Homogenised Milk"), {}],
    [gold({ pack: "500 ml" }), {}],
    [gold({ price: "84" }), {}],
    // Two products in one card.
    [gold().replace(`/pd/${GOLD}/`, `/pd/${TAAZA}/`), {}],
    [gold() + gold(), {}],
  ] as const) {
    const { result, pressed } = await add("bigbasket", { html, params });
    assert.deepEqual(pressed, [], html);
    assert.notEqual(result.status, "added");
  }
  const [head, mine, ...rest] = jiomartCards as [string, string, ...string[]];
  for (const html of [
    head + rest.join(""),
    head + mine.replace("500 ml</span>", "1 L</span>") + rest.join(""),
    head + mine.replace("₹32", "₹33") + rest.join(""),
    head + mine + mine + rest.join(""),
  ]) {
    const { result, pressed } = await add("jiomart", { html });
    assert.deepEqual(pressed, [], html);
    assert.notEqual(result.status, "added");
  }
});
