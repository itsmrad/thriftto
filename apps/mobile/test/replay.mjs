import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium, webkit } from "playwright";
import { NOW_HOME, nowListing } from "../bridge.ts";
import {
  captureScript,
  cartScript,
  listingScript,
  locationScript,
} from "../capture.bundle.ts";
import { PROVIDERS, STORES } from "../capture.ts";
import { listings } from "../listing.ts";
import { mapPage } from "../map-page.ts";
import { ownPosition } from "../store-point.ts";
import { fixtures, zeptoId } from "./listing-fixtures.ts";

const stores = [
  {
    store: "blinkit",
    chip: 'class="LocationBar__Container"',
    fixture: "blinkit-product",
    count: 1,
    expected: {
      label: "Amul Taaza Toned Milk",
      pack: "1 l",
      priceInr: "61",
      productId: String(561_270),
    },
  },
  {
    store: "zepto",
    chip: 'data-testid="user-address"',
    fixture: "zepto-product",
    count: 1,
    expected: {
      label: "Amul Taaza Homogenised Toned Milk (Tetra Pack)",
      pack: "200 ml",
      priceInr: "18",
      productId: "2a231315-2b07-4de0-af4a-3a4f9c48ad0c",
    },
  },
  {
    store: "instamart",
    chip: 'data-testid="address-bar"',
    fixture: "live-instamart-search",
    href: "https://www.swiggy.com/instamart/search?query=milk",
    count: 2,
    expected: {
      label: "Nandini GoodLife Toned Milk",
      pack: "1 l",
      priceInr: "80",
      productId: "search-e0d2b3c2",
    },
  },
  {
    store: "jiomart",
    chip: 'class="DeliverySection__addressCntAndDropdown"',
    fixture: "live-jiomart-search",
    href: "https://www.jiomart.com/products?q=milk",
    count: 4,
    expected: {
      label: "Nandini Shubham Pasteurised Standardised Milk 500 ml (Pouch)",
      pack: "500 ml",
      priceInr: "32",
      productId: String(7_529_451),
    },
  },
  {
    store: "flipkart-minutes",
    chip: 'data-testid="delivery-pincode"',
    fixture: "flipkart-minutes-search",
    href: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
    count: 2,
    expected: {
      label: "Amul Taaza Toned Milk",
      pack: "200 ml",
      priceInr: "18",
      productId: "MLKEUGQGVYFKTHWZ",
    },
  },
  {
    store: "amazon-now",
    chip: 'data-testid="delivery-address"',
    fixture: "amazon-now-results",
    href: "https://www.amazon.in/tez/browse?qcbrand=Example",
    count: 1,
    expected: {
      label: "Sample Toned Milk",
      pack: "500 ml",
      priceInr: "32",
      mrpInr: "38",
      productId: "TESTASIN01",
    },
  },
  {
    store: "bigbasket",
    chip: 'data-testid="addressDropdown"',
    fixture: "bigbasket-listing",
    href: "https://www.bigbasket.com/ps/?q=milk",
    count: 1,
    expected: {
      label: "Amul Gold Milk",
      pack: "1 l",
      priceInr: "83",
      mrpInr: "86",
      imageUrl: "https://www.bbassets.com/gold.jpg",
      productId: "12345",
    },
  },
];

const hydrated = `<li><a href="/pd/12345/amul-gold/"><img src="https://www.bbassets.com/gold.jpg"></a>
<h3><a href="/pd/12345/amul-gold/"><div><div>Amul</div><div>10 mins</div></div><div>Amul Gold Milk</div></a><div><p>1 L</p></div></h3>
<div><span>₹83</span><s>₹86</s></div><div role="group"><button>Add</button></div></li>`;

async function load(page, href, body) {
  await page.route(
    href,
    (route) => route.fulfill({ body, contentType: "text/html; charset=utf-8" }),
    { times: 1 },
  );
  await page.goto(href);
  await page.evaluate(() => {
    window.messages = [];
    window.ReactNativeWebView = {
      postMessage: (raw) =>
        window.messages.push(
          raw.startsWith("thriftto-location:") ? raw : JSON.parse(raw),
        ),
    };
  });
}

/** What the location script says ahead of its result: a note, not a result. */
const note =
  /^thriftto-location:[^:]*:(?:(?:shared|session|place):|(?:choosing|waiting)$)/;

async function inject(page, script) {
  await page.evaluate(script);
  await page.waitForFunction(
    (note) => window.messages.some((m) => !new RegExp(note).test(m)),
    note.source,
  );
  const messages = await page.evaluate(() => window.messages);
  const results = messages.filter((m) => !note.test(m));
  assert.equal(results.length, 1);
  assert.equal(messages.at(-1), results[0], "notes come before the result");
  return results[0];
}

/**
 * After our entry is tapped, BigBasket takes the place by itself (seen at the store on 23 Dec 2026). At Instamart that
 * moment was never seen; no confirm card was recorded at either. `card` is that made-up card, under a header that doesn't
 * say "Login": it may be a saved address, so its button stays the user's and the step has to end.
 * JioMart shows its map with the pin's words and "Confirm Location" (seen at the store on 23 Dec 2026). There `card` is a
 * button that comes in the window of the list instead.
 * Zepto shows a window of its own with a line about the order, the address and "Confirm Action" (seen on a phone). There
 * `card` is "Confirm location" in the window of the list, which no record shows.
 */
const takesItself = (provider) =>
  provider === "bigbasket" || provider === "instamart";

/** `guest`: Amazon's page says that nobody is signed in. Only then is anything pressed there. */
async function locationReplay(
  page,
  provider,
  chip,
  url,
  card = false,
  guest = true,
) {
  // Blinkit's rows and header show the area with its city, never a PIN. Zepto's rows do, too (seen on 23 Dec 2026).
  const named = provider === "blinkit" || provider === "zepto";
  // Blinkit was seen to take a row without a confirm step. Zepto asks in a window of its own.
  const ownStep = provider === "zepto";
  const direct = provider === "blinkit" || (takesItself(provider) && !card);
  const saved = provider === "amazon-now" || provider === "flipkart-minutes";
  const pin = provider === "instamart" ? "400001" : "0".repeat(6);
  const area = "Sample Area";
  const locality = named ? `${area}, Sample City` : area;
  const lines = (address) =>
    `<div>Sample Area</div><div>Sample City, ${address}</div>`;
  // Zepto's list was seen without a mark on its rows. No row of Instamart's was ever recorded: a name over its address.
  const row =
    provider === "zepto"
      ? `<button>${lines("India")}</button>`
      : provider === "instamart"
        ? `<button data-testid="location-suggestion">${lines(pin)}</button>`
        : provider === "blinkit"
          ? `<button class="LocationSearchList__LocationListContainer-a"><div class="LocationSearchList__LocationDetailContainer-b"><div class="LocationSearchList__LocationLabel-c">Sample Area</div><div>Sample City, India</div></div></button>`
          : `<button data-testid="${saved ? "saved-address" : "location-suggestion"}">${saved ? `${locality}, ` : ""}${pin}${provider === "bigbasket" ? `, ${locality}, India` : ""}</button>`;
  await load(
    page,
    url,
    `<button ${chip}>Set location</button>
    <div role="dialog"${provider === "zepto" ? ' data-testid="address-modal"' : ""} hidden>
      ${saved ? "" : '<input placeholder="Search locality">'}
      ${row}
      <button type="button" hidden>Confirm location</button>
    </div>${provider === "instamart" ? '<button data-testid="user-account-icon">Account</button>' : ""}${provider === "amazon-now" && guest ? '<a id="nav-link-accountList" href="#">Hello, sign in</a>' : ""}`,
  );
  await page.evaluate(
    ({ saved, header, direct, mapStep, ownStep }) => {
      const [open, choice, confirm] = document.querySelectorAll("button");
      const dialog = document.querySelector("[role=dialog]");
      window.steps = [];
      open.onclick = () => {
        window.steps.push("open");
        dialog.hidden = false;
      };
      const result = choice.innerHTML;
      // What stood there before the typing is no result.
      if (!saved) choice.innerHTML = "";
      if (!saved)
        document.querySelector("input").oninput = (event) => {
          window.steps.push(event.target.value);
          choice.innerHTML = result;
        };
      const take = () => {
        dialog.hidden = true;
        open.textContent = header;
      };
      choice.onclick = () => {
        window.steps.push("choose");
        if (direct) return take();
        // JioMart's list and search make way for its map, and only there "Confirm location" is pressed.
        if (mapStep) {
          document.querySelector("input").remove();
          choice.outerHTML = `<p>Please place pin in exact location</p><p>${result}</p>`;
        }
        if (ownStep) {
          document.querySelector("input").remove();
          choice.outerHTML = `<p>Order will be delivered here</p><p>${header}</p>`;
          confirm.textContent = "Confirm Action";
        }
        confirm.hidden = false;
      };
      confirm.onclick = () => {
        window.steps.push("confirm");
        take();
      };
    },
    // Instamart's header has to name the area as well as the PIN.
    {
      saved,
      direct,
      mapStep: provider === "jiomart" && !card,
      ownStep: ownStep && !card,
      header: named
        ? `${locality}, India`
        : provider === "instamart"
          ? `${locality}, ${pin}`
          : pin,
    },
  );
  const target = {
    provider,
    pin,
    locality,
    url,
    token: "replay",
    check: false,
  };
  const message = await inject(
    page,
    `(()=>{const target=${JSON.stringify(target)};${locationScript}})()`,
  );
  // Saved addresses are never pressed, so nothing is proven.
  assert.equal(
    message,
    `thriftto-location:replay:${card ? "manual" : !saved ? "synced" : provider === "amazon-now" ? "no-control" : "unknown"}`,
  );
  if (provider === "amazon-now" && !guest)
    return assert.deepEqual(await page.evaluate(() => window.steps), []);
  assert.deepEqual(await page.evaluate(() => window.steps), [
    "open",
    ...(saved ? [] : [provider === "jiomart" ? pin : locality]),
    ...(saved ? [] : direct || card ? ["choose"] : ["choose", "confirm"]),
  ]);
  if (saved)
    await page.evaluate(() => {
      document.querySelector("[role=dialog]").hidden = true;
    });
  // The window with the card is still open.
  if (card) return;
  if (provider === "zepto" || provider === "flipkart-minutes") {
    // The area's name alone is no proof, with its city it is.
    const inCity = `${area}, Sample City`;
    for (const [text, chosen, result] of [
      [area, area, "unknown"],
      [inCity, inCity, "synced"],
      ["Delivery", area, "unknown"],
    ]) {
      await page.evaluate((chipText) => {
        window.messages = [];
        document.querySelector("button").textContent = chipText;
      }, text);
      const response = await inject(
        page,
        `(()=>{const target=${JSON.stringify({ ...target, locality: chosen, check: true })};${locationScript}})()`,
      );
      assert.equal(response, `thriftto-location:replay:${result}`);
    }
  }
}

/** Only text that can be seen proves a place: a wrong one would stand for another area's prices. */
async function hiddenReplay(page, provider, chip, url) {
  const place = "Sample Area, Sample City";
  const reader =
    "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)";
  const target = {
    provider,
    pin: "0".repeat(6),
    locality: place,
    url,
    token: "replay",
    check: true,
  };
  for (const [header, result, outer = ""] of [
    [`<div>${place}</div>`, "synced"],
    [`<div style="display:contents"><b>${place}</b></div>`, "synced"],
    [`<div><div style="float:left">${place}</div></div>`, "synced"],
    [`<i style="display:none">Other City</i><b>${place}</b>`, "synced"],
    [`<b style="display:none">${place}</b>`, "unknown"],
    [`<div style="visibility:hidden"><b>${place}</b></div>`, "unknown"],
    [`<div style="opacity:0"><b>${place}</b></div>`, "unknown"],
    [`<b style="${reader}">${place}</b>`, "unknown"],
    [`<b>Sample Area</b><b style="${reader}">, Sample City</b>`, "unknown"],
    [`<div>${place}</div>`, "unknown", "opacity:0"],
  ]) {
    await load(
      page,
      url,
      `<div style="${outer}"><div ${chip}><p>8 mins</p>${header}</div></div>`,
    );
    // BigBasket looks for up to ten seconds.
    await page.evaluate(() => {
      const wait = window.setTimeout.bind(window);
      window.setTimeout = (look) => wait(look, 0);
    });
    assert.equal(
      await inject(
        page,
        `(()=>{const target=${JSON.stringify(target)};${locationScript}})()`,
      ),
      `thriftto-location:replay:${result}`,
      `${provider}: ${outer} ${header}`,
    );
  }
}

async function replayListing(page, store, href) {
  const [method, path] = listings[store];
  const url =
    {
      blinkit: "https://blinkit.com/s/?q=milk",
      zepto: "https://www.zepto.com/search?query=milk",
    }[store] ?? href;
  const link = {
    bigbasket: "/pd/123/sample-milk/",
    jiomart: "/product/sample-milk-mffn44-123",
  }[store];
  await load(
    page,
    url,
    link
      ? `<article><a href="${link}" aria-label="Sample Milk"><span>500 ml</span><span>₹32</span></a><button>Add</button></article>`
      : "<main></main>",
  );
  await page.route(
    new URL(path, url).href,
    (route) => route.fulfill({ json: fixtures[store] }),
    { times: 1 },
  );
  await page.evaluate(
    `(()=>{const store=${JSON.stringify(store)};${listingScript}})()`,
  );
  const data = await page.evaluate(
    async ({ method, path }) => {
      const response = await fetch(path, { method });
      return response.json();
    },
    { method, path },
  );
  assert.deepEqual(data, fixtures[store]);
  await page.waitForFunction(() => window.__thrifttoListing.size === 1);
  const capture = await inject(page, captureScript);
  assert.equal(capture.candidates.length, 1);
  const [item] = capture.candidates;
  assert.equal(item.productId, store === "zepto" ? zeptoId : "123");
  assert.equal(
    item.label,
    store === "jiomart" ? "Sample Milk 500 ml" : "Sample Milk",
  );
  assert.equal(item.pack, "500 ml");
  assert.equal(item.priceInr, "32");
  assert.equal(item.mrpInr, "35");
  assert.equal(item.brand, "Sample");
  assert.equal(item.available, true);
  assert.equal(
    item.imageUrl,
    {
      blinkit: "https://cdn.grofers.com/a.png",
      zepto: "https://cdn.zeptonow.com/production/cms/product_variant/milk.png",
      bigbasket: "https://www.bbassets.com/milk.jpg",
      jiomart: fixtures.jiomart.items[0].medias[0].url,
    }[store],
  );
}

function fixturePage({ store, fixture, href }) {
  const body = readFileSync(
    new URL(
      `../../../packages/capture/test/fixtures/${fixture}.html`,
      import.meta.url,
    ),
    "utf8",
  );
  return {
    url: href ?? body.match(/rel="canonical" href="([^"]+)"/)[1],
    body:
      store === "bigbasket"
        ? body.replace('<div class="Shimmer"></div>', hydrated)
        : body,
  };
}

async function replay(page, { store, fixture, href, count, expected, chip }) {
  const { url, ...saved } = fixturePage({ store, fixture, href });
  let { body } = saved;
  await locationReplay(
    page,
    store,
    chip,
    // The place is never set on a results page, and there Amazon's controls are none of ours.
    store === "amazon-now" ? "https://www.amazon.in/tez/browse/home" : url,
  );
  if (store === "amazon-now")
    await locationReplay(
      page,
      store,
      chip,
      "https://www.amazon.in/tez/browse/home",
      false,
      false,
    );
  if (["blinkit", "zepto", "bigbasket", "flipkart-minutes"].includes(store))
    await hiddenReplay(page, store, chip, url);
  if (store in fixtures) await replayListing(page, store, url);
  await load(page, url, body);
  const capture = await inject(page, captureScript);
  assert.equal(capture.type, "thriftto-capture");
  assert.equal(capture.page, "ok");
  assert.equal(capture.candidates.length, count);
  const item = capture.candidates[0];
  for (const [field, value] of Object.entries({
    mrpInr: undefined,
    imageUrl: undefined,
    available: true,
    ...expected,
  }))
    assert.equal(item[field], value, field);

  const { label, pack, priceInr, productId, productUrl, searchOnly } = item;
  const job = { pack, priceInr, productId, quantity: 1, searchOnly };
  if (["bigbasket", "jiomart", "amazon-now"].includes(store)) {
    const now = store === "amazon-now";
    const listing = now
      ? `<div data-csa-c-search-result-count="1"><div role="button"><p>${label}</p><span>${pack}</span><span aria-label="Current price: ₹${priceInr}">₹${priceInr}</span><p>₹1 OFF</p><button aria-label="Add ${label} to cart" data-csa-c-content-id="AsinFaceout-AddToCart-${productId}">+</button></div></div>`
      : body;
    await load(page, now ? nowListing("milk") : url, listing);
    await page.evaluate(
      ({ job, store }) => {
        window.__thrifttoCart = job;
        window.clicks = 0;
        const add = document.querySelector(
          store === "jiomart" ? 'button[aria-label="Add to cart"]' : "button",
        );
        add.onclick = () => {
          window.clicks++;
          add.outerHTML =
            store === "amazon-now"
              ? `<div><button aria-label="Remove one ${job.label} from cart">−</button><div><p>1</p></div><button aria-label="Add one more ${job.label} to cart">+</button></div>`
              : store === "bigbasket"
                ? "<div><button>-</button><button><p>1</p></button><button>+</button></div>"
                : '<div><button aria-label="decrease">−</button><span>1</span><button aria-label="increase">+</button></div>';
        };
      },
      { job: { ...job, label }, store },
    );
    assert.equal((await inject(page, cartScript)).status, "added");
    assert.equal(await page.evaluate(() => window.clicks), 1);
  }
  const minutes = store === "flipkart-minutes";
  const listing = minutes || store === "zepto";
  const fields = `<span>${label.replace(pack, "")}</span> <span>${pack}</span> <span>₹${priceInr}</span>`;
  const other =
    '<section data-product-id="other"><span>Other Milk</span><button>ADD</button></section>';
  let cartUrl = productUrl;
  if (listing) {
    job.label = label;
    cartUrl = minutes ? url : "https://www.zepto.com/search?query=milk";
    const tag = minutes ? "div" : "button";
    body = `${other}<a data-testid="product-card" href="${productUrl}"><div>${fields}<${tag} id="target">ADD</${tag}></div></a>`;
  } else if (searchOnly) {
    body = body.replace(
      'data-testid="buttonpair-add"',
      'data-testid="buttonpair-add" id="target"',
    );
  } else {
    const product = {
      "@type": "Product",
      name: label,
      size: pack,
      url: productUrl,
      offers: {
        "@type": "Offer",
        priceCurrency: "INR",
        price: priceInr,
        availability: "https://schema.org/InStock",
      },
    };
    body = `<script type="application/ld+json">${JSON.stringify(product)}</script>${other}<section data-product-id="${productId}">${fields}<div><button id="target">ADD</button></div></section>`;
  }
  await load(page, cartUrl, body);
  await page.evaluate(
    ({ job, minutes }) => {
      window.__thrifttoCart = job;
      window.clicks = [];
      document.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          const el = event.target;
          window.clicks.push(el.id);
          if (el.id === "target")
            el.outerHTML = minutes
              ? '<div><svg width="16" height="16"></svg><div><div>1</div></div><svg width="16" height="16"></svg></div>'
              : '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
        },
        true,
      );
    },
    { job, minutes },
  );
  const result = await inject(page, cartScript);
  assert.deepEqual(result, {
    type: "thriftto-cart",
    status: "added",
    added: 1,
    priceInr,
  });
  assert.deepEqual(await page.evaluate(() => window.clicks), ["target"]);

  for (const [gate, markup] of [
    ["login", '<input type="password">'],
    ["location", "<p>Select delivery location</p>"],
  ]) {
    await load(page, cartUrl, `${markup}<button>ADD</button>`);
    await page.evaluate((job) => {
      window.__thrifttoCart = job;
      window.clicks = 0;
      document.addEventListener("click", () => window.clicks++);
    }, job);
    assert.deepEqual(await inject(page, cartScript), {
      type: "thriftto-cart",
      status: "attention",
      page: gate,
      added: 0,
    });
    assert.equal(await page.evaluate(() => window.clicks), 0);
  }
}

const field = '<input inputmode="numeric" maxlength="10">';
const sheet = (style, text, attributes = 'role="dialog"') =>
  `<div ${attributes} style="position:fixed;background:#fff;${style}">${text}</div>`;
const phoneWall = sheet("inset:0", `Enter phone ${field}`);
const low = "left:0;right:0;bottom:0;height:90px";
const dim = (style = "") =>
  `<div style="position:fixed;inset:0;background:#0008;${style}"></div>`;
const google =
  "<button>Continue with Google</button><button>Continue with phone number</button>";
const mobile =
  "We need your mobile number to show prices. <button>Use mobile number</button>";
const offer = "Get the app <button>Continue with web</button>";
const plain = 'class="layer"';
const picture = `<img alt="" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')}" style="width:100%;height:100%">`;
// It leaves the first card, the header and the search free.
const lower = "left:0;right:0;bottom:0;height:60%";
/** What stands over the store's page, what a search says of it (false: covered), and whether anything may be pressed. */
const overlays = [
  ["nothing", "", "ok", true],
  ["a number asked for over the whole page", phoneWall, false, false],
  [
    "a login page in a frame",
    sheet("inset:0", '<iframe srcdoc="<input type=password>"></iframe>'),
    false,
    false,
  ],
  ["other ways to sign in", sheet("inset:0", google), "login", false],
  ["a button for the number", sheet("inset:0", mobile), "login", false],
  [
    "a phone field without a word of signing in",
    sheet("inset:0", 'Enter your mobile number to continue <input type="tel">'),
    "login",
    false,
  ],
  [
    "an email field",
    sheet("inset:0", 'Stay in touch <input type="email">'),
    "login",
    false,
  ],
  ["only a picture", sheet("inset:0", picture), false, false],
  [
    "a button that says nothing",
    sheet("inset:0", "<button>Continue</button>"),
    false,
    false,
  ],
  [
    "words in Hindi",
    sheet("inset:0", "ऑफ़र देखने के लिए app में जारी रखें <button>जारी रखें</button>"),
    false,
    false,
  ],
  ["a number, unmarked", sheet("inset:0", mobile, plain), "login", false],
  ["a picture, unmarked", sheet("inset:0", picture, plain), false, false],
  ["an app offer over the page", sheet("inset:0", offer), "ok", false],
  ["an app offer, unmarked", sheet("inset:0", offer, plain), "ok", false],
  [
    "an app offer with a sign-in",
    sheet("inset:0", `${offer}<button>Log in</button>`),
    "login",
    false,
  ],
  [
    "a coupon over the page",
    sheet("inset:0", "₹100 off! Coupon code SAVE <button>Got it</button>"),
    "ok",
    false,
  ],
  ["a lower sheet for the number", sheet(lower, mobile), "login", false],
  [
    "a lower sheet for the number, unmarked",
    sheet(lower, mobile, plain),
    "login",
    false,
  ],
  ["a lower app offer", sheet(lower, offer), "ok", false],
  ["a lower app offer, unmarked", sheet(lower, offer, plain), "ok", false],
  [
    "a low sheet that dims the page",
    dim() + sheet(low, `Enter phone ${field}`),
    false,
    false,
  ],
  [
    "a low sheet that dims the page, unmarked",
    dim() + sheet(low, mobile, plain),
    "login",
    false,
  ],
  [
    "a low app offer that dims the page and lets taps through",
    dim("pointer-events:none") + sheet(low, offer),
    "ok",
    false,
  ],
  [
    "a dimmed page that lets taps through",
    dim("pointer-events:none"),
    false,
    false,
  ],
  [
    "one box around what dims the page and its sheet",
    `<div style="position:fixed;inset:0;pointer-events:none"><div style="position:absolute;inset:0;background:#0008"></div><div style="position:absolute;${low};background:#fff">${mobile}</div></div>`,
    "login",
    false,
  ],
  [
    "the address, with saved ones after a sign-in",
    sheet(
      "inset:0",
      'Login to see saved addresses <input placeholder="Search your area">',
    ),
    "location",
    false,
  ],
  [
    "a small sheet on the button alone",
    sheet("left:20px;top:80px;width:50px;height:50px", `Enter phone ${field}`),
    "ok",
    false,
  ],
  [
    "a bar with a phone field",
    sheet(low, 'Download our app. Send me the link <input type="tel">'),
    "ok",
    true,
  ],
  [
    "a cookie bar",
    sheet(low, "We use cookies <button>Accept</button>"),
    "ok",
    true,
  ],
  [
    "a bar to sign in for offers",
    sheet(low, "<button>Login for offers</button>"),
    "ok",
    true,
  ],
  [
    "a modal bar to sign in for offers",
    sheet(
      low,
      "<button>Login for offers</button>",
      'role="dialog" aria-modal="true"',
    ),
    "ok",
    true,
  ],
  [
    "a bar for the saved addresses",
    sheet(low, "<button>Login to see saved addresses</button>"),
    "ok",
    true,
  ],
  [
    "a sign-up for offers that can be closed",
    sheet(
      "inset:0",
      'Sign up for offers <input type="email"><button aria-label="Close">✕</button>',
    ),
    "ok",
    false,
  ],
  [
    "a sign-up for offers that can't be closed",
    sheet(
      "inset:0",
      'Sign up for offers <input type="email"><button>Sign up</button>',
    ),
    "login",
    false,
  ],
  [
    "a sign-in by email that can be closed",
    sheet(
      "inset:0",
      'Sign in to continue to your offers <input type="email"><button>Close</button>',
    ),
    "login",
    false,
  ],
  [
    "offers for a phone number",
    sheet(
      "inset:0",
      'Sign up for offers <input type="tel"><button>Close</button>',
    ),
    "login",
    false,
  ],
  [
    "a sheet that has slid away",
    sheet("inset:0;transform:translateY(100%)", `Enter phone ${field}`),
    "ok",
    true,
  ],
  [
    "a drawer that waits beside the page",
    sheet(
      "inset:0;transform:translateX(-100%)",
      "Your basket is empty <button>Login</button>",
      'role="dialog" aria-modal="true"',
    ),
    "ok",
    true,
  ],
  [
    "a sheet that waits, faded out",
    sheet(
      "inset:0;opacity:0;pointer-events:none",
      mobile,
      'role="dialog" aria-modal="true"',
    ),
    "ok",
    true,
  ],
  [
    "an empty layer for messages",
    '<div style="position:fixed;inset:0;pointer-events:none"></div>',
    "ok",
    true,
  ],
  [
    "a message in its layer",
    `<div style="position:fixed;inset:0;pointer-events:none;z-index:9"><p style="position:absolute;bottom:9px;background:#000;color:#fff">Free delivery</p></div>`,
    "ok",
    true,
  ],
  ["the page's own background", dim("z-index:-1"), "ok", true],
  [
    "a high header",
    `<header style="position:fixed;left:0;right:0;top:-240px;height:290px;background:#fff">Zepto</header>`,
    "ok",
    true,
  ],
];
const inApp = (content) =>
  `<div id="app" style="position:fixed;inset:0;overflow:auto;background:#fff"><section style="position:relative;height:50px;background:#eee">Fresh today</section>${content}<section style="height:400px;background:#eee">More</section></div>`;
/** The same with the store's whole app in one fixed box, the sheet beside it or inside. */
const cases = overlays.flatMap(([name, over, read, press]) => [
  [name, (page) => page + over, read, press],
  ...(name === "the page's own background"
    ? []
    : [
        [
          `${name}, over a fixed app`,
          (page) => inApp(page) + over,
          read,
          press,
        ],
        [`${name}, in a fixed app`, (page) => inApp(page + over), read, press],
      ]),
]);

/** The scripts wait up to 14 s: their clock runs ten times as fast here. */
const hurry = () => {
  const { now } = Date;
  const start = now();
  const timer = window.setTimeout.bind(window);
  Date.now = () => start + (now() - start) * 10;
  window.setTimeout = (run, ms) => timer(run, ms / 10);
};

const hrefs = {
  zepto: "https://www.zepto.com/search?query=milk",
  instamart: "https://www.swiggy.com/instamart/search?query=milk",
  minutes: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
};
async function overlayReplay(page, mine) {
  const href = hrefs.zepto;
  const id = (n) => `2a231315-2b07-4de0-af4a-3a4f9c48ad0${n}`;
  const card = (n, top) =>
    `<a data-testid="product-card" href="/pn/milk/pvid/${id(n)}" style="position:absolute;left:25px;top:${top}px"><div><img alt="Milk ${n}" src="https://cdn.example/${n}.jpg" height="10"><span>Milk ${n}</span> <span>500 ml</span> <span>₹2${n}</span><br><button style="width:40px;height:40px">ADD</button></div></a>`;
  const results = `${card(1, 60)}${card(2, 2000)}<main style="height:4000px"></main>`;
  /** `opens`: what the tap itself opens. `closes`: when what lies there goes, in ms. */
  const tap = async (html, n = 1, opens = "", quantity = 1, closes = 0) => {
    await load(page, href, html);
    await page.evaluate(
      ({ job, opens, closes }) => {
        if (closes)
          setTimeout(() => document.getElementById("over").remove(), closes);
        window.__thrifttoCart = job;
        window.clicks = 0;
        document.addEventListener("click", (event) => {
          event.preventDefault();
          window.clicks++;
          const stepper =
            '<div><button aria-label="Decrease quantity" style="width:20px;height:20px"></button><span>1</span><button aria-label="Increase quantity" style="width:20px;height:20px"></button></div>';
          if (event.target.textContent === "ADD")
            event.target.outerHTML = stepper;
          else event.target.previousElementSibling.textContent = "2";
          document.body.insertAdjacentHTML("beforeend", opens);
        });
      },
      {
        job: {
          label: `Milk ${n}`,
          pack: "500 ml",
          priceInr: `2${n}`,
          productId: id(n),
          quantity,
        },
        opens,
        closes,
      },
    );
    const { status, added } = await inject(page, cartScript);
    return [status, added, await page.evaluate(() => window.clicks)];
  };
  /** Presses and typed words, whatever the script says at its end. */
  const touched = async (href, html, script) => {
    await load(page, href, html);
    await page.evaluate(() => {
      window.touched = 0;
      for (const type of ["click", "input"])
        document.addEventListener(
          type,
          ({ target }) => {
            // What stands on a sheet is not under it.
            if (!target.closest("[role=dialog]")) window.touched++;
          },
          true,
        );
    });
    await inject(page, script);
    return page.evaluate(() => window.touched);
  };
  const target = {
    provider: "zepto",
    pin: "0".repeat(6),
    locality: "Sample Area",
    url: "https://www.zepto.com/",
    token: "replay",
    check: false,
  };
  const setup = (cover) =>
    touched(
      target.url,
      cover(
        '<button data-testid="user-address" style="position:absolute;left:25px;top:90px;width:40px;height:40px">Set location</button><p>Milk ₹21</p>',
      ),
      `(()=>{const target=${JSON.stringify(target)};${locationScript}})()`,
    );
  const now = (cover) =>
    touched(
      NOW_HOME,
      cover(
        '<form style="position:absolute;left:25px;top:90px"><input readonly onclick="this.readOnly=false" data-testid="search-input" role="searchbox" style="width:40px;height:40px"><button type="button" aria-label="Search">Go</button></form><p>Milk ₹21</p>',
      ),
      `window.__thrifttoSettle=1500;window.__thrifttoQuery="milk";${captureScript}`,
    );
  await page.setViewportSize({ width: 390, height: 800 });
  await page.addInitScript(hurry);
  const wrong = [];
  const check = async ([name, cover, read, press]) => {
    const is = (what, actual, expected) => {
      if (`${actual}` !== `${expected}`)
        wrong.push(`${name}: ${what} ${actual}, not ${expected}`);
    };
    await load(page, href, cover(results));
    const capture = await inject(
      page,
      `window.__thrifttoSettle=1500;${captureScript}`,
    );
    is("page", capture.page, read || "ok");
    is("cards", capture.candidates.length, read === "ok" ? 2 : 0);
    if (!read)
      is("covered", /^covered/.test(capture.diagnostic.facts ?? ""), true);
    const [status, added, clicks] = await tap(cover(results));
    is("add", [status === "added", added, clicks], [press, +press, +press]);
    if (press) return;
    is("set-up presses", await setup(cover), 0);
    is("Amazon Now presses", await now(cover), 0);
  };
  for (const one of mine)
    await check(one).catch((error) =>
      wrong.push(`${one[0]}: ${error.message}`),
    );
  assert.deepEqual(wrong, []);
  if (mine[0] !== cases[0]) return;
  const free = (html) => html;
  assert.ok((await setup(free)) > 0, "the set-up presses on a free page");
  assert.ok((await now(free)) > 0, "Amazon Now's search is typed there");
  const through = dim("pointer-events:none");
  for (const over of [through, sheet(lower, offer)])
    assert.deepEqual(
      await tap(
        results + over.replace("<div", '<div id="over"'),
        1,
        "",
        1,
        3000,
      ),
      ["added", 1, 1],
      `closes in time: ${over}`,
    );
  // The other presses of the set-up: a link inside its box, and the box around a header's words.
  for (const [provider, url, html] of [
    [
      "amazon-now",
      "https://www.amazon.in/",
      '<p id="GLUXMobilePostalCodeLink" style="width:200px;height:40px"><a href="#pin" onclick="return false">Enter a pincode</a></p>',
    ],
    [
      "bigbasket",
      "https://www.bigbasket.com/",
      '<header style="height:60px;width:300px"><div style="height:50px;width:290px"><button style="height:40px;width:280px">Delivery in 10 mins</button></div></header>',
    ],
    [
      "bigbasket",
      "https://www.bigbasket.com/",
      '<div><input placeholder="Search for area or pin code"></div>',
    ],
  ]) {
    const script = `(()=>{const target=${JSON.stringify({ ...target, provider, url })};${locationScript}})()`;
    assert.ok((await touched(url, html, script)) > 0, `${html}: free`);
    assert.equal(await touched(url, html + through, script), 0, html);
  }
  // Instamart's own wall for a guest: in place of the products, not in a bar and really to be seen.
  const words = "Log in to continue shopping";
  for (const [html, expected] of [
    [`<main><h2>${words}</h2></main>`, "login"],
    [
      `<div style="position:fixed;inset:0;overflow:auto"><button>Log in</button> <span>to continue shopping</span></div>`,
      "login",
    ],
    [`<p>Milk</p><p style="visibility:hidden">${words}</p>`, "ok"],
    [`<p>Milk</p><p style="opacity:0">${words}</p>`, "ok"],
    [
      `<p>Milk</p><div style="position:fixed;bottom:0;left:0;right:0">${words}</div>`,
      "ok",
    ],
    [
      `<p>Milk</p><div style="position:fixed;inset:0;transform:translateX(100%)">${words}</div>`,
      "ok",
    ],
  ]) {
    await load(page, hrefs.instamart, html);
    const { page: state } = await inject(
      page,
      `window.__thrifttoSettle=1500;${captureScript}`,
    );
    assert.equal(state, expected, html);
  }
  // A "Login" link on the store's own page is no sign-in, and its products may come later.
  const head = '<div style="height:50px;background:#eee">Sample Colony</div>';
  const link = '<a href="/login">Login</a> <a href="/cart">Cart</a>';
  const box = (style, content) =>
    `<div id="list" style="position:${style};left:0;right:0;bottom:0;background:#fff;overflow:auto">${content}</div>`;
  const pages = {
    "a fixed list below the header": head + box("fixed;top:50px", link),
    "an absolute list below the header":
      head + box("absolute;top:50px;height:750px", link),
    "a list below a header with a price":
      head.replace("Colony", "Colony. Free delivery above ₹199") +
      box("fixed;top:50px", link),
    "a list with a newsletter in its footer":
      head +
      box("fixed;top:50px", `${link}<footer><input type="tel"></footer>`),
    "a list with a bar on it, marked as a dialog":
      head +
      box("fixed;top:50px", link) +
      sheet(
        low,
        "<button>Login for offers</button>",
        'role="dialog" aria-modal="true"',
      ),
    "the whole app in a box": `<p>Fresh food at home</p>${box("fixed;top:0", `<header>${link}</header>`)}`,
    "the whole app in a box without a header": `<p>Fresh food at home</p>${box("fixed;top:0", link)}`,
  };
  const late = async (href, html, items) => {
    await load(page, href, html);
    await page.evaluate((items) => {
      if (items)
        setTimeout(
          () =>
            document
              .getElementById("list")
              .insertAdjacentHTML("beforeend", items),
          1000,
        );
    }, items);
    const start = Date.now();
    const read = await inject(
      page,
      `window.__thrifttoSettle=5000;${captureScript}`,
    );
    return [read.page, read.candidates.length, Date.now() - start >= 450];
  };
  for (const [name, html] of Object.entries(pages)) {
    assert.deepEqual(
      (await late(href, html, card(1, 60) + card(2, 200))).slice(0, 2),
      ["ok", 2],
      name,
    );
    assert.deepEqual(await late(href, html), ["ok", 0, true], `${name}: empty`);
  }
  // A real one, in such a box or over it, still is, once the products had their time.
  const wall = "<p>Log in to see prices</p><button>Log in</button>";
  for (const [name, href, html] of [
    ["a number", hrefs.zepto, head + box("fixed;top:50px", link + mobile)],
    ["words", hrefs.zepto, head + box("fixed;top:50px", link + wall)],
    [
      "a number over the app",
      hrefs.zepto,
      pages["the whole app in a box"] + sheet("inset:0", mobile, plain),
    ],
    [
      "Minutes",
      hrefs.minutes,
      head + box("fixed;top:50px", 'Log in to continue <input type="tel">'),
    ],
    [
      "Instamart",
      hrefs.instamart,
      `<p>Fresh food at home</p>${box("fixed;top:0", `${link}<h2>${words}</h2>`)}`,
    ],
  ])
    assert.deepEqual(await late(href, html), ["login", 0, true], name);
  assert.deepEqual(
    await late(
      href,
      pages["the whole app in a box"] + sheet("inset:0", mobile),
    ),
    ["login", 0, false],
    "a marked sheet is one at once",
  );
  const bar = overlays.find(([name]) => name === "a bar with a phone field")[1];
  assert.deepEqual(
    await tap(results + bar, 2),
    ["added", 1, 1],
    "a card further down",
  );
  for (const opens of [
    phoneWall,
    bar,
    sheet("inset:0", google),
    sheet(low, mobile),
  ])
    assert.deepEqual(await tap(results, 1, opens), ["failed", 0, 1], opens);
}

for (const engine of [chromium, webkit]) {
  const open = async (t) => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => route.abort());
    return context;
  };
  test(`${engine.name()}: sheets over the page`, async (t) => {
    const context = await open(t);
    const workers = 6;
    const done = await Promise.allSettled(
      Array.from({ length: workers }, async (_, i) => {
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        await overlayReplay(
          page,
          cases.filter((_, n) => n % workers === i),
        );
      }),
    );
    assert.deepEqual(
      done.flatMap(({ reason }) => (reason ? [reason.stack] : [])),
      [],
    );
  });
  test(`${engine.name()}: JioMart's advert over the results`, async (t) => {
    const page = await (await open(t)).newPage();
    await page.setViewportSize({ width: 390, height: 800 });
    const { href, fixture } = stores.find(({ store }) => store === "jiomart");
    const results = readFileSync(
      new URL(
        `../../../packages/capture/test/fixtures/${fixture}.html`,
        import.meta.url,
      ),
      "utf8",
    );
    const target = {
      provider: "jiomart",
      pin: "560001",
      locality: "Sample Nagar, Bengaluru",
    };
    // As it was seen: the page is dimmed, the sheet fills the lower two thirds, and the cross stands above it.
    const read = async (more) => {
      await load(
        page,
        href,
        results.replace(
          "</body>",
          `<div id="over" style="position:fixed;inset:0;z-index:9;background:rgba(0,0,0,.6)"><button class="AppDownloadSheet__closeBtn" aria-label="Close" style="position:absolute;left:175px;top:200px;width:40px;height:40px">×</button><div role="dialog" aria-label="Get the JioMart app" style="position:absolute;inset:260px 0 0;overflow:auto;background:#fff"><h2>Get the JioMart app</h2><p>5% back on each order</p><button>Download the app now</button><button>Continue on web</button><p>Sign in to use your saved addresses</p>${more}</div></div></body>`,
        ),
      );
      await page.evaluate(() => {
        window.presses = [];
        document.addEventListener("click", ({ target }) => {
          window.presses.push(target.className);
          setTimeout(() => document.querySelector("#over").remove(), 400);
        });
      });
      const { page: state, candidates } = await inject(
        page,
        `(()=>{const target=${JSON.stringify(target)};window.__thrifttoSettle=9000;${captureScript}})()`,
      );
      return [
        state,
        candidates.length > 0,
        await page.evaluate(() => window.presses),
      ];
    };
    assert.deepEqual(await read(""), [
      "ok",
      true,
      ["AppDownloadSheet__closeBtn"],
    ]);
    // An unknown button counts below the sheet's edge, too.
    assert.deepEqual(
      await read('<div style="height:900px"></div><button>Sign in</button>'),
      ["location", false, []],
    );
  });
  test(`${engine.name()}: on amazon.in only the PIN link, the PIN and Apply are used, and for a signed-in user nothing`, async (t) => {
    const page = await (await open(t)).newPage();
    await page.setViewportSize({ width: 390, height: 800 });
    const url = "https://www.amazon.in/";
    // Built from what a tester read there on a phone, with made-up addresses. `then`: what the page does on Apply.
    const run = async (then, who = "Sign in ›") => {
      await load(
        page,
        url,
        `<style>[hidden]{display:none!important}#core{position:fixed;inset:auto 0 0;height:420px;background:#fff}</style>
        <a id="nav-logobar-greeting" href="/gp/css/homepage.html">${who}</a>
        <div id="glow-ingress-block" role="button">Deliver to Sample City 110001</div><main>Milk ₹21</main>
        <div id="core" role="dialog" hidden><h4>Choose your location</h4>
        <div id="GLUXAddressList"><div id="GLUXAddressBlock-0" data-address-id="a" role="button">Zorblax, 1 Quibble Street, Sample Area, Sample City 560038</div></div>
        <div id="GLUXMobilePostalCodeLink"><a href="javascript:void(0)">Enter an Indian pincode</a></div>
        <div id="gps"><a href="javascript:void(0)">Use my current location</a></div>
        <div id="GLUXZipUpdate" hidden><input id="GLUXZipUpdateInput" type="text" value="110001"><input type="submit" value="Apply"></div></div>`,
      );
      await page.evaluate((then) => {
        const at = (id) => document.getElementById(id);
        window.pressed = [];
        document.addEventListener("click", ({ target }) => {
          const { id } = target.closest("[id]");
          window.pressed.push(id);
          if (id === "glow-ingress-block") at("core").hidden = false;
          if (id === "GLUXMobilePostalCodeLink")
            [at(id).hidden, at("GLUXZipUpdate").hidden] = [true, false];
          if (id !== "GLUXZipUpdate") return;
          const pin = at("GLUXZipUpdateInput").value;
          if (then === "asks") {
            at("GLUXZipUpdate").innerHTML =
              "<p>Make this your default address?</p><button type=button>Use this location</button>";
            return;
          }
          at("core").hidden = true;
          if (then === "takes")
            at("glow-ingress-block").textContent =
              `Deliver to Sample City ${pin}`;
        });
      }, then);
      const target = {
        provider: "amazon-now",
        pin: "560038",
        locality: "Sample Area",
        url,
        token: "replay",
        askAccount: true,
        check: false,
      };
      const last = await inject(
        page,
        `(()=>{const target=${JSON.stringify(target)};${locationScript}})()`,
      );
      assert.doesNotMatch(
        await page.evaluate(() => window.messages.join()),
        /zorblax|quibble/i,
      );
      return [
        last.split(":").at(-1),
        await page.evaluate(() => window.pressed),
      ];
    };
    const steps = [
      "glow-ingress-block",
      "GLUXMobilePostalCodeLink",
      "GLUXZipUpdate",
    ];
    assert.deepEqual(await run("takes"), ["synced", steps]);
    assert.deepEqual(await run("takes", "Zorblax ›"), ["manual", []]);
    // A question after Apply is the user's.
    assert.deepEqual(await run("asks"), ["manual", steps]);
    // Amazon keeps the PIN it had.
    const [last, pressed] = await run("keeps");
    assert.equal(last, "manual");
    assert.ok(
      pressed.every((id) => steps.includes(id)),
      pressed.join(),
    );
  });
  test(`${engine.name()}: a store never gets the phone's own position`, async (t) => {
    const context = await open(t);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 1, longitude: 1 });
    const area = {
      pin: "400001",
      locality: "Sample Area",
      point: { latitude: 20, longitude: 80 },
    };
    const ask = () =>
      Promise.race([
        new Promise((resolve) =>
          navigator.geolocation.getCurrentPosition(
            ({ coords }) => resolve(coords.latitude),
            ({ code }) => resolve(`refused ${code}`),
          ),
        ),
        new Promise((resolve) => setTimeout(resolve, 3000, "nothing")),
      ]);
    // Without our script this page would hand over the phone's.
    const bare = await context.newPage();
    await load(bare, "https://www.bigbasket.com/", "<p>Store</p>");
    assert.equal(await bare.evaluate(ask), 1);
    await bare.close();
    for (const provider of PROVIDERS)
      await t.test(provider, async () => {
        const page = await context.newPage();
        await page.addInitScript(
          ownPosition(provider, area).injectedJavaScriptBeforeContentLoaded,
        );
        const origin = `https://${STORES[provider].host}`;
        for (const [url, body] of [
          [`${origin}/own-frame`, "<p>Own</p>"],
          ["https://check.example.org/", "<p>Check</p>"],
        ])
          await page.route(url, (route) =>
            route.fulfill({ body, contentType: "text/html; charset=utf-8" }),
          );
        const told = ["bigbasket", "jiomart", "instamart", "flipkart-minutes"];
        const answer = told.includes(provider) ? 20 : "refused 1";
        for (const path of ["/", "/another/page?a=1"]) {
          await load(
            page,
            origin + path,
            `<iframe src="/own-frame"></iframe><iframe srcdoc="<p>Inline</p>"></iframe>
            <iframe src="https://check.example.org/"></iframe>`,
          );
          await page.evaluate(() => {
            window.dispatchEvent(new Event("thriftto-location-finished"));
            history.pushState({}, "", "?moved=1");
          });
          for (const frame of page.frames()) {
            if (frame.url().includes("example.org"))
              assert.match(
                await frame.evaluate(() =>
                  String(navigator.geolocation.getCurrentPosition),
                ),
                /native code/,
              );
            else assert.equal(await frame.evaluate(ask), answer, frame.url());
          }
        }
        // A store's page or a library of it may wrap the function, in strict mode too.
        const wrapped = await page.evaluate(async () => {
          const geo = navigator.geolocation;
          const before = geo.getCurrentPosition;
          let calls = 0;
          geo.getCurrentPosition = function (...given) {
            calls++;
            return before.apply(this, given);
          };
          const got = await new Promise((resolve) =>
            geo.getCurrentPosition(
              ({ coords }) => resolve(coords.latitude),
              ({ code }) => resolve(`refused ${code}`),
            ),
          );
          const { state } = await navigator.permissions.query({
            name: "geolocation",
          });
          return {
            got,
            calls,
            state,
            own: Object.getOwnPropertyNames(navigator),
            real: geo instanceof Geolocation,
          };
        });
        assert.deepEqual(wrapped, {
          got: answer,
          calls: 1,
          state: answer === 20 ? "granted" : "denied",
          own: [],
          real: true,
        });
        await page.close();
      });
  });
  test(engine.name(), async (t) => {
    const context = await open(t);
    await t.test(
      "bundled delivery map posts only the settled centre",
      async (t) => {
        const page = await context.newPage();
        t.after(() => page.close());
        page.setDefaultTimeout(6000);
        await page.setViewportSize({ width: 390, height: 380 });
        await page.evaluate(() => {
          window.messages = [];
          window.ReactNativeWebView = {
            postMessage: (data) => window.messages.push(JSON.parse(data)),
          };
        });
        await page.setContent(mapPage(undefined, "light", false));
        await page.evaluate(() => window.movePin(20, 80));
        await page.waitForFunction(() => window.messages.length > 0);
        const center = await page.evaluate(() => window.messages.at(-1));
        assert.deepEqual(Object.keys(center).sort(), ["lat", "lng"]);
        assert.ok(
          Math.abs(center.lat - 20) < 0.001 &&
            Math.abs(center.lng - 80) < 0.001,
        );
        await page.mouse.move(195, 200);
        await page.mouse.down();
        await page.mouse.move(140, 180, { steps: 6 });
        await page.mouse.up();
        await page.waitForFunction(() => window.messages.length > 1);
        assert.notDeepEqual(
          await page.evaluate(() => window.messages.at(-1)),
          center,
        );
        assert.match(
          await page.locator("footer").innerText(),
          /OpenStreetMap contributors/,
        );
      },
    );
    await t.test("Instamart location sheet", async (t) => {
      const page = await context.newPage();
      t.after(() => page.close());
      page.setDefaultTimeout(12000);
      const url = "https://www.swiggy.com/instamart";
      const point = { latitude: 20, longitude: 80 };
      await page.addInitScript(
        ownPosition("instamart", { pin: "400001", locality: "Sample", point })
          .injectedJavaScriptBeforeContentLoaded,
      );
      await load(
        page,
        url,
        readFileSync(
          new URL(
            "../../../packages/capture/test/fixtures/instamart-location-sheet.html",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      await page.evaluate(() => {
        document.getElementById("share").onclick = () =>
          navigator.geolocation.getCurrentPosition(({ coords }) => {
            window.shared = [coords.latitude, coords.longitude];
            document.getElementById("sheet").remove();
            document.getElementById("address").textContent =
              "Sample Area, Sample City";
          });
      });
      const target = {
        provider: "instamart",
        pin: "0".repeat(6),
        locality: "Sample Area, Sample City",
        url,
        token: "replay",
        hasPoint: true,
        // As in the set-up right after the user chose a place.
        placed: true,
        check: false,
      };
      assert.equal(
        await inject(
          page,
          `(()=>{const target=${JSON.stringify(target)};${locationScript}})()`,
        ),
        "thriftto-location:replay:synced",
      );
      // 0 is the fingerprint of no text: the address beside the icon was not read.
      assert.match(
        await page.evaluate(() => window.messages[0]),
        /:shared:(?!0$)[-.\d]+$/,
      );
      assert.deepEqual(await page.evaluate(() => window.shared), [20, 80]);
      // Real line breaks: only the area with its city, and nothing else, confirms.
      for (const [lines, result] of [
        [["New Sample Area", "Sample City"], "unknown"],
        [["Sample Area", "Far Road, Sample City"], "unknown"],
        [["Sample Area", "Sample City"], "synced"],
      ]) {
        await page.evaluate((lines) => {
          window.messages = [];
          document.getElementById("address").innerHTML = lines
            .map((line) => `<div>${line}</div>`)
            .join("");
        }, lines);
        assert.equal(
          await inject(
            page,
            `(()=>{const target=${JSON.stringify({ ...target, check: true })};${locationScript}})()`,
          ),
          `thriftto-location:replay:${result}`,
          lines.join(" / "),
        );
        // A header that proves nothing is handed over once, for "Is this your area?".
        const places = await page.evaluate(() =>
          window.messages.filter((m) =>
            m.startsWith("thriftto-location:replay:place:"),
          ),
        );
        assert.equal(places.length, result === "synced" ? 0 : 1);
      }
    });
    await t.test("products that come late beside a Login link", async (t) => {
      const page = await context.newPage();
      t.after(() => page.close());
      page.setDefaultTimeout(12000);
      await page.setViewportSize({ width: 390, height: 800 });
      await page.addInitScript(hurry);
      const login = '<a href="/login">Login</a>';
      const white = "background:#fff;overflow:auto";
      const shells = [
        `<header style="height:50px">Sample Colony</header><div id="list" style="position:fixed;inset:50px 0 0;${white}">${login}</div>`,
        `<header style="height:60px">Sample Colony</header><div id="list" style="position:absolute;top:90px;left:0;right:0;height:710px;z-index:1;${white}">${login} Loading products</div>`,
        `<a href="#list">Skip to the products</a><div id="list" style="position:fixed;inset:0;${white}"><header>${login}</header></div>`,
      ];
      for (const store of stores)
        for (const [i, shell] of shells.entries()) {
          const { body, url } = fixturePage(store);
          await load(page, url, shell);
          await page.evaluate((body) => {
            setTimeout(() => {
              const { head, body: rest } = new DOMParser().parseFromString(
                body,
                "text/html",
              );
              document
                .getElementById("list")
                .append(...head.querySelectorAll("script"), ...rest.childNodes);
            }, 1000);
          }, body);
          const read = await inject(
            page,
            `window.__thrifttoSettle=5000;${captureScript}`,
          );
          assert.deepEqual(
            [read.page, read.candidates.length],
            ["ok", store.count],
            `${store.store}, page ${i + 1}`,
          );
        }
      // Instamart's prices have no rupee sign: they are products under a sheet all the same.
      const store = stores.find(({ store }) => store === "instamart");
      const { body, url } = fixturePage(store);
      const app = (content) =>
        `<p>Fresh food at home</p><div style="position:fixed;inset:0;${white}"><header>Sample Colony</header>${content}</div>`;
      const sheets = [
        "<h2>Welcome</h2><button>Login</button>",
        "<p>Accept our terms to go on</p><button>Accept</button>",
        "<h1>Access Denied</h1>",
        '<p>Get ₹100 off your first order</p><input type="tel">',
      ].map((words) =>
        sheet("inset:0", `<header>Our store</header>${words}`, plain),
      );
      for (const over of ["", ...sheets])
        for (const html of [body + over, app(body) + over, app(body + over)]) {
          await load(page, url, html);
          const read = await inject(
            page,
            `window.__thrifttoSettle=1500;${captureScript}`,
          );
          assert.equal(read.candidates.length, over ? 0 : store.count, html);
        }
    });
    await t.test(
      "products under a sheet with terms that speaks of an app, an offer or cookies",
      {
        todo: "known: such a word makes the sheet harmless, and they are read",
      },
      async (t) => {
        const page = await context.newPage();
        t.after(() => page.close());
        page.setDefaultTimeout(6000);
        await page.addInitScript(hurry);
        const { body, url } = fixturePage(
          stores.find(({ store }) => store === "instamart"),
        );
        for (const shop of ["Our app", "Our offers", "Our cookies"]) {
          const over = `<header>${shop}</header><p>Accept our terms to go on</p><button>Accept</button>`;
          await load(page, url, body + sheet("inset:0", over, plain));
          const read = await inject(
            page,
            `window.__thrifttoSettle=1500;${captureScript}`,
          );
          assert.equal(read.candidates.length, 0, shop);
        }
      },
    );
    for (const store of stores)
      await t.test(store.store, async (t) => {
        const page = await context.newPage();
        t.after(() => page.close());
        page.setDefaultTimeout(12000);
        await replay(page, store);
      });
    for (const { store, chip, ...rest } of stores.filter(
      (s) => takesItself(s.store) || ["jiomart", "zepto"].includes(s.store),
    ))
      await t.test(
        `${store}: a card after our entry is the user's`,
        async (t) => {
          const page = await context.newPage();
          t.after(() => page.close());
          // The app itself waits 22 seconds.
          page.setDefaultTimeout(22000);
          const started = Date.now();
          const { url } = fixturePage({ store, ...rest });
          await locationReplay(page, store, chip, url, true);
          t.diagnostic(`ended after ${Date.now() - started} ms`);
        },
      );
  });
}
