import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { readBlinkit } from "../dist/index.js";
import { packText } from "../dist/parsers/common.js";

test("plain sizes are read as before", () => {
  assert.equal(packText("1.5 kg"), "1.5 kg");
  assert.equal(packText("0.5 kg"), "0.5 kg");
  assert.equal(packText("4 x 100 g"), "4 x 100 g");
});

// Made-up ways to write a size; none was seen at a store. Read right or not at all, but never as another size.
for (const [written, wrong] of [
  ["1/2 kg", "2 kg"],
  [".5 kg", "5 kg"],
  ["1,500 g", "500 g"],
  ["4*100 g", "100 g"],
  ["70 g*12", "70 g"],
] as const)
  test(`"${written}" is not read as ${wrong}`, () => {
    assert.notEqual(packText(written), wrong);
    const { document } = parseHTML(
      `<!doctype html><html><body><div role="button" data-pf="" aria-label="Sample Potato"><div>Sample Potato</div><div>${written}</div><div>₹30</div><button>ADD</button></div></body></html>`,
    );
    const rows = readBlinkit(
      document as unknown as Document,
      new URL("https://blinkit.com/s/?q=potato"),
    ).candidates;
    assert.ok(!rows.some((row) => row.pack === wrong));
  });

test("a half, a thousand and a star are read as they are written", () => {
  for (const [written, size] of [
    ["1/2 kg", "0.5 kg"],
    ["3/4 L", "0.75 l"],
    ["1/4kg", "0.25 kg"],
    ["2 x 1/2 kg", "2 x 0.5 kg"],
    ["(Pack of 2) 1/2 kg", "2 x 0.5 kg"],
    [".5 kg", "0.5 kg"],
    ["4 x .5 kg", "4 x 0.5 kg"],
    ["1,500 g", "1500 g"],
    ["1,000 ml", "1000 ml"],
    ["Sample Cola Max 1,500 ml", "1500 ml"],
    ["4x1,500 ml", "4 x 1500 ml"],
    ["2 x 1,500 ml", "2 x 1500 ml"],
    ["4*100 g", "4 x 100 g"],
    ["70 g*12", "12 x 70 g"],
    // As a card puts it: the price before or after the size.
    ["Sample Potato ₹30 1/2 kg", "0.5 kg"],
    ["Sample Rice Rs. 1,500 1/2 kg ₹1,800", "0.5 kg"],
    ["Sample Potato .5 kg ₹35.50 ₹1,500", "0.5 kg"],
    ["Sample Noodles 70 g*12 ₹168", "12 x 70 g"],
  ] as const)
    assert.equal(packText(written), size, written);
});

test("a size that could be two things is none", () => {
  for (const written of ["1 1/2 kg", "1-1/2 kg", "2*3*100 g", "70 g*6*2"])
    assert.equal(packText(written), undefined, written);
});

test("other numbers beside a size change nothing", () => {
  for (const [written, size] of [
    ["Sample 1/2 Fat Milk 500 ml", "500 ml"],
    ["Packed 1/2/26 500 ml", "500 ml"],
    ["Sample No 12/500 ml", "500 ml"],
    ["2,3 pcs", "3 pcs"],
    ["1/2 pcs", "2 pcs"],
    ["Pack of 2,500 ml", "2 x 500 ml"],
    ["Sample .5 Fat Milk Pack of 2,500 ml", "2 x 500 ml"],
    ["500 ml x 2,250 reviews", "2 x 500 ml"],
    ["Vitamin B12,500 ml", "500 ml"],
    ["Omega 3,6,500 g", "500 g"],
    ["₹1,500 500 ml", "500 ml"],
    ["₹35.50 500 ml ₹1,500", "500 ml"],
    ["7Up 750 ml", "750 ml"],
    ["100% Sample Juice 1 L", "1 l"],
    ["5 star 40 g", "40 g"],
    ["5* 500 ml", "500 ml"],
    ["4.5*500 ml", "500 ml"],
    ["Sample Milk*500 ml", "500 ml"],
    ["500 ml* 12 left", "500 ml"],
    ["500 ml * 10 mins", "500 ml"],
    ["500 ml*500 ml", "500 ml"],
    ["500 ml (Pack of 2)", "2 x 500 ml"],
    ["Sample Atta No.5 kg", "5 kg"],
    ["1 pack (500 g)", undefined],
  ] as const)
    assert.equal(packText(written), size, written);
});

test("a digit inside a word isn't a mixed number's whole", () => {
  for (const written of ["A2 1/2 L", "Sample Milk B12 1/2 l"])
    assert.equal(packText(written), "0.5 l", written);
  assert.equal(packText("(1 1/2 kg)"), undefined);
  assert.equal(packText("1.5 1/2 kg"), undefined);
});
