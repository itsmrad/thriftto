import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { redactPageSample } from "../dist/index.js";

const script = readFileSync(
  new URL("../dist/capture.js", import.meta.url),
  "utf8",
);
const search = "https://blinkit.com/s/?q=milk";

function fixture(href: string) {
  let reads = 0;
  const location = { href };
  const document = {
    location,
    querySelectorAll() {
      reads++;
      return [];
    },
    createElement() {
      reads++;
      throw new Error("unexpected DOM access");
    },
  };
  const context = {
    URL,
    location,
    document,
    window: {} as {
      __thrifttoCapture: () => unknown[];
      __thrifttoRedactSample: () => string;
    },
  };
  runInNewContext(script, context);
  return { context, reads: () => reads };
}

test("standalone capture and sample reject non-store and non-product routes before DOM access", () => {
  for (const href of [
    "https://blinkit.com/cart.html",
    "https://www.swiggy.com/instamart/profile",
    "https://other.example/s/?q=milk",
    `${search}&route=checkout`,
    `${search}&q=tea`,
    "https://www.amazon.in/s?k=milk",
    "https://www.flipkart.com/search?q=milk",
    `${search}#/checkout`,
  ]) {
    const { context, reads } = fixture(href);
    assert.equal(context.window.__thrifttoCapture().length, 0);
    assert.equal(context.window.__thrifttoRedactSample(), "");
    assert.equal(reads(), 0, href);
  }
});

test("standalone helpers stop after navigation even to another valid search", () => {
  for (const change of ["url", "document"]) {
    const { context, reads } = fixture(search);
    context.window.__thrifttoCapture();
    const before = reads();
    assert.ok(before);
    if (change === "url") context.location.href = `${search}tea`;
    else context.document = { ...context.document };
    context.window.__thrifttoCapture();
    context.window.__thrifttoRedactSample();
    assert.equal(reads(), before);
  }
});

test("direct sample helper declines sensitive documents before creating nodes", () => {
  const { context, reads } = fixture(
    "https://blinkit.com/myaccount/addressbook",
  );
  redactPageSample(context.document as unknown as Document);
  assert.equal(reads(), 0);
});
