import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseBlinkit, readBlinkit } from "../dist/parsers/blinkit.js";
import {
  blinkitSearchCards,
  packText,
  searchIdentity,
} from "../dist/parsers/common.js";
import {
  instamartSearchCards,
  parseInstamart,
  readInstamart,
} from "../dist/parsers/instamart.js";
import { parseZepto } from "../dist/parsers/zepto.js";

// Synthetic rendered search pages. Real store search pages are not saved yet, so listing parsing is unverified.
function page(html: string, href: string) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url: new URL(href) };
}

function milkCard(price: string, pack = "500 ml", label = "Sample Milk") {
  return `<div role="button" data-pf="" aria-label="${label}">
    <div>${label}</div><div>${pack}</div><div>${price}</div><button>ADD</button></div>`;
}

test("compound packs preserve count and unit and reject ambiguous sizes", () => {
  for (const pack of [
    "2 x 500 ml",
    "500 ml x 2",
    "Pack of 2 (500 ml each)",
    "2×500ml",
    "500mlx2",
  ])
    assert.equal(packText(pack), "2 x 500 ml");
  for (const pack of ["2 x 500 ml x 3", "500 ml + 200 ml", "0 x 500 ml"])
    assert.equal(packText(pack), undefined);
});

test("Blinkit singles and multipacks have distinct listing and cart identities", () => {
  const { document, url } = page(
    milkCard("₹38") + milkCard("₹70", "2 x 500 ml"),
    "https://blinkit.com/s/?q=milk",
  );
  const rows = parseBlinkit(document, url);
  assert.deepEqual(
    rows.map((row) => row.pack),
    ["500 ml", "2 x 500 ml"],
  );
  assert.notEqual(rows[0]?.productId, rows[1]?.productId);
  for (const row of rows)
    assert.equal(
      blinkitSearchCards(document, url, row.productId)[0]?.priceInr,
      row.priceInr,
    );
});

test("a size in the title cannot mask a compound card pack", () => {
  const { document, url } = page(
    milkCard("₹70", "500 ml x 2", "Sample Milk 500 ml"),
    "https://blinkit.com/s/?q=milk",
  );
  assert.equal(parseBlinkit(document, url)[0]?.pack, "2 x 500 ml");
});

test("a pack description does not replace the product name on a role card", () => {
  const { document, url } = page(
    `<div role="button" data-pf=""><div>Sample Milk</div>
      <div>Pack of 2 (500 ml each)</div><span>₹70</span><button>ADD</button></div>`,
    "https://blinkit.com/s/?q=milk",
  );
  const row = parseBlinkit(document, url)[0];
  assert.equal(row?.label, "Sample Milk");
  assert.equal(row.pack, "2 x 500 ml");
});

test("pack counts after a size are retained and nested multipliers rejected", () => {
  assert.equal(packText("500 ml (Pack of 2)"), "2 x 500 ml");
  assert.equal(packText("2 x 3 x 500 ml"), undefined);
  assert.equal(packText("500 ml x 3 x 2"), undefined);
});

for (const [reason, price] of [
  ["MRP-only", "<span>MRP:</span> ₹71"],
  ["sponsored", "<span>Sponsored</span> ₹38"],
] as const) {
  test(`Blinkit excludes ${reason} listings and cart targets`, () => {
    const { document, url } = page(
      milkCard(price),
      "https://blinkit.com/s/?q=milk",
    );
    const id = searchIdentity("blinkit", "Sample Milk", "500 ml");
    assert.ok(id);
    assert.deepEqual(
      [
        parseBlinkit(document, url).length,
        blinkitSearchCards(document, url, id.productId)[0]?.priceInr,
      ],
      [0, undefined],
    );
  });
}

for (const [reason, prices, badge] of [
  ["struck-only", "<s>₹75</s>", ""],
  ["nested deletion", "<span><del>75</del></span>", ""],
  [
    "styled strike",
    '<span style="text-decoration: line-through">75</span>',
    "",
  ],
  ["MRP class", '<span class="mrp">75</span>', ""],
  ["list price", '<span aria-label="List price">₹75</span>', ""],
  ["MRP prefix", "M.R.P.: <span>₹75</span>", ""],
  [
    "sponsored",
    "<span>₹45</span>",
    '<span aria-label="Sponsored">Sponsored</span>',
  ],
  ["accessible ad", "<span>₹45</span>", '<span aria-label="Ad"></span>'],
  ["text ad", "<span>₹45</span>", "<span>Advertisement</span>"],
] as const) {
  test(`Instamart excludes ${reason} listings and cart targets`, () => {
    const { document, url } = page(
      `<div><div data-testid="item-collection-card-full"><img alt="Sample Milk">
        <button data-testid="buttonpair-add" aria-label="Add item to cart"></button>${badge}</div>
        <div><div>500 ml</div><div>${prices}</div></div></div>`,
      "https://www.swiggy.com/instamart/search?query=milk",
    );
    const id = searchIdentity("instamart", "Sample Milk", "500 ml");
    assert.ok(id);
    assert.deepEqual(
      [
        parseInstamart(document, url).length,
        instamartSearchCards(document, id.productId)[0]?.priceInr,
      ],
      [0, undefined],
    );
  });
}

test("Instamart keeps a selling price beside a struck MRP for listing and cart", () => {
  const { document, url } = page(
    `<div><div data-testid="item-collection-card-full"><img alt="Sample Milk">
      <button data-testid="buttonpair-add" aria-label="Add item to cart"></button></div>
      <div><div>500 ml</div><div><span>₹45</span><s>₹75</s></div></div></div>`,
    "https://www.swiggy.com/instamart/search?query=milk",
  );
  const row = parseInstamart(document, url)[0];
  assert.equal(row?.priceInr, "45");
  assert.equal(row.mrpInr, "75");
  assert.equal(
    instamartSearchCards(document, row.productId)[0]?.priceInr,
    "45",
  );
});

test("MRP punctuation does not hide a separate selling price", () => {
  const { document, url } = page(
    milkCard("<span>M.R.P.:</span><span>₹71</span> ₹38"),
    "https://blinkit.com/s/?q=milk",
  );
  const row = parseBlinkit(document, url)[0];
  assert.equal(row?.priceInr, "38");
  assert.equal(row.mrpInr, "71");
});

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

test("Zepto split price nodes exclude the separate savings badge", () => {
  const { document, url } = page(
    `<a data-testid="product-card" href="/pn/sample/pvid/${pvid}">
      <img alt="Sample milk"><button>ADD</button>
      <div><span>₹<!-- -->38</span><span style="text-decoration:line-through">₹<!-- -->42</span></div>
      <div><span>₹4</span></div><span>500 ml</span></a>`,
    "https://www.zepto.com/search?query=milk",
  );
  const [milk] = parseZepto(document, url);
  assert.equal(milk?.priceInr, "38");
  assert.equal(milk?.mrpInr, "42");
});

test("a rendered listing yields one row per product card with image and MRP", () => {
  const { document, url } = page(
    `<main>
      <div class="card"><a href="/pn/amul-taaza/pvid/${pvid}">
        <img src="https://cdn.zeptonow.com/a.jpg?w=200" alt="Amul Taaza Toned Milk">
        <span>500 ml</span><span>₹27</span><s>₹29</s></a>
        <button>ADD</button></div>
      <div class="card"><a href="/pn/nandini/pvid/${pvid2}">
        <img src="//cdn.zeptonow.com/b.jpg" alt="Nandini Toned Milk">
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
        imageUrl: "https://cdn.zeptonow.com/a.jpg",
        confidence: "dom",
      },
      {
        productId: pvid2,
        label: "Nandini Toned Milk",
        pack: "1 l",
        priceInr: "48",
        mrpInr: undefined,
        available: false,
        imageUrl: "https://cdn.zeptonow.com/b.jpg",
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

test("an Instamart product that is already in the store's cart keeps its price in the results", () => {
  const card = (name: string, price: number, control: string) =>
    `<div><div data-testid="item-collection-card-full"><div>${control}</div><img alt="${name}"></div>
      <div><div><div>500 ml</div></div><div><div>${price}</div></div></div></div>`;
  const { document, url } = page(
    card(
      "Sample Milk",
      27,
      '<button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button>',
    ) +
      card(
        "Other Milk",
        31,
        '<button data-testid="buttonpair-add" aria-label="Add item to cart"></button>',
      ),
    "https://www.swiggy.com/instamart/search?query=milk",
  );
  assert.deepEqual(
    parseInstamart(document, url).map((row) => [
      row.label,
      row.priceInr,
      row.available,
    ]),
    [
      ["Sample Milk", "27", true],
      ["Other Milk", "31", true],
    ],
  );
});

for (const [pack, size] of [
  ["1 dozen", undefined],
  ["1 bunch", undefined],
  ["1 pack (200 g)", undefined],
  ["1 piece (550 g - 650 g)", undefined],
  ["500-600 g", "600 g"],
] as const)
  test(`an Instamart card sold as "${pack}" is seen, and never shown under a size it doesn't have`, () => {
    const { document, url } = page(
      `<div><div data-testid="item-collection-card-full"><img alt="Sample Fruit">
        <button data-testid="buttonpair-add" aria-label="Add item to cart"></button></div>
        <div><div><div>${pack}</div></div><div><div>49</div></div></div></div>`,
      "https://www.swiggy.com/instamart/search?query=fruit",
    );
    const report = readInstamart(document, url);
    assert.equal(report.cardsSeen, 1, "the page counts as still empty");
    if (size) assert.notEqual(report.candidates[0]?.pack, size);
  });

test("an Instamart card nothing can be told about is never priced, and the page is not read as a whole", () => {
  const card = (name: string, size: string, control: string) =>
    `<div><div data-testid="item-collection-card-full">${control}<img alt="${name}"></div>
      <div><div><div>${size}</div></div><div><div>49</div></div></div></div>`;
  const add =
    '<button data-testid="buttonpair-add" aria-label="Add item to cart"></button>';
  const { document, url } = page(
    card("Sample Milk", "500 ml", add) +
      card("Sample Curd", "500 ml", '<button aria-label="Save"></button>') +
      card(
        "Sample Ghee",
        "500 ml",
        "<button>+</button><button hidden>−</button>",
      ) +
      card("Sample Eggs", "1 dozen", add),
    "https://www.swiggy.com/instamart/search?query=milk",
  );
  const report = readInstamart(document, url);
  assert.equal(report.cardsSeen, 4);
  assert.deepEqual(
    report.candidates.map((row) => row.label),
    ["Sample Milk"],
  );
  assert.ok(report.flags.some((flag) => flag.code === "packUnknown"));
  assert.ok(report.flags.some((flag) => flag.code === "availabilityUnknown"));
});
