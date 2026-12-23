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

// Made-up ways to write a size. Read right or not at all, but never as another size.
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

// Beside the size stands text with slashes, dashes and prices of its own.
for (const [written, size] of [
  ["1 pc (approx. 400 to 600 g)", "1 pcs"],
  ["6 pcs (approx. 900 g)", "6 pcs"],
  ["Sample Milk 4.5/5 500 ml", "500 ml"],
  ["Sample Soap 3 in 1 - 1 kg", "1 kg"],
  ["Pack of 2 - 500 g", "2 x 500 g"],
  ["8-10 mins 500 g", "500 g"],
  ["Sample Milk 1 l ₹62 ₹6.20/100 ml", "1 l"],
  ["₹120/pack of 2 500 g", "2 x 500 g"],
  ["500-600 g", undefined],
  ["400 to 600 g", undefined],
  ["1 - 1.5 kg", undefined],
] as const)
  test(`"${written}" is read as ${size ?? "no size"}`, () => {
    assert.equal(packText(written), size);
  });
