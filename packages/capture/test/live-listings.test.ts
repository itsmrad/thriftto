import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseHTML } from "linkedom";
import {
  instamartSearchCards,
  parseInstamart,
  parseJiomart,
} from "../dist/index.js";
import { instamartCards } from "../dist/parsers/instamart.js";

function fixture(store: string) {
  const html = readFileSync(
    new URL(`./fixtures/live-${store}-search.html`, import.meta.url),
    "utf8",
  );
  return parseHTML(html).document as unknown as Document;
}

test("JioMart Notify Me and Out of Stock override Add on a selected pack", () => {
  const doc = fixture("jiomart");
  const cards = doc.querySelectorAll(".productCard__cardWrapper");
  cards[0]?.append("Notify Me");
  cards[1]?.append("Out of stock");
  const rows = parseJiomart(
    doc,
    new URL("https://www.jiomart.com/products?q=milk"),
  );
  assert.deepEqual(
    rows.map((row) => row.available),
    [false, false, true, true],
  );
});

test("JioMart rendered grid uses the product slug, selected pack and current price", () => {
  const doc = fixture("jiomart");
  const url = new URL("https://www.jiomart.com/products?q=milk");
  const rows = parseJiomart(doc, url);
  assert.ok(
    rows.every((row) => row.available && row.quickService && !row.searchOnly),
  );
  assert.deepEqual(
    rows.map((row) => [
      row.label,
      row.pack,
      row.priceInr,
      row.mrpInr,
      row.productId,
    ]),
    [
      [
        "Nandini Shubham Pasteurised Standardised Milk 500 ml (Pouch)",
        "500 ml",
        "32",
        undefined,
        "7529451",
      ],
      [
        "Nandini Homogenised Pasteurised Cow Milk 500 ml (Pouch)",
        "500 ml",
        "29",
        undefined,
        "7547336",
      ],
      ["Amul Taaza Homogenised Toned Milk 1 L", "1 l", "77", "80", "7521391"],
      [
        "Amul Taaza Homogenised Toned Milk 500 ml",
        "500 ml",
        "38",
        "40",
        "7510110",
      ],
    ],
  );
  doc.querySelector("button")?.setAttribute("disabled", "");
  doc.querySelectorAll(".quickDelivery")[1]?.classList.remove("quickDelivery");
  assert.deepEqual(
    parseJiomart(doc, url).map((row) => row.priceInr),
    ["77", "38"],
  );
});

test("Instamart reads bare rupees only in price slots and excludes ads and bread carousels", () => {
  const doc = fixture("instamart");
  const url = new URL("https://www.swiggy.com/instamart/search?query=milk");
  const rows = parseInstamart(doc, url);
  assert.deepEqual(
    rows.map((row) => [
      row.label,
      row.pack,
      row.priceInr,
      row.mrpInr,
      row.available,
      row.searchOnly,
    ]),
    [
      ["Nandini GoodLife Toned Milk", "1 l", "80", undefined, true, true],
      ["Nandini GoodLife Toned Milk", "500 ml", "37", undefined, true, true],
    ],
  );
  const ad = instamartCards(doc).find((row) => row.offer.priceInr === "60");
  assert.ok(ad?.sponsored);
  assert.equal(ad.offer.label, "Country Delight 25g Protein Buffalo Milk");
  assert.equal(ad.offer.pack, "450 ml");
  assert.equal(ad.offer.mrpInr, "64");
  assert.equal(ad.offer.available, true);
  assert.equal(
    instamartSearchCards(doc, rows[0]?.productId ?? "")[0]?.priceInr,
    "80",
  );
  // One name and size at two prices: both are told, the cart takes the one at the agreed price.
  assert.deepEqual(
    instamartSearchCards(doc, rows[1]?.productId ?? "").map(
      (card) => card.priceInr,
    ),
    ["37", "41"],
  );
  assert.deepEqual(instamartSearchCards(doc, ad.offer.productId), []);
});
