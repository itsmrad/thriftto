import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { readBigbasket, readBlinkit, readZepto } from "../dist/index.js";

// Hand-written cards: what a store draws for a product in its basket is assumed, none was recorded.
const page = (html: string) =>
  parseHTML(`<!doctype html><html><body>${html}</body></html>`)
    .document as unknown as Document;

const card = (control: string, words = "") =>
  `<div role="button" data-pf="" id="231"><div>Sample Milk</div><div>500 ml</div><div>₹21</div><div>${words}</div>${control}</div>`;
const blinkit = (html: string) =>
  readBlinkit(page(html), new URL("https://blinkit.com/s/?q=milk")).candidates;
const read = (html: string) =>
  blinkit(html).map((c) => [c.label, c.pack, c.priceInr, c.available]);
const ADD = '<div role="button" data-pf="">ADD</div>';
const KEPT = read(card(ADD));

const PICTURES =
  '<div role="button"><button><svg></svg></button><div>1</div><button><svg></svg></button></div>';
const SIGNS = "<div><button>−</button><span>1</span><button>+</button></div>";

test("Blinkit: a counter in place of ADD is in stock, with what the card showed before", () => {
  assert.deepEqual(KEPT, [["Sample Milk", "500 ml", "21", true]]);
  for (const counter of [PICTURES, SIGNS])
    assert.deepEqual(read(card(counter)), KEPT);
});

test("Blinkit: a card that says no stays out, counter or not", () => {
  for (const words of [
    "Sold out",
    "Out of stock",
    "Currently unavailable",
    "Notify me",
    "Not in stock",
  ])
    assert.notEqual(blinkit(card(PICTURES, words))[0]?.available, true);
});

test("Blinkit: only the card's own counter is believed", () => {
  for (const other of [
    // A pager, buttons that say something else, a number beside one button, and nothing to count.
    "<div><button>Back</button><span>1</span><button>Next</button></div>",
    "<div><button></button><span>1</span></div>",
    "<div><button></button><span></span><button></button></div>",
  ])
    assert.deepEqual(read(card(other)), []);
  // The page's cart bar is no part of the card.
  assert.deepEqual(read(`${card("")}<div>${SIGNS}</div>`), []);
  assert.deepEqual(read(`<div>${card("")}${SIGNS}</div>`), []);
});

// The shape our add reads back after its press: a number between two buttons it can name.
const NAMED =
  '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
const zepto = (control: string, words = "", outside = "") =>
  readZepto(
    page(
      `<div><a data-testid="product-card" href="/pn/sample-milk/pvid/0a1b2c3d-1111-2222-3333-000000000001"><img alt="Sample Milk"><span>₹30</span><span>500 ml</span><span>${words}</span>${control}</a>${outside}</div>`,
    ),
    new URL("https://www.zepto.com/search?query=milk"),
  ).candidates.map((c) => [c.label, c.pack, c.priceInr, c.available]);

test("Zepto: a card with the counter our add reads is in stock", () => {
  const kept = zepto("<button>ADD</button>");
  assert.deepEqual(kept, [["Sample Milk", "500 ml", "30", true]]);
  for (const counter of [NAMED, SIGNS, NAMED.replace(">1<", ">3<")])
    assert.deepEqual(zepto(counter), kept);
  for (const words of ["Sold out", "Notify me", "Out of stock"])
    assert.notEqual(zepto(NAMED, words)[0]?.[3], true);
  for (const other of [
    // Buttons without a name, a pager, a picker, one button, two counters, a hidden one.
    PICTURES,
    NAMED.replace("Decrease quantity", "Previous").replace(
      "Increase quantity",
      "Next",
    ),
    "<select><option>1</option></select>",
    '<div><button aria-label="Increase quantity"></button><span>1</span></div>',
    NAMED + NAMED,
    `<div hidden>${NAMED}</div>`,
  ])
    assert.deepEqual(zepto(other), []);
  // The page's cart bar is no part of the card.
  assert.deepEqual(zepto("", "", NAMED), []);
});

const OPTIONS = '<div role="button" data-pf="">ADD<div>2 options</div></div>';

test('Blinkit: "ADD / 2 options" in one button is in stock', () => {
  assert.deepEqual(read(card(OPTIONS)), KEPT);
  assert.notEqual(blinkit(card(OPTIONS, "Sold out"))[0]?.available, true);
  assert.notEqual(blinkit(card(OPTIONS, "Notify me"))[0]?.available, true);
  // Only this wording, only an enabled button, only inside the card.
  assert.deepEqual(read(card("<button>See 2 options</button>")), []);
  assert.deepEqual(read(card("<button disabled>ADD 2 options</button>")), []);
  assert.deepEqual(read(`${card("")}${OPTIONS}`), []);
});

// The marks and their order were recorded on a results card; which box holds which is assumed, so both ways are read.
const stepper = (id: string, count = "1", inside = true) => {
  const number = `<p data-testid="sku_deck_stepper_count_${id}">${count}</p>`;
  const middle = inside
    ? `<button>${number}</button>`
    : `<button></button>${number}`;
  return `<div><button data-testid="decrement_qty_${id}">-</button>${middle}<button data-testid="increment_qty_${id}">+</button></div>`;
};
const bigbasketCard = (
  id: string,
  control: string,
  { eta = "5 mins", words = "" } = {},
) =>
  `<li><a href="/pd/${id}/sample-milk/"><img alt="Sample Milk"></a><h3><a href="/pd/${id}/sample-milk/"><div>${eta}</div><div>Sample Milk</div></a></h3><div>500 ml</div><div><span>₹38</span></div><div>${words}</div>${control}</li>`;
const bigbasket = (html: string) =>
  readBigbasket(
    page(`<ul>${html}</ul>`),
    new URL("https://www.bigbasket.com/ps/?q=milk"),
  ).candidates.map((c) => [
    c.productId,
    c.pack,
    c.priceInr,
    c.available,
    c.quickService,
  ]);
const MILK = "40090893";
const OTHER = "40090894";

test("BigBasket: a card with its own counter in place of Add is in stock, with what it showed before", () => {
  const kept = bigbasket(bigbasketCard(MILK, "<button><p>Add</p></button>"));
  assert.deepEqual(kept, [[MILK, "500 ml", "38", true, true]]);
  for (const counter of [
    stepper(MILK),
    stepper(MILK, "1", false),
    stepper(MILK, "12"),
  ])
    assert.deepEqual(bigbasket(bigbasketCard(MILK, counter)), kept);
});

test("BigBasket: a counter makes no card quick or in stock against its own words", () => {
  for (const words of ["Sold out", "Out of stock", "Notify me"])
    assert.notEqual(
      bigbasket(bigbasketCard(MILK, stepper(MILK), { words }))[0]?.[3],
      true,
      words,
    );
  assert.notEqual(
    bigbasket(bigbasketCard(MILK, stepper(MILK), { eta: "2 hrs" }))[0]?.[4],
    true,
  );
});

test("BigBasket: only the product's own whole counter is believed", () => {
  for (const other of [
    "",
    // Another product's, two of them, none in the basket, half a counter, a hidden one, and one without the marks.
    stepper(OTHER),
    stepper(MILK) + stepper(OTHER),
    stepper(MILK, "0"),
    stepper(MILK, ""),
    stepper(MILK).replace(`increment_qty_${MILK}`, ""),
    `<div hidden>${stepper(MILK)}</div>`,
    "<div><button>-</button><span>1</span><button>+</button></div>",
  ])
    assert.deepEqual(bigbasket(bigbasketCard(MILK, other)), [], other);
  // The neighbour's counter says nothing about this card.
  const both = bigbasketCard(MILK, "") + bigbasketCard(OTHER, stepper(OTHER));
  assert.deepEqual(
    bigbasket(both).map(([id]) => id),
    [OTHER],
  );
});
