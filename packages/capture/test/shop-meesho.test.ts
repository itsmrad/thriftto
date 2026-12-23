import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { offerSchema, pageReadSchema } from "@thriftto/core/shop";
import { parseHTML } from "linkedom";
import {
  type MeeshoRead,
  readMeeshoProduct,
  readMeeshoSearch,
} from "../dist/parsers/shop-meesho.js";

const at = "2026-12-23T12:00:00.000Z";
const searchUrl = new URL("https://www.meesho.com/search?q=kurti");
const productUrl = new URL("https://www.meesho.com/s/p/zz11aa");

const file = (name: string) =>
  readFileSync(
    new URL(`./fixtures/shop-meesho-${name}.html`, import.meta.url),
    "utf8",
  );
const parse = (html: string) =>
  parseHTML(html.includes("<html") ? html : `<html><body>${html}</body></html>`)
    .document as unknown as Document;
const search = (html: string, url = searchUrl) =>
  readMeeshoSearch(parse(html), url, at);
const product = (html: string, url = productUrl) =>
  readMeeshoProduct(parse(html), url, at);

/** Every offer passes core's schema on its own, and so does the page. */
function offersOf(read: MeeshoRead) {
  assert.ok(read.state === "ok", JSON.stringify(read));
  for (const offer of read.data.offers) offerSchema.parse(offer);
  pageReadSchema.parse(read.data);
  return read.data.offers;
}

const changed = (code: string) => ({ state: "changed", code });
const signIn = { state: "needs-user", why: "sign-in" };

test("search cards: code, name, price, and only the product's own rating", () => {
  const read = search(file("search"));
  const offers = offersOf(read);
  assert.deepEqual(
    offers.map((o) => [
      o.key.storeProductId,
      o.title,
      o.pricePaise,
      o.withOffers?.paise ?? null,
      o.imageUrl,
    ]),
    [
      [
        "zz11aa",
        "Demo Teal Kurti",
        12300,
        null,
        "https://images.meesho.com/images/products/1/demo_512.jpg",
      ],
      [
        "zz22bb",
        "Demo Blue Kurti",
        123400,
        null,
        "https://images.meesho.com/images/products/2/demo_512.jpg",
      ],
      // A picture from another host is left out, not the card.
      ["zz33cc", "Demo Red Kurti", 9950, null, null],
    ],
  );
  const [first, second] = offers;
  assert.equal(first?.url, "https://www.meesho.com/s/p/zz11aa");
  assert.deepEqual(first?.rating, { outOf5: 4.1, count: 87 });
  assert.equal(second?.rating, null);
  assert.ok(
    offers.every(
      (o) =>
        o.sponsored === null &&
        o.audience === null &&
        o.inStock === null &&
        o.seen.method === "dom",
    ),
  );
  assert.equal(read.state === "ok" && read.data.cardsSeen, 3);
});

const card = (code: string, inside: string, name = "Demo Thing") =>
  `<a href="/demo/p/${code}"><img alt="${name}">${inside}</a>`;
const good = card("good00", "<h5>₹10</h5>");
const pricesOf = (html: string) =>
  offersOf(search(html)).map((o) => [o.key.storeProductId, o.pricePaise]);

test("a card without one plain amount has no price", () => {
  for (const inside of [
    "<h5>₹123 onwards</h5>",
    "<div><h5>₹123</h5><span>20% off</span></div>",
    "<div><h5>₹123</h5><span>Offer</span></div>",
    "<h5>₹123</h5><span>onwards</span>",
    "<div><h5>₹123</h5></div><span>with 1 Special Offer</span>",
    "<span>From</span><h5>₹123</h5>",
    "<h5>₹123</h5><p>₹456</p>",
    "<h5>₹123</h5><p>+₹45 delivery</p>",
    "<h5>₹1,23</h5>",
    "<h5>₹1.5 lakh</h5>",
    "<h5>₹0</h5>",
    "<h5>₹123 - ₹456</h5>",
    "<h5>Price on the next page</h5>",
    "<h5><span>₹</span></h5>",
  ]) {
    assert.deepEqual(
      pricesOf(good + card("test01", inside)),
      [
        ["good00", 1000],
        ["test01", null],
      ],
      inside,
    );
  }
  assert.deepEqual(pricesOf(card("test01", "<h5>₹<!-- -->1,23,499</h5>")), [
    ["test01", 12349900],
  ]);
});

test("a second amount leaves no price; an offer's own goes beside it", () => {
  const [best, only] = offersOf(
    search(
      card("test01", "<div><h5>₹300</h5></div><p>Best price ₹280</p>") +
        card("test02", "<h6>₹300 with coupon</h6>") +
        good,
    ),
  );
  assert.deepEqual([best?.pricePaise, best?.withOffers?.paise], [null, 28000]);
  assert.deepEqual([only?.pricePaise, only?.withOffers?.paise], [null, 30000]);
});

test("a rating needs the product's star and its reviews, never the supplier's", () => {
  const badge = (label: string, star: string, after: string) =>
    `<div><span label="${label}"><img alt="Star" src="/assets/svgicons/${star}"></span><span>${after}</span></div>`;
  const ratingOf = (inside: string) =>
    offersOf(search(card("test01", `<h5>₹5</h5>${inside}`)))[0]?.rating;
  assert.deepEqual(ratingOf(badge("4.0", "star.svg", "1,034 Reviews")), {
    outOf5: 4,
    count: 1034,
  });
  for (const inside of [
    badge("3.9", "starBlueBase.svg", "34 Reviews"),
    badge("3.9", "star.svg", "Supplier"),
    badge("3.9", "star.svg", "New"),
    badge("3.9", "star.svg", "34 Reviews</span><span>Supplier"),
    badge("5.5", "star.svg", "34 Reviews"),
  ]) {
    assert.equal(ratingOf(inside), null, inside);
  }
  // The icon's "Star" is never the card's name.
  assert.deepEqual(
    search(
      `<a href="/demo/p/test01">${badge("4.0", "star.svg", "2 Reviews")}</a>`,
    ),
    changed("noCards"),
  );
});

test("sold out has no price, and a page of only sold out cards is read", () => {
  const gone = card("test01", "<h5>₹123</h5><p>Sold out</p>");
  const [offer] = offersOf(search(gone));
  assert.deepEqual([offer?.pricePaise, offer?.inStock], [null, false]);
});

test("links that are not this shop's products are no cards", () => {
  const away = card("away00", "<h5>₹1</h5>").replace(
    'href="',
    'href="https://shop.example',
  );
  const plain = card("plain0", "<h5>₹1</h5>").replace(
    'href="',
    'href="http://www.meesho.com',
  );
  const list = '<a href="/demo/p/kurtis/more"><img alt="More">₹1</a>';
  assert.deepEqual(pricesOf(away + plain + list + good), [["good00", 1000]]);
  assert.deepEqual(search(away), changed("noCards"));
});

test("two cards of one product agree or have no price", () => {
  assert.deepEqual(pricesOf(card("good00", "") + good), [["good00", 1000]]);
  const read = search(good + card("good00", "<h5>₹11</h5>"));
  assert.deepEqual(read, changed("noPrices"));
  const other = search(
    card("test01", "<h5>₹9</h5>") + good + card("good00", "<h5>₹11</h5>"),
  );
  assert.deepEqual(
    offersOf(other).map((o) => o.pricePaise),
    [900, null],
  );
  assert.equal(
    other.state === "ok" && other.data.flags[0]?.code,
    "priceAmbiguous",
  );
});

test("a nameless card is flagged and the rest stay", () => {
  const read = search(
    `<a href="/demo/p/noname"><h5>₹5</h5></a>${card("test01", "", "a".repeat(400))}${good}`,
  );
  const offers = offersOf(read);
  assert.deepEqual(
    offers.map((o) => o.title.length),
    [300, 10],
  );
  assert.equal(
    read.state === "ok" && read.data.flags[0]?.code,
    "missingProductId",
  );
});

test("a huge page is read only so far", () => {
  const many = Array.from({ length: 450 }, (_, i) =>
    card(`n${String(i).padStart(5, "0")}`, "<h5>₹10</h5>"),
  ).join("");
  assert.equal(offersOf(search(many)).length, 400);
});

test("search: other pages, sign-in, check, refusal and empty-looking", () => {
  assert.deepEqual(search(file("changed")), changed("noCards"));
  assert.deepEqual(search(file("blocked")), { state: "blocked" });
  assert.deepEqual(search('<div id="sec-if-cpt-container"></div>'), {
    state: "needs-user",
    why: "check",
  });
  // Such markup beside real cards stops nothing.
  assert.equal(search(`${good}<div id="sec-cpt-if"></div>`).state, "ok");
  assert.deepEqual(
    search("", new URL("https://www.meesho.com/auth?redirect=x")),
    signIn,
  );
  assert.deepEqual(
    search(good, new URL("https://meesho.com.example/search?q=a")),
    changed("wrongHost"),
  );
  assert.deepEqual(
    search(good, new URL("https://www.meesho.com/kurtis/pl/abc")),
    changed("notSearch"),
  );
  assert.deepEqual(
    search(`<h5>Sorry! No products found</h5>${good}`),
    changed("looksEmpty"),
  );
  assert.deepEqual(search("<p>₹99</p>"), changed("noCards"));
});

test("product page: ld+json, the seller is no brand", () => {
  const [offer] = offersOf(product(file("product")));
  assert.deepEqual(
    [
      offer?.title,
      offer?.pricePaise,
      offer?.inStock,
      offer?.seller,
      offer?.attributes.brand,
      offer?.delivery,
      offer?.seen.method,
    ],
    ["Demo Lace Kurti", 12300, true, "Demo Seller", null, null, "jsonld"],
  );
  assert.deepEqual(offer?.rating, { outOf5: 4.2, count: 51 });
  assert.deepEqual(offer?.variants, [
    { key: null, options: { size: "S" }, inStock: null },
    { key: null, options: { size: "XL" }, inStock: null },
  ]);
  assert.equal(
    offer?.imageUrl,
    "https://images.meesho.com/images/products/1/demo_512.jpg",
  );
});

test("product page: only the product in the address, only a certain price", () => {
  const full = file("product");
  const swap = (from: string, to: string) => {
    assert.ok(full.includes(from), from);
    return product(full.replace(from, to));
  };
  assert.deepEqual(
    product(full, new URL("https://www.meesho.com/s/p/zz99zz")),
    changed("otherSku"),
  );
  assert.deepEqual(swap('"sku":"zz11aa",', ""), changed("otherSku"));
  assert.deepEqual(
    swap('"@type":"Product"', '"@type":"Thing"'),
    changed("noProduct"),
  );
  for (const [from, to] of [
    ['"INR"', '"USD"'],
    ['"price":123', '"price":0'],
    ['"price":123', '"price":"123 onwards"'],
    ['"price":123', '"price":1e21'],
    ['"price":123', '"lowPrice":123'],
    // The screen disagrees with the data, or shows none, or two.
    ["<h4>₹123</h4>", "<h4>₹124</h4>"],
    ["<h4>₹123</h4>", "<h4>123</h4>"],
    ["<h4>₹123</h4>", "<h4>₹123</h4><h4>₹150</h4>"],
    ["<h4>₹123</h4>", "<h4>₹123</h4><span>with offer</span>"],
    ["<h1>Demo Lace Kurti</h1>", "<h2>Demo Lace Kurti</h2>"],
  ] as const) {
    assert.deepEqual(swap(from, to), changed("noPrice"), to);
  }
  // Two offers of one product that disagree.
  assert.deepEqual(
    product(
      full.replace(
        /"offers":(\{[^}]*\})/,
        '"offers":[{"price":99,"priceCurrency":"INR"},$1]',
      ),
    ),
    changed("noPrice"),
  );
  const gone = offersOf(swap("InStock", "OutOfStock"))[0];
  assert.deepEqual([gone?.pricePaise, gone?.inStock], [null, false]);
  assert.equal(
    offersOf(swap('"price":123', '"price":"123.00"'))[0]?.pricePaise,
    12300,
  );
  assert.equal(offersOf(swap("Demo Seller", "s".repeat(200)))[0]?.seller, null);
  assert.equal(
    offersOf(swap('"ratingValue":4.2', '"ratingValue":4,"bestRating":10'))[0]
      ?.rating,
    null,
  );
  assert.deepEqual(swap('"name":"Demo Lace Kurti",', ""), changed("noTitle"));
});

test("product page: two products of one code must agree", () => {
  const full = file("product");
  const block =
    /<script type="application\/ld\+json">\{[^\n]*"Product"[^\n]*<\/script>/.exec(
      full,
    )?.[0] as string;
  const twice = (second: string) =>
    product(full.replace(block, `${block}${second}`));
  assert.equal(twice(block).state, "ok");
  assert.deepEqual(
    twice(block.replace('"price":123', '"price":124')),
    changed("noPrice"),
  );
  // Another product's block beside it, or a broken one, changes nothing.
  assert.equal(
    offersOf(twice(block.replace("zz11aa", "zz99zz").replace("123", "1")))[0]
      ?.pricePaise,
    12300,
  );
  assert.equal(
    twice('<script type="application/ld+json">{oops</script>').state,
    "ok",
  );
});

test("product page: inherited values and oversized data are not read", () => {
  const full = file("product").replace('"priceCurrency":"INR",', "");
  const proto = Object.prototype as { priceCurrency?: string };
  proto.priceCurrency = "INR";
  try {
    assert.deepEqual(product(full), changed("noPrice"));
  } finally {
    delete proto.priceCurrency;
  }
  const huge = file("product").replace("Demo Seller", "s".repeat(200_000));
  assert.deepEqual(product(huge), changed("noProduct"));
});

test("product: sign-in, refusal and other addresses", () => {
  assert.deepEqual(product("", new URL("https://www.meesho.com/auth")), signIn);
  assert.deepEqual(product(file("blocked")), { state: "blocked" });
  assert.deepEqual(
    product(file("product"), new URL("https://evil.example/s/p/zz11aa")),
    changed("wrongHost"),
  );
  assert.deepEqual(product(file("product"), searchUrl), changed("notProduct"));
});
