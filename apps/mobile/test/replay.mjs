import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium, webkit } from "playwright";
import { nowListing } from "../bridge.ts";
import {
  captureScript,
  cartScript,
  listingScript,
  locationScript,
} from "../capture.bundle.ts";
import { listings } from "../listing.ts";
import { mapPage } from "../map-page.ts";
import { storePositionScript } from "../store-point.ts";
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
const note = /^thriftto-location:[^:]*:(?:shared|session|place):/;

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

async function locationReplay(page, provider, chip, url) {
  const saved = provider === "amazon-now" || provider === "flipkart-minutes";
  const pin = provider === "instamart" ? "400001" : "0".repeat(6);
  const locality = "Sample Area";
  await load(
    page,
    url,
    `<button ${chip}>Set location</button>
    <div role="dialog" hidden>
      ${saved ? "" : '<input placeholder="Search locality">'}
      <button data-testid="${saved ? "saved-address" : "location-suggestion"}">${pin}</button>
      <button type="button" hidden>Confirm location</button>
    </div>`,
  );
  await page.evaluate(
    ({ saved, header }) => {
      const [open, choice, confirm] = document.querySelectorAll("button");
      const dialog = document.querySelector("[role=dialog]");
      window.steps = [];
      open.onclick = () => {
        window.steps.push("open");
        dialog.hidden = false;
      };
      if (!saved)
        document.querySelector("input").oninput = (event) =>
          window.steps.push(event.target.value);
      choice.onclick = () => {
        window.steps.push("choose");
        confirm.hidden = false;
      };
      confirm.onclick = () => {
        window.steps.push("confirm");
        dialog.hidden = true;
        open.textContent = header;
      };
    },
    // Instamart's header has to name the area as well as the PIN.
    { saved, header: provider === "instamart" ? `${locality}, ${pin}` : pin },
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
  assert.equal(message, "thriftto-location:replay:synced");
  assert.deepEqual(await page.evaluate(() => window.steps), [
    "open",
    ...(saved ? [] : [provider === "jiomart" ? pin : locality]),
    "choose",
    "confirm",
  ]);
  if (provider === "zepto" || provider === "flipkart-minutes") {
    // The area's name alone is no proof, with its city it is.
    const inCity = `${locality}, Sample City`;
    for (const [text, chosen, result] of [
      [locality, locality, "unknown"],
      [inCity, inCity, "synced"],
      ["Delivery", locality, "unknown"],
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

async function replay(page, { store, fixture, href, count, expected, chip }) {
  let body = readFileSync(
    new URL(
      `../../../packages/capture/test/fixtures/${fixture}.html`,
      import.meta.url,
    ),
    "utf8",
  );
  const url = href ?? body.match(/rel="canonical" href="([^"]+)"/)[1];
  await locationReplay(page, store, chip, url);
  if (["blinkit", "zepto", "bigbasket", "flipkart-minutes"].includes(store))
    await hiddenReplay(page, store, chip, url);
  if (store in fixtures) await replayListing(page, store, url);
  if (store === "bigbasket")
    body = body.replace('<div class="Shimmer"></div>', hydrated);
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

for (const engine of [chromium, webkit]) {
  test(engine.name(), async (t) => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => route.abort());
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
      await page.addInitScript(storePositionScript(url, point));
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
      }
    });
    for (const store of stores)
      await t.test(store.store, async (t) => {
        const page = await context.newPage();
        t.after(() => page.close());
        page.setDefaultTimeout(12000);
        await replay(page, store);
      });
  });
}
