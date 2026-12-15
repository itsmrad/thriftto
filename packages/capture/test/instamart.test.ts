import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseInstamart, readInstamart } from "../dist/parsers/instamart.js";

test("saved Instamart pages: use the PDP pack and offer, not related products", () => {
  const fixture = (name: string) =>
    parseHTML(
      readFileSync(
        new URL(`fixtures/instamart-${name}.html`, import.meta.url),
        "utf8",
      ),
    ).document as unknown as Document;
  const doc = fixture("product");
  const rows = parseInstamart(
    doc,
    new URL(
      doc.querySelector("link[rel=canonical]")?.getAttribute("href") ?? "",
    ),
  );
  assert.deepEqual(
    rows.map((r) => [
      r.productId,
      r.label,
      r.pack,
      r.priceInr,
      r.available,
      r.confidence,
    ]),
    [
      [
        "TYF3262KU8",
        "Amul Gold Pasteurised Full Cream Milk",
        "500 ml",
        "38",
        true,
        "jsonld",
      ],
    ],
  );
  assert.notEqual(rows[0]?.storeId, "web");
  assert.equal(
    rows[0]?.productUrl,
    doc.querySelector("link[rel=canonical]")?.getAttribute("href"),
  );
  assert.deepEqual(
    parseInstamart(fixture("search"), new URL("https://instamart.in/search")),
    [],
  );
});

const url = new URL(
  "https://www.swiggy.com/instamart/item/FAKE000001?ref=discard",
);
function page(html: string) {
  return parseHTML(`<html><body>${html}</body></html>`)
    .document as unknown as Document;
}
const item = {
  skuId: "FAKE000001",
  quantityDescription: "200 ml",
  inStock: false,
  offerPrice: { currencyCode: "INR", units: "21", nanos: 500000000 },
  mrp: 30,
};
function embedded(variation: object) {
  const itemData = {
    displayName: "Fake Moon Juice",
    storeId: "fake-shop",
    variations: [variation],
  };
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ productV2: { itemData } })}</script>`;
}

test("Instamart: JSON-LD wins; discard tracking and keep mapping in UI", () => {
  const product = {
    "@type": "Product",
    name: "Fake Moon Juice 200 ml",
    url: url.href,
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price: 20,
      availability: "https://schema.org/InStock",
    },
  };
  const doc = page(
    `<script type="application/ld+json">${JSON.stringify(product)}</script>${embedded(item)}<p>₹21.50</p>`,
  );
  const result = readInstamart(doc, url);
  assert.equal(result.candidates.length, 1);
  const row = result.candidates[0];
  assert.ok(row);
  assert.equal(row.sku, "instamart:FAKE000001");
  assert.equal(row.priceInr, "20");
  assert.equal(row.confidence, "jsonld");
  assert.equal(row.productUrl, url.origin + url.pathname);
  assert.equal("quickService" in row, false);
  assert.ok(result.flags.some((flag) => flag.code === "needsSkuMapping"));
  assert.deepEqual(parseInstamart(doc, new URL("/restaurants", url)), []);
});

test("Instamart: matching visible INR is required for each embedded variant", () => {
  const row = parseInstamart(
    page(`${embedded(item)}<span>₹21.50</span><s>₹30</s>`),
    url,
  )[0];
  assert.equal(row?.priceInr, "21.5");
  assert.equal(row?.storeId, "fake-shop");
  assert.equal(row?.available, false);
  assert.equal(row?.pack, "200 ml");
  assert.equal(row?.confidence, "embedded");
  for (const variation of [
    item,
    { ...item, offerPrice: "₹17" },
    { ...item, offerPrice: undefined },
  ]) {
    assert.deepEqual(
      parseInstamart(page(`${embedded(variation)}<s>₹30</s>`), url),
      [],
    );
  }
  assert.deepEqual(
    parseInstamart(
      page(`${embedded({ ...item, isAvail: true })}<p>₹21.50</p>`),
      url,
    ),
    [],
  );
});

test("Instamart: DOM fallback needs explicit stock", () => {
  const html = `<h1>Fake Moon Juice 200 ml</h1><s>₹30</s><span class="selling">₹21</span>`;
  assert.deepEqual(parseInstamart(page(html), url), []);
  assert.equal(
    parseInstamart(page(`${html}<p>In stock</p>`), url)[0]?.confidence,
    "dom",
  );
});

test("Instamart: reads only JSON state and its explicit store id", () => {
  const state = {
    storeDetailsV2: { storeId: "fake-branch" },
    productV2: {
      itemData: { displayName: "Fake Moon Juice", variations: [item] },
    },
  };
  const html = `<script>window.__PRELOADED_STATE__ = ${JSON.stringify(state)};</script><p>₹21.5</p>`;
  assert.equal(parseInstamart(page(html), url)[0]?.storeId, "fake-branch");
  assert.deepEqual(
    parseInstamart(page(html.replace(";</script>", ";extra();</script>")), url),
    [],
  );
});
