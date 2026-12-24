import assert from "node:assert/strict";
import { test } from "node:test";
import { offerSchema, pageReadSchema } from "@thriftto/core/shop";
import { parseHTML } from "linkedom";
import {
  type FlipkartRead,
  readFlipkartProduct,
  readFlipkartSearch,
} from "../dist/parsers/shop-flipkart.js";

const at = "2026-12-24T12:00:00.000Z";
const SEARCH = "https://www.flipkart.com/search?q=demo+earbuds";
/** Made-up product codes: sixteen letters and digits. */
const id = (n: number) => `ACCDEMO${String(n).padStart(9, "0")}`;
const productUrl = `https://www.flipkart.com/product/p/itm?pid=${id(1)}`;
const parse = (body: string, head = "") =>
  parseHTML(
    `<!doctype html><html><head>${head}</head><body>${body}</body></html>`,
  ).document as unknown as Document;
const search = (body: string, { url = SEARCH, state = {}, head = "" } = {}) =>
  readFlipkartSearch(parse(body, head), new URL(url), at, state);

/** Every offer passes core's schema on its own, and so does the page. */
function offersOf(read: FlipkartRead) {
  assert.ok(read.state === "ok", JSON.stringify(read));
  for (const offer of read.data.offers) offerSchema.parse(offer);
  pageReadSchema.parse(read.data);
  return read.data.offers;
}
const changed = (code: string) => ({ state: "changed", code });
const PAIR = "<div>₹111</div><div>₹222</div><div><span>50% off</span></div>";
const AD_SVG = '<svg width="62" height="18"></svg>';

/** One card as a desktop browser was seen to draw it, with made-up goods. */
function card(
  n: number,
  {
    price = PAIR,
    after = "<div>Bank Offer</div>",
    name = "Demo Sound True Wireless Earbuds",
    svg = "",
    tkid = "x",
    image = "https://rukminim2.flixcart.com/image/612/612/demo.jpeg?q=70",
    more = "",
  } = {},
) {
  const href = `/demo/p/itmaaa${n}?pid=${id(n)}&amp;lid=L${n}&amp;fm=organic${more}`;
  return `<div data-id="${id(n)}"><div data-tkid="1"><a href="${href}"><div data-tkid="${tkid}"><img alt="${name}" src="${image}"></div></a><div>${svg}</div><a title="${name}" href="${href}">Demo So...</a><div>Black, In the Ear</div><div><span id="productRating_${n}"><div>4.2</div></span><span>(1,083)</span></div><a href="${href}"><div>${price}</div></a>${after}</div></div>`;
}
const good = card(9);
/** The price of a card beside a good one. */
function second(body: string) {
  const offers = offersOf(search(good + body));
  assert.equal(offers[0]?.pricePaise, 11100);
  return offers[1];
}

test("drawn cards: code, name, price, MRP, rating and picture", () => {
  const read = search(card(1) + card(2, { price: "<div>₹1,234</div>" }));
  const [first, other] = offersOf(read);
  assert.deepEqual(first?.key, {
    store: "flipkart",
    storeProductId: id(1),
    variantKey: "",
  });
  assert.equal(first?.url, productUrl);
  assert.equal(first?.title, "Demo Sound True Wireless Earbuds");
  assert.deepEqual([first?.pricePaise, first?.mrpPaise], [11100, 22200]);
  assert.deepEqual([other?.pricePaise, other?.mrpPaise], [123400, null]);
  assert.deepEqual(first?.rating, { outOf5: 4.2, count: 1083 });
  assert.equal(
    first?.imageUrl,
    "https://rukminim2.flixcart.com/image/612/612/demo.jpeg",
  );
  assert.deepEqual(
    [first?.audience, first?.inStock, first?.withOffers, first?.seen.method],
    [null, null, null, "dom"],
  );
  assert.equal(read.state === "ok" && read.data.cardsSeen, 2);
});

test("either sign of an ad counts, and no sign proves nothing", () => {
  const offers = offersOf(
    search(
      card(1, { svg: AD_SVG }) +
        card(2, { tkid: "ADVIEW_1" }) +
        card(3, { svg: '<svg width="16" height="16"></svg>' }),
    ),
  );
  assert.deepEqual(
    offers.map((o) => o.sponsored),
    [true, true, null],
  );
});

test("a card without one proven amount has no price", () => {
  for (const price of [
    // The discount doesn't fit, or stands alone, or is missing.
    "<div>₹111</div><div>₹222</div><div>40% off</div>",
    "<div>₹111</div><div>50% off</div>",
    "<div>₹111</div><div>Free delivery</div><div>50% off</div>",
    "<div>₹111</div><div>₹222</div>",
    "<div>₹111</div><div>Free delivery</div><div>₹222</div>",
    "<div>₹111</div><div>₹222</div><div>₹333</div><div>50% off</div>",
    // Run together, as in the page's plain text.
    "<div>₹111₹22250% off</div>",
    "<div>₹111</div><div>₹222<span>50% off</span></div>",
    // Not the price itself.
    "<div>From</div><div>₹111</div>",
    "<div>₹111 onwards</div>",
    "<div>₹111</div><div>onwards</div>",
    "<div>₹111</div><div>/month</div>",
    "<div>₹111 - ₹222</div>",
    "<div>MRP:</div><div>₹111</div>",
    "<div>₹1,11</div>",
    "<div>₹1.5 lakh</div>",
    "<div>₹0</div>",
    "<div>₹</div>",
    // Digits in elements of their own.
    "<div>₹1</div><div>11</div>",
    "<div>₹1</div><div>,111</div>",
    "<div>₹1</div><div>11</div><div>₹222</div><div>50% off</div>",
    "<div>₹111</div><div>₹2</div><div>22</div><div>50% off</div>",
    "<div>₹111</div><div>₹222</div><div>5</div><div>0% off</div>",
  ])
    assert.equal(second(card(1, { price }))?.pricePaise, null, price);
});

test("an invisible character between split digits never leaves a part", () => {
  for (const mark of ["\u200B", "\u00AD", "\u2060", "\u200E", "\uFE0F"])
    for (const inside of [
      `<div>₹1${mark}23</div>`,
      `<div><span>₹1</span>${mark}23</div>`,
      `<div><span>₹1</span>${mark}<span>23</span></div>`,
      `<div><span>₹1</span><span>${mark}23</span></div>`,
      `<div><span>₹1${mark}</span><i>${mark}</i><span>23</span></div>`,
    ])
      for (const rest of ["", "<div>₹246</div><div>50% off</div>"]) {
        const row = second(card(1, { price: inside + rest }));
        assert.ok(
          [null, 12300].includes(row?.pricePaise ?? null),
          `U+${mark.charCodeAt(0).toString(16)} ${inside}: ${row?.pricePaise}`,
        );
      }
});

test("an amount that needs an offer goes beside the price, never into it", () => {
  const read = (price: string, after = "") => {
    const row = second(card(1, { price, after }));
    return [row?.pricePaise, row?.withOffers?.paise ?? null];
  };
  const less = "<div>₹99 with Bank offer</div>";
  assert.deepEqual(read(PAIR, less), [11100, 9900]);
  assert.deepEqual(
    read(PAIR, "<div>₹99</div><div>with 2 offers</div>"),
    [11100, 9900],
  );
  assert.deepEqual(read("<div>₹99</div><div>with 2 offers</div>"), [
    null,
    9900,
  ]);
  // Which amount the words mean isn't said, or it is the price itself.
  for (const after of [
    "<div>Price with offers</div>",
    "<div>Best price</div>",
    "<div>Coupon applied</div>",
    "<div>₹111 with Bank offer</div>",
  ])
    assert.equal(read(PAIR, after)[0], null, after);
  // Other amounts say what they are, and change nothing. Nor does the name.
  for (const after of [
    "<div>Demo Sound True Wireless Earbuds</div><style>₹</style>",
    "<div>Upto ₹50 Off on Exchange</div>",
    "<div>₹40 delivery</div>",
    "<div>Save extra with combo</div>",
  ])
    assert.deepEqual(read(PAIR, after), [11100, null], after);
  assert.equal(read(PAIR, "<div>Pay ₹20 now</div>")[0], null);
});

test("two offers with different amounts: the price stays, no offer is named", () => {
  const after = (last: number) =>
    `<div>₹99 with Bank offer</div><div>₹${last} with Bank offer</div>`;
  const same = second(card(1, { after: after(99) }));
  assert.deepEqual([same?.pricePaise, same?.withOffers?.paise], [11100, 9900]);
  const two = second(card(1, { after: after(89) }));
  assert.deepEqual([two?.pricePaise, two?.withOffers], [11100, null]);
});

test("the same product twice is one row, and two prices are none", () => {
  const read = search(
    good +
      card(1) +
      card(1, { svg: AD_SVG }) +
      card(2) +
      card(2, { price: "<div>₹112</div>" }) +
      card(3) +
      card(3, { price: "<div>₹111</div><div>with 1 offer</div>" }),
  );
  assert.deepEqual(
    offersOf(read).map((o) => [o.pricePaise, o.sponsored]),
    [
      [11100, null],
      [11100, true],
      [null, null],
      [null, null],
    ],
  );
  assert.ok(read.state === "ok");
  assert.deepEqual(
    read.data.flags.map((flag) => flag.code),
    ["priceAmbiguous", "priceAmbiguous"],
  );
});

test("sold out has no price, whatever else is drawn", () => {
  const after = "<div>₹99 with Bank offer</div><div>Sold out</div>";
  const row = second(card(1, { after }));
  assert.deepEqual(
    [row?.inStock, row?.pricePaise, row?.mrpPaise, row?.withOffers],
    [false, null, null, null],
  );
});

test("an offer's words in the product's name change nothing", () => {
  const name = "Demo Earbuds with offer";
  const row = second(card(1, { name, after: `<div>${name}</div>` }));
  assert.equal(row?.pricePaise, 11100);
});

test("a bad card is dropped or repaired and the rest stay", () => {
  const other = card(1).replaceAll(`pid=${id(1)}`, `pid=${id(2)}`);
  for (const bad of [
    '<div data-id="short"><a href="/x/p/itm1?pid=short">₹1</a></div>',
    `<div data-id="${id(1)}"></div>`,
    // Links to another product, to another site, to the shop's groceries.
    other,
    card(1).replaceAll('href="/demo', 'href="https://evil.test/demo'),
    card(1, { more: "&amp;marketplace=HYPERLOCAL" }),
    card(1, { name: "" }),
    card(1, { after: "<i></i>".repeat(3000) }),
  ])
    assert.equal(offersOf(search(good + bad)).length, 1, bad.slice(0, 200));
  for (const image of [
    "https://evil.test/1.jpeg",
    "http://user@rukminim2.flixcart.com/1.jpeg",
    "https://rukminim2.flixcart.com/1.svg",
    "https://rukminim2.flixcart.com/{@size}/1.jpeg",
    `https://rukminim2.flixcart.com/${"x".repeat(2050)}.jpeg`,
  ])
    assert.equal(second(card(1, { image }))?.imageUrl, null, image);
  const half = second(card(1, { name: "Demo \uD800 Earbuds" }));
  assert.equal(half?.title, "Demo Earbuds");
  // Cut in the middle of a character of two halves.
  const long = second(card(1, { name: `Earbuds ${"x".repeat(291)}🎧x` }));
  assert.equal(long?.title.length, 299);
});

/** One product of the page's data, as a server was seen to send it. */
function item(n: number, edit: (value: ReturnType<typeof info>) => void) {
  const value = info(n);
  edit(value);
  return { productInfo: { value } } as Record<string, unknown>;
}
const info = (n: number) => ({
  baseUrl: `/demo/p/itmaaa${n}?pid=${id(n)}&marketplace=FLIPKART`,
  titles: { title: "True Earbuds", subtitle: "Black", superTitle: "Demo" },
  pricing: {
    displayPrice: 111 as unknown,
    strikeOffPrice: 222,
    prices: [
      { value: 222, strikeOff: true },
      { value: 111, strikeOff: false },
    ] as unknown,
  },
  rating: { average: 4.2, count: 83 },
  media: {
    images: [
      {
        url: "http://rukminim1.flixcart.com/image/{@width}/{@height}/demo.jpeg?q={@quality}",
      },
    ],
  },
  availability: { displayState: "IN_STOCK" } as { displayState: string } | null,
});
const same = () => {};
const slot = (products: unknown[]) => ({ widget: { data: { products } } });
const phone = (products: unknown[]) => ({
  multiWidgetState: {
    widgetsData: {
      slots: [{ slotData: { widget: {} } }, { slotData: slot(products) }],
    },
  },
});
const desktop = (products: unknown[]) => ({
  pageDataV4: { page: { data: { 10002: [{}], 10003: [slot(products)] } } },
});

test("page data, from the window or its script, on a phone or a desktop", () => {
  const products = [item(1, same), { ...item(2, same), adInfo: { id: "1" } }];
  const script = (state: unknown) =>
    `<script>window.__INITIAL_STATE__ = ${JSON.stringify(state)};</script>`;
  for (const read of [
    search("", { state: phone(products) }),
    search("", { state: desktop(products) }),
    search(script(phone(products))),
    search(script(desktop(products)), { state: { other: 1 } }),
  ]) {
    const [first, ad] = offersOf(read);
    assert.equal(first?.title, "Demo True Earbuds");
    assert.equal(first?.key.storeProductId, id(1));
    assert.deepEqual([first?.pricePaise, first?.mrpPaise], [11100, 22200]);
    assert.deepEqual(first?.rating, { outOf5: 4.2, count: 83 });
    assert.equal(
      first?.imageUrl,
      "https://rukminim1.flixcart.com/image/612/612/demo.jpeg",
    );
    assert.deepEqual(
      [first?.inStock, first?.seen.method, first?.audience],
      [true, "embedded", null],
    );
    assert.deepEqual([first?.sponsored, ad?.sponsored], [null, true]);
  }
});

test("data: prices that disagree or aren't plain numbers are none", () => {
  const priced = (edit: (value: ReturnType<typeof info>) => void) =>
    offersOf(search("", { state: phone([item(9, same), item(1, edit)]) }))[1];
  for (const displayPrice of ["111", 0, -1, 11.111, null, { value: 111 }, 112])
    assert.equal(
      priced((v) => Object.assign(v.pricing, { displayPrice }))?.pricePaise,
      null,
      JSON.stringify(displayPrice),
    );
  for (const prices of [
    [{ value: 222, strikeOff: true }],
    [{ value: 111 }, { value: 99 }],
    [{ value: "111" }],
    "111",
  ])
    assert.equal(
      priced((v) => Object.assign(v.pricing, { prices }))?.pricePaise,
      null,
      JSON.stringify(prices),
    );
  const struck = priced((v) => {
    v.pricing.strikeOffPrice = 333;
  });
  assert.deepEqual([struck?.pricePaise, struck?.mrpPaise], [11100, null]);
  const gone = priced((v) => {
    v.availability = { displayState: "OUT_OF_STOCK" };
  });
  assert.deepEqual([gone?.inStock, gone?.pricePaise], [false, null]);
  // A phone's data was seen without it.
  // Nothing else to hold it against: still only whole paise.
  for (const [displayPrice, price] of [
    [111, 11100],
    [11.111, null],
  ])
    assert.equal(
      priced((v) => {
        v.pricing = { displayPrice, strikeOffPrice: 100 } as never;
      })?.pricePaise,
      price,
    );
  const odd = priced((v) => {
    v.pricing = { displayPrice: 111, strikeOffPrice: 100 } as never;
    v.rating.average = 42;
  });
  assert.deepEqual([odd?.mrpPaise, odd?.rating], [null, null]);
  const unsaid = priced((v) => {
    v.availability = null;
  });
  assert.deepEqual([unsaid?.inStock, unsaid?.pricePaise], [null, 11100]);
});

test("data and a drawn card of one product must name one price", () => {
  const state = phone([item(9, same), item(1, same)]);
  assert.equal(offersOf(search(card(1), { state }))[1]?.pricePaise, 11100);
  const other = card(1, { price: "<div>₹112</div>" });
  assert.equal(offersOf(search(other, { state }))[1]?.pricePaise, null);
});

test("nothing of the page is run, inherited or believed by its size", () => {
  const run = () => assert.fail("the page's own code was run");
  const trap = item(1, same);
  Object.defineProperty(trap, "adInfo", { get: run, enumerable: true });
  const inherited = Object.create(item(2, same));
  const many = Array.from({ length: 500 }, (_, i) => item(100 + i, same));
  const state = phone([trap, inherited, null, 7, "x", ...many]);
  Object.defineProperty(state, "pageDataV4", { get: run });
  const read = search("", { state });
  assert.equal(offersOf(read).length, 200 - 4);
  assert.deepEqual(
    read.state === "ok" && read.data.flags.map((flag) => flag.detail),
    ["4 cards unread"],
  );
});

test("goods that don't fit the words asked for are never results", () => {
  const names = (q: string, ...all: string[]) => {
    const read = search(all.map((name, i) => card(i, { name })).join(""), {
      url: `https://www.flipkart.com/search?q=${encodeURIComponent(q)}`,
    });
    return read.state === "ok" ? read.data.offers.map((o) => o.title) : read;
  };
  const shirt = "Demo Men T-Shirt";
  const phone5 = "Demo iPhone 15 (Black, 128 GB)";
  assert.deepEqual(names("zzqxv", shirt, phone5), changed("unrelated"));
  assert.deepEqual(names("zzqxv men", shirt), changed("unrelated"));
  assert.deepEqual(names("zzqxv 15", phone5), changed("unrelated"));
  assert.deepEqual(names("zzqxv vvkq shirt", shirt), changed("unrelated"));
  assert.deepEqual(names("tv", "Demo Tvarita Lamp"), changed("unrelated"));
  assert.deepEqual(names("tshirts", shirt, phone5), [shirt]);
  assert.deepEqual(names("phones", shirt, phone5), [phone5]);
  assert.deepEqual(names("cotton shirt", shirt), [shirt]);
  assert.deepEqual(names("men", shirt, phone5), [shirt]);
  // What the card says beside the name counts too.
  assert.deepEqual(names("in the ear", phone5), [phone5]);
});

test("no results, a check, a refusal, a sign-in, and unknown layouts", () => {
  // Never "empty": the shop's own page for it has not been seen.
  for (const goods of ["", good])
    assert.deepEqual(
      search(`<div>Sorry, no results found!</div>${goods}`),
      changed("looksEmpty"),
    );
  // A product may be called that.
  const name = "No Results Found Earbuds";
  const named = card(1, { name, after: `<div>${name}</div>` });
  assert.equal(offersOf(search(named)).length, 1);
  const huge = { ...phone([item(1, same)]), more: "x".repeat(8_000_000) };
  for (const script of ["{", JSON.stringify(huge)])
    assert.deepEqual(
      search(`<script>window.__INITIAL_STATE__ = ${script};</script>`),
      changed("noCards"),
    );
  assert.deepEqual(
    search(card(1, { price: "<div>Soon</div>" })),
    changed("noPrices"),
  );
  const titled = (title: string, body = "") =>
    search(body, { head: `<title>${title}</title>` });
  assert.deepEqual(titled(" Access Denied"), { state: "blocked" });
  assert.deepEqual(titled("Buy Access Denied Shirts"), changed("noCards"));
  assert.deepEqual(titled("Flipkart reCAPTCHA"), {
    state: "needs-user",
    why: "check",
  });
  assert.equal(titled("Access Denied Earbuds", good).state, "ok");
  const signIn = { state: "needs-user", why: "sign-in" };
  const on = (url: string) => search(good, { url });
  assert.deepEqual(on("https://www.flipkart.com/account/login?q=x"), signIn);
  for (const [url, code] of [
    ["https://evil.test/search?q=demo+earbuds", "wrongHost"],
    ["http://www.flipkart.com/search?q=demo+earbuds", "wrongHost"],
    [`${SEARCH}&marketplace=GROCERY`, "otherMarket"],
    ["https://www.flipkart.com/audio?q=demo+earbuds", "notSearch"],
    ["https://www.flipkart.com/search", "notSearch"],
  ] as const)
    assert.deepEqual(on(url), changed(code), url);
});

type Sold = Record<string, unknown>;
const sold: Sold = {
  price: 111,
  priceCurrency: "INR",
  availability: "https://schema.org/InStock",
};
const schema = {
  "@type": "Product",
  name: "Demo Sound Earbuds",
  sku: id(1),
  brand: { "@type": "Brand", name: "Demo" },
  image: "https://rukminim2.flixcart.com/image/612/612/demo.jpeg",
  aggregateRating: { ratingValue: "4.2", reviewCount: "83" },
  offers: sold as unknown,
};
const HEAD = `<div><div><h1>Demo Sound Earbuds</h1></div><div>4.2</div></div>`;
function product(
  data: unknown,
  body = `${HEAD}<div>${PAIR}</div><div>₹999</div>`,
  url = productUrl,
) {
  const json = JSON.stringify(data);
  return readFlipkartProduct(
    parse(`${body}<script type="application/ld+json">${json}</script>`),
    new URL(url),
    at,
  );
}

test("product page: the data and the screen name one price", () => {
  for (const data of [schema, [{ "@type": "BreadcrumbList" }, schema]]) {
    const [offer] = offersOf(product(data));
    assert.equal(offer?.title, "Demo Sound Earbuds");
    assert.equal(offer?.url, productUrl);
    assert.deepEqual([offer?.pricePaise, offer?.mrpPaise], [11100, 22200]);
    assert.deepEqual([offer?.inStock, offer?.audience], [true, null]);
    assert.equal(offer?.attributes.brand, "Demo");
    assert.deepEqual(offer?.rating, { outOf5: 4.2, count: 83 });
  }
  const alone = `${HEAD}<div>Special price</div><div>₹111</div><div>Free delivery</div>`;
  const [offer] = offersOf(product(schema, alone));
  assert.deepEqual([offer?.pricePaise, offer?.mrpPaise], [11100, null]);
});

test("product page: a price that isn't certain is none", () => {
  const having = (offers: unknown, body?: string) => {
    const read = product({ ...schema, offers }, body);
    return read.state === "ok" ? read.data.offers[0]?.pricePaise : read;
  };
  assert.equal(having({ ...sold, price: "111.00" }), 11100);
  assert.equal(having({ ...sold, price: 112 }), null);
  assert.equal(having(sold, `${HEAD}${PAIR}<div>with 1 offer</div>`), null);
  for (const offers of [
    { ...sold, priceCurrency: "USD" },
    { ...sold, price: "111 onwards" },
    { ...sold, price: { value: 111 } },
    { lowPrice: 111, priceCurrency: "INR" },
    [sold, { ...sold, price: 112 }],
    null,
  ])
    assert.deepEqual(
      having(offers),
      changed("noPrice"),
      JSON.stringify(offers),
    );
  for (const body of [
    HEAD,
    `<div>${PAIR}</div>${HEAD}`,
    `${HEAD}<div>From</div><div>₹111</div>`,
    `${HEAD}<div>₹111</div><div>11</div>`,
  ])
    assert.deepEqual(having(sold, body), changed("noPrice"), body);
  const gone = { ...sold, availability: "https://schema.org/OutOfStock" };
  const [offer] = offersOf(product({ ...schema, offers: gone }, HEAD));
  assert.deepEqual([offer?.inStock, offer?.pricePaise], [false, null]);
});

test("product page: only the product of the address", () => {
  const code = (data: unknown, url?: string) => product(data, undefined, url);
  assert.deepEqual(code({ ...schema, sku: id(2) }), changed("otherSku"));
  assert.deepEqual(code({ ...schema, sku: 1 }), changed("otherSku"));
  assert.deepEqual(code({ ...schema, name: "" }), changed("noTitle"));
  assert.deepEqual(code({ "@type": "Thing" }), changed("noProduct"));
  const huge = { ...schema, description: "x".repeat(200_000) };
  assert.deepEqual(code(huge), changed("noProduct"));
  const broken = `${HEAD}${PAIR}<script type="application/ld+json">{</script>`;
  assert.equal(product(schema, broken).state, "ok");
  for (const url of [
    SEARCH,
    productUrl.replace("/p/itm", "/itm"),
    `${productUrl}&pid=${id(2)}`,
  ])
    assert.deepEqual(code(schema, url), changed("notProduct"), url);
  assert.deepEqual(
    code(schema, `${productUrl}&marketplace=GROCERY`),
    changed("otherMarket"),
  );
});
