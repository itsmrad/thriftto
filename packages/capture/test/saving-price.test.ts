import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { readBigbasket, readBlinkit } from "../dist/index.js";

// Hand-written cards: a saving or a cashback stands beside the price. Its words are made up.
const page = (html: string) =>
  parseHTML(`<!doctype html><html><body>${html}</body></html>`)
    .document as unknown as Document;

const stores = {
  blinkit: (prices: string) =>
    readBlinkit(
      page(
        `<div role="button" data-pf="" aria-label="Sample Milk"><div>Sample Milk</div><div>500 ml</div>${prices}<button>ADD</button></div>`,
      ),
      new URL("https://blinkit.com/s/?q=milk"),
    ),
  bigbasket: (prices: string) =>
    readBigbasket(
      page(
        `<ul><li><a href="/pd/123/sample-milk/"><img alt="Sample Milk"></a><span>10 mins</span><span>500 ml</span>${prices}<button>Add</button></li></ul>`,
      ),
      new URL("https://www.bigbasket.com/ps/?q=milk"),
    ),
};

for (const [store, read] of Object.entries(stores)) {
  const prices = (html: string) =>
    read(html).candidates.map((row) => row.priceInr);

  test(`${store}: price and MRP alone are read as before`, () => {
    assert.deepEqual(prices("<div>₹30</div><s>₹35</s>"), ["30"]);
    assert.deepEqual(prices("<div>₹30</div><s>₹35</s><div>₹5 OFF</div>"), [
      "30",
    ]);
  });

  test(`${store}: a saving or a cashback is never the price`, () => {
    // Sold at MRP, so the only other amount on the card is what one gets back.
    for (const [html, amount] of [
      ["<div>MRP ₹35</div><div>₹10 cashback</div>", "10"],
      ["<div>MRP ₹35</div><div>Save ₹5</div>", "5"],
      ["<div>MRP ₹35</div><div><div>₹5</div><div>OFF</div></div>", "5"],
    ] as const)
      assert.ok(!prices(html).includes(amount), html);
  });

  test(`${store}: "₹5" over "OFF" doesn't make a clear price vanish`, () => {
    assert.deepEqual(
      prices("<div><div>₹5</div><div>OFF</div></div><div>₹30</div><s>₹35</s>"),
      ["30"],
    );
  });
}
