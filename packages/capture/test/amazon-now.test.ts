import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseAmazonNow, readAmazonNow } from "../dist/parsers/amazon-now.js";

test("Amazon Now Chrome search saves show branding but no priced items", () => {
  for (const name of ["amazon-now-listing", "amazon-now-milk-listing"]) {
    const { document } = parseHTML(
      readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8"),
    );
    const url = new URL("https://www.amazon.in/");
    assert.deepEqual(parseAmazonNow(document, url), []);
    assert.equal(readAmazonNow(document, url).flags[0]?.code, "notProduct");
    const product = document.createElement("script");
    product.type = "application/ld+json";
    product.textContent = JSON.stringify(offer);
    document.body.append(product);
    assert.equal(parseAmazonNow(document, url)[0]?.quickService, true);
  }
});

const asin = "TESTASIN01";
const productUrl = new URL(`https://www.amazon.in/dp/${asin}`);
const slugged = new URL(`https://www.amazon.in/amazon-now/dp/${asin}`);

function page(html: string, url: URL = productUrl) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url };
}

const jsonLd = (body: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(body)}</script>`;

const offer = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Sample Milk",
  color: "Toned",
  size: "500 ml",
  url: productUrl.href,
  offers: {
    "@type": "Offer",
    priceCurrency: "INR",
    price: "42.50",
    priceSpecification: {
      "@type": "UnitPriceSpecification",
      priceType: "https://schema.org/ListPrice",
      price: "50",
      priceCurrency: "INR",
    },
    availability: "https://schema.org/InStock",
  },
};

test("Amazon Now JSON-LD uses the offer price and does not infer Now from the URL", () => {
  const { document, url } = page(jsonLd(offer), slugged);
  const report = readAmazonNow(document, url);
  assert.equal(report.candidates.length, 1);
  const row = report.candidates[0];
  assert.ok(row);
  assert.equal(row.provider, "amazon-now");
  assert.equal(row.productId, asin);
  assert.equal(row.sku, `amazon-now:${asin}`);
  assert.equal(row.priceInr, "42.5");
  assert.equal(row.available, true);
  assert.equal(row.pack, "500 ml");
  assert.equal(row.variant, "Toned");
  assert.equal(row.storeId, "web");
  assert.equal(row.confidence, "jsonld");
  assert.equal(row.quickService, false);
  assert.equal("needsSkuMapping" in row, false);
  assert.equal("pin" in row, false);
  assert.equal("observedAt" in row, false);
  assert.ok(report.flags.some((flag) => flag.code === "needsSkuMapping"));
  assert.deepEqual(parseAmazonNow(document, url), report.candidates);
});

test("a body badge marks Amazon Now; a nav link and MRP-only stock do not", () => {
  const marked = page(
    `${jsonLd(offer)}<span class="amazon-now-badge">Amazon Now</span>`,
  );
  assert.equal(
    readAmazonNow(marked.document, marked.url).candidates[0]?.quickService,
    true,
  );
  const nav = page(`${jsonLd(offer)}<nav><a>Amazon Now</a></nav>`);
  assert.equal(
    readAmazonNow(nav.document, nav.url).candidates[0]?.quickService,
    false,
  );
  const listOnly = structuredClone(offer);
  delete (listOnly.offers as { price?: string }).price;
  const listed = readAmazonNow(page(jsonLd(listOnly)).document, productUrl);
  assert.equal(listed.candidates.length, 0);
  assert.ok(listed.flags.some((flag) => flag.code === "priceAmbiguous"));
  const quiet = structuredClone(offer);
  delete (quiet.offers as { availability?: string }).availability;
  const skipped = readAmazonNow(page(jsonLd(quiet)).document, productUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "availabilityUnknown"));
});

test("embedded Amazon prices must match a visible rupee amount and ignore contact fields", () => {
  const html = `<script type="application/json">${JSON.stringify({
    asin,
    title: "Sample Milk",
    size: "500 ml",
    priceToPay: { amount: 42.5 },
    listPrice: { amount: 50 },
    inStock: true,
    storeId: "dark-9",
    phone: "9".repeat(10),
    address: "private-address",
    service: "amazon now",
  })}</script><p>₹42.5</p><p>MRP ₹50</p><p>PIN 560001</p>`;
  const row = readAmazonNow(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.available, true);
  assert.equal(row?.storeId, "dark-9");
  assert.equal(row?.confidence, "embedded");
  assert.equal(row?.quickService, true);
  assert.doesNotMatch(JSON.stringify(row), /9{10}|private-address|560001/);

  const hidden = `<script type="application/json">${JSON.stringify({
    asin,
    title: "Sample Milk",
    size: "500 ml",
    buyingPrice: 4250,
    listPrice: 5000,
    inStock: true,
  })}</script><p>In stock</p>`;
  const skipped = readAmazonNow(page(hidden).document, productUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "priceUnitUnknown"));
});

test("the Amazon price block uses the non-struck selling price", () => {
  const html = `<span id="productTitle">Sample Milk 500 ml</span>
    <div id="corePriceDisplay_desktop_feature_div">
      <span class="a-price a-text-price"><span class="a-offscreen">₹50</span></span>
      <span class="a-price"><span class="a-offscreen">₹42.5</span></span>
    </div>
    <div id="availability">In stock.</div>
    <span data-store-id="dark-9"></span>`;
  const row = readAmazonNow(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "dom");
  assert.equal(row?.pack, "500 ml");
  assert.equal(row?.storeId, "dark-9");
  assert.equal(row?.quickService, false);
  assert.equal(row?.available, true);

  const mrpOnly = `<span id="productTitle">Sample Milk 500 ml</span>
    <div id="corePriceDisplay_desktop_feature_div">
      <span class="a-price a-text-price"><span class="a-offscreen">₹50</span></span>
    </div>
    <div id="availability">In stock.</div>`;
  assert.equal(
    readAmazonNow(page(mrpOnly).document, productUrl).candidates.length,
    0,
  );
});

test("JSON-LD price wins over a different price-block amount", () => {
  const html = `${jsonLd(offer)}
    <div id="corePriceDisplay_desktop_feature_div">
      <span class="a-price"><span class="a-offscreen">₹99</span></span>
    </div>`;
  const row = readAmazonNow(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "jsonld");
});

test("Now mobile results bind a visible price and pack to the card's own add ASIN", () => {
  const url = new URL(
    "https://www.amazon.in/tez/browse/search?qcbrand=qqfsWw9RkO&searchKeyword=milk",
  );
  const html = `<div data-csa-c-search-result-count="1"><div role="button"><img alt="Sample Milk"><p>Sample Milk</p><p>250 ml</p><p><span>₹</span><span>40</span></p><p>₹45</p><button data-csa-c-content-id="AsinFaceout-AddToCart-${asin}">Add</button></div></div>`;
  const parse = (source: string, target = url) =>
    parseAmazonNow(page(source).document, target);
  assert.deepEqual(
    parse(html).map((item) => [
      item.productId,
      item.priceInr,
      item.pack,
      item.available,
    ]),
    [[asin, "40", "250 ml", true]],
  );
  assert.equal(
    parse(html.replace("<span>₹</span><span>40</span>", "")).length,
    0,
  );
  assert.equal(parse(html.replace("AddToCart", "Other")).length, 0);
  assert.equal(parse(html, new URL(`${url}&other=1`)).length, 0);
  assert.equal(
    parse(html, new URL("https://www.amazon.in/tez/browse/home")).length,
    0,
  );
});

test("Now checks the current-price label against visible text and the named cart control", () => {
  const url = new URL(
    "https://www.amazon.in/tez/browse/search?qcbrand=qqfsWw9RkO&searchKeyword=milk",
  );
  const html = `<div data-csa-c-search-result-count="1"><div role="button"><img alt="Sample Milk"><span>500 ml</span><span aria-label="Current price: ₹38">₹38</span><span>₹1 OFF</span><s>₹39</s><button data-csa-c-content-id="AsinFaceout-AddToCart-${asin}" aria-label="Add Sample Milk to cart"></button></div></div>`;
  const parse = (body: string) => parseAmazonNow(page(body).document, url);
  assert.deepEqual(
    parse(html).map((item) => [
      item.productId,
      item.pack,
      item.priceInr,
      item.available,
    ]),
    [[asin, "500 ml", "38", true]],
  );
  for (const bad of [
    html.replace("price: ₹38", "price: ₹37"),
    html.replace("Current price", "MRP"),
    html.replace("Add Sample Milk", "Add Other Milk"),
    html.replace("₹1 OFF", '<span aria-label="Current price: ₹41">₹41</span>'),
  ])
    assert.equal(parse(bad).length, 0);
});

const nowRow = (
  name: string,
  lines: string,
  price = "<p>₹<span>40</span></p>",
) =>
  parseAmazonNow(
    page(
      `<div data-csa-c-search-result-count="1"><div role="button"><img alt="${name}">${lines}${price}<button data-csa-c-content-id="AsinFaceout-AddToCart-${asin}">Add</button></div></div>`,
    ).document,
    new URL(
      "https://www.amazon.in/tez/browse/search?qcbrand=qqfsWw9RkO&searchKeyword=milk",
    ),
  )[0];

test("Now takes no price per amount for the pack size", () => {
  const milk = "Zorblax Buffalo Milk";
  for (const [name, lines, expected] of [
    [`${milk} 450 ml`, "<p>25 g PROTEIN</p><p>₹9/100 ml</p>", "450 ml"],
    [`${milk} 1 L`, "<p>₹6.20/100 ml</p>", "1 l"],
    [milk, "<p>(₹40.00/100 g)</p><p>500 g</p>", "500 g"],
    [milk, "<p>₹8 / 100 g</p><p>500 g</p>", "500 g"],
    [milk, "<p>₹1,240 per 1 kg</p><p>500 g</p>", "500 g"],
    [milk, "<p>₹62 per l</p><p>500 ml</p>", "500 ml"],
    [milk, "<p>500 ml <span>₹62/1 l</span></p>", "500 ml"],
    [milk, "<p><span>₹9</span><span>/100 ml</span></p><p>1 l</p>", "1 l"],
    [milk, "<p>₹9/100 ml</p>", undefined],
  ] as const)
    assert.equal(nowRow(name, lines)?.pack, expected, `${name}: ${lines}`);
});

test("Now cuts a line out without joining the numbers around it", () => {
  assert.equal(
    nowRow("Zorblax Curd", "<p>1<b>25 g PROTEIN</b>500 g</p>")?.pack,
    "500 g",
  );
});

test("Now's line for one piece does not hide the pack in the name", () => {
  for (const [name, lines, expected] of [
    ["Zorblax Milk 500 ml (Pack of 2)", "<p>500 ml</p>", "2 x 500 ml"],
    ["Zorblax Milk 2 x 500 ml", "<p>₹9/100 ml</p><p>500 ml</p>", "2 x 500 ml"],
    // Another size is not one piece of it.
    ["Zorblax Milk 500 ml (Pack of 2)", "<p>1 l</p>", "1 l"],
    ["Zorblax Milk 1500 ml", "<p>500 ml</p>", "500 ml"],
  ] as const)
    assert.equal(nowRow(name, lines)?.pack, expected, `${name}: ${lines}`);
});

test("Now's selling price is read as before beside a price per amount", () => {
  const line = "<p>₹<span>6.20</span>/100 ml</p>";
  for (const [lines, price, expected] of [
    ["", "<p>₹<span>62</span></p>", "62"],
    [line, "<p>₹<span>62</span></p>", "62"],
    ["", `<p>₹<span>62</span></p>${line}`, "62"],
    ["", `<div><p>₹<span>62</span></p>${line}</div><s>₹70</s>`, "62"],
    [line, '<span aria-label="Current price: ₹62">₹62</span>', "62"],
    // Two prices, or none to pay, are still no price.
    [line, "<p>₹<span>62</span></p><p>₹<span>60</span></p>", undefined],
    [line, "", undefined],
  ] as const)
    assert.equal(
      nowRow("Zorblax Milk", `<p>1 l</p>${lines}`, price)?.priceInr,
      expected,
      lines + price,
    );
});

test("Now keeps a size of 100 g and more that stands beside a nutrient's name", () => {
  for (const [name, lines] of [
    ["Sugar", "<div><p>Sugar</p><p>500 g</p></div>"],
    ["Zorblax Sugar", "<p>Sugar 500 g</p>"],
    ["Zorblax Sugar", "<p>500 g Sugar</p>"],
  ] as const)
    assert.equal(nowRow(name, lines)?.pack, "500 g", lines);
});

test("Now takes no nutrition line for the pack size, and no product name for a nutrition line", () => {
  const pack = (name: string, lines: string) => nowRow(name, lines)?.pack;
  const milk = "Zorblax Buffalo Milk";
  for (const [name, lines, expected] of [
    [milk, `<p>25 g PROTEIN</p><p>${milk}</p><p>450 ml</p>`, "450 ml"],
    [milk, `<p>${milk}</p><p>450 ml</p><p>25 g PROTEIN</p>`, "450 ml"],
    [`${milk} 450 ml`, "<p>25 g PROTEIN</p>", "450 ml"],
    [milk, "<p>25 g PROTEIN</p>", undefined],
    // The amount and its word can stand in elements of their own.
    [
      milk,
      "<span><span>25 g</span><span>PROTEIN</span></span><p>450 ml</p>",
      "450 ml",
    ],
    [
      milk,
      `<span><b>${milk}</b><b>25 g PROTEIN</b></span><p>450 ml</p>`,
      "450 ml",
    ],
    ...[
      "Protein: 25g",
      "Protein 25 g",
      "25 g of protein",
      "With 25g Protein",
      "With 25 g of Protein",
      "25g High Protein",
      "3.5 g Fibre",
      "3 g fiber",
      "6 g Fat",
      "5 g Sugar",
      "12 g carbs",
      "12 grams Carbohydrates",
      "1 g Calcium",
    ].map((line) => [milk, `<p>${line}</p><p>450 ml</p>`, "450 ml"] as const),
    // A size with a nutrient's name in it.
    ...(
      [
        ["500 g Sugar", "500 g"],
        ["1 kg Fat Free Curd", "1 kg"],
        ["200 g Protein Bar", "200 g"],
        ["Protein Powder 1 kg", "1 kg"],
        ["With 500 g Sugar", "500 g"],
        ["2 x 25 g Protein Bar", "2 x 25 g"],
      ] as const
    ).flatMap(
      ([trap, size]) =>
        [
          [trap, "", size],
          [trap, `<p>${trap}</p>`, size],
          [trap, `<p>20 g PROTEIN</p><p>${trap}</p>`, size],
          ["Zorblax Pantry", `<p>${trap} Zorblax</p>`, size],
        ] as const,
    ),
    // Its own name is no nutrition line, so what stands behind it is not asked.
    ["50 g Sugar", "<p>50 g Sugar</p><p>2 pcs</p>", "50 g"],
    ["500 g Sugar", "<p>500 g Sugar</p><p>₹8/100 g</p>", "500 g"],
    // No store tells a nutrient by the kilo.
    ["Zorblax Sweet", "<p>1 kg Sugar</p>", "1 kg"],
  ] as const)
    assert.equal(pack(name, lines), expected, `${name}: ${lines}`);
});

test("another host is rejected and the parser does not touch the network", () => {
  const other = new URL("https://www.bigbasket.com/pd/400123/sample-milk");
  const report = readAmazonNow(page(jsonLd(offer), other).document, other);
  assert.equal(report.candidates.length, 0);
  assert.equal(report.flags[0]?.code, "hostMismatch");
  const source = readFileSync(
    new URL("../src/parsers/amazon-now.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|\bfetch\s*\(|chrome\./,
  );
});

test("Now keeps a product that is already in its basket, and only by its own card's counter", () => {
  const url = new URL(
    "https://www.amazon.in/tez/browse/search?qcbrand=qqfsWw9RkO&searchKeyword=milk",
  );
  // Hand-written: the two buttons' names are our add reader's, their content ids are assumed.
  const less = (name = "Sample Milk", id = `AsinFaceout-Decrease-${asin}`) =>
    `<button data-csa-c-content-id="${id}" aria-label="Remove one ${name} from cart"></button>`;
  const more = (name = "Sample Milk", id = `AsinFaceout-Increase-${asin}`) =>
    `<button data-csa-c-content-id="${id}" aria-label="Add one more ${name} to cart"></button>`;
  const read = (buttons: string, words = "", outside = "") =>
    parseAmazonNow(
      page(
        `<div data-csa-c-search-result-count="1"><div role="button"><img alt="Sample Milk"><p>500 ml</p><p><span>₹</span><span>30</span></p><p>${words}</p>${buttons}</div>${outside}</div>`,
      ).document,
      url,
    ).map((c) => [
      c.productId,
      c.label,
      c.pack,
      c.priceInr,
      c.available,
      c.quickService,
    ]);
  const kept = read(
    `<button data-csa-c-content-id="AsinFaceout-AddToCart-${asin}">Add</button>`,
  );
  assert.equal(kept.length, 1);
  const counter = `<div>${less()}<span>1</span>${more()}</div>`;
  assert.deepEqual(read(counter), kept);
  for (const words of ["Sold out", "Currently unavailable", "Notify me"])
    assert.notEqual(read(counter, words)[0]?.[4], true);
  for (const bad of [
    less(),
    more(),
    less("Other Curd") + more("Other Curd"),
    less("Sample Milk", "") + more("Sample Milk", ""),
    less() + more("Sample Milk", "AsinFaceout-Increase-TESTASIN02"),
    less() + more() + "<button>Save</button>",
    less() + more().replace("<button", "<button hidden"),
  ])
    assert.deepEqual(read(bad), []);
  // A counter outside the card, as the cart bar's, is not the card's.
  assert.deepEqual(read("", "", counter), []);
});
