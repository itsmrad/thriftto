import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { offerSchema, pageReadSchema } from "@thriftto/core/shop";
import { parseHTML } from "linkedom";
import {
  type MyntraRead,
  readMyntraProduct,
  readMyntraSearch,
} from "../dist/parsers/shop-myntra.js";

// Every page here is made up; only its structure is the store's.
const at = "2026-12-23T12:00:00.000Z";
const LIST = "https://www.myntra.com/men-tshirts";
const ITEM = "https://www.myntra.com/2000001";
type Json = ReturnType<typeof JSON.parse>;

const file = (name: string) =>
  readFileSync(
    new URL(`./fixtures/shop-myntra-${name}.html`, import.meta.url),
    "utf8",
  );

/** A saved page: its document and what it put in `window.__myx`. */
function page(name: string) {
  const html = file(name);
  const script = /window\.__myx = (\{[\s\S]*?\});<\/script>/.exec(html)?.[1];
  return {
    document: parseHTML(html).document as unknown as Document,
    state: script ? (JSON.parse(script) as Json) : undefined,
  };
}

const search = (name = "search", edit?: (state: Json) => void, url = LIST) => {
  const { document, state } = page(name);
  edit?.(state);
  return readMyntraSearch(document, new URL(url), at, state);
};

const product = (
  edit?: (item: Json, state: Json) => void,
  url = ITEM,
  ld?: (data: string) => string,
) => {
  const { document, state } = page("product");
  edit?.(state.pdpData, state);
  const node = document.querySelector('script[type="application/ld+json"]');
  if (ld && node) node.textContent = ld(node.textContent ?? "");
  return readMyntraProduct(document, new URL(url), at, state);
};

function ok(read: MyntraRead) {
  assert.ok(read.state === "ok", JSON.stringify(read));
  for (const offer of read.data.offers) offerSchema.parse(offer);
  pageReadSchema.parse(read.data);
  return read.data;
}
const rows = (read: MyntraRead) => ok(read).offers;
const only = (read: MyntraRead) => {
  const [offer] = rows(read);
  assert.ok(offer);
  return { offer, flags: ok(read).flags.map((flag) => flag.code) };
};

test("list: prices, stock and ads as the page says them", () => {
  const data = ok(search());
  assert.deepEqual(
    data.offers.map((o) => [
      o.key.storeProductId,
      o.pricePaise,
      o.mrpPaise,
      o.inStock,
      o.sponsored,
    ]),
    [
      ["1000001", 41200, 89900, true, null],
      // An MRP that is not higher is left out; one size says nothing of four.
      ["1000002", 65500, null, null, null],
      ["1000003", null, null, false, null],
      // The list and the ad disagree: no price.
      ["1000004", null, null, true, true],
      ["1000005", 31800, 64000, null, true],
    ],
  );
  assert.equal(data.cardsSeen, 7);
  assert.deepEqual(
    data.flags.map((flag) => flag.code),
    ["priceAmbiguous"],
  );
  const [tee, polo, , , ad] = data.offers;
  assert.equal(tee?.title, "Quillmark Plain Crew Tee");
  assert.equal(tee?.url, "https://www.myntra.com/1000001");
  assert.equal(
    tee?.imageUrl,
    "https://assets.myntassets.com/assets/images/made-up/1000001.jpg",
  );
  assert.equal(tee?.attributes.brand, "Quillmark");
  assert.deepEqual(tee?.rating, { outOf5: 4.2, count: 37 });
  assert.equal(tee?.audience, null);
  assert.deepEqual(tee?.withOffers, {
    paise: 36100,
    text: "Myntra's best price with offers, conditions not known",
  });
  assert.equal(polo?.withOffers, null);
  assert.equal(ad?.title, "Osmund Vale Printed Tee");
  assert.equal(ad?.imageUrl, null);
  assert.doesNotMatch(JSON.stringify(data), /token/);
});

test("list: the data must be the address's own", () => {
  const other = { state: "changed", code: "otherList" };
  for (const url of [
    "https://www.myntra.com/women-tops",
    `${LIST}?f=Brand%3AQuillmark`,
    `${LIST}?p=2`,
    `${LIST}?sort=price_asc`,
    "https://www.myntra.com/%E0%A4",
  ])
    assert.deepEqual(search("search", undefined, url), other, url);
  assert.deepEqual(
    search("search", (s) => delete s.searchData.seo),
    other,
  );
});

test("list: a typed search is the path its data names", () => {
  const typed = "https://www.myntra.com/teal-mugs?rawQuery=teal%20mugs";
  const named = (s: Json) => {
    s.searchData.seo.uri = "teal-mugs";
  };
  assert.equal(search("search", named, typed).state, "ok");
  const other = { state: "changed", code: "otherList" };
  assert.deepEqual(search("search", undefined, typed), other);
  assert.deepEqual(search("search", named, `${typed}&f=Colour%3ATeal`), other);
});

test("list: other pages give no prices", () => {
  assert.deepEqual(search("changed"), { state: "changed", code: "noPrices" });
  assert.deepEqual(search("blocked"), { state: "blocked" });
  // An empty-looking page is not believed to be empty.
  assert.deepEqual(
    search("search", (s) => {
      s.searchData.results.products = [];
      s.searchData.results.plaProducts = [];
    }),
    { state: "changed", code: "noData" },
  );
  assert.deepEqual(
    search("search", undefined, "https://www.myntra.com/login"),
    {
      state: "needs-user",
      why: "sign-in",
    },
  );
  assert.deepEqual(
    search("search", undefined, "https://myntra.evil.test/men-tshirts"),
    { state: "changed", code: "wrongHost" },
  );
});

test("list: hostile values are dropped, not trusted", () => {
  let ran = 0;
  const offers = rows(
    search("search", (s) => {
      const [tee, polo, washed, pocket] = s.searchData.results.products;
      tee.price = "412";
      tee.searchImage = "https://x@assets.myntassets.com/1.jpg";
      tee.rating = 9;
      Object.defineProperty(polo, "price", { get: () => ++ran });
      polo.brand = "b".repeat(129);
      polo.additionalInfo = `a\u202eb${"c".repeat(400)}`;
      washed.additionalInfo = washed.product = washed.brand = 4;
      pocket.price = 530.001;
    }),
  );
  assert.equal(ran, 0);
  const [tee, polo, pocket] = offers;
  assert.deepEqual(
    [tee?.pricePaise, tee?.imageUrl, tee?.rating, tee?.withOffers],
    [null, null, null, null],
  );
  assert.equal(polo?.pricePaise, null);
  assert.equal(polo?.attributes.brand, null);
  assert.equal(polo?.title.length, 300);
  // The row with no name is dropped, the others stay.
  assert.equal(pocket?.key.storeProductId, "1000004");
  assert.equal(pocket?.pricePaise, 54500);
});

test("list: ads, odd pictures, long names and too many rows", () => {
  const [tee, polo] = rows(
    search("search", (s) => {
      const [first, second] = s.searchData.results.products;
      first.searchImage = "http://assets.myntassets.com/h_($height)/1.jpg";
      second.searchImage = "http://assets.myntassets.com/1.svg";
      second.isPLA = true;
      // "Ferrowick " and 289 letters end right inside the emoji.
      second.additionalInfo = `${"c".repeat(289)}\u{1F600}`;
    }),
  );
  assert.deepEqual([tee?.imageUrl, polo?.imageUrl], [null, null]);
  assert.equal(polo?.sponsored, true);
  assert.equal(polo?.title.length, 299);
  const many = search("search", (s) => {
    const [first] = s.searchData.results.products;
    s.searchData.results.products = Array.from({ length: 250 }, (_, i) => ({
      ...first,
      productId: 3000000 + i,
    }));
  });
  // 200 from the list and the two ads.
  assert.equal(rows(many).length, 202);
});

test("product: one price the page states twice", () => {
  const { offer, flags } = only(product());
  assert.deepEqual(
    [offer.pricePaise, offer.mrpPaise, offer.inStock, offer.sponsored],
    [62300, 124000, true, null],
  );
  assert.equal(offer.title, "Quillmark Teal Crew Tee");
  assert.deepEqual(
    [offer.attributes.brand, offer.attributes.colour, offer.seller],
    ["Quillmark", "Teal", "Made Up Traders"],
  );
  assert.deepEqual(offer.rating, { outOf5: 3.9, count: 21 });
  assert.deepEqual(
    offer.variants?.map((v) => [v.options.size, v.inStock, v.key]),
    [
      ["S", true, null],
      ["M", true, null],
      ["L", false, null],
    ],
  );
  assert.equal(offer.seen.page, "product");
  assert.equal(offer.withOffers, null);
  assert.deepEqual(flags, []);
  // The long address, as the store redirects to it.
  const long = `${ITEM.slice(0, 23)}tshirts/quillmark/made-up/2000001/buy`;
  assert.equal(only(product(undefined, long)).offer.pricePaise, 62300);
});

test("product: prices that disagree are no price", () => {
  for (const read of [
    product(undefined, ITEM, (ld) => ld.replace('"623"', '"700"')),
    product((item) => {
      for (const size of item.sizes.slice(0, 2))
        size.selectedSeller.discountedPrice = 650;
    }),
  ]) {
    const { offer, flags } = only(read);
    assert.equal(offer.pricePaise, null);
    assert.equal(offer.mrpPaise, null);
    assert.deepEqual(flags, ["priceAmbiguous"]);
  }
  const sizes = only(
    product((item) => {
      item.sizes[1].selectedSeller.discountedPrice = 650;
    }),
  );
  assert.equal(sizes.offer.pricePaise, null);
  assert.equal(sizes.offer.variants?.length, 3);
  assert.deepEqual(sizes.flags, ["variantNotChosen"]);
});

test("product: a price needs the page's own product data", () => {
  const none = { state: "changed", code: "noPrice" };
  for (const edit of [
    (ld: string) => ld.replace("INR", "USD"),
    (ld: string) => ld.replace('"sku": "2000001"', '"sku": "1"'),
    (ld: string) => ld.replace('"623"', "623"),
    () => "{",
  ])
    assert.deepEqual(product(undefined, ITEM, edit), none);
  assert.deepEqual(
    product((item) => delete item.price),
    none,
  );
  assert.deepEqual(
    product((item) => delete item.name),
    { state: "changed", code: "noTitle" },
  );
  assert.deepEqual(product(undefined, "https://www.myntra.com/2000002"), {
    state: "changed",
    code: "otherProduct",
  });
  assert.deepEqual(
    product((_, state) => delete state.pdpData),
    { state: "changed", code: "noData" },
  );
});

test("product: sold out", () => {
  for (const read of [
    product((item) => {
      item.flags.outOfStock = true;
    }),
    product((item) => {
      for (const size of item.sizes) size.available = false;
    }),
  ]) {
    const { offer } = only(read);
    assert.deepEqual([offer.inStock, offer.pricePaise], [false, null]);
  }
});

test("half a character costs its mark, never the page", () => {
  const read = search("search", (s) => {
    s.searchData.results.products[0].additionalInfo = "Plain \uD800 Tee";
  });
  assert.equal(rows(read)[0]?.title, "Quillmark Plain Tee");
});

test("refusal words count only at the start of a title", () => {
  const titled = (title: string) => {
    const { document } = page("blocked");
    const node = document.querySelector("title") as Element;
    node.textContent = title;
    return readMyntraSearch(document, new URL(LIST), at, undefined);
  };
  assert.deepEqual(titled(" Access Denied"), { state: "blocked" });
  assert.deepEqual(titled("Buy Access Denied Tshirts Online"), {
    state: "changed",
    code: "noData",
  });
});

test("product: a size without a label still decides what is sold out", () => {
  const { offer } = only(
    product((item) => {
      item.flags.outOfStock = false;
      for (const size of item.sizes) size.available = false;
      item.sizes.push({ ...item.sizes[0], label: "", available: true });
    }),
  );
  assert.deepEqual([offer.inStock, offer.pricePaise !== null], [true, true]);
});
