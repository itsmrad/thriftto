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

// Zero-width space, soft hyphen, word joiner, left-to-right mark.
const unseen = ["\u200B", "\u00AD", "\u2060", "\u200E"];

test("an invisible character between split digits never leaves a part", () => {
  for (const mark of unseen) {
    for (const inside of [
      `<h5><span>₹1</span>${mark}23</h5>`,
      `<h5><span>₹1</span>${mark}<span>23</span></h5>`,
      `<h5><span>₹1</span><span>${mark}23</span></h5>`,
      `<h5><span>₹1</span><i>${mark}</i>23</h5>`,
      `<h5><span>₹1${mark}</span><span>23</span></h5>`,
      `<h5><b><span>₹1</span>${mark}</b>23</h5>`,
      `<h5>₹1${mark}23</h5>`,
    ]) {
      for (const after of ["", "<span>with 1 Special Offer</span>"]) {
        const row = offersOf(
          search(good + card("test01", `<div>${inside}</div>${after}`)),
        )[1];
        for (const paise of [row?.pricePaise, row?.withOffers?.paise]) {
          assert.ok(
            paise == null || paise === 12300,
            `U+${mark.charCodeAt(0).toString(16)} ${inside}${after}: ${paise}`,
          );
        }
      }
    }
    // The product's offer line, which its data does not check.
    const read = product(
      file("product").replace(
        "<h4>₹123</h4>",
        `<h5><span>₹1</span>${mark}23</h5><span>with 1 Special Offer</span>`,
      ),
    );
    const row = offersOf(read)[0];
    assert.equal(row?.withOffers?.paise ?? 12300, 12300, mark);
  }
});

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

test("the words best price, wherever they stand, leave no price", () => {
  for (const inside of [
    "<span>Best price</span><h5>₹280</h5>",
    "<span>Best price <b>₹280</b></span>",
    "<div><h5>₹280</h5></div><p>BEST  PRICE</p>",
    "<h5>₹280</h5><span><b>Best</b> <b>price</b></span>",
    "<h5>₹280</h5><span>Best<!--$--> price</span>",
  ]) {
    const [, row] = offersOf(search(good + card("test01", inside)));
    assert.deepEqual(
      [row?.pricePaise, row?.withOffers?.paise],
      [null, 28000],
      inside,
    );
  }
  // Inside the price block, and drawn between the heading and it.
  for (const from of ["<h4>₹123</h4>", "</h1>"]) {
    const [offer] = offersOf(
      product(
        file("product").replace(
          from,
          from === "</h1>"
            ? `${from}<span>Best price</span>`
            : `<span>Best price</span>${from}`,
        ),
      ),
    );
    assert.deepEqual(
      [offer?.pricePaise, offer?.withOffers?.paise],
      [null, 12300],
      from,
    );
  }
});

test("a qualified amount is never the price with an offer", () => {
  for (const inside of [
    "<span>From</span><h5>₹123</h5><p>with 1 Special Offer</p>",
    "<span>From</span><h5>₹123</h5><p>Best price</p>",
    "<div><h5>₹123</h5><span>onwards</span></div><p>with 1 Special Offer</p>",
    "<span>Starting</span> <span>at</span><h5>₹123</h5><p>Best price</p>",
    "<span>From</span><!--$--><h5>₹123</h5><p>with 1 Special Offer</p>",
  ]) {
    const [, row] = offersOf(search(good + card("test01", inside)));
    assert.equal(row?.withOffers, null, inside);
  }
  const from = file("product").replace(
    "<h4>₹123</h4></div>",
    "<span>From</span><h4>₹123</h4></div><span>with 1 Special Offer</span>",
  );
  const [offer] = offersOf(product(from));
  assert.deepEqual([offer?.pricePaise, offer?.withOffers], [null, null]);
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

test("offer words anywhere on a card or in the price block leave no price", () => {
  const read = (inside: string) =>
    offersOf(search(good + card("test01", inside)))[1];
  for (const words of ["20% off", "Special Offer", "Use coupon"]) {
    const row = read(
      `<div><div><h5>₹123</h5></div></div><p></p><div><span>${words}</span></div>`,
    );
    assert.deepEqual([row?.pricePaise, row?.withOffers], [null, null], words);
  }
  const offered = read(
    "<div><div><h5>₹123</h5></div></div><p></p><div><span>with <b>1</b> Special Offer</span></div>",
  );
  assert.deepEqual(
    [offered?.pricePaise, offered?.withOffers],
    [null, { paise: 12300, text: "₹123 with 1 Special Offer" }],
  );
  // Free delivery is no offer, and neither is a word of the card's name.
  const plain = offersOf(
    search(
      card(
        "test01",
        "<p>Off Shoulder Top</p><div><h5>₹123</h5></div><p>Free Delivery</p>",
        "Off Shoulder Top",
      ),
    ),
  )[0];
  assert.equal(plain?.pricePaise, 12300);

  const page = (after: string) =>
    offersOf(
      product(
        file("product").replace(
          '<span title="Price Details">i</span>',
          `<span title="Price Details">i</span><div><span>${after}</span></div>`,
        ),
      ),
    )[0];
  assert.deepEqual(
    [page("20% off")?.pricePaise, page("20% off")?.withOffers],
    [null, null],
  );
  assert.equal(page("with 1 Special Offer")?.pricePaise, null);
  for (const words of ["with 1 Special Offer", "with 2 Offers"]) {
    const row = page(words);
    assert.equal(row?.pricePaise, null, words);
    assert.equal(row?.withOffers?.paise, 12300, words);
  }
  assert.equal(page("Free Delivery")?.pricePaise, 12300);
});

test("an amount cut off by the next element's digits is no price", () => {
  for (const inside of [
    "<h5><span>₹1</span><span>23</span></h5>",
    "<h5><span>₹1</span><!-- --><span>,234</span></h5>",
    "<h5>₹1</h5><span>.50</span>",
    "<h5><span>₹1</span>23</h5>",
    "<h5><span><span>₹1</span></span><span>23</span></h5>",
    "<h5><span>₹1</span> <span>23</span></h5>",
    "<h5><b><span>₹</span><span>1</span></b><!-- --><b></b> 23</h5>",
  ]) {
    const [, row] = offersOf(search(good + card("test01", inside)));
    assert.equal(row?.pricePaise, null, inside);
    const offered = offersOf(
      search(good + card("test01", `${inside}<p>with 1 Special Offer</p>`)),
    )[1];
    assert.equal(offered?.withOffers, null, inside);
  }
  // A rating in the next row is no part of the price.
  assert.deepEqual(
    pricesOf(card("test01", "<div><h5>₹123</h5></div><div>3.9</div>")),
    [["test01", 12300]],
  );
});

test("odd page data drops its field or row, never the page", () => {
  const full = file("product");
  const odd = '{"toString":1}';
  const swap = (from: string, to: string) =>
    offersOf(product(full.replace(from, to)))[0];
  // A second product block with such a code is left aside.
  const extra = `<script type="application/ld+json">{"@type":"Product","sku":${odd}}</script></head>`;
  assert.equal(swap("</head>", extra)?.pricePaise, 12300);
  assert.equal(swap('"ratingValue":4.2', `"ratingValue":${odd}`)?.rating, null);
  assert.equal(
    swap('"ratingValue":4.2', `"ratingValue":4.2,"bestRating":${odd}`)?.rating,
    null,
  );
  assert.equal(
    swap('"ratingCount":51', `"ratingCount":${odd}`)?.rating?.count,
    null,
  );
  assert.equal(swap('"InStock"', odd)?.inStock, null);
  // Encoded, such an address is longer than one may be.
  const long = `https://images.meesho.com/${"é".repeat(400)}.jpg`;
  assert.equal(
    swap("https://images.meesho.com/images/products/1/demo_512.jpg", long)
      ?.imageUrl,
    null,
  );
  const [row] = offersOf(
    search(
      `<a href="/demo/p/test01"><img alt="Demo" src="${long}"><h5>₹5</h5></a>`,
    ),
  );
  assert.equal(row?.imageUrl, null);
});

// No "special", no "off" and a row of its own: only "with … offers" says it.
const apart = "<p></p><div><span>with <b>2</b> bank offers</span></div>";

test("'with … offers' away from the amount still leaves no price", () => {
  const row = offersOf(
    search(
      good + card("test01", `<div><div><h5>₹123</h5></div></div>${apart}`),
    ),
  )[1];
  assert.equal(row?.pricePaise, null);
  const page = offersOf(
    product(
      file("product").replace(
        '<span title="Price Details">i</span>',
        `<span title="Price Details">i</span>${apart}`,
      ),
    ),
  )[0];
  assert.equal(page?.pricePaise, null);
});

test("one card of a product with offer words leaves no price on the other", () => {
  const plain = card("test01", "<h5>₹123</h5>");
  const offered = card(
    "test01",
    "<div><div><h5>₹123</h5></div></div><p></p><div><span>with 1 Special Offer</span></div>",
  );
  for (const cards of [plain + offered, offered + plain]) {
    const row = offersOf(search(good + cards))[1];
    assert.deepEqual(
      [row?.pricePaise, row?.withOffers?.paise],
      [null, 12300],
      cards,
    );
  }
});

test("a page full of the word 'with' is read quickly", () => {
  const hostile = card(
    "test01",
    `<h5>₹123</h5><div>${"with ".repeat(40_000)}</div>`,
  );
  const from = performance.now();
  offersOf(search(good + hostile));
  const took = performance.now() - from;
  assert.ok(took < 3000, `${Math.round(took)} ms`);
});
