import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseBlinkit } from "../dist/parsers/blinkit.js";
import { parseZepto } from "../dist/parsers/zepto.js";

// Synthetic rendered search pages. Real store search pages are not saved yet, so listing parsing is unverified.
function page(html: string, href: string) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url: new URL(href) };
}

const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad0c";
const pvid2 = "3b231315-2b07-4de0-af4a-3a4f9c48ad0d";

test("a rendered listing yields one row per product card with image and MRP", () => {
  const { document, url } = page(
    `<main>
      <div class="card"><a href="/pn/amul-taaza/pvid/${pvid}">
        <img src="https://cdn.zepto.example/a.jpg?w=200" alt="Amul Taaza Toned Milk">
        <span>500 ml</span><span>₹27</span><s>₹29</s></a>
        <button>ADD</button></div>
      <div class="card"><a href="/pn/nandini/pvid/${pvid2}">
        <img src="/b.jpg" alt="Nandini Toned Milk">
        <span>1 l</span><span>₹48</span><span>Out of stock</span></a></div>
      <a href="/pn/amul-taaza/pvid/${pvid}">Amul again</a>
    </main>`,
    "https://www.zepto.com/search?query=milk",
  );
  const rows = parseZepto(document, url);
  assert.deepEqual(
    rows.map(
      ({
        productId,
        label,
        pack,
        priceInr,
        mrpInr,
        available,
        imageUrl,
        confidence,
      }) => ({
        productId,
        label,
        pack,
        priceInr,
        mrpInr,
        available,
        imageUrl,
        confidence,
      }),
    ),
    [
      {
        productId: pvid,
        label: "Amul Taaza Toned Milk",
        pack: "500 ml",
        priceInr: "27",
        mrpInr: "29",
        available: true,
        imageUrl: "https://cdn.zepto.example/a.jpg?w=200",
        confidence: "dom",
      },
      {
        productId: pvid2,
        label: "Nandini Toned Milk",
        pack: "1 l",
        priceInr: "48",
        mrpInr: undefined,
        available: false,
        imageUrl: "https://www.zepto.com/b.jpg",
        confidence: "dom",
      },
    ],
  );
  assert.equal(
    rows[0]?.productUrl,
    `https://www.zepto.com/pn/amul-taaza/pvid/${pvid}`,
  );
});

test("listing cards without a clear price, stock or pack are skipped", () => {
  const { document, url } = page(
    `<div><a href="/prn/a/prid/101"><img alt="Milk A 500 ml">₹27 ₹25</a><button>ADD</button></div>
     <div><a href="/prn/b/prid/102"><img alt="Milk B 500 ml">₹30</a></div>
     <div><a href="/prn/c/prid/103"><img alt="Milk C">₹30</a><button>ADD</button></div>
     <div><a href="/prn/d/prid/104"><img alt="Milk D 1 l"><span>₹60</span></a><button>ADD</button></div>`,
    "https://blinkit.com/s/?q=milk",
  );
  assert.deepEqual(
    parseBlinkit(document, url).map((row) => row.productId),
    ["104"],
  );
});

test("product pages never fall back to listing links", () => {
  const { document, url } = page(
    `<h1>Milk A</h1><div><a href="/prn/b/prid/102"><img alt="Milk B 1 l">₹60</a><button>ADD</button></div>`,
    "https://blinkit.com/prn/a/prid/101",
  );
  assert.deepEqual(parseBlinkit(document, url), []);
});
