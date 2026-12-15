import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseBigbasket, readBigbasket } from "../dist/parsers/bigbasket.js";

test("BigBasket Chrome search save has placeholders, not offers", () => {
  const { document } = parseHTML(
    readFileSync(
      new URL("./fixtures/bigbasket-listing.html", import.meta.url),
      "utf8",
    ),
  );
  const url = new URL("https://www.bigbasket.com/ps//");
  assert.deepEqual(parseBigbasket(document, url), []);
  assert.equal(readBigbasket(document, url).flags[0]?.code, "notProduct");
});

const id = "400123";
const productUrl = new URL(
  `https://www.bigbasket.com/pd/${id}/sample-toned-milk`,
);
const queried = new URL(`${productUrl.href}?nc=bbnow`);

function page(html: string, url: URL = productUrl) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url };
}

const jsonLd = (body: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(body)}</script>`;

const offer = {
  "@type": "Product",
  name: "Sample Milk",
  color: "Toned",
  size: "500 ml",
  url: productUrl.href,
  offers: {
    "@type": "Offer",
    priceCurrency: "INR",
    price: "42.50",
    availability: "https://schema.org/InStock",
    priceSpecification: {
      priceType: "https://schema.org/MSRP",
      price: "50",
      priceCurrency: "INR",
    },
  },
};

test("BigBasket JSON-LD does not treat a bbnow query as quick delivery", () => {
  const { document, url } = page(jsonLd(offer), queried);
  const report = readBigbasket(document, url);
  const row = report.candidates[0];
  assert.ok(row);
  assert.equal(row.provider, "bigbasket");
  assert.equal(row.productId, id);
  assert.equal(row.sku, `bigbasket:${id}`);
  assert.equal(row.priceInr, "42.5");
  assert.equal(row.pack, "500 ml");
  assert.equal(row.variant, "Toned");
  assert.equal(row.storeId, "web");
  assert.equal(row.quickService, false);
  assert.equal(row.confidence, "jsonld");
  assert.equal("pin" in row, false);
  assert.equal("needsSkuMapping" in row, false);
  assert.ok(report.flags.some((flag) => flag.code === "needsSkuMapping"));
  assert.deepEqual(parseBigbasket(document, url), report.candidates);
});

test("bbnow text and an embedded flag mark quick delivery; a header link does not", () => {
  const badge = page(`${jsonLd(offer)}<span>bbnow</span>`);
  assert.equal(
    readBigbasket(badge.document, badge.url).candidates[0]?.quickService,
    true,
  );
  const header = page(`${jsonLd(offer)}<header><a>Quick delivery</a></header>`);
  assert.equal(
    readBigbasket(header.document, header.url).candidates[0]?.quickService,
    false,
  );
  const flagged = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      is_bbnow: true,
      product: {
        id: 400123,
        desc: "Sample Milk",
        w: "500 ml",
        sp: 42.5,
        mrp: 50,
        available: true,
        store_id: "sample-store",
        phone: "9000000000",
      },
    },
  )}</script><p>₹42.5</p><s>₹50</s>`;
  const row = readBigbasket(page(flagged).document, productUrl).candidates[0];
  assert.equal(row?.quickService, true);
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "embedded");
  assert.equal(row?.storeId, "sample-store");
  assert.equal(row?.pack, "500 ml");
  assert.doesNotMatch(JSON.stringify(row), /9000000000/);
});

test("a selling price above MRP, hidden paise, and unclear stock are skipped", () => {
  const above = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      id: 400123,
      name: "Sample Milk",
      w: "500 ml",
      sp: 60,
      mrp: 50,
      available: true,
    },
  )}</script><p>₹60</p><p>₹50</p>`;
  const high = readBigbasket(page(above).document, productUrl);
  assert.equal(high.candidates.length, 0);
  assert.ok(high.flags.some((flag) => flag.code === "priceAmbiguous"));

  const hidden = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      id: 400123,
      name: "Sample Milk",
      w: "500 ml",
      sp: 4250,
      mrp: 5000,
      inventory: 3,
    },
  )}</script><p>In stock</p>`;
  const skipped = readBigbasket(page(hidden).document, productUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "priceUnitUnknown"));

  const quiet = structuredClone(offer);
  delete (quiet.offers as { availability?: string }).availability;
  const unknown = readBigbasket(page(jsonLd(quiet)).document, productUrl);
  assert.equal(unknown.candidates.length, 0);
  assert.ok(unknown.flags.some((flag) => flag.code === "availabilityUnknown"));
});

test("visible DOM uses the labeled selling price when the page says quick delivery", () => {
  const html = `<h1>Sample Milk 500 ml</h1><span class="mrp"><s>₹50</s></span><span class="selling">₹42.5</span><p>In stock</p><p>Quick delivery</p>`;
  const row = readBigbasket(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "dom");
  assert.equal(row?.quickService, true);
  assert.equal(row?.available, true);
  const other = new URL("https://www.amazon.in/dp/TESTASIN01");
  assert.equal(
    readBigbasket(page(html, other).document, other).flags[0]?.code,
    "hostMismatch",
  );
  const source = readFileSync(
    new URL("../src/parsers/bigbasket.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|\bfetch\s*\(|chrome\./,
  );
});
