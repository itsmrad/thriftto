import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { readAmazonNow } from "../dist/index.js";

// Hand-written cards in the shape of the Now results; where the unit price stands is an assumption.
function sizes(name: string, body: string) {
  const { document } = parseHTML(
    `<!doctype html><html><body><div data-csa-c-search-result-count="1"><div role="button"><img alt="${name}">${body}<button data-csa-c-content-id="AsinFaceout-AddToCart-TESTASIN01">Add</button></div></div></body></html>`,
  );
  return readAmazonNow(
    document as unknown as Document,
    new URL(
      "https://www.amazon.in/tez/browse/search?qcbrand=qqfsWw9RkO&searchKeyword=milk",
    ),
  ).candidates.map((row) => [row.pack, row.priceInr]);
}
const price = (amount: string) => `<p><span>₹</span><span>${amount}</span></p>`;

test("Amazon Now: the size of its own line is read as before", () => {
  assert.deepEqual(
    sizes("Sample Milk", `<p>1 l</p>${price("62")}<p>₹6.20/100 ml</p>`),
    [["1 l", "62"]],
  );
});

test("Amazon Now: the unit of a price per 100 ml or 100 g is never the pack size", () => {
  assert.notDeepEqual(
    sizes("Sample Milk 1 L", `${price("62")}<p>₹6.20/100 ml</p>`),
    [["100 ml", "62"]],
  );
  assert.notDeepEqual(
    sizes(
      "Sample Paneer",
      `${price("200")}<span>(₹40.00/100 g)</span><span>500 g</span>`,
    ),
    [["100 g", "200"]],
  );
});
