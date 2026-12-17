import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";

test("saved Minutes pages: selected pack and rendered search cards only; skip XtraSaver and MRP", () => {
  const fixture = (name: string) =>
    parseHTML(
      readFileSync(
        new URL(`fixtures/flipkart-minutes-${name}.html`, import.meta.url),
        "utf8",
      ),
    ).document as unknown as Document;
  const doc = fixture("product");
  const pdp = parseFlipkartMinutes(
    doc,
    new URL(
      doc.querySelector("link[rel=canonical]")?.getAttribute("href") ?? "",
    ),
  );
  const listing = fixture("search");
  const advertised = [...listing.querySelectorAll("a[href*='/p/itm']")].filter(
    (link) => {
      let card = link;
      while (
        card.parentElement?.querySelectorAll("a[href*='/p/itm']").length === 1
      )
        card = card.parentElement;
      return [...card.querySelectorAll("div")].some(
        (node) => node.textContent?.trim() === "AD",
      );
    },
  );
  assert.equal(advertised.length, 4);
  const search = parseFlipkartMinutes(
    listing,
    new URL("https://www.flipkart.com/search"),
  );
  for (const link of advertised) {
    const id = new URL(
      link.getAttribute("href") ?? "",
      "https://www.flipkart.com",
    ).searchParams.get("pid");
    assert.ok(id);
    assert.ok(!search.some((item) => item.productId === id));
  }
  assert.equal(pdp.length, 1);
  assert.equal(pdp[0]?.confidence, "jsonld");
  assert.equal(pdp[0]?.productId, "MLKEUGQGVYFKTHWZ");
  assert.equal(pdp[0]?.label, "Amul Taaza Toned Milk");
  assert.equal(pdp[0]?.pack, "200 ml");
  assert.equal(pdp[0]?.priceInr, "18");
  assert.ok([...pdp, ...search].every((r) => r.available && r.quickService));
  assert.deepEqual(
    search.map((r) => [r.label, r.pack, r.priceInr]),
    [
      ["Amul Taaza Toned Milk", "200 ml", "18"],
      ["Amul Lactose Free Milk", "250 ml", "26"],
      ["Amul Cow Milk", "1 l", "82"],
      ["Amul Gold Milk", "1 l", "86"],
    ],
  );
});

import {
  parseFlipkartMinutes,
  readFlipkartMinutes,
} from "../dist/parsers/flipkart-minutes.js";

const url = new URL(
  "https://www.flipkart.com/fake/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=FAKE000001",
);
function page(html: string) {
  return parseHTML(`<html><body>${html}</body></html>`)
    .document as unknown as Document;
}
const product = {
  "@type": "Product",
  name: "Fake Rocket Beans 200 g",
  url: `${url.href}&ref=discard`,
  offers: {
    "@type": "Offer",
    priceCurrency: "INR",
    price: "20",
    availability: "https://schema.org/InStock",
  },
};
const ld = `<script type="application/ld+json">${JSON.stringify(product)}</script>`;
const card = {
  pid: "FAKE000001",
  title: "Fake Rocket Beans 200 g",
  url: url.href,
  marketplace: "HYPERLOCAL",
  availability: { displayState: "OUT_OF_STOCK" },
  pricing: {
    prices: [
      { strikeOff: true, value: 30 },
      { strikeOff: false, value: 18 },
    ],
  },
};
function embedded(products: object[]) {
  return `<script>window.__INITIAL_STATE__ = ${JSON.stringify({ pageDataV4: { products } })};</script>`;
}

test("Minutes: URL and unrelated branding alone are not service evidence", () => {
  for (const extra of [
    "",
    "<p>Arrives in 15 minutes</p>",
    "<header hidden>Flipkart Minutes</header>",
    "<script>Flipkart Minutes</script>",
  ]) {
    const row = parseFlipkartMinutes(page(ld + extra), url)[0];
    assert.equal(row?.quickService, false);
    assert.equal(row?.productUrl, url.href);
  }
  const result = readFlipkartMinutes(
    page(
      ld +
        "<header>Flipkart Minutes</header>" +
        embedded([card]) +
        "<p>₹18</p>",
    ),
    url,
  );
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]?.confidence, "jsonld");
  assert.equal(result.candidates[0]?.priceInr, "20");
  assert.equal(result.candidates[0]?.quickService, true);
});

test("Minutes: marketplace, selling price and stock are specific to each card", () => {
  const other = {
    ...card,
    pid: "FAKE000002",
    url: url.href.replace("FAKE000001", "FAKE000002"),
    marketplace: "GROCERY",
  };
  const rows = parseFlipkartMinutes(
    page(`${embedded([card, other])}<p>₹18</p><s>₹30</s>`),
    new URL("/search", url),
  );
  assert.deepEqual(
    rows.map((r) => [r.sku, r.priceInr, r.available, r.quickService]),
    [
      ["flipkart-minutes:FAKE000001", "18", false, true],
      ["flipkart-minutes:FAKE000002", "18", false, false],
    ],
  );
  for (const change of [
    {},
    { pricing: { prices: [{ strikeOff: true, value: 30 }] } },
    { sellingPrice: "₹19" },
  ]) {
    assert.deepEqual(
      parseFlipkartMinutes(
        page(`${embedded([{ ...card, ...change }])}<s>₹30</s>`),
        url,
      ),
      [],
    );
  }
  assert.deepEqual(
    parseFlipkartMinutes(
      page(`${embedded([{ ...card, availability: undefined }])}<p>₹18</p>`),
      url,
    ),
    [],
  );
});

test("Minutes: visible branding enables DOM offers on ordinary product routes", () => {
  const html = `<h1>Fake Rocket Beans 200 g</h1><s>₹30</s><span class="selling">₹18</span><p>In stock</p>`;
  const plain = new URL(url.href.replace("marketplace=HYPERLOCAL&", ""));
  assert.equal(parseFlipkartMinutes(page(html), plain)[0]?.quickService, false);
  const row = parseFlipkartMinutes(
    page(`<header>Flipkart Minutes</header>${html}`),
    plain,
  )[0];
  assert.equal(row?.confidence, "dom");
  assert.equal(row?.quickService, true);
  assert.equal(row?.productUrl, url.href);
});
