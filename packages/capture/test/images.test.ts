import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseHTML } from "linkedom";
import {
  parseAmazonNow,
  parseBigbasket,
  parseBlinkit,
  parseFlipkartMinutes,
  parseInstamart,
  parseJiomart,
  parseZepto,
} from "../dist/index.js";

const load = (name: string) =>
  parseHTML(
    readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8"),
  ).document;
for (const [fixture, parse, href, path, image, photo] of [
  [
    "blinkit-listing",
    parseBlinkit,
    "https://blinkit.com/s/?q=milk",
    "/prn/sample/prid/123",
    "https://cdn.grofers.com/milk.webp",
    `<img srcset="/small.jpg 180w, PHOTO 720w" src="/medium.jpg">`,
  ],
  [
    "zepto-listing",
    parseZepto,
    "https://www.zepto.com/search?query=milk",
    "/pn/sample/pvid/2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
    "https://cdn.zeptonow.com/milk.webp",
    `<img src="data:image/svg+xml,empty" data-src="PHOTO">`,
  ],
  [
    "bigbasket-listing",
    parseBigbasket,
    "https://www.bigbasket.com/ps/?q=milk",
    "/pd/12345/sample-milk",
    "https://www.bbassets.com/milk.webp",
    `<picture><source srcset="PHOTO 2x, /small.jpg 1x"><img src="/blank.svg"></picture>`,
  ],
] as const) {
  test(`${fixture}: select the product photo, not tiny art, badges or placeholders`, () => {
    const doc = load(fixture);
    doc.body.innerHTML = `<article><a href="${path}" aria-label="Sample Milk"><img width="16" src="/small.png"><img alt="Offer badge" src="/sale.png">${photo.replace("PHOTO", `${image}?size=200#fragment`)}<span>500 ml</span><span>₹32</span></a><button>Add</button></article>`;
    assert.equal(parse(doc, new URL(href))[0]?.imageUrl, image);
  });
}

for (const [fixture, parse, href, selector, image] of [
  [
    "amazon-now-results",
    parseAmazonNow,
    "https://www.amazon.in/tez/browse/home",
    "article",
    "https://m.media-amazon.com/milk.webp",
  ],
  [
    "flipkart-minutes-search",
    parseFlipkartMinutes,
    "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
    "a",
    "https://rukminim2.flixcart.com/milk.webp",
  ],
  [
    "live-instamart-search",
    parseInstamart,
    "https://www.swiggy.com/instamart/search?query=milk",
    "img",
    "https://media-assets.swiggy.com/milk.webp",
  ],
  [
    "live-jiomart-search",
    parseJiomart,
    "https://www.jiomart.com/products?q=milk",
    "img",
    "https://www.jiomart.com/images/milk.webp",
  ],
] as const) {
  test(`${fixture}: retain lazy images on the correct parsed cards`, () => {
    const doc = load(fixture);
    for (const el of doc.querySelectorAll(selector)) {
      const img = el.tagName === "IMG" ? el : doc.createElement("img");
      img.setAttribute("src", "https://cdn.example/placeholder.png");
      img.setAttribute(
        "data-srcset",
        `https://cdn.grofers.com/img 4x, ${image}?w=200 2x, /small.jpg 1x`,
      );
      if (img !== el) el.append(img);
    }
    const items = parse(doc, new URL(href));
    assert.ok(items.length);
    assert.ok(items.every((item) => item.imageUrl === image));
  });
}

test("Instamart keeps product transforms on its dedicated image host", () => {
  const doc = load("live-instamart-search");
  const photo =
    "https://instamart-media-assets.swiggy.com/swiggy/image/upload/fl_lossy,f_auto,q_auto,h_272,w_252/NI_CATALOG/IMAGES/milk.png";
  doc.querySelector("img")?.setAttribute("src", `${photo}?tracking=discard`);
  const url = new URL("https://www.swiggy.com/instamart/search?query=milk");
  assert.equal(parseInstamart(doc, url)[0]?.imageUrl, photo);
});

test("Minutes picks the higher resolution product from the rendered srcset", () => {
  const doc = load("flipkart-minutes-search");
  const photo =
    "https://rukminim3.flixcart.com/image/240/320/xif0q/milk/sample.png";
  const small = photo.replace("240/320", "120/160");
  for (const link of doc.querySelectorAll("a"))
    link.insertAdjacentHTML(
      "beforeend",
      `<img src="${small}" srcset="${small} 1x, ${photo} 2x">`,
    );
  const url = new URL(
    "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
  );
  assert.equal(parseFlipkartMinutes(doc, url)[0]?.imageUrl, photo);
});

test("unsafe sources and decorative art never become photos", () => {
  const doc = load("blinkit-listing");
  doc.body.innerHTML = `<article><a href="/prn/sample/prid/123" aria-label="Sample Milk"><img src="https://user:pass@cdn.example/a"><img src="http://cdn.example/a"><img src="/a.svg?size=256"><img class="logo" src="/store.png"><span>500 ml</span><span>₹32</span></a><button>Add</button></article>`;
  const items = parseBlinkit(doc, new URL("https://blinkit.com/s/?q=milk"));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.imageUrl, undefined);
});
