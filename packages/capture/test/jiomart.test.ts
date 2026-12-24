import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseJiomart, readJiomart } from "../dist/parsers/jiomart.js";

test("JioMart Chrome saves: empty offer price and empty listing yield no prices", () => {
  for (const kind of ["product", "listing"]) {
    const { document } = parseHTML(
      readFileSync(
        new URL(`./fixtures/jiomart-${kind}.html`, import.meta.url),
        "utf8",
      ),
    );
    const url = new URL(
      document.querySelector("link[rel=canonical]")?.getAttribute("href") ?? "",
    );
    const report = readJiomart(document, url);
    assert.deepEqual(report.candidates, []);
    assert.deepEqual(
      report.flags.map((flag) => flag.code),
      [kind === "product" ? "priceAmbiguous" : "notProduct"],
    );
    assert.deepEqual(parseJiomart(document, url), []);
    if (kind === "product")
      assert.equal(
        report.flags[0]?.productUrl,
        "https://www.jiomart.com/product/amul-a2-buffalo-milk-1-l-mffn9u-7542016",
      );
  }
});

test("a product without a delivered URL or visible price cannot become a listing offer", () => {
  const item = {
    product_id: "400123",
    product_name: "Sample Milk 1 L",
    selling_price: "₹23",
    in_stock: true,
  };
  const embedded = `<script type="application/json">${JSON.stringify(item)}</script>`;
  assert.deepEqual(parseJiomart(page(embedded).document, productUrl), []);
  assert.deepEqual(
    parseJiomart(
      page(`${embedded}<span>₹23</span>`).document,
      new URL("https://www.jiomart.com/products"),
    ),
    [],
  );
});

const id = "400123";
const productUrl = new URL(
  `https://www.jiomart.com/product/sample-toned-milk-abc123-${id}`,
);
const slugged = new URL(
  `https://www.jiomart.com/product/quick-delivery-milk-abc123-${id}`,
);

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
    price: "19",
    availability: "https://schema.org/OutOfStock",
    priceSpecification: {
      priceType: "https://schema.org/ListPrice",
      price: "25",
      priceCurrency: "INR",
    },
  },
};

test("JioMart JSON-LD does not infer quick delivery from the slug", () => {
  const body = { ...offer, url: slugged.href };
  const { document, url } = page(jsonLd(body), slugged);
  const report = readJiomart(document, url);
  const row = report.candidates[0];
  assert.ok(row);
  assert.equal(row.provider, "jiomart");
  assert.equal(row.productId, id);
  assert.equal(row.sku, `jiomart:${id}`);
  assert.equal(row.priceInr, "19");
  assert.equal(row.available, false);
  assert.equal(row.pack, "500 ml");
  assert.equal(row.variant, "Toned");
  assert.equal(row.storeId, "web");
  assert.equal(row.quickService, false);
  assert.equal(row.confidence, "jsonld");
  assert.equal("pin" in row, false);
  assert.equal("observedAt" in row, false);
  assert.ok(report.flags.some((flag) => flag.code === "needsSkuMapping"));
  assert.deepEqual(parseJiomart(document, url), report.candidates);
});

test("JioMart Quick text and a product flag mark quick delivery", () => {
  const badge = page(
    `${jsonLd(offer)}<span class="jiomart-quick">JioMart Quick</span>`,
  );
  assert.equal(
    readJiomart(badge.document, badge.url).candidates[0]?.quickService,
    true,
  );
  const footer = page(
    `${jsonLd(offer)}<footer>Quick delivery in select cities</footer>`,
  );
  assert.equal(
    readJiomart(footer.document, footer.url).candidates[0]?.quickService,
    false,
  );
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      product: {
        product_id: id,
        product_name: "Sample Milk",
        weight: "500 ml",
        selling_price: 42.5,
        mrp: 50,
        in_stock: false,
        storeId: "sample-store",
        delivery_type: "quick",
        customerName: "Ada Example",
      },
    },
  )}</script><p>₹42.5</p><p>MRP ₹50</p>`;
  const row = readJiomart(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.available, false);
  assert.equal(row?.quickService, true);
  assert.equal(row?.confidence, "embedded");
  assert.equal(row?.storeId, "sample-store");
  assert.doesNotMatch(JSON.stringify(row), /Ada Example/);
});

test("MRP alone, unconfirmed paise, and missing stock are not saved", () => {
  const listOnly = structuredClone(offer);
  delete (listOnly.offers as { price?: string }).price;
  const listed = readJiomart(page(jsonLd(listOnly)).document, productUrl);
  assert.equal(listed.candidates.length, 0);
  assert.ok(listed.flags.some((flag) => flag.code === "priceAmbiguous"));

  const hidden = `<script type="application/json">${JSON.stringify({
    product_id: id,
    product_name: "Sample Milk",
    weight: "500 ml",
    selling_price: 4250,
    mrp: 5000,
    inStock: true,
  })}</script><p>In stock</p>`;
  const skipped = readJiomart(page(hidden).document, productUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "priceUnitUnknown"));

  const quiet = structuredClone(offer);
  delete (quiet.offers as { availability?: string }).availability;
  const unknown = readJiomart(page(jsonLd(quiet)).document, productUrl);
  assert.equal(unknown.candidates.length, 0);
  assert.ok(unknown.flags.some((flag) => flag.code === "availabilityUnknown"));
});

test("visible DOM keeps the selling price and rejects another host", () => {
  const html = `<h1>Sample Milk 500 ml</h1><span class="mrp"><s>₹50</s></span><span class="selling">₹42.5</span><p>In stock</p><p>Quick delivery</p>`;
  const row = readJiomart(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "dom");
  assert.equal(row?.quickService, true);
  assert.equal(row?.available, true);
  const other = new URL("https://www.amazon.in/dp/TESTASIN01");
  assert.equal(
    readJiomart(page(html, other).document, other).flags[0]?.code,
    "hostMismatch",
  );
  const source = readFileSync(
    new URL("../src/parsers/jiomart.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|\bfetch\s*\(|chrome\./,
  );
});

const searchPage = new URL("https://www.jiomart.com/products?q=milk");
// Made-up words: JioMart's own are still to be read on its page.
const words = {
  laterList: [/^made-up line over a list$/i],
  later: [/^made-up later line$/i],
  notHere: [/^made-up sentence: no delivery at this place$/i],
};
const card = (id: number, promise: string, quick = false, more = "") =>
  `<div data-product-slug="sample-milk-abc123-${id}"><div class="productCard__cardWrapper${quick ? " quickDelivery" : ""}"><h3 class="productCard__productTitle">Sample Milk ${id}</h3><span class="productCard__sizeSpan">500 ml</span><span class="PriceContainer__currentPrice">₹30</span><button aria-label="Add to cart">Add</button><span class="productCard__deliveryPromiseMessage">${promise}</span>${more}</div></div>`;
const read = (
  cards: string,
  outside = "",
  list: typeof words | null = words,
) => {
  const { document } = page(
    `${outside}<div class="product-listing__searchResultGrid">${cards}</div>`,
    searchPage,
  );
  const report = list
    ? readJiomart(document, searchPage, list)
    : readJiomart(document, searchPage);
  return [report.candidates.length, report.flags[0]?.code];
};
const late = "Made-up later line";
const sentence = "<p>Made-up sentence: no delivery at this place</p>";

test("only later delivery needs JioMart's own word on every card that isn't quick", () => {
  assert.deepEqual(read(card(1, late) + card(2, late)), [0, "laterOnly"]);
  assert.deepEqual(read(card(1, "", true) + card(2, late)), [1, "laterOnly"]);
  for (const unclear of [
    card(2, ""),
    card(2, "Something else"),
    card(2, late, false).replace("productCard__deliveryPromiseMessage", "x"),
    card(2, "", true).replace("₹30", ""),
    card(2, late, true).replace("₹30", ""),
    card(2, "", true, " <i>Ad</i> "),
  ])
    assert.notEqual(read(card(1, late) + unclear)[1], "laterOnly", unclear);
});

test("a later card never becomes a price", () => {
  assert.equal(read(card(1, late))[0], 0);
});

test("JioMart doesn't deliver here only by its own whole sentence outside the cards", () => {
  assert.deepEqual(read("", sentence), [0, "notHere"]);
  assert.deepEqual(read(card(1, ""), sentence), [0, "notHere"]);
  assert.notEqual(read(card(1, "", true), sentence)[1], "notHere");
  for (const [cards, outside] of [
    ["", sentence.replace("<p>", "<p hidden>")],
    ["", sentence.replace("</p>", " today</p>")],
    [card(1, "", false, sentence), ""],
  ] as const)
    assert.notEqual(read(cards, outside)[1], "notHere", outside);
});

test("until JioMart's words are known, both stay unconfirmed", () => {
  assert.deepEqual(read(card(1, late), sentence, null), [
    0,
    "quickServiceUnknown",
  ]);
});

test("JioMart's line over a list speaks for the cards of that list only", () => {
  const grid = (cards: string) =>
    `<div class="product-listing__searchResultGrid">${cards}</div>`;
  const line = "<p><span>Delivery in 2 days or more</span></p>";
  const head = (name: string) =>
    `<h2>Showing results for "milk" in ${name}</h2>`;
  const quick = grid(card(1, "Quick", true));
  const slow = grid(card(2, "") + card(3, ""));
  const all = `${head("ShopAll")}${line}`;
  const says = (html: string) => {
    const report = readJiomart(page(html, searchPage).document, searchPage);
    return [
      report.candidates.map((row) => row.quickService),
      report.flags.some((flag) => flag.code === "laterOnly"),
    ];
  };
  for (const [name, html, prices] of [
    ["one list", all + slow, []],
    [
      "each list in its own section",
      `<section>${head("Quick")}${quick}</section><section>${all}${slow}</section>`,
      [true],
    ],
    ["side by side", head("Quick") + quick + all + slow, [true]],
    ["the line in a box with its heading", `<div>${all}</div>${slow}`, []],
    [
      "the line inside the grid",
      grid(`${line}${card(2, "")}${card(3, "")}`),
      [],
    ],
  ] as const)
    assert.deepEqual(says(html), [prices, true], name);
  for (const [name, html] of [
    ["no line", head("ShopAll") + slow],
    ["the line under the cards", slow + all],
    ["the line under the cards in their section", `<div>${slow}${all}</div>`],
    ["another heading between them", `${all}${head("Offers")}${slow}`],
    [
      "an empty list, then another one",
      `<section>${all}</section><section>${head("Offers")}${slow}</section>`,
    ],
    ["a list over it without a mark", head("Quick") + slow + all + slow],
    ["a card that says Quick", all + grid(card(2, "") + card(3, "Quick"))],
    [
      "a marked card without a price",
      all + grid(card(2, "") + card(3, "Quick", true).replace("₹30", "")),
    ],
    [
      "a longer sentence",
      `${head("ShopAll")}<p>Delivery in 2 days or more for some goods</p>${slow}`,
    ],
    ["a hidden line", `${head("ShopAll")}<div hidden>${line}</div>${slow}`],
  ] as const)
    assert.deepEqual(says(html), [[], false], name);
});

test("JioMart keeps a card with the counter our add reads; quick stays quick's alone", () => {
  // The shape our add reads back after its press. Hand-written.
  const counter =
    '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
  const read = (control: string, quick = true, words = "", outside = "") =>
    readJiomart(
      page(
        `<div class="product-listing__searchResultGrid"><div data-product-slug="sample-milk-abc123-1"><div class="productCard__cardWrapper${quick ? " quickDelivery" : ""}"><h3 class="productCard__productTitle">Sample Milk</h3><span class="productCard__sizeSpan">500 ml</span><span class="PriceContainer__currentPrice">₹30</span>${words}${control}</div></div></div>${outside}`,
        searchPage,
      ).document,
      searchPage,
    ).candidates.map((c) => [
      c.label,
      c.pack,
      c.priceInr,
      c.available,
      c.quickService,
    ]);
  const kept = read('<button aria-label="Add to cart">Add</button>');
  assert.deepEqual(kept, [["Sample Milk", "500 ml", "30", true, true]]);
  assert.deepEqual(read(counter), kept);
  assert.deepEqual(read(counter, false), []);
  for (const words of ["Sold out", "Notify me", "Currently unavailable"])
    assert.notEqual(read(counter, true, words)[0]?.[3], true);
  for (const other of [
    counter.replace(/ aria-label="[^"]*"/g, ""),
    counter + counter,
    "<select><option>1</option></select>",
  ])
    assert.deepEqual(read(other), []);
  assert.deepEqual(read("", true, "", counter), []);
});
