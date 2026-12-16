import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseBigbasket } from "../dist/parsers/bigbasket.js";
import { parseBlinkit } from "../dist/parsers/blinkit.js";

const search = new URL("https://www.bigbasket.com/ps/?q=milk");
const link = (id: number) => `https://www.bigbasket.com/pd/${id}/sample-milk/`;
const card = (id: number, badge: string) =>
  `<li><a href="${link(id)}" aria-label="Sample Milk">Sample Milk</a>
   <span>500 ml</span><span>₹42</span>${badge}<button>Add</button></li>`;
const structured = (...ids: number[]) =>
  `<script type="application/ld+json">${JSON.stringify(
    ids.map((id) => ({
      "@type": "Product",
      name: "Sample Milk",
      size: "500 ml",
      url: link(id),
      offers: {
        "@type": "Offer",
        priceCurrency: "INR",
        price: "42",
        availability: "https://schema.org/InStock",
      },
    })),
  )}</script>`;
const embedded = (...ids: number[]) =>
  `<script type="application/json">${JSON.stringify({
    products: ids.map((id) => ({
      id,
      url: link(id),
      name: "Sample Milk",
      w: "500 ml",
      sp: 42,
      available: true,
      is_bbnow: true,
    })),
  })}</script>`;
function page(content: string) {
  return parseHTML(`<html><body>${content}</body></html>`).document;
}

test("BigBasket ties quick badges to IDs and scheduled delivery overrides quick claims", () => {
  const doc = page(
    structured(101, 102, 103) +
      embedded(102, 104) +
      card(101, "<span>10 mins</span>") +
      card(102, "<span>bbnow</span><span>Scheduled for tomorrow</span>") +
      card(103, "") +
      card(104, "") +
      card(105, '<span aria-label="Quick delivery"></span>'),
  );
  assert.deepEqual(
    parseBigbasket(doc, search).map((row) => [
      row.productId,
      row.quickService,
      row.confidence,
    ]),
    [
      ["101", true, "jsonld"],
      ["102", false, "jsonld"],
      ["103", false, "jsonld"],
      ["104", true, "embedded"],
      ["105", true, "dom"],
    ],
  );
});

test("neither a listing banner nor a related product certifies delivery", () => {
  const listing = page(`<main><span>10 mins</span>${card(101, "")}</main>`);
  assert.equal(parseBigbasket(listing, search)[0]?.quickService, false);
  const detail = page(structured(101) + card(102, "<span>10 mins</span>"));
  assert.equal(
    parseBigbasket(detail, new URL(link(101)))[0]?.quickService,
    false,
  );
});

test("sponsored IDs cannot return via JSON-LD, embedded data or a second organic card", () => {
  const doc = page(
    structured(101, 102, 104, 105) +
      embedded(101, 103) +
      card(101, "") +
      card(102, "<span>10 mins</span>") +
      card(101, "<span>Sponsored</span>") +
      card(103, '<span aria-label="Ad"></span>') +
      card(104, `<a href="${link(105)}">Other pack</a><span>Sponsored</span>`),
  );
  assert.deepEqual(
    parseBigbasket(doc, search).map((row) => row.productId),
    ["102"],
  );
});

test("ambiguous Blinkit cards cannot reappear via either matching embedded ID", () => {
  const items = [101, 102].map((product_id) => ({
    cart_item: {
      product_id,
      product_name: "Sample Milk",
      unit: "500 ml",
      price: 42,
      selling_price: 42,
      available: true,
    },
  }));
  const state = `<script id="__NEXT_DATA__">${JSON.stringify(items.map((item) => item.cart_item))}</script>
    <script data-blinkit>${JSON.stringify(items)}</script>`;
  const url = new URL("https://blinkit.com/s/?q=milk");
  assert.deepEqual(
    parseBlinkit(page(`${state}<span>₹42</span>`), url).map(
      (row) => row.productId,
    ),
    ["101", "102"],
  );
  const doc = page(
    `${state}<div role="button" data-pf="" aria-label="Sample Milk"><span>500 ml</span>
    <span>₹42</span><button>Add</button></div>`,
  );
  assert.deepEqual(parseBlinkit(doc, url), []);
});
