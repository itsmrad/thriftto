import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { parseBigbasket, readBigbasket } from "../dist/parsers/bigbasket.js";

test("BigBasket Chrome search save has placeholders, not offers", () => {
  const { document } = parseHTML(
    readFileSync(
      new URL("./fixtures/bigbasket-listing.html", import.meta.url),
      "utf8",
    ),
  );
  const url = new URL("https://www.bigbasket.com/ps//");
  assert.deepEqual(parseBigbasket(document, url), []);
  assert.equal(readBigbasket(document, url).flags[0]?.code, "notProduct");
});

const id = "400123";
const productUrl = new URL(
  `https://www.bigbasket.com/pd/${id}/sample-toned-milk`,
);
const queried = new URL(`${productUrl.href}?nc=bbnow`);

function page(html: string, url: URL = productUrl) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`,
  );
  return { document: document as unknown as Document, url };
}

const jsonLd = (body: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(body)}</script>`;

const offer = {
  "@type": "Product",
  name: "Sample Milk",
  color: "Toned",
  size: "500 ml",
  url: productUrl.href,
  offers: {
    "@type": "Offer",
    priceCurrency: "INR",
    price: "42.50",
    availability: "https://schema.org/InStock",
    priceSpecification: {
      priceType: "https://schema.org/MSRP",
      price: "50",
      priceCurrency: "INR",
    },
  },
};

test("BigBasket JSON-LD does not treat a bbnow query as quick delivery", () => {
  const { document, url } = page(jsonLd(offer), queried);
  const report = readBigbasket(document, url);
  const row = report.candidates[0];
  assert.ok(row);
  assert.equal(row.provider, "bigbasket");
  assert.equal(row.productId, id);
  assert.equal(row.sku, `bigbasket:${id}`);
  assert.equal(row.priceInr, "42.5");
  assert.equal(row.pack, "500 ml");
  assert.equal(row.variant, "Toned");
  assert.equal(row.storeId, "web");
  assert.equal(row.quickService, false);
  assert.equal(row.confidence, "jsonld");
  assert.equal("pin" in row, false);
  assert.equal("needsSkuMapping" in row, false);
  assert.ok(report.flags.some((flag) => flag.code === "needsSkuMapping"));
  assert.deepEqual(parseBigbasket(document, url), report.candidates);
});

test("bbnow text and an embedded flag mark quick delivery; a header link does not", () => {
  const badge = page(`${jsonLd(offer)}<span>bbnow</span>`);
  assert.equal(
    readBigbasket(badge.document, badge.url).candidates[0]?.quickService,
    true,
  );
  const header = page(`${jsonLd(offer)}<header><a>Quick delivery</a></header>`);
  assert.equal(
    readBigbasket(header.document, header.url).candidates[0]?.quickService,
    false,
  );
  const flagged = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      is_bbnow: true,
      product: {
        id: 400123,
        desc: "Sample Milk",
        w: "500 ml",
        sp: 42.5,
        mrp: 50,
        available: true,
        store_id: "sample-store",
        phone: "9".repeat(10),
      },
    },
  )}</script><p>₹42.5</p><s>₹50</s>`;
  const row = readBigbasket(page(flagged).document, productUrl).candidates[0];
  assert.equal(row?.quickService, true);
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "embedded");
  assert.equal(row?.storeId, "sample-store");
  assert.equal(row?.pack, "500 ml");
  assert.doesNotMatch(JSON.stringify(row), /9{10}/);
});

test("a selling price above MRP, hidden paise, and unclear stock are skipped", () => {
  const above = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      id: 400123,
      name: "Sample Milk",
      w: "500 ml",
      sp: 60,
      mrp: 50,
      available: true,
    },
  )}</script><p>₹60</p><p>₹50</p>`;
  const high = readBigbasket(page(above).document, productUrl);
  assert.equal(high.candidates.length, 0);
  assert.ok(high.flags.some((flag) => flag.code === "priceAmbiguous"));

  const hidden = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      id: 400123,
      name: "Sample Milk",
      w: "500 ml",
      sp: 4250,
      mrp: 5000,
      inventory: 3,
    },
  )}</script><p>In stock</p>`;
  const skipped = readBigbasket(page(hidden).document, productUrl);
  assert.equal(skipped.candidates.length, 0);
  assert.ok(skipped.flags.some((flag) => flag.code === "priceUnitUnknown"));

  const quiet = structuredClone(offer);
  delete (quiet.offers as { availability?: string }).availability;
  const unknown = readBigbasket(page(jsonLd(quiet)).document, productUrl);
  assert.equal(unknown.candidates.length, 0);
  assert.ok(unknown.flags.some((flag) => flag.code === "availabilityUnknown"));
});

test("visible DOM uses the labeled selling price when the page says quick delivery", () => {
  const html = `<h1>Sample Milk 500 ml</h1><span class="mrp"><s>₹50</s></span><span class="selling">₹42.5</span><p>In stock</p><p>Quick delivery</p>`;
  const row = readBigbasket(page(html).document, productUrl).candidates[0];
  assert.equal(row?.priceInr, "42.5");
  assert.equal(row?.confidence, "dom");
  assert.equal(row?.quickService, true);
  assert.equal(row?.available, true);
  const other = new URL("https://www.amazon.in/dp/TESTASIN01");
  assert.equal(
    readBigbasket(page(html, other).document, other).flags[0]?.code,
    "hostMismatch",
  );
  const source = readFileSync(
    new URL("../src/parsers/bigbasket.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /document\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|\bfetch\s*\(|chrome\./,
  );
});

// Redacted from a hydrated www.bigbasket.com/ps/ card (Chakra class names dropped).
const card = (id: string, slug: string, name: string, price: string) =>
  `<li><div><a href="/pd/${id}/${slug}/"><div><div><img alt="${name} 1 L " src="https://www.bbassets.com/media/uploads/p/s/${id}_8-${slug}.jpg?tr=w-132,h-132,q-80"></div><span>₹1 OFF</span></div></a></div><div><h3><a href="/pd/${id}/${slug}/"><div><div>Amul</div><div>10 mins</div></div><div>${name}</div></a><div><p>1 L </p><button></button></div></h3></div><div><span>₹${price}</span><s>₹86</s></div><div><span>Har Din Sasta!</span><div role="group"><button><p>Add</p></button></div></div></li>`;
const hydrated = (cards: string, hidden = ' aria-hidden="true"') =>
  `<div${hidden}><header><p>Select location to view product availability in your area</p></header><main>${cards}</main></div><div role="dialog" aria-modal="true"><p>Get the bigbasket app for Better experience</p><button>Download App now</button><button>Continue with web</button></div>`;

test("BigBasket cards behind the app-install sheet are still read", () => {
  const { document, url } = page(
    hydrated(
      card(
        "40175764",
        "amul-amul-gold-1-l",
        "Amul Gold Homogenised Milk",
        "83",
      ) +
        card(
          "40114416",
          "amul-taaza-milk-1-l-pouch",
          "Amul Taaza Toned Milk",
          "72",
        ),
    ),
    new URL("https://www.bigbasket.com/ps/?q=amul%20milk"),
  );
  const rows = readBigbasket(document, url).candidates;
  assert.deepEqual(
    rows.map(({ productId, priceInr, mrpInr, imageUrl, quickService }) => ({
      productId,
      priceInr,
      mrpInr,
      imageUrl,
      quickService,
    })),
    [
      {
        productId: "40175764",
        priceInr: "83",
        mrpInr: "86",
        quickService: true,
        imageUrl:
          "https://www.bbassets.com/media/uploads/p/s/40175764_8-amul-amul-gold-1-l.jpg",
      },
      {
        productId: "40114416",
        priceInr: "72",
        mrpInr: "86",
        quickService: true,
        imageUrl:
          "https://www.bbassets.com/media/uploads/p/s/40114416_8-amul-taaza-milk-1-l-pouch.jpg",
      },
    ],
  );
});

test("BigBasket aria-hidden cards stay skipped without an open dialog", () => {
  const { document, url } = page(
    `<div><main><div aria-hidden="true">${card("40175764", "amul-amul-gold-1-l", "Amul Gold Homogenised Milk", "83")}</div></main></div>`,
    new URL("https://www.bigbasket.com/ps/?q=amul%20milk"),
  );
  assert.deepEqual(readBigbasket(document, url).candidates, []);
  const closed = page(
    `${hydrated(card("40175764", "amul-amul-gold-1-l", "Amul Gold Homogenised Milk", "83")).replace('role="dialog" aria-modal="true"', 'role="dialog" aria-modal="true" hidden')}`,
    new URL("https://www.bigbasket.com/ps/?q=amul%20milk"),
  );
  assert.deepEqual(readBigbasket(closed.document, closed.url).candidates, []);
});

// Constructed: the badge is the one seen on BigBasket's cards on 22 December, a lightning icon and "5 hrs" as its own text.
const hoursPage = (...times: string[]) => {
  const { document, url } = page(
    `<header><p>Delivers in 6 mins</p></header><main>${times
      .map((time, i) =>
        card(
          `4017576${i}`,
          "sample-milk-1-l",
          `Sample Milk ${i}`,
          "83",
        ).replace("<div>10 mins</div>", `<div>${time}</div>`),
      )
      .join("")}</main>`,
    new URL("https://www.bigbasket.com/ps/?q=milk"),
  );
  const { candidates, flags } = readBigbasket(document, url);
  // The app drops every card that isn't marked quick.
  return [candidates.filter((row) => row.quickService).length, flags[0]?.code];
};
const badge = (time: string) => `<svg></svg>${time}`;

test("BigBasket cards in hours give the hours read, never a price", () => {
  // The header says minutes on every one of these pages.
  assert.deepEqual(hoursPage(badge("5 hrs"), badge("5 hrs")), [
    0,
    "hoursOnly:5-5",
  ]);
  assert.deepEqual(hoursPage(badge("5 hrs"), "⚡3 hours"), [
    0,
    "hoursOnly:3-5",
  ]);
  assert.deepEqual(hoursPage("1 hr"), [0, "hoursOnly:1-1"]);
});

test("BigBasket's hours are not given beside a quick card, another day or no time at all", () => {
  assert.equal(hoursPage("10 mins", badge("5 hrs"))[0], 1);
  assert.doesNotMatch(`${hoursPage("10 mins", badge("5 hrs"))[1]}`, /hours/);
  assert.doesNotMatch(`${hoursPage("Tomorrow", badge("5 hrs"))[1]}`, /hours/);
  // One card doesn't speak for the others.
  for (const other of ["", "10 minutes"])
    assert.doesNotMatch(
      `${hoursPage(badge("5 hrs"), other, other)[1]}`,
      /hours/,
    );
  for (const time of ["", "0 hrs", "Pack for 5 hrs"]) {
    const [quick, code] = hoursPage(time, time);
    assert.equal(quick, 0);
    assert.doesNotMatch(`${code}`, /hours/, time);
  }
});

test("a BigBasket card in hours is not quick, whatever bbnow mark it also has", () => {
  assert.deepEqual(hoursPage(`${badge("5 hrs")}<span>bbnow</span>`), [
    0,
    "hoursOnly:5-5",
  ]);
  assert.equal(hoursPage("<span>bbnow</span>")[0], 1);
  const quick = (body: string) => {
    const { document, url } = page(`${jsonLd(offer)}${body}`);
    return readBigbasket(document, url).candidates.map(
      (row) => row.quickService,
    );
  };
  assert.deepEqual(quick("<span>bbnow</span>"), [true]);
  assert.deepEqual(quick("<span>bbnow</span><p>5 hrs</p>"), [false]);
  // A related product's hours say nothing of this one.
  const related = '<a href="/pd/40175999/other-milk/">Other</a><p>5 hrs</p>';
  const flag = `<script id="__NEXT_DATA__" type="application/json">{"is_bbnow":true}</script>`;
  assert.deepEqual(quick(`${flag}${related}`), [true]);
});

test("fruit and vegetables sold by the piece, with their weight beside it, are found", () => {
  const card = (n: number, name: string, pack: string) =>
    `<li><a href="/pd/1000${n}/fresho-sample/"><img alt="${name} ${pack}"></a><div><h3><a href="/pd/1000${n}/fresho-sample/"><div><div>fresho!</div><div>10 mins</div></div><div>${name}</div></a><p>${pack}</p></h3></div><div><span>₹3${n}</span><s>₹52</s></div><button>Add</button></li>`;
  const { document, url } = page(
    card(1, "Cauliflower", "1 pc (approx. 400 to 600 g)") +
      card(2, "Banana", "6 pcs (approx. 900 g)") +
      card(3, "Tomato", "1 kg"),
    new URL("https://www.bigbasket.com/ps/?q=vegetables"),
  );
  const report = readBigbasket(document, url);
  assert.deepEqual(
    report.candidates.map((row) => row.productId),
    ["10001", "10002", "10003"],
    JSON.stringify(report.flags),
  );
});
