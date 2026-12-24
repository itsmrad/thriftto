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
// Bare fragments become an English page, as the store's own pages are.
const parse = (html: string) =>
  parseHTML(
    html.includes("<html")
      ? html
      : `<html lang="en-in"><body>${html}</body></html>`,
  ).document as unknown as Document;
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

test("an invisible character in an offer's saving never leaves a part", () => {
  for (const mark of ["\u200B", "\u00AD", "\u2060", "\u200E"]) {
    const offer = offersOf(
      product(file("product").replace("Save ₹494", `Save ₹4${mark}94`)),
    )[0];
    assert.ok(
      [null, 49400].includes(offer?.extras?.[0]?.amountPaise ?? null),
      `U+${mark.charCodeAt(0).toString(16)}: ${offer?.extras?.[0]?.amountPaise}`,
    );
  }
});

test("half a character costs its mark, never the page", () => {
  const title = "Redmi \uD800 phone";
  const doc = parse(file("product"));
  (doc.querySelector("#productTitle, #title") as Element).textContent = title;
  const read = readAmazonProduct(doc, productUrl, at);
  assert.equal(offersOf(read)[0]?.title, "Redmi phone");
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
      '<html lang="en-in"><body><form action="/errors/validateCaptcha"><input id="captchacharacters"></form></body></html>',
    ),
    { state: "needs-user", why: "check" },
  );
  assert.deepEqual(search(file("changed")), {
    state: "changed",
    code: "noPrices",
  });
});

test("damaged and unknown pages are changed, never empty or priced", () => {
  const unknown =
    '<html lang="en-in"><body><h1>Deals</h1><p>₹99</p></body></html>';
  assert.deepEqual(search(unknown), { state: "changed", code: "noCards" });
  assert.deepEqual(product(unknown), { state: "changed", code: "noTitle" });
  const full = file("product");
  for (const part of ['<div id="core', '<div id="averageCustomer']) {
    assert.deepEqual(product(full.slice(0, full.indexOf(part))), {
      state: "changed",
      code: "noPrice",
    });
  }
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
  const noPrice = { state: "changed", code: "noPrice" };
  for (const [from, to] of [
    ['"16499.0"', '"15999.0"'],
    ['"16499.0"', '"0.0"'],
    ['a-price-whole">16,499', 'a-price-whole">0'],
    [
      '<span class="a-offscreen"> </span>',
      '<span class="a-offscreen">₹1</span>',
    ],
    // A renamed price block is a changed page, not a product without a price.
    ["priceToPay ", "amountDue "],
    ["corePriceDisplay_mobile", "coreAmount_mobile"],
  ] as const) {
    assert.deepEqual(product(full.replace(from, to)), noPrice, to);
  }
});

const hiddenAmount = /<input[^>]*customerVisiblePrice[^>]*>/;
const paisePage = () =>
  file("product")
    .replace(
      'a-price-whole">16,499</span>',
      'a-price-whole">16,499<span class="a-price-decimal">.</span></span><span class="a-price-fraction">50</span>',
    )
    .replace('"16499.0"', '"16499.5"');

test("paise are read, and an unreadable fraction is no price", () => {
  const [mobile] = offersOf(product(paisePage().replace(hiddenAmount, "")));
  assert.equal(mobile?.pricePaise, 1649950);
  assert.equal(offersOf(product(paisePage()))[0]?.pricePaise, 1649950);
  assert.deepEqual(
    product(paisePage().replace('fraction">50', 'fraction">5O')),
    { state: "changed", code: "noPrice" },
  );
});

test("a product page must name its own variant to have a price", () => {
  const unnamed = file("product").replace(/<input[^>]*\[asin\][^>]*>/, "");
  assert.deepEqual(
    product(unnamed, new URL("https://www.amazon.in/dp/B0G2B2QVLL")),
    { state: "changed", code: "noPrice" },
  );
});

test("a page that says it is out of stock has no price", () => {
  const full = file("product");
  for (const notice of [
    '<div id="outOfStock">Currently unavailable.</div>',
    '<div id="availability">Temporarily out of stock.</div>',
  ]) {
    const [offer] = offersOf(
      product(full.replace("<body>", `<body>${notice}`)),
    );
    assert.deepEqual([offer?.inStock, offer?.pricePaise], [false, null]);
  }
  // Still the answer when the page stops right after saying so.
  const half = full.slice(0, full.indexOf('<div id="core'));
  const [offer] = offersOf(
    product(`${half}<div id="outOfStock">Currently unavailable.</div>`),
  );
  assert.deepEqual([offer?.inStock, offer?.pricePaise], [false, null]);
});

/** A card as the store draws it, with each amount in the page twice. */
const price = (amount: string, drawn = amount) =>
  `<span class="a-price"><span class="a-offscreen">${amount}</span><span aria-hidden="true">${drawn}</span></span>`;
const card = (
  asin: string,
  prices: string,
  { title = "Kettle", delivery = "", marks = "" } = {},
) =>
  `<div data-component-type="s-search-result" data-asin="${asin}" class="${marks}">
<div data-cy="title-recipe"><h2>${title}</h2></div>
<div data-cy="price-recipe">${prices}</div>
<div data-cy="delivery-recipe">${delivery}</div>
<div data-cy="add-to-cart">Add to cart</div></div>`;
const pricesOf = (html: string) =>
  offersOf(search(html)).map((o) => [o.key.storeProductId, o.pricePaise]);
const good = card("TESTASIN00", price("₹10"));

test("text that names no exact amount gives no price", () => {
  const inexact = [
    price("₹1.5 lakh"),
    price("₹1 Crore"),
    price("₹16 499"),
    price("₹16,4"),
    price("From ₹16,499"),
    price("₹16,499 - ₹18,999"),
    `<span>From</span>${price("₹16,499")}`,
    `${price("₹1.5")} <span>lakh</span>`,
    price("₹16,499", "₹16,49"),
  ];
  for (const prices of inexact) {
    assert.deepEqual(
      pricesOf(good + card("TESTASIN01", prices)),
      [
        ["TESTASIN00", 1000],
        ["TESTASIN01", null],
      ],
      prices,
    );
  }
  assert.deepEqual(pricesOf(card("TESTASIN01", price("₹1,23,499.50"))), [
    ["TESTASIN01", 12349950],
  ]);
});

test("another seller's price is not the card's price", () => {
  const other = card(
    "TESTASIN01",
    `<span>No featured offers available</span>${price("₹9,000")}`,
  );
  assert.deepEqual(pricesOf(good + other), [
    ["TESTASIN00", 1000],
    ["TESTASIN01", null],
  ]);
});

test("cards that share an id: the unpaid, priced one wins", () => {
  const paid = card("TESTASIN01", price("₹12"), { marks: "AdHolder" });
  const usual = card("TESTASIN01", price("₹10"));
  const bare = card("TESTASIN01", "");
  for (const page of [
    paid + usual,
    usual + paid,
    bare + usual,
    paid + bare + usual,
  ]) {
    assert.deepEqual(pricesOf(page), [["TESTASIN01", 1000]]);
  }
  // A paid card never prices a product whose own card shows nothing.
  assert.deepEqual(pricesOf(good + paid + bare), [
    ["TESTASIN00", 1000],
    ["TESTASIN01", null],
  ]);
  const read = search(good + usual + card("TESTASIN01", price("₹11")));
  assert.equal(offersOf(read)[1]?.pricePaise, null);
  assert.equal(
    read.state === "ok" && read.data.flags[0]?.code,
    "priceAmbiguous",
  );
});

test("no price on any card is changed unless every card says unavailable", () => {
  const gone = card("TESTASIN01", "", { delivery: "Currently unavailable." });
  const unread = card("TESTASIN02", "");
  assert.deepEqual(search(gone + unread), {
    state: "changed",
    code: "noPrices",
  });
  assert.deepEqual(pricesOf(gone), [["TESTASIN01", null]]);
  const soldOut = card("TESTASIN01", "", {
    delivery: "Temporarily out of stock.",
  });
  assert.equal(offersOf(search(soldOut))[0]?.inStock, false);
  const renamed = file("search").replaceAll("price-recipe", "cost-recipe");
  assert.deepEqual(search(renamed), { state: "changed", code: "noPrices" });
});

test("free delivery with a condition has no charge", () => {
  for (const delivery of [
    "FREE delivery when you spend ₹499",
    "FREE delivery on purchases of ₹499",
    "₹1 499 delivery",
  ]) {
    const page = card("TESTASIN01", price("₹10"), { delivery });
    assert.equal(offersOf(search(page))[0]?.delivery?.chargePaise, null);
  }
});

test("other search and sign-in addresses, and suggestions under no results", () => {
  for (const path of ["/s/ref=nb_sb_noss?k=a", "/-/hi/s?k=a"]) {
    assert.equal(
      search(good, new URL(path, "https://www.amazon.in")).state,
      "ok",
    );
  }
  for (const path of ["/ap/cvf/request", "/ap/mfa"]) {
    assert.deepEqual(search("", new URL(path, "https://www.amazon.in")), {
      state: "needs-user",
      why: "sign-in",
    });
  }
  const suggested = file("empty").replace("</body>", `${good}</body>`);
  assert.deepEqual(search(suggested), { state: "empty", at });
});

test("an absurd spec value is unread and the page survives", () => {
  const [offer] = offersOf(
    product(file("product").replace("4 GB", `${"9".repeat(400)} GB`)),
  );
  assert.equal(offer?.attributes.ramGb, null);
});

/** Every amount a read shows, as money or as wording, by product id. */
function money(read: AmazonRead) {
  if (read.state !== "ok") return [];
  return read.data.offers.map((o) => ({
    id: o.key.storeProductId,
    amounts: [
      o.pricePaise !== null && `price ${o.pricePaise}`,
      o.mrpPaise !== null && `mrp ${o.mrpPaise}`,
      o.delivery?.chargePaise != null && `charge ${o.delivery.chargePaise}`,
      o.delivery?.dateText?.includes("₹") && o.delivery.dateText,
      ...(o.extras ?? []).map((e) => `${e.amountPaise} ${e.text}`),
    ].filter((v): v is string => !!v),
  }));
}

/** A page that stops at any point shows only what the whole page shows. */
function cutsSafely(
  html: string,
  read: (part: string) => AmazonRead,
  priced = true,
) {
  const whole = new Map(money(read(html)).map((o) => [o.id, o.amounts]));
  assert.equal(
    [...whole.values()].some((a) => a.some((v) => /^price/.test(v))),
    priced,
  );
  // Parsing every prefix is slow: every offset where an amount is drawn or
  // repeated, every 50th elsewhere.
  const blocks = [
    ...html.matchAll(
      /data-cy="price-recipe"[\s\S]*?data-cy="delivery-recipe"|id="corePriceDisplay[\s\S]*?id="averageCustomer|<input[^>]*customerVisiblePrice[^>]*>|a-price-whole[\s\S]{0,80}|₹[^<]{0,20}/g,
    ),
  ].map((m) => [m.index, m.index + m[0].length] as const);
  for (let end = 0; end < html.length; end++) {
    if (end % 50 && !blocks.some(([a, b]) => end >= a && end <= b)) continue;
    for (const { id, amounts } of money(read(html.slice(0, end)))) {
      for (const amount of amounts) {
        assert.ok(
          whole.get(id)?.includes(amount),
          `${id}: ${amount} from a page cut after ${html.slice(end - 60, end)}`,
        );
      }
    }
  }
}

test("a search page cut anywhere never shows another amount", () => {
  const full = file("search");
  cutsSafely(full, search);
  // The first card again, with paise.
  cutsSafely(
    full
      .slice(0, full.indexOf('data-asin="B0GVG27VS7"'))
      .replaceAll("₹16,499</span>", "₹16,499.50</span>")
      .replace(
        'a-price-whole">16,499</span>',
        'a-price-whole">16,499<span class="a-price-decimal">.</span></span><span class="a-price-fraction">50</span>',
      ),
    search,
  );
});

test("a product page cut anywhere never shows another amount", () => {
  const desktop = file("product").replace(
    '<span class="a-offscreen"> </span>',
    '<span class="a-offscreen">₹16,499.00</span>',
  );
  for (const page of [file("product"), paisePage(), desktop]) {
    cutsSafely(page, product);
    cutsSafely(page.replace(hiddenAmount, ""), product);
  }
  // Out of stock, said only below a price with every copy and the page's id.
  for (const notice of [
    '<div id="outOfStock">Currently unavailable.</div>',
    '<div id="availability">Temporarily out of stock.</div>',
  ]) {
    cutsSafely(
      desktop
        .replace(/<input id="add-to-cart-button"[^>]*>/, "")
        .replace("</body>", `${notice}</body>`),
      product,
      false,
    );
  }
});
test("a product page with two different amounts has no price", () => {
  const full = file("product");
  const second = (amount: string) =>
    full.replace(
      '<span id="taxInclusiveMessage"',
      `<span>-</span><span class="a-price"><span aria-hidden="true">${amount}</span></span><span id="taxInclusiveMessage"`,
    );
  assert.equal(offersOf(product(second("₹16,499")))[0]?.pricePaise, 1649900);
  assert.deepEqual(product(second("₹18,999")), {
    state: "changed",
    code: "noPrice",
  });
});

test("a page that is not in English is changed", () => {
  for (const [name, read] of [
    ["search", search],
    ["product", product],
  ] as const) {
    const hindi = file(name).replace('lang="en-in"', 'lang="hi-in"');
    assert.deepEqual(read(hindi), { state: "changed", code: "language" });
  }
});

test("a product title is not the no-results heading", () => {
  const title = card("TESTASIN01", price("₹10"), {
    title: "No Results for Love",
  });
  assert.deepEqual(
    pricesOf(`<span data-component-type="s-search-results">${title}</span>`),
    [["TESTASIN01", 1000]],
  );
});

test("only a signed-out page vouches for a public price", () => {
  const hidden = file("search").replace("navm_hdr_signin", "navm_hdr_other");
  assert.ok(offersOf(search(hidden)).every((o) => o.audience === null));
});

test("a bad card is dropped or repaired and the rest stay", () => {
  const offers = offersOf(
    search(
      card("TESTASIN01", price("₹10"), { title: "Mark\u200Eed \u0007title" }) +
        card("bad", price("₹10"), { title: "Bad id" }) +
        card("TESTASIN02", price("₹10"), { title: "" }) +
        card("TESTASIN03", price("₹10"), { title: "a".repeat(400) }) +
        card("TESTASIN04", price("₹10") + price("₹12"), {
          title: "Two prices",
        }),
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
