import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { readBlinkit, readInstamart, readZepto } from "../dist/index.js";
import { availabilityFromText } from "../dist/parsers/common.js";

// Hand-written cards. The sentences are made up, not recorded from a store.
const SOLD_OUT = ["Not in stock", "Back in stock soon", "No longer in stock"];

const page = (html: string) =>
  parseHTML(`<!doctype html><html><body>${html}</body></html>`)
    .document as unknown as Document;

const stores = {
  blinkit: (words: string) =>
    readBlinkit(
      page(
        `<div role="button" data-pf="" aria-label="Sample Milk"><div>Sample Milk</div><div>500 ml</div><div>₹30</div><div>${words}</div></div>`,
      ),
      new URL("https://blinkit.com/s/?q=milk"),
    ),
  zepto: (words: string) =>
    readZepto(
      page(
        `<a data-testid="product-card" href="/pn/sample-milk/pvid/0a1b2c3d-1111-2222-3333-000000000001"><img alt="Sample Milk"><span>₹30</span><span>500 ml</span><span>${words}</span></a>`,
      ),
      new URL("https://www.zepto.com/search?query=milk"),
    ),
  instamart: (words: string) =>
    readInstamart(
      page(
        `<div><div data-testid="item-collection-card-full"><img alt="Sample Milk"></div><div><div>500 ml</div><div>${words}</div><div><div>₹30</div></div></div></div>`,
      ),
      new URL("https://www.swiggy.com/instamart/search?query=milk"),
    ),
};

test("the plain stock words are read as before", () => {
  assert.equal(availabilityFromText("In stock"), true);
  assert.equal(availabilityFromText("Only 2 left in stock"), true);
  assert.equal(availabilityFromText("Out of stock"), false);
  for (const read of Object.values(stores))
    assert.equal(read("Out of stock").candidates[0]?.available, false);
});

for (const [store, read] of Object.entries(stores))
  test(`${store}: a card without Add that says it is not in stock is never offered as in stock`, () => {
    for (const words of SOLD_OUT)
      assert.notEqual(
        read(words).candidates.find((row) => row.available)?.available,
        true,
        words,
      );
  });
