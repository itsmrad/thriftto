import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { candidate } from "../dist/index.js";
import { parseBlinkit, readBlinkit } from "../dist/parsers/blinkit.js";
import { redactPageSample } from "../dist/parsers/common.js";
import { parseZepto, readZepto } from "../dist/parsers/zepto.js";

const blinkitUrl = new URL("https://blinkit.com/prn/sample-milk/prid/990001");

function savedPage(name: string) {
  const html = readFileSync(
    new URL(`./fixtures/${name}.html`, import.meta.url),
    "utf8",
  );
  const document = parseHTML(html).document as unknown as Document;
  const canonical = document
    .querySelector('link[rel="canonical"]')
    ?.getAttribute("href");
  assert.ok(canonical);
  return { document, url: new URL(canonical) };
}

test("saved product pages use the selected pack, not an adjacent variant", () => {
  for (const [provider, parse, productId, label, pack, priceInr, storeId] of [
    [
      "blinkit",
      parseBlinkit,
      "561270",
      "Amul Taaza Toned Milk",
      "1 l",
      "61",
      "44171",
    ],
    [
      "zepto",
      parseZepto,
      "2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
      "Amul Taaza Homogenised Toned Milk (Tetra Pack)",
      "200 ml",
      "18",
      "web",
    ],
  ] as const) {
    const { document, url } = savedPage(`${provider}-product`);
    assert.deepEqual(parse(document, url), [
      {
        provider,
        productId,
        label,
        variant: label,
        pack,
        priceInr,
        storeId,
        sku: `${provider}:${productId}`,
        productUrl: url.href,
        confidence: "jsonld",
        available: true,
      },
    ]);
    const listing = savedPage(`${provider}-listing`);
    assert.deepEqual(parse(listing.document, listing.url), []);
  }
});

test("Blinkit reads only a matching product fragment from inline state", () => {
  const product = {
    ...blinkitProduct,
    size: undefined,
    url: `${blinkitUrl.href}?tracking=private`,
  };
  const fragment = {
    product_id: 990001,
    merchant_id: 123,
    unit: "1 ltr",
    price: 42.5,
    mrp: 50,
    inventory: 1,
  };
  const html = `${jsonLd(product)}<script>window.grofers.PRELOADED_STATE = ${JSON.stringify(
    {
      items: [
        { cart_item: { ...fragment, product_id: 990002, unit: "500 ml" } },
        { cart_item: fragment },
      ],
      user: { name: "Private Person" },
    },
  )};throw Error("never run")</script>`;
  const { document } = page(html, blinkitUrl);
  const [row] = parseBlinkit(document, blinkitUrl);
  assert.equal(row?.pack, "1 l");
  assert.equal(row?.storeId, "123");
  assert.equal(row?.productUrl, blinkitUrl.href);
  assert.doesNotMatch(
    redactPageSample(document),
    /Private Person|tracking|never run/,
  );
});
const zeptoId = "abcdef01-2345-4567-89ab-cdef01234567";
const zeptoUrl = new URL(
  `https://www.zepto.com/pn/sample-milk/pvid/${zeptoId}`,
);

function page(html: string, url: URL) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url };
}

const jsonLd = (body: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(body)}</script>`;

const blinkitProduct = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Sample Milk",
  size: "500 ml",
  url: blinkitUrl.href,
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

test("Blinkit JSON-LD uses the offer price, not MRP", () => {
  const { document, url } = page(jsonLd(blinkitProduct), blinkitUrl);
  const report = readBlinkit(document, url);
  assert.equal(report.candidates.length, 1);
  const row = report.candidates[0];
  assert.ok(row);
  assert.equal(row.provider, "blinkit");
  assert.equal(row.productId, "990001");
  assert.equal(row.sku, "blinkit:990001");
  assert.equal(row.priceInr, "42.5");
  assert.equal(row.available, true);
  assert.equal(row.pack, "500 ml");
  assert.equal(row.storeId, "web");
  assert.equal(row.confidence, "jsonld");
  assert.equal(row.label, "Sample Milk");
  assert.equal("quickService" in row, false);
  assert.equal("needsSkuMapping" in row, false);
  assert.equal("pin" in row, false);
  assert.ok(report.flags.some((flag) => flag.code === "needsSkuMapping"));
  assert.deepEqual(parseBlinkit(document, url), report.candidates);
});

test("MRP alone and an unknown stock signal are skipped", () => {
  const listOnly = structuredClone(blinkitProduct);
  delete (listOnly.offers as { price?: string }).price;
  const noStock = structuredClone(blinkitProduct);
  delete (noStock.offers as { availability?: string }).availability;
  const listed = readBlinkit(
    page(jsonLd(listOnly), blinkitUrl).document,
    blinkitUrl,
  );
  const quiet = readBlinkit(
    page(jsonLd(noStock), blinkitUrl).document,
    blinkitUrl,
  );
  assert.equal(listed.candidates.length, 0);
  assert.ok(listed.flags.some((flag) => flag.code === "priceAmbiguous"));
  assert.equal(quiet.candidates.length, 0);
  assert.ok(quiet.flags.some((flag) => flag.code === "availabilityUnknown"));
});

test("a selling price above MRP is not captured", () => {
  const swapped = structuredClone(blinkitProduct);
  swapped.offers.price = "60";
  const report = readBlinkit(
    page(jsonLd(swapped), blinkitUrl).document,
    blinkitUrl,
  );
  assert.equal(report.candidates.length, 0);
  assert.ok(report.flags.some((flag) => flag.code === "priceAmbiguous"));
});

test("embedded Blinkit prices must match a visible rupee amount", () => {
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      props: {
        pageProps: {
          product: {
            product_id: 990001,
            name: "Sample Milk",
            unit: "500 ml",
            price: 42.5,
            mrp: 50,
            inventory: 0,
            merchant_id: "sample-store",
          },
        },
      },
    },
  )}</script><p>₹42.5</p><p>MRP ₹50</p>`;
  const report = readBlinkit(page(html, blinkitUrl).document, blinkitUrl);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0]?.priceInr, "42.5");
  assert.equal(report.candidates[0]?.available, false);
  assert.equal(report.candidates[0]?.storeId, "sample-store");
  assert.equal(report.candidates[0]?.confidence, "embedded");
  assert.equal(report.candidates[0]?.sku, "blinkit:990001");

  const hidden = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      product_id: 990001,
      name: "Sample Milk",
      unit: "500 ml",
      price: 4250,
      mrp: 5000,
      inventory: 2,
    },
  )}</script><p>In stock</p>`;
  const skipped = readBlinkit(page(hidden, blinkitUrl).document, blinkitUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "priceUnitUnknown"));
});

test("paise in embedded data is accepted only when the page shows the rupee price", () => {
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      product_id: 990001,
      name: "Sample Milk",
      unit: "500 ml",
      selling_price: 4250,
      mrp: 5000,
      inventory: 2,
    },
  )}</script><p>₹42.5</p><s>₹50</s><p>In stock</p>`;
  const row = readBlinkit(page(html, blinkitUrl).document, blinkitUrl)
    .candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.available, true);
  assert.notEqual(row?.priceInr, "4250");
});

test("visible DOM uses the non-struck price and an explicit stock line", () => {
  const html = `<h1>Sample Milk 500 ml</h1><span class="mrp"><s>₹50</s></span><span class="selling">₹42.5</span><p>In stock</p>`;
  const report = readBlinkit(page(html, blinkitUrl).document, blinkitUrl);
  assert.equal(report.candidates[0]?.priceInr, "42.5");
  assert.equal(report.candidates[0]?.confidence, "dom");
  assert.equal(report.candidates[0]?.pack, "500 ml");
  const quiet = `<h1>Sample Milk 500 ml</h1><s>₹50</s><span class="selling">₹42.5</span>`;
  const skipped = readBlinkit(page(quiet, blinkitUrl).document, blinkitUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "availabilityUnknown"));
  const mrpOnly = `<h1>Sample Milk 500 ml</h1><s>₹50</s><p>In stock</p>`;
  const mrp = readBlinkit(page(mrpOnly, blinkitUrl).document, blinkitUrl);
  assert.equal(mrp.candidates.length, 0);
  assert.ok(mrp.flags.some((flag) => flag.code === "priceAmbiguous"));
});

test("Zepto JSON-LD keys the lowercased pvid and ignores another host", () => {
  const body = {
    "@type": "Product",
    name: "Sample Milk",
    size: "500 ml",
    url: zeptoUrl.href,
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price: "19",
      availability: "https://schema.org/OutOfStock",
      priceSpecification: {
        priceType: "https://schema.org/MSRP",
        price: "25",
        priceCurrency: "INR",
      },
    },
  };
  const report = readZepto(page(jsonLd(body), zeptoUrl).document, zeptoUrl);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0]?.provider, "zepto");
  assert.equal(report.candidates[0]?.productId, zeptoId);
  assert.equal(report.candidates[0]?.sku, `zepto:${zeptoId}`);
  assert.equal(report.candidates[0]?.priceInr, "19");
  assert.equal(report.candidates[0]?.available, false);
  assert.equal(
    parseZepto(page(jsonLd(body), blinkitUrl).document, blinkitUrl).length,
    0,
  );
  assert.equal(
    readZepto(page(jsonLd(body), blinkitUrl).document, blinkitUrl).flags[0]
      ?.code,
    "hostMismatch",
  );
});

test("quickService is required for the four quick providers and omitted otherwise", () => {
  const shared = {
    productUrl: "https://www.bigbasket.com/pd/990001/sample-milk",
    label: "Sample Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr: "42.5",
    available: true,
    confidence: "jsonld" as const,
  };
  assert.equal(candidate({ ...shared, provider: "bigbasket" }), undefined);
  const row = candidate({
    ...shared,
    provider: "bigbasket",
    quickService: true,
  });
  assert.equal(row?.quickService, true);
  assert.equal(row?.sku, "bigbasket:990001");
  const flipkart = candidate({
    provider: "flipkart-minutes",
    productUrl:
      "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=TESTPRODUCT00001",
    label: "Sample Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr: "42",
    available: true,
    confidence: "dom",
    quickService: false,
  });
  assert.equal(flipkart?.quickService, false);
  assert.equal(flipkart?.productId, "TESTPRODUCT00001");
  const blinkit = candidate({
    provider: "blinkit",
    productUrl: blinkitUrl.href,
    label: "Sample Milk",
    variant: "Sample Milk",
    pack: "500 ml",
    priceInr: "42.5",
    available: true,
    confidence: "dom",
    quickService: true,
  });
  assert.equal(blinkit && "quickService" in blinkit, false);
});

test("redacted sample drops scripts, inputs, and contact text but keeps product JSON", () => {
  const email = ["sample", "example.invalid"].join("@");
  const phone = ["9".repeat(5), "0".repeat(5)].join(" ");
  const html = `<script>window.evil = "secret-token"</script>
    ${jsonLd({ "@type": "Product", name: "Sample Milk", email })}
    <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      product_id: 990001,
      name: "Sample Milk",
      token: "abc",
      phone,
    })}</script>
    <input value="secret-input">
    <p>Email ${email}</p>
    <p>Call ${phone}</p>
    <address>private-address</address>
    <p>Deliver to Sample Person</p>`;
  const sample = redactPageSample(page(html, blinkitUrl).document);
  assert.match(sample, /Sample Milk/);
  assert.match(sample, /990001/);
  assert.match(sample, /ld\+json/);
  assert.match(sample, /__NEXT_DATA__/);
  assert.equal(sample.includes(email), false);
  assert.doesNotMatch(
    sample,
    /secret-token|secret-input|9{5}|private-address|Deliver to|abc/,
  );
});

test("the injected script only captures when called and does not touch storage", () => {
  const source = readFileSync(
    new URL("../dist/capture.js", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|chrome\./,
  );
  const context = {
    window: {} as {
      __thrifttoCapture?: () => unknown;
      __thrifttoCaptureFlags?: unknown;
      __thrifttoRedactSample?: () => string;
    },
    document: {
      querySelectorAll: () => [],
      querySelector: () => null,
      documentElement: null,
      body: null,
    },
    location: { href: blinkitUrl.href },
    URL,
    console,
  };
  const run = new Function(
    "window",
    "document",
    "location",
    "URL",
    "console",
    source,
  );
  run(
    context.window,
    context.document,
    context.location,
    context.URL,
    context.console,
  );
  assert.equal(typeof context.window.__thrifttoCapture, "function");
  assert.equal(context.window.__thrifttoCaptureFlags, undefined);
  const rows = context.window.__thrifttoCapture?.();
  assert.deepEqual(rows, []);
  assert.ok(Array.isArray(context.window.__thrifttoCaptureFlags));
  assert.equal(typeof context.window.__thrifttoRedactSample, "function");
});

test("parser source does not call the network or read session data", () => {
  for (const path of [
    "../src/parsers/common.ts",
    "../src/parsers/blinkit.ts",
    "../src/parsers/zepto.ts",
    "../src/inject.ts",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      /document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|\bfetch\s*\(|chrome\./,
    );
  }
});
