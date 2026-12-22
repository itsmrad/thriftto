import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { offerSchema, pageReadSchema } from "@thriftto/core/shop";
import { parseHTML } from "linkedom";
import {
  type AmazonRead,
  readAmazonProduct,
  readAmazonSearch,
} from "../dist/parsers/shop-amazon.js";

const at = "2026-12-22T18:00:00.000Z";
const searchUrl = new URL("https://www.amazon.in/s?k=phone");
const productUrl = new URL("https://www.amazon.in/dp/B0G2B1S4YL");

const file = (name: string) =>
  readFileSync(
    new URL(`./fixtures/shop-amazon-${name}.html`, import.meta.url),
    "utf8",
  );
const parse = (html: string) => parseHTML(html).document as unknown as Document;
const search = (html: string, url = searchUrl) =>
  readAmazonSearch(parse(html), url, at);
const product = (html: string, url = productUrl) =>
  readAmazonProduct(parse(html), url, at);

/** Every card passes core's schema on its own, and so does the page. */
function offersOf(read: AmazonRead) {
  assert.ok(read.state === "ok", JSON.stringify(read));
  for (const offer of read.data.offers) offerSchema.parse(offer);
  pageReadSchema.parse(read.data);
  return read.data.offers;
}

test("search cards: brand line joins the title, unit price is not the price", () => {
  const read = search(file("search"));
  const offers = offersOf(read);
  assert.deepEqual(
    offers.map((o) => [
      o.key.storeProductId,
      o.pricePaise,
      o.mrpPaise,
      o.inStock,
      o.audience,
      o.attributes.brand,
    ]),
    [
      ["B0G2B1S4YL", 1649900, 2699900, true, "everyone", "Redmi"],
      ["B0GVG27VS7", 1599900, null, true, "everyone", "Redmi"],
      ["B0HKWGKGTG", 89900, 119900, true, "everyone", null],
      ["B0DGY1T4PB", null, null, false, null, null],
    ],
  );
  const [phone, , bottle, gone] = offers;
  assert.match(phone?.title ?? "", /^Redmi 15C 5G Prime Edition \(/);
  assert.equal(phone?.url, "https://www.amazon.in/dp/B0G2B1S4YL");
  assert.match(
    phone?.imageUrl ?? "",
    /^https:\/\/m\.media-amazon\.com\/.*jpg$/,
  );
  assert.equal(phone?.rating?.outOf5, 3.4);
  assert.ok((phone?.rating?.count ?? 0) > 1000);
  assert.deepEqual(phone?.delivery, {
    pin: "400017",
    chargePaise: 9900,
    dateText: "₹99 delivery Tomorrow 12 pm - 4 pm",
    etaMinutes: null,
  });
  assert.equal(bottle?.delivery?.chargePaise, 0);
  assert.equal(gone?.delivery, null);
  assert.ok(offers.every((o) => o.sponsored === null));
  assert.equal(read.state === "ok" && read.data.cardsSeen, 4);
});

test("product page: variants, labelled details, offers kept apart", () => {
  const [offer] = offersOf(product(file("product")));
  assert.ok(offer);
  assert.match(offer.title, /^Redmi 15C 5G Prime Edition \(Dusk Purple/);
  assert.deepEqual(
    [offer.pricePaise, offer.mrpPaise, offer.inStock, offer.audience],
    [1649900, 2699900, true, "everyone"],
  );
  assert.deepEqual(offer.rating, { outOf5: 3.4, count: 1220 });
  assert.ok(offer.seller);
  assert.deepEqual(
    [
      offer.attributes.brand,
      offer.attributes.ramGb,
      offer.attributes.storageGb,
      offer.attributes.colour,
      offer.attributes.size,
      offer.attributes.gtin,
    ],
    ["Redmi", 4, 128, "Dusk Purple", null, null],
  );
  assert.equal(offer.variantText, "Dusk Purple, 4GB+128GB");
  assert.equal(offer.variants?.length, 6);
  assert.deepEqual(offer.variants?.[1], {
    key: { store: "amazon", storeProductId: "B0G2B2QVLL", variantKey: "" },
    options: { color_name: "Dusk Purple", size_name: "6GB+128GB" },
    inStock: null,
  });
  assert.deepEqual(offer.extras?.[0], {
    kind: "cashback",
    text: "Amazon Pay ICICI Bank Credit Card Save ₹494 as cashback",
    amountPaise: 49400,
    code: null,
  });
  // The row that only advertises instalments is left out.
  assert.equal(offer.extras?.length, 4);
  assert.equal(offer.delivery?.chargePaise, 9900);
  assert.equal(offer.delivery?.pin, "400017");
});

test("empty, sign-in, blocked, check and changed", () => {
  assert.deepEqual(search(file("empty")), { state: "empty", at });
  const signIn = { state: "needs-user", why: "sign-in" };
  assert.deepEqual(search(file("signin")), signIn);
  assert.deepEqual(
    product(file("signin"), new URL("https://www.amazon.in/ax/claim?arb=x")),
    signIn,
  );
  assert.deepEqual(search(file("blocked")), { state: "blocked" });
  assert.deepEqual(
    product(
      '<html><body><form action="/errors/validateCaptcha"><input id="captchacharacters"></form></body></html>',
    ),
    { state: "needs-user", why: "check" },
  );
  assert.deepEqual(search(file("changed")), {
    state: "changed",
    code: "noPrices",
  });
});

test("damaged and unknown pages are changed, never empty or priced", () => {
  const unknown = "<html><body><h1>Deals</h1><p>₹99</p></body></html>";
  assert.deepEqual(search(unknown), { state: "changed", code: "noCards" });
  assert.deepEqual(product(unknown), { state: "changed", code: "noTitle" });
  const full = file("product");
  const cutOff = full.slice(0, full.indexOf('<div id="averageCustomer'));
  assert.equal(offersOf(product(cutOff))[0]?.inStock, null);
  assert.deepEqual(product(full.slice(0, full.indexOf('<div id="core'))), {
    state: "changed",
    code: "noBuyBox",
  });
  assert.deepEqual(
    product(full, new URL("https://www.amazon.in/dp/B0G2B2QVLL")),
    { state: "changed", code: "otherAsin" },
  );
  assert.deepEqual(
    search(file("search"), new URL("https://amazon.in.evil.test/s?k=a")),
    { state: "changed", code: "wrongHost" },
  );
});

test("a price of zero or a disagreement is no price", () => {
  const full = file("product");
  const [clash] = offersOf(product(full.replace('"16499.0"', '"15999.0"')));
  assert.deepEqual([clash?.pricePaise, clash?.audience], [null, null]);
  const [zero] = offersOf(
    product(full.replace('a-price-whole">16,499', 'a-price-whole">0')),
  );
  assert.equal(zero?.pricePaise, null);
});

test("only a signed-out page vouches for a public price", () => {
  const hidden = file("search").replace("navm_hdr_signin", "navm_hdr_other");
  assert.ok(offersOf(search(hidden)).every((o) => o.audience === null));
});

test("a bad card is dropped or repaired and the rest stay", () => {
  const card = (asin: string, title: string, extra = "") =>
    `<div data-component-type="s-search-result" data-asin="${asin}">
<div data-cy="title-recipe"><h2>${title}</h2></div>
<div data-cy="price-recipe"><span class="a-price"><span class="a-offscreen">₹10</span></span>${extra}</div></div>`;
  const offers = offersOf(
    search(
      card("TESTASIN01", "Mark\u200Eed \u0007title") +
        card("bad", "Bad id") +
        card("TESTASIN02", "") +
        card("TESTASIN03", "a".repeat(400)) +
        card(
          "TESTASIN04",
          "Two prices",
          '<span class="a-price"><span class="a-offscreen">₹12</span></span>',
        ),
    ),
  );
  assert.deepEqual(
    offers.map((o) => [o.key.storeProductId, o.title.length, o.pricePaise]),
    [
      ["TESTASIN01", 13, 1000],
      ["TESTASIN03", 300, 1000],
      ["TESTASIN04", 10, null],
    ],
  );
  assert.equal(offers[0]?.title, "Mark ed title");
});
