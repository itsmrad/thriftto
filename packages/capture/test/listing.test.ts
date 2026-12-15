import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseBlinkit, readBlinkit } from "../dist/parsers/blinkit.js";
import { parseZepto } from "../dist/parsers/zepto.js";

// Synthetic rendered search pages. Real store search pages are not saved yet, so listing parsing is unverified.
function page(html: string, href: string) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url: new URL(href) };
}

test("synthetic Blinkit role cards require a product identity and distinct selling price", () => {
  const roleCard = (
    id: string,
    price: string,
    control: string,
  ) => `<div role="button" data-pf="" ${id}>
    <div>Sample Toned Milk</div><div>1 ltr</div>
    <div>${price}</div>${control}</div>`;
  const add = '<div role="button" data-pf=""><div>ADD</div></div>';
  const { document, url } = page(
    [
      roleCard(
        'data-product-id="123"',
        '<span>₹61</span><span class="tw-line-through">₹71</span>',
        add,
      ),
      roleCard('data-productid="124"', "<span>MRP ₹71</span>", add),
      roleCard('data-product-id="125"', "₹62", "<button disabled>ADD</button>"),
      roleCard('data-product-id="126"', "₹56", "<span>Out of stock</span>"),
      roleCard("", "₹48", add),
    ].join(""),
    "https://www.blinkit.com/s/?q=milk",
  );
  const report = readBlinkit(document, url);
  assert.equal(report.cardsSeen, 5);
  assert.deepEqual(
    report.candidates.map((x) => [
      x.productId,
      x.label,
      x.pack,
      x.priceInr,
      x.mrpInr,
      x.available,
      x.imageUrl,
    ]),
    [
      ["123", "Sample Toned Milk", "1 l", "61", "71", true, undefined],
      ["126", "Sample Toned Milk", "1 l", "56", undefined, false, undefined],
    ],
  );
  assert.deepEqual(
    report.flags.map((x) => x.code),
    [
      "priceAmbiguous",
      "availabilityUnknown",
      "missingProductId",
      "needsSkuMapping",
    ],
  );
});

test("linkless Blinkit cards match only one embedded product with the same name, price and unit", () => {
  const item = {
    product_id: 222,
    product_name: "Sample Toned Milk",
    unit: "1 ltr",
    price: 61,
    mrp: 80,
  };
  for (const [other, expected] of [
    [{ ...item, product_id: 333, price: 66 }, ["222"]],
    [{ ...item, product_id: 333 }, []],
  ] as const) {
    const state = JSON.stringify([{ cart_item: item }, { cart_item: other }]);
    const { document, url } = page(
      `<script>window.grofers.PRELOADED_STATE = ${state};</script>
    <div role="button" data-pf=""><div>Sample Toned Milk</div><div>1 ltr</div><div>₹61</div><div role="button" data-pf="">ADD</div></div>`,
      "https://blinkit.com/s/?q=milk",
    );
    assert.deepEqual(
      parseBlinkit(document, url).map((x) => x.productId),
      expected,
    );
  }
});

test("Blinkit prefers delivered product ids, otherwise keys a search by normalized label and pack", () => {
  const read = (
    attrs = "",
    extra = "",
    label = "Sample Milk",
    pack = "500 ml",
  ) => {
    const { document, url } = page(
      `<div role="button" data-pf="" ${attrs}>${extra}<div>${label}</div><div>${pack}</div><span>₹38</span><button>ADD</button></div>`,
      "https://blinkit.com/s/?q=milk",
    );
    return parseBlinkit(document, url)[0];
  };
  assert.equal(read('data-pid="121"')?.productId, "121");
  assert.equal(read('id="product-card-122"')?.productId, "122");
  assert.equal(read('data-test-id="product_123"')?.productId, "123");
  assert.equal(
    read('data-pid="121"', '<a href="/prn/real/prid/124">Sample Milk</a>')
      ?.productId,
    "124",
  );
  assert.equal(
    read(
      "",
      '<img src="https://cdn.grofers.com/app/images/products/sliding_image/125a.jpg">',
    )?.productId,
    "125",
  );
  const fallback = read();
  assert.equal(fallback?.searchOnly, true);
  assert.equal(fallback?.productUrl, "https://blinkit.com/s/?q=Sample%20Milk");
  assert.match(fallback?.productId ?? "", /^search-[a-f0-9]{8}$/);
  assert.equal(read("", "", "sample   milk")?.productId, fallback?.productId);
  assert.notEqual(
    read("", "", "Sample Milk", "1 ltr")?.productId,
    fallback?.productId,
  );
});

const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad0c";
const pvid2 = "3b231315-2b07-4de0-af4a-3a4f9c48ad0d";

test("a rendered listing yields one row per product card with image and MRP", () => {
  const { document, url } = page(
    `<main>
      <div class="card"><a href="/pn/amul-taaza/pvid/${pvid}">
        <img src="https://cdn.zepto.example/a.jpg?w=200" alt="Amul Taaza Toned Milk">
        <span>500 ml</span><span>₹27</span><s>₹29</s></a>
        <button>ADD</button></div>
      <div class="card"><a href="/pn/nandini/pvid/${pvid2}">
        <img src="/b.jpg" alt="Nandini Toned Milk">
        <span>1 l</span><span>₹48</span><span>Out of stock</span></a></div>
      <a href="/pn/amul-taaza/pvid/${pvid}">Amul again</a>
    </main>`,
    "https://www.zepto.com/search?query=milk",
  );
  const rows = parseZepto(document, url);
  assert.deepEqual(
    rows.map(
      ({
        productId,
        label,
        pack,
        priceInr,
        mrpInr,
        available,
        imageUrl,
        confidence,
      }) => ({
        productId,
        label,
        pack,
        priceInr,
        mrpInr,
        available,
        imageUrl,
        confidence,
      }),
    ),
    [
      {
        productId: pvid,
        label: "Amul Taaza Toned Milk",
        pack: "500 ml",
        priceInr: "27",
        mrpInr: "29",
        available: true,
        imageUrl: "https://cdn.zepto.example/a.jpg?w=200",
        confidence: "dom",
      },
      {
        productId: pvid2,
        label: "Nandini Toned Milk",
        pack: "1 l",
        priceInr: "48",
        mrpInr: undefined,
        available: false,
        imageUrl: "https://www.zepto.com/b.jpg",
        confidence: "dom",
      },
    ],
  );
  assert.equal(
    rows[0]?.productUrl,
    `https://www.zepto.com/pn/amul-taaza/pvid/${pvid}`,
  );
});

test("listing cards without a clear price, stock or pack are skipped", () => {
  const { document, url } = page(
    `<div><a href="/prn/a/prid/101"><img alt="Milk A 500 ml">₹27 ₹25</a><button>ADD</button></div>
     <div><a href="/prn/b/prid/102"><img alt="Milk B 500 ml">₹30</a></div>
     <div><a href="/prn/c/prid/103"><img alt="Milk C">₹30</a><button>ADD</button></div>
     <div><a href="/prn/d/prid/104"><img alt="Milk D 1 l"><span>₹60</span></a><button>ADD</button></div>`,
    "https://blinkit.com/s/?q=milk",
  );
  assert.deepEqual(
    parseBlinkit(document, url).map((row) => row.productId),
    ["104"],
  );
});

test("product pages never fall back to listing links", () => {
  const { document, url } = page(
    `<h1>Milk A</h1><div><a href="/prn/b/prid/102"><img alt="Milk B 1 l">₹60</a><button>ADD</button></div>`,
    "https://blinkit.com/prn/a/prid/101",
  );
  assert.deepEqual(parseBlinkit(document, url), []);
});
