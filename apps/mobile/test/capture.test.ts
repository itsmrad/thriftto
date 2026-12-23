import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { captureScript } from "../capture.bundle.ts";
import {
  acceptCapture,
  applyEdit,
  confirmPin,
  ingestEndpoint,
  navigationDecision,
  notQuickReason,
  type Provider,
  pageProvider,
  parseToken,
  removeItem,
  sendObservations,
  toJsonl,
  unconfirmedQuickReason,
} from "../capture.ts";
import { indianPin } from "../location.ts";
import { settleMs, settleSearch, storeTimeout } from "../search.ts";

const now = new Date("2025-03-01T12:00:00.000Z");
const urls: Record<Provider, string> = {
  blinkit: "https://blinkit.com/prn/sample/prid/123?tracking=discard",
  zepto:
    "https://www.zepto.com/pn/sample/pvid/12345678-abcd-4123-8abc-123456789abc",
  instamart: "https://www.swiggy.com/instamart/item/SAMPLE1234",
  bigbasket: "https://www.bigbasket.com/pd/123456/sample-milk",
  "amazon-now": "https://www.amazon.in/dp/SAMPLE1234?ref=discard",
  "flipkart-minutes":
    "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890&lid=discard",
  jiomart: "https://www.jiomart.com/product/sample-milk-abc123-999",
};
const ids: Record<Provider, string> = {
  blinkit: "123",
  zepto: "12345678-abcd-4123-8abc-123456789abc",
  instamart: "SAMPLE1234",
  bigbasket: "123456",
  "amazon-now": "SAMPLE1234",
  "flipkart-minutes": "SAMPLE1234567890",
  jiomart: "999",
};

function candidate(provider: Provider, change: Record<string, unknown> = {}) {
  return {
    productUrl: urls[provider],
    productId: ids[provider],
    label: "Sample Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr: "19.99",
    available: true,
    ...change,
  };
}

function message(provider: Provider, change: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "thriftto-capture",
    candidates: [candidate(provider, change)],
  });
}

function saved(provider: Provider, change: Record<string, unknown> = {}) {
  const result = acceptCapture(message(provider, change), provider, now);
  assert.ok(!("error" in result));
  return result;
}

test("Instamart product links stay in the app without allowing unrelated routes", () => {
  const productUrl =
    "https://instamart.in/p/amul-gold-pasteurised-full-cream-milk-TYF3262KU8";
  assert.equal(pageProvider(productUrl), "instamart");
  assert.equal(pageProvider("https://swiggy.com/instamart"), "instamart");
  assert.equal(pageProvider("https://instamart.in/p/invalid"), undefined);
  assert.equal(pageProvider("https://instamart.in/checkout"), undefined);
  assert.equal(
    saved("instamart", { productUrl, productId: "TYF3262KU8" }).items[0]
      ?.productUrl,
    productUrl,
  );
});

test("confirms any Indian PIN and does not guess", () => {
  for (const pin of ["560001", "110001", " 400001 "]) {
    const confirmed = confirmPin(pin);
    assert.equal(confirmed, pin.trim());
    assert.equal(indianPin.test(confirmed ?? ""), true);
  }
  for (const pin of ["", "012345", "12345", "4000011", "400 001", "4abc01"]) {
    assert.equal(confirmPin(pin), undefined);
    assert.equal(indianPin.test(pin.trim()), false);
  }
});

test("validates capture messages and ignores page pins and extra fields", () => {
  const blinkit = saved("blinkit");
  assert.equal(blinkit.items[0]?.sku, "blinkit:123");
  assert.equal(blinkit.items[0]?.storeId, "web");
  assert.equal(blinkit.items[0]?.needsSkuMapping, true);
  assert.equal(
    blinkit.items[0]?.productUrl,
    "https://blinkit.com/prn/sample/prid/123",
  );
  assert.equal(blinkit.items[0]?.observedAt, now.toISOString());
  assert.equal(
    saved("blinkit", { storeId: "dark-1" }).items[0]?.storeId,
    "dark-1",
  );
  for (const provider of Object.keys(urls) as Provider[]) {
    assert.equal(saved(provider, { quickService: true }).items.length, 1);
  }
  for (const raw of [
    "",
    "{",
    JSON.stringify({ type: "other", candidates: [] }),
    JSON.stringify({ type: "thriftto-capture", candidates: [], pin: "560001" }),
  ]) {
    assert.ok("error" in acceptCapture(raw, "blinkit", now));
  }
  for (const raw of [
    message("blinkit", { pin: "560001" }),
    message("blinkit", { phone: "9".repeat(10) }),
    message("blinkit", {
      name: "[redacted]",
      address: "[private]",
      order: "9",
    }),
    message("blinkit", { priceInr: "0" }),
    message("blinkit", { priceInr: "1.999" }),
    message("blinkit", { available: "true" }),
    message("blinkit", { productId: "999" }),
    message("zepto"),
  ]) {
    const result = acceptCapture(raw, "blinkit", now);
    assert.ok(!("error" in result));
    assert.equal(result.items.length, 0);
    assert.equal(result.dropped.length, 0);
  }
  assert.ok("error" in acceptCapture("x".repeat(100_001), "blinkit", now));
});

test("drops non-quick rows for the four stores and confirms only bigbasket and jiomart", () => {
  for (const provider of [
    "flipkart-minutes",
    "amazon-now",
    "bigbasket",
    "jiomart",
  ] as const) {
    const dropped = saved(provider, { quickService: false });
    assert.equal(dropped.items.length, 0);
    assert.equal(dropped.dropped[0]?.reason, notQuickReason("Sample Milk"));
  }
  for (const provider of ["bigbasket", "jiomart"] as const) {
    const missing = saved(provider);
    assert.equal(missing.items.length, 0);
    assert.equal(
      missing.dropped[0]?.reason,
      unconfirmedQuickReason("Sample Milk"),
    );
    const kept = saved(provider, { quickService: true });
    const line = toJsonl(kept.items, "560001");
    assert.ok(line);
    assert.equal(JSON.parse(line).quickDeliveryConfirmed, true);
  }
  const blinkit = saved("blinkit", { quickService: false });
  assert.equal(blinkit.items.length, 1);
  const flipkart = saved("flipkart-minutes", { quickService: true });
  const line = toJsonl(flipkart.items, "110001");
  assert.ok(line);
  assert.equal(JSON.parse(line).quickDeliveryConfirmed, undefined);
  assert.equal(
    JSON.parse(line).productUrl,
    "https://www.flipkart.com/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890",
  );
  assert.doesNotMatch(
    line,
    /needsSkuMapping|productId|quickService|phone|address|order|token/,
  );
});

test("review edits and removals stay on the captured row", () => {
  const { items } = saved("zepto", { quickService: true });
  const id = items[0]?.id ?? "";
  assert.equal(applyEdit(items, id, { priceInr: "1.999" }), undefined);
  assert.equal(items[0]?.priceInr, "19.99");
  const edited = applyEdit(items, id, { label: "Edited Milk", priceInr: "25" });
  assert.equal(edited?.[0]?.label, "Edited Milk");
  assert.equal(edited?.[0]?.priceInr, "25");
  assert.equal(edited?.[0]?.sku, "zepto:12345678-abcd-4123-8abc-123456789abc");
  assert.equal(removeItem(items, id).length, 0);
  assert.equal(toJsonl([], "560001"), undefined);
  assert.equal(toJsonl(items, "560001 "), undefined);
});

test("navigation stays on the seven https hosts and opens the rest outside", () => {
  assert.equal(
    navigationDecision("https://blinkit.com/prn/x/prid/1", true),
    "load",
  );
  assert.equal(
    navigationDecision("https://www.blinkit.com/", true),
    "external",
  );
  assert.equal(navigationDecision("https://www.zepto.com/pn/x", true), "load");
  assert.equal(navigationDecision("https://zepto.com/", true), "external");
  assert.equal(
    navigationDecision(
      "https://www.swiggy.com/instamart/item/SAMPLE1234",
      true,
    ),
    "load",
  );
  assert.equal(
    navigationDecision("https://www.swiggy.com/restaurants", true),
    "external",
  );
  assert.equal(
    navigationDecision("https://www.swiggy.com/instamartfoo", true),
    "external",
  );
  assert.equal(navigationDecision("https://www.flipkart.com/", true), "load");
  assert.equal(
    navigationDecision("https://www.amazon.in/dp/SAMPLE1234", true),
    "load",
  );
  assert.equal(navigationDecision("https://amazon.in/", true), "external");
  assert.equal(
    navigationDecision("https://www.bigbasket.com/pd/1/x", true),
    "load",
  );
  assert.equal(
    navigationDecision("https://www.jiomart.com/product/x", true),
    "load",
  );
  assert.equal(navigationDecision("http://blinkit.com/", true), "external");
  assert.equal(
    navigationDecision("https://www.zeptonow.com/", true),
    "external",
  );
  assert.equal(
    navigationDecision("https://blinkit.com.evil.com/", true),
    "external",
  );
  assert.equal(navigationDecision("javascript:alert(1)", true), "block");
  assert.equal(
    navigationDecision("https://user:pass@blinkit.com/", true),
    "block",
  );
  assert.equal(
    navigationDecision("https://cdn.example.com/a.png", false),
    "load",
  );
  assert.equal(pageProvider("https://www.swiggy.com/instamart"), "instamart");
  assert.equal(pageProvider("https://www.swiggy.com/"), undefined);
});

test("send uses the token as a header and refuses store endpoints", () => {
  assert.equal(ingestEndpoint({}), "http://127.0.0.1:3000/v2/observations");
  assert.equal(
    ingestEndpoint({
      EXPO_PUBLIC_INGEST_ENDPOINT: "https://blinkit.com/v2/observations",
    }),
    undefined,
  );
  assert.equal(parseToken("bad token"), undefined);
  assert.equal(parseToken("ingest-token"), "ingest-token");
  const calls: { url: string; init: RequestInit }[] = [];
  const body = toJsonl(saved("blinkit").items, "560001");
  assert.ok(body);
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(null, { status: 204 });
  };
  return sendObservations(
    "http://127.0.0.1:3000/v2/observations",
    "ingest-token",
    body,
    fetchImpl,
  ).then(() => {
    assert.equal(calls[0]?.url, "http://127.0.0.1:3000/v2/observations");
    assert.equal(calls[0]?.init.credentials, "omit");
    assert.equal(calls[0]?.init.redirect, "error");
    const headers = new Headers(calls[0]?.init.headers);
    assert.equal(headers.get("Authorization"), "Bearer ingest-token");
    assert.doesNotMatch(
      String(calls[0]?.init.body),
      /ingest-token|needsSkuMapping/,
    );
  });
});

test("the bundled Minutes parser cannot send non-quick HYPERLOCAL rows", (t) => {
  const href = urls["flipkart-minutes"];
  const product = {
    "@type": "Product",
    name: "Sample Beans 200 g",
    url: href,
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price: "20",
      availability: "https://schema.org/InStock",
    },
  };
  for (const quick of [false, true]) {
    const header = quick ? "<header>Flipkart Minutes</header>" : "";
    const { document } = parseHTML(
      `<html><body>${header}<script type="application/ld+json">${JSON.stringify(product)}</script></body></html>`,
    );
    const cookieAccess = t.mock.fn();
    Object.defineProperty(document, "cookie", {
      get: cookieAccess,
      set: cookieAccess,
    });
    let raw: unknown;
    runInNewContext(captureScript, {
      URL,
      URLSearchParams,
      document,
      location: { href },
      window: {
        ReactNativeWebView: {
          postMessage: (message: string) => {
            raw = message;
          },
        },
      },
    });
    const review = acceptCapture(raw, "flipkart-minutes", now);
    assert.equal(cookieAccess.mock.callCount(), 0);
    assert.ok(!("error" in review));
    assert.equal(review.dropped.length, quick ? 0 : 1);
    assert.equal(!!toJsonl(review.items, "560001"), quick);
  }
});

const forbiddenApi =
  /(?:\.\s*|\[\s*["'`])cookie\b|localStorage|sessionStorage|indexedDB|XMLHttpRequest|\bfetch\s*\(|\beval\s*\(/i;

test("the injected script only posts candidates", () => {
  assert.match(captureScript, /thriftto-capture/);
  assert.match(captureScript, /ReactNativeWebView/);
  assert.doesNotMatch(captureScript, forbiddenApi);
});

test("the bundle guard catches cookie access but allows privacy key names", () => {
  for (const access of [
    "document.cookie",
    "document . cookie",
    'document["cookie"]',
    "document['Cookie']",
    "document[`cookie`]",
    "window.localStorage",
    "sessionStorage.getItem(k)",
    "indexedDB.open(n)",
    "new XMLHttpRequest()",
    "fetch(u)",
    "eval(s)",
  ]) {
    assert.match(access, forbiddenApi, access);
  }
  for (const safe of [
    "/token|session|cookie|auth/i",
    'key === "cookie"',
    "skipCookieKeys",
  ]) {
    assert.doesNotMatch(safe, forbiddenApi, safe);
  }
});

function runBundle(
  html: string,
  href: string,
  settle?: number,
  observe = false,
) {
  const { document, MutationObserver } = parseHTML(
    `<html><body>${html}</body></html>`,
  );
  return {
    document,
    posted: new Promise<unknown>((resolve) => {
      runInNewContext(captureScript, {
        ...(observe ? { MutationObserver } : {}),
        URL,
        URLSearchParams,
        Date,
        setTimeout,
        document,
        location: { href },
        addEventListener: (_: string, fn: () => void) => setTimeout(fn, 0),
        window: {
          __thrifttoSettle: settle,
          ReactNativeWebView: { postMessage: resolve },
        },
      });
    }),
  };
}

test("the bundled script flags login, location and captcha pages without solving them", async () => {
  for (const [html, page] of [
    ['<form><input type="password"></form>', "login"],
    ["<p>Please select your delivery location to see products</p>", "location"],
    ['<iframe src="https://example.com/recaptcha/api2"></iframe>', "captcha"],
    ["<p>Are you a robot?</p>", "captcha"],
    ["<p>No results for milk</p>", "ok"],
  ] as const) {
    const message = JSON.parse(
      String(await runBundle(html, "https://blinkit.com/s/?q=milk").posted),
    );
    assert.equal(message.page, page, html);
    assert.deepEqual(acceptCapture(JSON.stringify(message), "blinkit", now), {
      items: [],
      dropped: [],
      page,
    });
  }
});

test("in the background the bundled script waits for rendered listing cards", async () => {
  const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad0c";
  const run = runBundle("", "https://www.zepto.com/search?query=milk", 3000);
  setTimeout(() => {
    run.document.body.innerHTML = `<div><a href="/pn/amul/pvid/${pvid}"><img src="https://cdn.zeptonow.com/a.jpg" alt="Amul Taaza Toned Milk"><span>500 ml</span><span>₹27</span><s>₹29</s></a><button>ADD</button></div>`;
  }, 100);
  const review = acceptCapture(await run.posted, "zepto", now);
  assert.ok(!("error" in review));
  assert.equal(review.page, "ok");
  assert.deepEqual(
    review.items.map(({ productId, priceInr, mrpInr, imageUrl, pack }) => ({
      productId,
      priceInr,
      mrpInr,
      imageUrl,
      pack,
    })),
    [
      {
        productId: pvid,
        priceInr: "27",
        mrpInr: "29",
        imageUrl: "https://cdn.zeptonow.com/a.jpg",
        pack: "500 ml",
      },
    ],
  );
});

const zeptoCard = (n: number) =>
  `<div><a href="/pn/milk-${n}/pvid/2a231315-2b07-4de0-af4a-3a4f9c48ad0${n}"><img src="https://cdn.example/${n}.jpg" alt="Sample Milk ${n}"><span>500 ml</span><span>₹2${n}</span></a><button>ADD</button></div>`;

test("background capture waits until the card count holds steady", async () => {
  for (const observe of [false, true]) {
    const start = Date.now();
    const run = runBundle(
      zeptoCard(1),
      "https://www.zepto.com/search?query=milk",
      5000,
      observe,
    );
    setTimeout(() => {
      run.document.body.innerHTML = zeptoCard(1) + zeptoCard(2);
    }, 600);
    const message = JSON.parse(String(await run.posted));
    const took = Date.now() - start;
    assert.equal(message.candidates.length, 2, `observer ${observe}`);
    assert.ok(took >= 1800 && took < 3500, `${took} ms`);
  }
});

test("a login dialog at the settle cap invalidates the held cards", async () => {
  const run = runBundle(
    zeptoCard(1),
    "https://www.zepto.com/search?query=milk",
    200,
    true,
  );
  run.document.body.insertAdjacentHTML(
    "beforeend",
    '<div role="dialog"><input type="password"></div>',
  );
  const message = JSON.parse(String(await run.posted));
  assert.equal(message.page, "login");
  assert.deepEqual(message.candidates, []);
});

test("a listing that never settles is still read at the settle cap", async () => {
  const start = Date.now();
  const run = runBundle(
    zeptoCard(1),
    "https://www.zepto.com/search?query=milk",
    1500,
    true,
  );
  let n = 1;
  const grow = setInterval(() => {
    n = (n % 8) + 1;
    run.document.body.innerHTML = Array.from({ length: n }, (_, i) =>
      zeptoCard(i + 1),
    ).join("");
  }, 300);
  const message = JSON.parse(String(await run.posted));
  clearInterval(grow);
  assert.ok(message.candidates.length > 0);
  assert.ok(Date.now() - start < 2500);
});

test("slow storefronts get a longer search cap and settle", () => {
  for (const provider of ["zepto", "instamart"] as const) {
    assert.equal(storeTimeout(provider), 20_000);
    assert.equal(settleMs(provider), 13_000);
  }
  for (const provider of ["amazon-now", "jiomart", "bigbasket"] as const) {
    assert.equal(storeTimeout(provider), 30_000);
    assert.equal(settleMs(provider), 23_000);
  }
  for (const provider of ["blinkit", "flipkart-minutes"] as const) {
    assert.equal(storeTimeout(provider), 15_000);
    assert.equal(settleMs(provider), 8_000);
  }
});

test("Blinkit waits through a transient location prompt for a rendered listing", async () => {
  const run = runBundle(
    "<p>Select your delivery location</p>",
    "https://www.blinkit.com/s/?q=private",
    2500,
  );
  run.document.body.innerHTML =
    '<div role="button" data-pf="" data-product-id="234"><div>Sample Milk</div><div>500 ml</div><span>₹27</span><s>₹31</s><div role="button" data-pf="">ADD</div></div>';
  const raw = String(await run.posted);
  assert.doesNotMatch(raw, /private|location prompt/);
  const result = acceptCapture(raw, "blinkit", now);
  assert.ok(!("error" in result));
  assert.equal(result.page, "ok");
  assert.deepEqual(result.diagnostic, { cards: 1, reason: "none" });
  assert.equal(result.items[0]?.priceInr, "27");
  assert.equal(result.items[0]?.mrpInr, "31");
  assert.equal(result.items[0]?.available, true);
  assert.doesNotMatch(JSON.stringify(result.items), /diagnostic|cards|reason/);
});

test("a blocked Blinkit page is not reported as an empty listing", async () => {
  const run = runBundle(
    "<p>Access denied</p>",
    "https://blinkit.com/s/?q=private",
    2000,
  );
  const raw = String(await run.posted);
  assert.doesNotMatch(raw, /Access denied|private/);
  assert.equal(JSON.parse(raw).page, "blocked");
});

test("malformed search labels cannot break capture", () => {
  assert.equal(
    saved("blinkit", { searchOnly: true, label: "\ud800" }).items.length,
    0,
  );
});

test("synthetic search rows stay out of the feed and diagnostics count both identities", async () => {
  const url = "https://blinkit.com/s/?q=milk";
  const card = (attrs: string, label: string) =>
    `<div role="button" data-pf="" ${attrs}><div>${label}</div><div>500 ml</div><div>₹27</div><button>ADD</button></div>`;
  const data = String(
    await runBundle(
      card('data-pid="123"', "Real Milk") + card("", "Sample Milk"),
      url,
      1000,
    ).posted,
  );
  const result = settleSearch(
    { kind: "search", provider: "blinkit", id: "blinkit", url },
    { type: "message", url, data },
    now,
  );
  assert.ok(result?.status === "found");
  assert.match(result.diagnostic ?? "", /1 real \/ 1 synthetic/);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[1]?.searchOnly, true);
  assert.doesNotMatch(
    toJsonl(result.items, "560001") ?? "",
    /Sample Milk|search-/,
  );
  assert.equal(toJsonl(result.items.slice(1), "560001"), undefined);
});

test("captured image and MRP must be https and not below the price", () => {
  const base = {
    productUrl:
      "https://www.zepto.com/pn/a/pvid/2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
    productId: "2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
    label: "Milk",
    variant: "Milk",
    pack: "500 ml",
    priceInr: "27",
    available: true,
  };
  const read = (extra: object) =>
    acceptCapture(
      { type: "thriftto-capture", candidates: [{ ...base, ...extra }] },
      "zepto",
      now,
    );
  for (const extra of [
    { imageUrl: "http://cdn.example/a.jpg" },
    { imageUrl: "https://cdn.example/a.jpg" },
    { imageUrl: "https://cdn.grofers.com/a.jpg" },
    { imageUrl: "javascript:alert(1)" },
    { imageUrl: "https://user:pw@cdn.example/a.jpg" },
    { mrpInr: "26" },
    { mrpInr: "abc" },
  ]) {
    const review = read(extra);
    assert.ok(
      !("error" in review) && review.items.length === 0,
      JSON.stringify(extra),
    );
  }
  const ok = read({
    imageUrl: "https://cdn.zeptonow.com/a.jpg?w=200#fragment",
    mrpInr: "29",
  });
  assert.ok(!("error" in ok));
  assert.equal(ok.items[0]?.imageUrl, "https://cdn.zeptonow.com/a.jpg");
  assert.equal(ok.items[0]?.mrpInr, "29");
});

// Redacted from a hydrated www.bigbasket.com/ps/ card (Chakra class names dropped).
const bigbasketCard = (id: string, slug: string, name: string, price: string) =>
  `<li><div><a href="/pd/${id}/${slug}/"><div><div><img alt="${name} 1 L " src="https://www.bbassets.com/media/uploads/p/s/${id}_8-${slug}.jpg"></div><span>₹1 OFF</span></div></a></div><div><h3><a href="/pd/${id}/${slug}/"><div><div>Amul</div><div>10 mins</div></div><div>${name}</div></a><div><p>1 L </p><button></button></div></h3></div><div><span>${price}</span><s>₹86</s></div><div><div role="group"><button><p>Add</p></button></div></div></li>`;
const bigbasketPage = (cards: string) =>
  `<div aria-hidden="true"><p>Select location to view product availability in your area</p><main>${cards}</main></div><div role="dialog" aria-modal="true"><p>Get the bigbasket app</p><button>Continue with web</button></div>`;

test("login and location controls override real cards, unlike promotions", async () => {
  const card = bigbasketCard(
    "40175764",
    "milk",
    "Amul Gold Homogenised Milk",
    "₹83",
  );
  for (const [controls, expected] of [
    ['<input type="password">', "login"],
    ['<p>Log in</p><input type="tel">', "login"],
    ["<button>Send OTP</button>", "login"],
    ['<input placeholder="Enter pincode">', "location"],
    ["<button>Select delivery address</button>", "location"],
    ["<button>View discounts</button>", "ok"],
  ] as const) {
    const html = `${card}<div role="dialog">${controls}</div>`;
    const result = JSON.parse(
      String(
        await runBundle(html, "https://www.bigbasket.com/ps/?q=milk").posted,
      ),
    );
    assert.equal(result.page, expected);
    assert.equal(result.candidates.length, expected === "ok" ? 1 : 0);
  }
});

test("BigBasket's location hint is not a gate while product cards are on the page", async () => {
  const href = "https://www.bigbasket.com/ps/?q=amul%20milk";
  const priced = JSON.parse(
    String(
      await runBundle(
        bigbasketPage(
          bigbasketCard(
            "40175764",
            "amul-amul-gold-1-l",
            "Amul Gold Homogenised Milk",
            "₹83",
          ),
        ),
        href,
      ).posted,
    ),
  );
  assert.equal(priced.page, "ok");
  const review = acceptCapture(JSON.stringify(priced), "bigbasket", now);
  assert.ok(!("error" in review));
  assert.deepEqual(
    review.items.map(({ productId, priceInr, mrpInr }) => ({
      productId,
      priceInr,
      mrpInr,
    })),
    [{ productId: "40175764", priceInr: "83", mrpInr: "86" }],
  );
  assert.deepEqual(
    priced.candidates.map(
      ({ productId, priceInr, imageUrl }: Record<string, string>) => ({
        productId,
        priceInr,
        imageUrl,
      }),
    ),
    [
      {
        productId: "40175764",
        priceInr: "83",
        imageUrl:
          "https://www.bbassets.com/media/uploads/p/s/40175764_8-amul-amul-gold-1-l.jpg",
      },
    ],
  );
  const unpriced = JSON.parse(
    String(
      await runBundle(
        bigbasketPage(
          bigbasketCard(
            "40175764",
            "amul-amul-gold-1-l",
            "Amul Gold Homogenised Milk",
            "",
          ),
        ),
        href,
      ).posted,
    ),
  );
  assert.equal(unpriced.page, "ok");
  const empty = JSON.parse(
    String(await runBundle(bigbasketPage("<p>0 Item</p>"), href, 8000).posted),
  );
  assert.equal(empty.page, "ok");
  assert.deepEqual(empty.candidates, []);
});

test("BigBasket waits for delivery evidence before settling priced cards", async () => {
  const card = bigbasketCard("40175764", "milk", "Amul Gold Milk", "₹83");
  const run = runBundle(
    bigbasketPage(card.replace("10 mins", "")),
    "https://www.bigbasket.com/ps/?q=milk",
    3500,
  );
  setTimeout(() => {
    run.document.body.innerHTML = bigbasketPage(card);
  }, 1600);
  const review = acceptCapture(await run.posted, "bigbasket", now);
  assert.ok(!("error" in review));
  assert.equal(review.items[0]?.priceInr, "83");
});

test("BigBasket keeps reading past its location hint until cards render", async () => {
  const run = runBundle(
    bigbasketPage(""),
    "https://www.bigbasket.com/ps/?q=amul%20milk",
    3000,
  );
  setTimeout(() => {
    run.document.body.innerHTML = bigbasketPage(
      bigbasketCard(
        "40175764",
        "amul-amul-gold-1-l",
        "Amul Gold Homogenised Milk",
        "₹83",
      ),
    );
  }, 100);
  const message = JSON.parse(String(await run.posted));
  assert.equal(message.page, "ok");
  assert.deepEqual(
    message.candidates.map(({ productId }: { productId: string }) => productId),
    ["40175764"],
  );
});

test("BigBasket’s 0 Items line is no answer by itself, and cards below it count", async () => {
  const url = "https://www.bigbasket.com/ps/?q=milk";
  const card = bigbasketCard("40175764", "milk", "Amul Gold Milk", "₹83");
  for (const [below, expected] of [
    ["", "attention"],
    [`<h2>You may also like</h2>${card}`, "found"],
  ] as const) {
    const data = String(
      await runBundle(`<p>0 Items</p>${below}`, url, 8000).posted,
    );
    const result = settleSearch(
      { id: "bigbasket", kind: "search", provider: "bigbasket", url },
      { type: "message", url, data },
      now,
    );
    assert.equal(result?.status, expected);
  }
});
