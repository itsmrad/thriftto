import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { captureScript, listingScript } from "../capture.bundle.ts";
import { acceptCapture } from "../capture.ts";
import { type ListingStore, listingRows } from "../listing.ts";

const zeptoId = "b01c94d5-7fa9-4119-b157-5e401def1280";
const blinkit = {
  response: {
    snippets: [
      {
        data: {
          product_id: "123",
          name: { text: "Sample Milk" },
          brand_name: { text: "Sample" },
          atc_action: { add_to_cart: { cart_item: { unit: "500 ml" } } },
          inventory: 3,
          normal_price: { text: "₹32" },
          mrp: { text: "₹35" },
          eta_tag: { title: { text: "12 mins" } },
          image: { url: "https://cdn.grofers.com/a.png?q=private" },
        },
      },
    ],
  },
};
const fixtures = {
  blinkit,
  zepto: {
    layout: [
      {
        data: {
          resolver: {
            data: {
              items: [
                {
                  productResponse: {
                    product: { brand: "Sample", name: "Sample Milk" },
                    productVariant: {
                      id: zeptoId,
                      formattedPacksize: "500ml",
                      images: [{ path: "cms/product_variant/milk.png" }],
                    },
                    discountedSellingPrice: 3200,
                    mrp: 3500,
                    outOfStock: false,
                  },
                },
              ],
            },
          },
        },
      },
    ],
  },
  bigbasket: {
    tabs: [
      {
        product_info: {
          products: [
            {
              id: "123",
              desc: "Sample Milk",
              brand: { name: "Sample" },
              w: "500 ml",
              pricing: { discount: { prim_price: { sp: "32.00" }, mrp: "35" } },
              availability: { avail_status: "001" },
              images: [{ m: "https://www.bbassets.com/milk.jpg" }],
            },
          ],
        },
      },
    ],
  },
  jiomart: {
    items: [
      {
        uid: 123,
        name: "Sample Milk 500 ml",
        brand: { name: "Sample" },
        price: {
          effective: { min: 32, max: 32 },
          marked: { min: 35, max: 35 },
        },
        in_stock_variant: true,
        medias: [
          {
            url: "https://cdn1.jiomartjcp.com/v2/catalog-cloud/jiomar/original/images/othe/milk.jpg",
          },
        ],
      },
    ],
  },
};

for (const store of Object.keys(fixtures) as ListingStore[]) {
  test(`${store}: only normalized listing fields survive page data`, () => {
    const rows = listingRows(store, fixtures[store]);
    const item = rows.get(store === "zepto" ? zeptoId : "123");
    assert.ok(item);
    assert.equal(item.brand, "Sample");
    assert.match(item.label, /Milk/);
    assert.equal(item.priceInr, "32");
    assert.equal(item.mrpInr, "35");
    assert.equal(item.pack, "500 ml");
    assert.equal(item.available, true);
    assert.ok(item.imageUrl?.startsWith("https://"));
    assert.doesNotMatch(JSON.stringify(item), /private|inventory/);
    assert.equal(
      listingRows(store, { items: [null, {}], layout: [null] }).size,
      0,
    );
  });
}

test("JioMart's variant flag cannot mark a rendered Add card out of stock", () => {
  const rows = listingRows("jiomart", {
    items: [{ ...fixtures.jiomart.items[0], in_stock_variant: false }],
  });
  assert.ok(rows.has("123"));
  assert.equal(rows.get("123")?.available, undefined);
});

function page(price = 32, embedded = false) {
  const { document, Event } = parseHTML(`<html><body>
    ${embedded ? `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: blinkit } })}</script>` : ""}
    <article><a href="/prn/sample/prid/123" aria-label="Sample Milk"><span>500 ml</span><span>₹${price}</span></a><button>Add</button></article></body></html>`);
  const location = new URL("https://blinkit.com/s/?q=milk");
  const endpoint = "https://blinkit.com/v1/layout/search";
  const clone = test.mock.fn(() => ({
    text: async () => JSON.stringify(blinkit),
  }));
  const response = { ok: true, url: endpoint, clone };
  const promise = Promise.resolve(response);
  const original = test.mock.fn(() => promise);
  class XHR extends EventTarget {
    responseType = "json";
    response = blinkit;
    status = 200;
    responseURL = endpoint;
    open(_method: string, _url: string) {}
  }
  let posted = "";
  const context = {
    store: "blinkit",
    document,
    location,
    URL,
    Request,
    XMLHttpRequest: XHR,
    fetch: original as unknown as typeof fetch,
    ReactNativeWebView: {
      postMessage: (message: string) => {
        posted = message;
      },
    },
  };
  const window = Object.assign(context, { window: context });
  runInNewContext(listingScript, window);
  document.dispatchEvent(new Event("DOMContentLoaded"));
  function capture() {
    runInNewContext(captureScript, window);
    const result = acceptCapture(posted, "blinkit", new Date());
    assert.ok(!("error" in result));
    return result.items;
  }
  return { window, clone, original, promise, capture, endpoint, XHR };
}

test("early fetch observer leaves the original promise intact and ignores unrelated calls", async () => {
  const { window, clone, original, promise, capture, endpoint } = page();
  assert.equal(original.mock.callCount(), 0);
  await window.fetch(endpoint);
  await window.fetch(`${endpoint}-other`, { method: "POST" });
  await window.fetch("https://example.org/v1/layout/search", {
    method: "POST",
  });
  assert.equal(clone.mock.callCount(), 0);
  const request = window.fetch(new Request(endpoint, { method: "POST" }));
  assert.equal(request, promise);
  await request;
  await Promise.resolve();
  assert.equal(original.mock.callCount(), 4);
  assert.equal(clone.mock.callCount(), 1);
  const row = capture()[0];
  assert.equal(row?.imageUrl, "https://cdn.grofers.com/a.png");
  assert.equal(row?.etaMinutes, 12);
  assert.equal(row?.brand, "Sample");
});

test("XHR and embedded state enrich only matching rendered prices", () => {
  for (const price of [32, 33]) {
    const { XHR, endpoint, capture } = page(price);
    const xhr = new XHR();
    xhr.open("POST", endpoint);
    xhr.dispatchEvent(new Event("load"));
    const items = capture();
    assert.equal(items.length, price === 32 ? 1 : 0);
    if (price === 32) assert.equal(items[0]?.brand, "Sample");
    assert.deepEqual(
      page(price, true)
        .capture()
        .map((x) => x.brand),
      price === 32 ? ["Sample"] : [],
    );
  }
  assert.equal(page().capture()[0]?.priceInr, "32");
});

test("a complete listing can supply a missing card but never bypass a page gate", () => {
  const empty = page(32, true);
  empty.window.document.body.innerHTML = "";
  assert.equal(empty.capture()[0]?.productId, "123");
  const login = page(32, true);
  login.window.document.body.innerHTML = '<input type="password">';
  assert.deepEqual(login.capture(), []);
});

test("Zepto observes only its GET search gateway and supplies variant offers without DOM cards", async () => {
  const { document } = parseHTML("<html><body></body></html>");
  const location = new URL("https://www.zepto.com/search?query=milk");
  const url =
    "https://bff-gateway.zepto.com/search-federator-service/api/v1/search";
  const clone = test.mock.fn(() => ({
    text: async () => JSON.stringify(fixtures.zepto),
  }));
  const fetch = async (_url: string, _init?: { method: string }) => ({
    ok: true,
    url,
    clone,
  });
  let posted = "";
  class XHR {
    open() {}
  }
  const context = {
    store: "zepto",
    document,
    location,
    URL,
    Request,
    XMLHttpRequest: XHR,
    fetch,
    ReactNativeWebView: {
      postMessage: (value: string) => {
        posted = value;
      },
    },
  };
  const window = Object.assign(context, { window: context });
  runInNewContext(listingScript, window);
  await window.fetch(url, { method: "POST" });
  await window.fetch(`${url}/tracking`);
  await window.fetch(url.replace(".com/", ".com.example/"));
  await window.fetch(url.replace("bff-gateway.", "www."));
  assert.equal(clone.mock.callCount(), 0);
  await window.fetch(`${url}?query=milk`);
  await Promise.resolve();
  assert.equal(clone.mock.callCount(), 1);
  runInNewContext(captureScript, window);
  const result = acceptCapture(posted, "zepto", new Date());
  assert.ok(!("error" in result));
  assert.equal(result.items[0]?.productId, zeptoId);
  assert.equal(result.items[0]?.priceInr, "32");
  assert.equal(result.items[0]?.brand, "Sample");
});
