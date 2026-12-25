import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseAmazonNow, searchIdentity } from "@thriftto/capture";
import { DOMParser, parseHTML } from "linkedom";
import { bridge, canInspect, nowListing } from "../bridge.ts";
import {
  captureScript,
  cartDebugScript,
  cartScript,
  coverScript,
} from "../capture.bundle.ts";
import type { Provider, ReviewItem } from "../capture.ts";
import {
  type AddResult,
  addToCart,
  type CartItem,
  CHECKOUT_PAGES,
  cartNavigation,
  clearStore,
  MAX_QUANTITY,
  type Outcome,
  openCartDrawer,
  openStore,
  parseCart,
  reconcileStore,
  restoredPin,
  sections,
  setQuantity,
  settleAdd,
  startCheckout,
  untouched,
  updatePrice,
} from "../cart.ts";
import { cartDiagnostic, safeNodes } from "../cart-diagnostic.ts";
import { sensitivePath } from "../paths.ts";
import { type Job, type JobEvent, searchUrl, settleMs } from "../search.ts";
import { layout } from "./layout.ts";

const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad0c";
const pvid2 = "3b231315-2b07-4de0-af4a-3a4f9c48ad0d";
const pvid3 = "4c231315-2b07-4de0-af4a-3a4f9c48ad0e";
const url = (id: string) => `https://www.zepto.com/pn/milk/pvid/${id}`;

function review(id: string, overrides: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: `zepto:${id}:x`,
    needsSkuMapping: true,
    provider: "zepto",
    productUrl: url(id),
    productId: id,
    storeId: "web",
    sku: `zepto:${id}`,
    label: "Amul Taaza Toned Milk",
    variant: "Amul Taaza Toned Milk",
    pack: "500 ml",
    priceInr: "27",
    available: true,
    observedAt: "2026-12-15T10:00:00.000Z",
    imageUrl: "https://cdn.zeptonow.com/a.jpg",
    ...overrides,
  };
}

test("cold start restores a confirmed PIN without replacing a cart location", () => {
  assert.equal(restoredPin([], "560001"), "560001");
  assert.equal(restoredPin([], "invalid"), undefined);
  assert.equal(restoredPin([], null), undefined);
  const cart = addToCart([], review(pvid, { pin: "110001" }));
  assert.equal(
    restoredPin(parseCart(JSON.stringify(cart)), "560001"),
    "110001",
  );
});

test("cart items add, step, reprice and clear per store", () => {
  let cart = addToCart([], review(pvid));
  cart = addToCart(cart, review(pvid));
  cart = addToCart(cart, review(pvid2, { priceInr: "48.5", pack: "1 l" }));
  cart = addToCart(
    cart,
    review("x", {
      provider: "blinkit",
      productUrl: "https://blinkit.com/prn/milk/prid/101",
      productId: "101",
    }),
  );
  assert.deepEqual(
    cart.map((entry) => [entry.key, entry.quantity, entry.added]),
    [
      [`zepto:${pvid}`, 2, 0],
      [`zepto:${pvid2}`, 1, 0],
      ["blinkit:101", 1, 0],
    ],
  );
  assert.deepEqual(
    sections(cart).map((section) => [section.provider, section.subtotalPaise]),
    [
      ["blinkit", 2700],
      ["zepto", 2 * 2700 + 4850],
    ],
  );
  cart = setQuantity(cart, `zepto:${pvid}`, 99);
  assert.equal(cart[0]?.quantity, 10);
  cart = setQuantity(cart, `zepto:${pvid2}`, 0);
  assert.equal(cart.length, 2);
  cart = updatePrice(cart, `zepto:${pvid}`, "29");
  assert.equal(cart[0]?.priceInr, "29");
  assert.equal(updatePrice(cart, `zepto:${pvid}`, "-1")[0]?.priceInr, "29");
  assert.deepEqual(
    clearStore(cart, "zepto").map((entry) => entry.provider),
    ["blinkit"],
  );
  assert.deepEqual(
    addToCart(
      [],
      review("x", { productUrl: "https://evil.example/pn/a/pvid/x" }),
    ),
    [],
  );
});

test("the saved cart is parsed strictly", () => {
  const good = addToCart([], review(pvid));
  assert.deepEqual(parseCart(JSON.stringify(good)), good);
  for (const bad of [
    { ...good[0], quantity: 0 },
    { ...good[0], quantity: 11 },
    { ...good[0], key: "zepto:other" },
    { ...good[0], provider: "evil" },
    { ...good[0], priceInr: "1e3" },
    { ...good[0], productUrl: "https://www.zepto.com/cart" },
    { ...good[0], imageUrl: "javascript:alert(1)" },
  ])
    assert.deepEqual(parseCart(JSON.stringify([bad])), []);
  for (const raw of [null, "", "{", '{"a":1}'])
    assert.deepEqual(parseCart(raw), []);
});

test("capture is off on cart, checkout, payment, order and address paths", () => {
  for (const href of [
    "https://www.amazon.in/gp/cart/view.html",
    "https://www.amazon.in/gp/buy/spc/handlers/display.html",
    "https://www.flipkart.com/viewcart?marketplace=HYPERLOCAL",
    "https://www.bigbasket.com/basket/",
    "https://www.swiggy.com/instamart/checkout",
    "https://www.jiomart.com/checkout/payment",
    "https://blinkit.com/account/addresses",
    "https://www.zepto.com/orders/123",
    "not a url",
  ])
    assert.equal(sensitivePath(href), true, href);
  for (const href of [
    url(pvid),
    "https://www.zepto.com/pn/cartoon-cookies/pvid/x",
    "https://blinkit.com/s/?q=milk",
  ])
    assert.equal(sensitivePath(href), false, href);
  for (const page of Object.values(CHECKOUT_PAGES)) {
    assert.equal(page.verified, false);
    assert.equal(new URL(page.url).protocol, "https:");
  }
});

test("payment handoffs use cart routes or a single visible storefront control", () => {
  assert.equal(new URL(CHECKOUT_PAGES.zepto.url).pathname, "/cart");
  assert.equal(
    new URL(CHECKOUT_PAGES.instamart.url).pathname,
    "/instamart/cart",
  );
  for (const provider of ["blinkit", "amazon-now"] as const) {
    const href = CHECKOUT_PAGES[provider].url;
    const code = openCartDrawer(provider, href, coverScript);
    assert.ok(code);
    assert.equal(
      openCartDrawer(provider, `${href}checkout`, coverScript),
      undefined,
    );
    const control =
      provider === "blinkit"
        ? '<div class="CartButton__Button-sc-1fuy2nj-5">My Cart</div>'
        : '<button aria-label="Go to cart">Cart</button>';
    const nowDrawer =
      '<div role="button" aria-label="Click to open bottomsheet to view shopping cart with 2 items and total payable ₹62">₹62 2 items</div>';
    for (const [html, url, expected] of [
      [control, href, 1],
      [nowDrawer, href, provider === "amazon-now" ? 1 : 0],
      [control + nowDrawer, href, provider === "amazon-now" ? 0 : 1],
      [nowDrawer.replace("₹62 2 items", "Pay now"), href, 0],
      [nowDrawer.replace("view shopping cart", "checkout"), href, 0],
      [
        '<button aria-label="View cart">2 items</button>',
        href,
        provider === "blinkit" ? 1 : 0,
      ],
      ["<button>View cart</button>", href, provider === "blinkit" ? 1 : 0],
      [
        '<div class="MobileCartButton-label">View Cart</div>',
        href,
        provider === "blinkit" ? 1 : 0,
      ],
      ['<div class="MobileCartButton-label">View Cart and Pay</div>', href, 0],
      ["<button>Proceed to checkout</button>", href, 0],
      ['<button aria-label="View cart">Pay now</button>', href, 0],
      [
        '<div aria-label="My cart"></div>',
        href,
        provider === "blinkit" ? 1 : 0,
      ],
      [control + control, href, 0],
      [control, `${href}checkout`, 0],
      [`<div hidden>${control}</div>`, href, 0],
    ] as const) {
      const { document } = parseHTML(
        `<html><body>${html}<button>Pay</button></body></html>`,
      );
      let clicks = 0;
      const first = document.body.firstElementChild;
      assert.ok(first);
      const children = [...document.body.children];
      for (const [index, node] of children.entries()) {
        Object.assign(node, {
          getBoundingClientRect: () => ({
            left: index * 30,
            top: 0,
            width: 30,
            height: 20,
          }),
        });
        node.addEventListener("click", () => {
          assert.ok(node === first, "only the first control is clicked");
          clicks++;
        });
      }
      const window = {};
      runInNewContext(code, {
        document: Object.assign(document, {
          elementFromPoint: (x: number) => children[Math.floor(x / 30)],
        }),
        window,
        top: window,
        location: { href: url },
        getComputedStyle: () => ({ visibility: "visible" }),
        setTimeout: () => {},
      });
      assert.equal(clicks, expected);
    }
  }
});

test("Amazon Now's basket opens beside a small dialog, and nothing is pressed under one that covers it", () => {
  const href = CHECKOUT_PAGES["amazon-now"].url;
  const code = openCartDrawer("amazon-now", href, coverScript);
  assert.ok(code);
  const dialog = (box: string) =>
    `<div role="dialog" box="${box}" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">Welcome<button aria-label="Close">x</button></div>`;
  /** `gone`: the look at the page before which the dialog closes. */
  const presses = (over: string, gone?: number, words = "Cart") => {
    const { document, ...screen } = layout(
      `<main box="0 0 400 800"><p box="20 100 100 30">Milk ₹27</p><button aria-label="Go to cart" box="300 10 80 40">${words}</button></main>${over}`,
    );
    const pressed: (string | null)[] = [];
    document.addEventListener("click", (event) =>
      pressed.push((event.target as Element).getAttribute("aria-label")),
    );
    let looks = 0;
    const window = {};
    runInNewContext(code, {
      ...screen,
      document,
      window,
      top: window,
      location: { href },
      setTimeout: (fn: () => void) => {
        if (++looks === gone)
          document.querySelector('[role="dialog"]')?.remove();
        fn();
      },
    });
    return pressed;
  };
  assert.deepEqual(presses(""), ["Go to cart"]);
  for (const words of ["Place order", "I agree", "Subscribe", "Get the app"])
    assert.deepEqual(presses("", undefined, words), [], words);
  assert.deepEqual(presses(dialog("20 700 360 80")), ["Go to cart"]);
  for (const box of ["0 0 400 800", "0 320 400 480", "280 0 120 80"])
    assert.deepEqual(presses(dialog(box)), [], box);
  assert.deepEqual(presses(dialog("0 0 400 800"), 5), ["Go to cart"]);
  // A check, a refusal or a form in it holds the button back, however small it is.
  for (const inside of [
    "Verify you are human",
    "Access Denied",
    "<form><button>Continue shopping</button></form>",
    'Sign in <input type="tel">',
    "<button>Sign in</button>",
    "<button>Log in to continue</button>",
    "<button>Continue shopping</button>",
  ])
    assert.deepEqual(
      presses(dialog("20 700 360 80").replace("Welcome", inside)),
      [],
      inside,
    );
});

test("hidden cart pages load their product page once and never checkout pages", () => {
  assert.equal(cartNavigation(url(pvid), false), true);
  assert.equal(cartNavigation(url(pvid), true), false);
  assert.equal(cartNavigation(url(pvid2), true), false);
  assert.equal(cartNavigation("https://www.zepto.com/login", true), true);
  assert.equal(cartNavigation("https://www.zepto.com/cart", false), false);
  assert.equal(
    cartNavigation("https://evil.example/pn/a/pvid/x", false),
    false,
  );
});

type Timer = { fn: () => void; ms: number; cleared: boolean };

test("after a restart Amazon Now, Zepto and JioMart items are added from the store's search, not from a product page", () => {
  const load = (
    provider: Provider,
    productId: string,
    productUrl: string,
    quantity = 1,
  ) => {
    let job: Job | undefined;
    const [item] = addToCart(
      [],
      review(productId, {
        provider,
        productUrl,
        label: "Zorblax's Milk",
      }),
    );
    assert.ok(item);
    startCheckout({
      provider,
      cart: [{ ...item, quantity }],
      connected: [provider],
      mount: ([next]) => {
        job ??= next;
      },
      update: () => {},
      done: () => {},
      timers: { set: () => 0, clear: () => {} },
    });
    return job;
  };
  const now = load(
    "amazon-now",
    "B0ZORBLAX1",
    "https://www.amazon.in/dp/B0ZORBLAX1",
  );
  assert.equal(
    now?.url,
    "https://www.amazon.in/tez/browse/search?" +
      nowListing("Zorblax's Milk 500 ml").split("?")[1]?.replace("'", "%27"),
  );
  assert.equal(now.url, new URL(now.url).href);
  assert.equal(now.kind === "cart" && now.label, "Zorblax's Milk");
  // Nothing we know on Zepto's own product page says which button adds it; its search has the card.
  const zepto = load("zepto", pvid, url(pvid));
  assert.equal(
    zepto?.url,
    "https://www.zepto.com/search?query=Zorblax%27s%20Milk",
  );
  assert.equal(zepto.url, new URL(zepto.url).href);
  assert.equal(zepto.kind === "cart" && zepto.label, "Zorblax's Milk");
  // JioMart's product page always says "Enter pincode for delivery", so no add works there.
  for (const quantity of [1, 2]) {
    const jiomart = load(
      "jiomart",
      "7000001",
      "https://www.jiomart.com/product/zorblax-milk-abc123-7000001",
      quantity,
    );
    assert.equal(jiomart?.url, searchUrl("jiomart", "Zorblax's Milk 500 ml"));
    assert.ok(jiomart.kind === "cart");
    assert.deepEqual(
      [jiomart.label, jiomart.productId, jiomart.quantity],
      ["Zorblax's Milk", "7000001", quantity],
    );
  }
  assert.equal(
    load("blinkit", "231", "https://blinkit.com/prn/x/prid/231")?.url,
    "https://blinkit.com/prn/x/prid/231",
  );
});

function fakeCheckout(
  cart: CartItem[],
  connected: readonly Provider[] = ["zepto"],
  provider: Provider = "zepto",
) {
  const loads: Job[] = [];
  const timers: Timer[] = [];
  let mounted: readonly Job[] = [];
  let mounts = 0;
  const updates: [string, AddResult][] = [];
  let outcomes: Outcome[] | undefined;
  const run = startCheckout({
    provider,
    cart,
    connected,
    mount: (active) => {
      mounts++;
      for (const job of active) if (!mounted.includes(job)) loads.push(job);
      mounted = active;
    },
    update: (item, result) => updates.push([item.key, result]),
    done: (all) => {
      outcomes = all;
    },
    timers: {
      set: (fn, ms) => {
        const timer = { fn, ms, cleared: false };
        timers.push(timer);
        return timer;
      },
      clear: (handle) => {
        (handle as Timer).cleared = true;
      },
    },
  });
  const reply = (
    key: string,
    message: object,
    at = mounted.find((job) => job.id === key)?.url ?? url(pvid),
  ) =>
    run?.event(key, {
      type: "message",
      data: JSON.stringify({ type: "thriftto-cart", ...message }),
      url: at,
    } satisfies JobEvent);
  return {
    run,
    loads,
    timers,
    updates,
    mounted: () => mounted,
    mounts: () => mounts,
    outcomes: () => outcomes,
    reply,
  };
}

function threeItems() {
  let cart = addToCart([], review(pvid));
  cart = setQuantity(cart, `zepto:${pvid}`, 3);
  cart = addToCart(cart, review(pvid2));
  cart = addToCart(cart, review(pvid3));
  return cart.map((entry, index) =>
    index === 0 ? { ...entry, added: 1 } : entry,
  );
}

test("checkout needs a connected store and loads nothing otherwise", () => {
  const web = fakeCheckout(threeItems(), ["blinkit"]);
  assert.equal(web.run, undefined);
  assert.equal(web.loads.length, 0);
  assert.deepEqual(
    web.outcomes()?.map(({ result }) => result),
    [undefined, undefined, undefined],
  );
});

test("items are added one at a time, once each, for the remaining quantity", () => {
  const web = fakeCheckout(threeItems());
  assert.deepEqual(
    web.mounted().map((job) => [job.id, job.kind === "cart" && job.quantity]),
    [[`zepto:${pvid}`, 2]],
  );
  assert.equal(web.timers[0]?.ms, 36_000);
  web.reply(`zepto:${pvid}`, { status: "added", added: 2, priceInr: "27" });
  web.reply(`zepto:${pvid}`, { status: "added", added: 2, priceInr: "27" });
  assert.deepEqual(
    web.mounted().map((job) => job.id),
    [`zepto:${pvid2}`],
  );
  web.reply(`zepto:${pvid2}`, { status: "added", added: 1, priceInr: "27.00" });
  web.reply(`zepto:${pvid3}`, { status: "added", added: 1, priceInr: "27" });
  assert.equal(web.loads.length, 3);
  assert.deepEqual(web.mounted(), []);
  const outcomes = web.outcomes() ?? [];
  assert.ok(outcomes.every(({ result }) => result?.status === "added"));
  assert.deepEqual(
    outcomes.map(({ result }) => result && "added" in result && result.added),
    [2, 1, 1],
  );
});

test("a login, location, captcha or error page aborts the rest", () => {
  for (const event of [
    { status: "attention", page: "login", added: 0 },
    { status: "attention", page: "location", added: 0 },
    { status: "attention", page: "captcha", added: 0 },
    "error",
  ] as const) {
    const web = fakeCheckout(threeItems());
    web.reply(`zepto:${pvid}`, { status: "added", added: 2, priceInr: "27" });
    if (event === "error")
      web.run?.event(`zepto:${pvid2}`, { type: "error", url: url(pvid2) });
    else web.reply(`zepto:${pvid2}`, event, "https://www.zepto.com/login");
    assert.equal(web.loads.length, 2);
    assert.deepEqual(web.mounted(), []);
    const results = (web.outcomes() ?? []).map(({ result }) => result?.status);
    assert.deepEqual(results, ["added", "attention", undefined]);
  }
});

test("a check page met by an add is reported as a check", () => {
  const web = fakeCheckout(threeItems());
  web.run?.event(`zepto:${pvid}`, {
    type: "error",
    url: url(pvid),
    reason: "captcha",
  });
  const [first] = web.outcomes() ?? [];
  assert.equal(
    first?.result && "reason" in first.result && first.result.reason,
    "captcha",
  );
});

test("price changes and partial adds are reported, not hidden", () => {
  const web = fakeCheckout(threeItems());
  web.reply(`zepto:${pvid}`, {
    status: "price_changed",
    added: 0,
    priceInr: "31",
  });
  web.reply(`zepto:${pvid2}`, { status: "added", added: 1, priceInr: "30" });
  web.reply(`zepto:${pvid3}`, {
    status: "failed",
    reason: "not_confirmed",
    added: 0,
  });
  assert.deepEqual(
    web.updates.map(([, result]) => result),
    [
      { status: "price_changed", added: 0, priceInr: "31" },
      { status: "price_changed", added: 1, priceInr: "30" },
      { status: "failed", added: 0, reason: "not_confirmed" },
    ],
  );
});

test("forged, oversized, wrong-host or checkout-page messages are ignored", () => {
  const web = fakeCheckout(threeItems());
  const key = `zepto:${pvid}`;
  web.reply(
    key,
    { status: "added", added: 2, priceInr: "27" },
    "https://evil.example/x",
  );
  web.reply(
    key,
    { status: "added", added: 2, priceInr: "27" },
    "https://www.zepto.com/cart",
  );
  web.reply(key, { status: "added", added: 9, priceInr: "27" });
  web.reply(key, { status: "added", added: 2, priceInr: "27", extra: 1 });
  web.reply(key, { status: "failed", reason: "made_up", added: 0 });
  web.reply(key, { status: "attention", page: "admin", added: 0 });
  web.run?.event(key, { type: "message", data: "{oops", url: url(pvid) });
  assert.equal(web.updates.length, 0);
  web.timers[0]?.fn();
  assert.deepEqual(web.updates[0]?.[1], {
    status: "failed",
    added: 0,
    reason: "timed_out",
  });
});

test("timeout retains confirmed progress and blocks automatic retries after restore", () => {
  const cart = threeItems().slice(0, 1);
  const web = fakeCheckout(cart);
  const key = `zepto:${pvid}`;
  web.reply(key, { status: "progress", added: 1, priceInr: "27" });
  web.reply(key, { status: "progress", added: 1, priceInr: "27" });
  assert.equal(web.updates.length, 1);
  web.timers[0]?.fn();
  assert.deepEqual(web.outcomes()?.[0]?.result, {
    status: "failed",
    reason: "timed_out",
    added: 1,
  });
  const restored = parseCart(
    JSON.stringify(cart.map((item) => ({ ...item, uncertain: true }))),
  );
  assert.equal(fakeCheckout(restored).loads.length, 0);
});

test("stopping before confirmation quarantines only the active item, and not before its page has the script", () => {
  const cart = threeItems();
  const early = fakeCheckout(cart);
  const [job] = early.loads;
  assert.ok(job);
  early.run?.event(job.id, { type: "loading", url: job.url, alive: true });
  early.run?.cancel();
  assert.equal(early.updates.length, 1);
  assert.ok(untouched(early.updates[0]?.[1]), "nothing can have been pressed");

  const web = fakeCheckout(cart);
  web.run?.event(job.id, {
    type: "loading",
    url: job.url,
    switched: true,
    alive: true,
  });
  web.run?.cancel();
  assert.deepEqual(web.updates, [
    [`zepto:${pvid}`, { status: "failed", added: 0, reason: "not_confirmed" }],
  ]);
});

test("an add page that never got the script leaves its line free; one that did stays locked", () => {
  const cart = addToCart([], review(pvid));
  const key = `zepto:${pvid}`;
  assert.ok(cart[0]);
  const slow = fakeCheckout(cart);
  slow.timers[0]?.fn();
  const result = slow.outcomes()?.[0]?.result;
  assert.deepEqual(result, { status: "failed", added: 0, reason: "too_slow" });
  assert.equal(untouched(result), true);

  const web = fakeCheckout(cart);
  const [job] = web.loads;
  assert.ok(job);
  const start = { type: "loading", switched: true, url: job.url } as const;
  web.run?.event(key, start);
  // The script gets a full deadline of its own, once.
  assert.equal(web.timers[0]?.cleared, true);
  assert.equal(web.timers[1]?.ms, web.timers[0]?.ms);
  web.run?.event(key, start);
  assert.equal(web.timers.length, 2);
  web.timers[1]?.fn();
  assert.deepEqual(web.outcomes()?.[0]?.result, {
    status: "failed",
    added: 0,
    reason: "timed_out",
  });
  assert.equal(untouched(web.outcomes()?.[0]?.result), false);
});

test("a price that changed before any tap leaves the line free at every store, and one told after a tap doesn't", () => {
  const pages = {
    blinkit: "https://blinkit.com/prn/milk/prid/101",
    zepto: url(pvid),
    instamart: "https://www.swiggy.com/instamart/search?query=milk",
    bigbasket: "https://www.bigbasket.com/pd/101/milk/",
    "amazon-now": "https://www.amazon.in/dp/B000000001",
    "flipkart-minutes": "https://www.flipkart.com/milk/p/itm101",
    jiomart: "https://www.jiomart.com/p/groceries/milk/101",
  } satisfies Record<Provider, string>;
  const [line] = addToCart([], review(pvid));
  assert.ok(line);
  for (const provider of Object.keys(pages) as Provider[]) {
    const cart = [{ ...line, provider, productUrl: pages[provider] }];
    const answered = (lines: CartItem[], ...messages: object[]) => {
      const web = fakeCheckout(lines, [provider], provider);
      for (const message of messages)
        web.run?.event(line.key, {
          type: "message",
          data: JSON.stringify({ type: "thriftto-cart", ...message }),
          url: web.loads[0]?.url ?? "",
          untapped: true,
        });
      return web.outcomes()?.[0]?.result;
    };
    const dearer = { status: "price_changed", added: 0, priceInr: "31" };
    const first = answered(cart, dearer);
    assert.deepEqual(first, { ...dearer, untapped: true }, provider);
    assert.equal(untouched(first), true, provider);

    // The new price is asked for exactly, and another one is asked about again.
    const agreed = updatePrice(cart, line.key, "31");
    const next = fakeCheckout(agreed, [provider], provider);
    assert.deepEqual(
      next.loads.map(
        (job) => job.kind === "cart" && [job.priceInr, job.quantity],
      ),
      [["31", 1]],
      provider,
    );
    const again = answered(agreed, { ...dearer, priceInr: "33" });
    assert.deepEqual(again, { ...dearer, priceInr: "33", untapped: true });
    assert.equal(untouched(again), true, provider);

    const two = cart.map((item) => ({ ...item, quantity: 2 }));
    // Amazon Now is asked for one only.
    for (const messages of [
      [{ ...dearer, added: 1 }],
      [{ status: "added", added: 1, priceInr: "31" }],
      [{ status: "added", added: 0, priceInr: "31" }],
      [{ status: "progress", added: 1, priceInr: line.priceInr }, dearer],
    ])
      if (provider !== "amazon-now" || messages.length === 1) {
        const result = answered(
          provider === "amazon-now" ? cart : two,
          ...messages,
        );
        assert.ok(result, `${provider} ${JSON.stringify(messages)}`);
        assert.equal(
          untouched(result),
          false,
          `${provider} ${JSON.stringify(messages)}`,
        );
      }
  }
});

test("ten increments have time to settle and a stopped partial line stays blocked", () => {
  const key = `zepto:${pvid}`;
  const cart = setQuantity(addToCart([], review(pvid)), key, 10);
  const web = fakeCheckout(cart);
  assert.ok((web.timers[0]?.ms ?? 0) >= 38_000);
  for (const added of [1, 2, 3])
    web.reply(key, { status: "progress", added, priceInr: "27" });
  web.run?.cancel();
  web.reply(key, { status: "added", added: 10, priceInr: "27" });
  assert.deepEqual(web.updates.at(-1)?.[1], {
    status: "failed",
    added: 3,
    reason: "not_confirmed",
  });
});

test("a store's refusal keeps its reason, and one after the first unit ends the add at once and keeps that unit", () => {
  const key = `zepto:${pvid}`;
  const cart = setQuantity(addToCart([], review(pvid)), key, 2);
  for (const reason of ["quantity_limit", "not_deliverable"]) {
    const none = fakeCheckout(cart);
    none.reply(key, { status: "failed", reason, added: 0 });
    assert.deepEqual(none.outcomes()?.[0]?.result, {
      status: "failed",
      added: 0,
      reason,
    });
    const one = fakeCheckout(cart);
    one.reply(key, { status: "progress", added: 1, priceInr: "27" });
    one.reply(key, { status: "failed", reason, added: 1 });
    assert.deepEqual(one.outcomes()?.[0]?.result, {
      status: "failed",
      added: 1,
      reason: "not_confirmed",
    });
  }
  const unknown = fakeCheckout(cart);
  unknown.reply(key, { status: "failed", reason: "Sorry, friend!", added: 0 });
  assert.equal(unknown.outcomes(), undefined);
});

function productPage(clicks: { count: number }, price = "27") {
  const { document, window } = parseHTML(`<html><body>
    <script type="application/ld+json">${JSON.stringify({
      "@type": "Product",
      name: "Amul Taaza Toned Milk 500 ml",
      url: url(pvid),
      offers: {
        "@type": "Offer",
        priceCurrency: "INR",
        price,
        availability: "https://schema.org/InStock",
      },
    })}</script>
    <h1>Amul Taaza Toned Milk</h1><section id="product" data-product-id="${pvid}"><span>500 ml</span><span>₹${price}</span><div id="slot"><button id="add">ADD</button></div></section>
    <section><a href="/pn/other/pvid/${pvid2}"><button>ADD</button></a></section>
  </body></html>`);
  const proto = Object.getPrototypeOf(document.createElement("button"));
  proto.getBoundingClientRect = () => ({ width: 40, height: 20 });
  Object.getPrototypeOf(document.createElement("span")).getBoundingClientRect =
    () => ({ width: 40, height: 20 });
  const slot = document.getElementById("slot") as unknown as HTMLElement;
  const render = () => {
    slot.innerHTML = `<button aria-label="Decrease">−</button><span>${clicks.count}</span><button aria-label="Increase">+</button>`;
    slot.lastElementChild?.addEventListener("click", () => {
      clicks.count += 1;
      render();
    });
  };
  document.getElementById("add")?.addEventListener("click", () => {
    clicks.count += 1;
    render();
  });
  return { document, window };
}

function runCart(
  document: unknown,
  href: string,
  params: object,
  reports: unknown[] = [],
  diagnostic?: ReturnType<typeof cartDiagnostic>,
  tick?: (elapsed: number) => void,
) {
  let now = 0;
  let clicked = false;
  (document as Document).addEventListener?.(
    "click",
    () => {
      clicked = true;
    },
    true,
  );
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    runInNewContext(diagnostic ? cartDebugScript : cartScript, {
      URL,
      URLSearchParams,
      Date: class extends Date {
        static override now() {
          return now;
        }
      },
      setTimeout: (fn: () => void, ms: number) => {
        now += ms;
        tick?.(now);
        queueMicrotask(fn);
      },
      document,
      location: { href, pathname: new URL(href).pathname },
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
      addEventListener: (_: string, fn: () => void) => setTimeout(fn, 0),
      window: {
        __thrifttoCart: params,
        __thrifttoUntapped: "untapped:",
        ReactNativeWebView: {
          postMessage: (message: string) => {
            const coded = message.startsWith("untapped:");
            const report = JSON.parse(message.replace(/^untapped:/, ""));
            // In every run: the code never goes out after a tap, and always with a changed price.
            if (coded ? clicked : report.status === "price_changed")
              return reject(new Error(`the code and a tap: ${message}`));
            if (report.type === "thriftto-cart-trace") {
              diagnostic?.trace(report);
              return;
            }
            if (report.status === "progress") reports.push(report);
            else resolve(report);
          },
        },
      },
    });
  });
}

const target = { productId: pvid, pack: "500 ml", quantity: 1, priceInr: "27" };

test("JioMart: a counter that asks for a size after the first piece is not pressed, and frees nothing", async () => {
  const href =
    "https://www.jiomart.com/product/sample-milk-500-ml-mffn0a-7000001";
  const { document } = parseHTML(
    `<html><head><link rel="canonical" href="${href}"></head><body><script type="application/ld+json">{"@type":"Product","name":"Sample Milk 500 ml","url":"${href}","offers":{"@type":"Offer","price":"27","priceCurrency":"INR","availability":"https://schema.org/InStock"}}</script><main data-product-id="7000001"><h1>Sample Milk</h1><div>500 ml</div><div>₹27</div><div id="slot"><button>Add</button></div></main></body></html>`,
  );
  for (const tag of ["div", "button", "span", "main", "h1"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  let presses = 0;
  const slot = document.querySelector("#slot") as unknown as HTMLElement;
  const add = slot.querySelector("button");
  assert.ok(add);
  add.onclick = () => {
    presses++;
    slot.innerHTML =
      '<button>-</button><span>1</span><button class="add-button__addButtonWithOptions">+</button>';
    for (const button of slot.querySelectorAll("button"))
      button.onclick = () => {
        presses++;
      };
  };
  const reports: unknown[] = [];
  // runCart itself refuses the code that frees a line after a press.
  const result = await runCart(
    document,
    href,
    { productId: "7000001", pack: "500 ml", quantity: 2, priceInr: "27" },
    reports,
  );
  assert.equal(reports.length, 1, JSON.stringify(result));
  assert.equal(presses, 1);
  assert.deepEqual(result, {
    type: "thriftto-cart",
    status: "failed",
    reason: "not_confirmed",
    added: 1,
  });
});

test("Now cart reads only an exact service listing query", () => {
  const href = nowListing("toned milk");
  assert.ok(canInspect(href));
  for (const invalid of [
    href.replace("www.amazon.in", "example.org"),
    href.replace("qcbrand=", "qcbrand=other"),
    `${href}&next=checkout`,
    `${href}#cart`,
    href.replace("toned%20milk", ""),
  ])
    assert.equal(canInspect(invalid), false);
});

test("listing adds bind one visible selling price, product, pack and stepper", async () => {
  for (const [href, productId, card] of [
    [
      "https://www.bigbasket.com/ps/?q=milk",
      "123",
      '<li><a href="/pd/123/milk/">Milk</a><div>10 mins</div><span>500 ml</span><span>₹27</span><s>₹28</s><p>₹1 OFF</p><button id="add">Add</button></li>',
    ],
    [
      "https://www.jiomart.com/products?q=milk",
      "123",
      '<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123"><div class="productCard__cardWrapper quickDelivery"><h3>Milk</h3><span>500 ml</span><span class="PriceContainer__currentPrice">₹27</span><s>₹28</s><button aria-label="Add to cart" id="add">Add</button></div></div></div>',
    ],
    [
      nowListing("milk"),
      "SAMPLE1234",
      '<div data-csa-c-search-result-count="1"><div role="button"><img alt="Milk"><p>500 ml</p><p>₹<span>27</span></p><s>₹28</s><p>₹1 OFF</p><button data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE1234" id="add">Add</button></div></div>',
    ],
  ] as const) {
    for (const [html, id, expected] of [
      [card, productId, 1],
      [card, "321", 0],
      [card + card, productId, 0],
      [card.replace("500 ml", "1 l"), productId, 0],
      [card.replace("27", "29"), productId, 0],
      [card.replace('id="add"', 'id="add" hidden'), productId, 0],
      [card.replace('id="add"', 'id="add" aria-disabled="true"'), productId, 0],
      [card.replace("500 ml", "500 ml</span><span>1 l"), productId, 0],
      [card.replace("<button", "<button>Add</button><button"), productId, 0],
      [card.replace('id="add"', 'disabled id="add"'), productId, 0],
      // Only Amazon Now goes by the name too: elsewhere the id in the link is the product.
      [
        card.replace("Milk", "Other"),
        productId,
        href.includes("amazon") ? 0 : 1,
      ],
      [card.replace("500 ml", "Sponsored 500 ml"), productId, 0],
    ] as const) {
      const { document } = parseHTML(`<html><body>${html}</body></html>`);
      let clicks = 0;
      for (const el of document.querySelectorAll("*"))
        Object.getPrototypeOf(el).getBoundingClientRect = () => ({
          width: 40,
          height: 20,
        });
      for (const el of document.querySelectorAll<HTMLElement>("#add"))
        el.onclick = () => {
          clicks++;
          el.outerHTML = href.includes("bigbasket")
            ? "<div><button>-</button><button>1</button><button>+</button></div>"
            : '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
        };
      const result = await runCart(document, href, {
        ...target,
        productId: id,
        label: "Milk",
      });
      assert.equal(clicks, expected, html);
      assert.equal(result.status === "added", !!expected, html);
    }
  }
});

const nowPage = (label: string, lines: string) =>
  `<html><body><div data-csa-c-search-result-count="1"><div role="button"><img alt="${label}">${lines}<p>₹<span>27</span></p><button data-csa-c-content-id="AsinFaceout-AddToCart-B0ZORBLAX1" id="add">Add</button></div></div></body></html>`;

/** What the search reads from the card. */
const nowRead = (label: string, lines: string) =>
  parseAmazonNow(
    parseHTML(nowPage(label, lines)).document,
    new URL(nowListing("milk")),
  )[0];

/** How often Add is pressed on that card for this size. */
async function nowPresses(label: string, lines: string, pack: string) {
  const { document } = parseHTML(nowPage(label, lines));
  for (const el of document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  let clicks = 0;
  const add = document.querySelector<HTMLElement>("#add");
  assert.ok(add);
  add.onclick = () => {
    clicks++;
    add.outerHTML =
      '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
  };
  const result = await runCart(document, nowListing("milk"), {
    ...target,
    productId: "B0ZORBLAX1",
    label,
    pack,
  });
  assert.equal(result.status === "added", clicks === 1, lines);
  return clicks;
}

test("Amazon Now adds the size its search read, whatever the card says of protein", async () => {
  const milk = "Zorblax Buffalo Milk";
  for (const [label, lines, pack] of [
    [milk, "<p>25 g PROTEIN</p><p>450 ml</p>", "450 ml"],
    [milk, "<p>450 ml</p><p>25 g PROTEIN</p>", "450 ml"],
    // A card's lines as seen on 25 December 2026, without its advert's word.
    [
      milk,
      `<p>4.0</p><p>( 696 )</p><p>${milk}</p><p>Fresh Milk Pouch</p><p>With 25g Protein</p><span>450 ml</span>`,
      "450 ml",
    ],
    [milk, "<p>25g High Protein</p><span>450 ml</span>", "450 ml"],
    [milk, "<p><b>25 g</b> <b>PROTEIN</b></p><p>450 ml</p>", "450 ml"],
    [`${milk} 450 ml`, "<p>25 g PROTEIN</p>", "450 ml"],
    [`${milk} 450 ml`, "", "450 ml"],
    ["500 g Sugar", "<p>500 g Sugar</p>", "500 g"],
    ["1 kg Fat Free Curd", "<p>1 kg Fat Free Curd</p>", "1 kg"],
    [
      "200 g Protein Bar",
      "<p>20 g PROTEIN</p><p>200 g Protein Bar</p>",
      "200 g",
    ],
    ["Protein Powder 1 kg", "<p>Protein Powder 1 kg</p>", "1 kg"],
  ] as const) {
    assert.equal(nowRead(label, lines)?.pack, pack, lines);
    assert.equal(await nowPresses(label, lines, pack), 1, lines);
    assert.equal(await nowPresses(label, lines, "25 g"), 0, lines);
  }
});

test("Amazon Now adds no size from the name while the card names an amount we can't read", async () => {
  const label = "Zorblax Milk 450 ml";
  for (const [lines, presses] of [
    ["<p>Pack of 2</p>", 0],
    ["<p>25 g PROTEIN</p><p>Pack of 2</p>", 0],
    ["<p>Pack of <b>2</b></p>", 0],
    ["<p>450 ml + 50 ml</p>", 0],
    ["<p>1 l <b>Bottle</b></p>", 0],
    ["<p>2 x 450 ml</p>", 0],
    ["<p>10 mins</p><p>₹1 OFF</p>", 1],
    ["<p>450 ml <b>Bottle</b></p>", 1],
    ["<p hidden>Pack of 2</p>", 1],
  ] as const)
    assert.equal(await nowPresses(label, lines, "450 ml"), presses, lines);
});

test("Amazon Now adds nothing beside a visible size while a line names several pieces", async () => {
  const name = "Zorblax Milk 450 ml";
  const shown = `<p>${name}</p>`;
  for (const [lines, presses] of [
    [`${shown}<p>25 g PROTEIN</p><p>Pack of 2</p>`, 0],
    [`${shown}<p>Combo of 2</p>`, 0],
    [`${shown}<p>Set of 2</p>`, 0],
    [`${shown}<p>x 2</p>`, 0],
    [`${shown}<p>× 2</p>`, 0],
    ["<p>Combo of 2</p>", 0],
    // One piece, none of something, and a wrapper's joined text refuse nothing.
    [`${shown}<p>25 g PROTEIN</p><p>Pack of 1</p>`, 1],
    [`${shown}<p>0 g Trans Fat</p><p>Max 2 per order</p>`, 1],
    // Amounts we can't read are no several pieces: the size in sight counts.
    ["<p>450 ml</p><p>25 g PROTEIN | 5 g FIBRE</p>", 1],
    [`${shown}<p>450 ml + 50 ml</p>`, 1],
    [`<div>${shown}<p>450 ml</p><p>2</p><p>Get it now</p></div>`, 1],
  ] as const)
    assert.equal(await nowPresses(name, lines, "450 ml"), presses, lines);
});

test("Amazon Now adds the pack its name tells beside a line for one piece", async () => {
  const label = "Zorblax Milk 500 ml (Pack of 2)";
  for (const lines of [
    "<p>500 ml</p>",
    `<p>${label}</p><p>500 ml</p>`,
    `<p>${label}</p><p>Pack of 2</p>`,
  ]) {
    assert.equal(nowRead(label, lines)?.pack, "2 x 500 ml", lines);
    assert.equal(await nowPresses(label, lines, "2 x 500 ml"), 1, lines);
    assert.equal(await nowPresses(label, lines, "500 ml"), 0, lines);
  }
});

test("Amazon Now takes no price per amount for the size at the add", async () => {
  const milk = "Zorblax Milk";
  for (const [label, lines, pack, other] of [
    [
      `${milk} 450 ml`,
      "<p>25 g PROTEIN</p><p>₹9/100 ml</p>",
      "450 ml",
      "100 ml",
    ],
    [`${milk} 1 L`, "<p>₹6.20/100 ml</p>", "1 l", "100 ml"],
    [milk, "<p>(₹40.00/100 g)</p><p>500 g</p>", "500 g", "100 g"],
    [milk, "<p><b>₹8</b><b> / 100 g</b></p><p>500 g</p>", "500 g", "100 g"],
    [milk, "<p>500 ml</p><p>₹62 per l</p>", "500 ml", "1 l"],
  ] as const) {
    const read = nowRead(label, lines);
    assert.deepEqual([read?.pack, read?.priceInr], [pack, "27"], lines);
    assert.equal(await nowPresses(label, lines, pack), 1, lines);
    assert.equal(await nowPresses(label, lines, other), 0, lines);
  }
});

test("Amazon Now adds 500 g of a product named like a nutrient", async () => {
  for (const [label, lines] of [
    ["Sugar", "<div><p>Sugar</p><p>500 g</p></div>"],
    ["Zorblax Sugar", "<p>Sugar 500 g</p>"],
  ] as const) {
    assert.equal(nowRead(label, lines)?.pack, "500 g", lines);
    assert.equal(await nowPresses(label, lines, "500 g"), 1, lines);
  }
});

test("listing adds require a unique product, visible label, pack, price and matching stepper", async () => {
  for (const zepto of [true, false]) {
    const productId = zepto ? pvid : "SAMPLE1234567890";
    const href = zepto
      ? "https://www.zepto.com/search?query=milk"
      : "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
    const product = zepto
      ? url(pvid)
      : "/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890";
    const tag = zepto ? "button" : "div";
    const add = `<${tag} id="add">ADD</${tag}>`;
    const card = `<a data-testid="product-card" href="${product}"><div><span>Toned Milk</span><span>500 ml</span><span>₹27</span>${add}</div></a>`;
    const stepper = zepto
      ? '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>'
      : "<div><svg></svg><div><div><div>1</div></div></div><svg></svg></div>";
    for (const [html, taps, confirmed] of [
      [card, 1, true],
      // Zepto shows a product as an advert and as a normal card, too.
      [card + card, zepto ? 1 : 0, zepto],
      [card + card.replace("₹27", "₹28"), 0, false],
      [card.replace("Toned Milk", "Other Milk"), 0, false],
      [card.replace("500 ml", "1 l"), 0, false],
      [card.replace("₹27", "₹28"), 0, false],
      [card.replace(add, "") + add, 0, false],
      [card.replace(add, add + add), 0, false],
      [card.replace(add, stepper), 0, false],
      [card.replace("Toned Milk", "Toned Milk Sponsored"), 0, false],
    ] as const) {
      const { document } = parseHTML(`<html><body>${html}</body></html>`);
      Object.getPrototypeOf(
        document.createElementNS("http://www.w3.org/2000/svg", "svg"),
      ).getBoundingClientRect = () => ({ width: 16, height: 16 });
      for (const tag of ["a", "span", "div", "button", "svg"])
        Object.getPrototypeOf(
          document.createElement(tag),
        ).getBoundingClientRect = () => ({ width: 40, height: 20 });
      let clicks = 0;
      for (const el of document.querySelectorAll<HTMLElement>("#add"))
        el.onclick = () => {
          clicks++;
          el.outerHTML = stepper;
        };
      const result = await runCart(document, href, {
        ...target,
        productId,
        label: "Toned Milk",
      });
      assert.equal(clicks, taps, html);
      assert.equal(result.status === "added", confirmed, html);
    }
  }
});

test("Minutes waits for a settled stepper and surfaces store rejections instead of optimistic counts", async () => {
  const productId = "SAMPLE1234567890";
  const href = "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  const product = `/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=${productId}`;
  const add = "<div>ADD</div>";
  const stepper =
    "<div><svg></svg><div><div><div>1</div></div></div><svg></svg></div>";
  for (const [message, expected] of [
    ["", "added"],
    ["rollback", "not_confirmed"],
    ["Set your delivery address", "location"],
    ["Not deliverable to this location", "not_deliverable"],
    ["Maximum quantity reached", "quantity_limit"],
    ["Something went wrong", "not_confirmed"],
  ] as const) {
    const { document } = parseHTML(
      `<html><body><a href="${product}"><span>Toned Milk</span><span>500 ml</span><span>₹27</span><div id="slot">${add}</div></a><div role="alert"></div></body></html>`,
    );
    for (const el of [
      ...document.querySelectorAll("div,span"),
      document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    ])
      Object.getPrototypeOf(el).getBoundingClientRect = () => ({
        width: 20,
        height: 20,
      });
    const slot = document.getElementById("slot");
    const alert = document.querySelector("[role=alert]");
    assert.ok(slot && alert);
    let clicks = 0;
    let elapsed = 0;
    let clicked = 0;
    slot.onclick = () => {
      clicks++;
      clicked = elapsed;
      slot.innerHTML = stepper;
    };
    const result = await runCart(
      document,
      href,
      { ...target, productId, label: "Toned Milk" },
      [],
      undefined,
      (ms) => {
        elapsed = ms;
        if (!clicks) return;
        const after = ms - clicked;
        if (after === 250) slot.innerHTML = add;
        if (after === 1750 && message !== "rollback") slot.innerHTML = stepper;
        if (after === 2000 && message !== "rollback")
          alert.textContent = message;
      },
    );
    assert.equal(clicks, 1);
    assert.equal(result.reason ?? result.page ?? result.status, expected);
    if (expected === "added") assert.ok(elapsed - clicked >= 3250);
    else assert.equal(result.added, 0);
  }
});

/** One ready listing or product page per store. Every one of them confirms its adds in tap(). */
function storePages() {
  const milk = searchIdentity(
    "instamart",
    "Nandini GoodLife Toned Milk",
    "1 l",
  );
  assert.ok(milk);
  const blinkit = blinkitPage();
  return [
    [
      "instamart",
      readFileSync(
        new URL(
          "../../../packages/capture/test/fixtures/live-instamart-search.html",
          import.meta.url,
        ),
        "utf8",
      ),
      milk.productUrl,
      {
        productId: milk.productId,
        pack: "1 l",
        priceInr: "80",
        searchOnly: true,
      },
    ],
    ["blinkit", blinkit.document.toString(), blinkit.href, blinkit.params],
    [
      "zepto",
      `<a data-testid="product-card" href="${url(pvid)}"><div><span>Milk</span><span>500 ml</span><span>₹27</span><button>ADD</button></div></a>`,
      "https://www.zepto.com/search?query=milk",
      { ...target, label: "Milk" },
    ],
    [
      "bigbasket",
      '<li><a href="/pd/123/milk/">Milk</a><div>10 mins</div><span>500 ml</span><span>₹27</span><button>Add</button></li>',
      "https://www.bigbasket.com/ps/?q=milk",
      { ...target, productId: "123", label: "Milk" },
    ],
    [
      "jiomart",
      '<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123"><div class="productCard__cardWrapper quickDelivery"><h3>Milk</h3><span>500 ml</span><span class="PriceContainer__currentPrice">₹27</span><button>Add</button></div></div></div>',
      "https://www.jiomart.com/products?q=milk",
      { ...target, productId: "123", label: "Milk" },
    ],
    [
      "amazon-now",
      '<div data-csa-c-search-result-count="1"><div role="button"><img alt="Milk"><p>500 ml</p><p>₹<span>27</span></p><button data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE1234">Add</button></div></div>',
      nowListing("milk"),
      { ...target, productId: "SAMPLE1234", label: "Milk" },
    ],
    [
      "flipkart-minutes",
      '<a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890"><span>Milk</span><span>500 ml</span><span>₹27</span><div id="add">ADD</div></a>',
      "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
      { ...target, productId: "SAMPLE1234567890", label: "Milk" },
    ],
  ] as const;
}

/** Taps Add once. The store draws its stepper `shown` ms later, takes it back at `undone` and shows `message` at 1.5 s. */
async function drawnAdd(
  [name, html, href, params]: ReturnType<typeof storePages>[number],
  shown: number,
  undone: number,
  message = "",
): Promise<Record<string, unknown> & { waited: number }> {
  const { document } = parseHTML(
    /<html/i.test(html) ? html : `<html><body>${html}</body></html>`,
  );
  for (const el of [
    ...document.querySelectorAll("*"),
    ...["div", "span", "button", "b"].map((tag) => document.createElement(tag)),
    document.createElementNS("http://www.w3.org/2000/svg", "svg"),
  ])
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  const add = document.querySelector<HTMLElement>(
    '#add,button,[role="button"]:not(:has(button))',
  );
  const alert = document.createElement("div");
  alert.setAttribute("role", "alert");
  const slot = document.createElement("div");
  assert.ok(add);
  document.body.append(alert);
  add.replaceWith(slot);
  slot.append(add);
  let clicks = 0;
  let clicked: number | undefined;
  let now = 0;
  const draw = () => {
    if (clicked === undefined) return;
    if (now - clicked >= 1500 && !alert.innerHTML) alert.innerHTML = message;
    const stepper = now - clicked >= shown && now - clicked < undone;
    if (stepper === !add.isConnected) return;
    if (!stepper) slot.replaceChildren(add);
    else if (name === "flipkart-minutes")
      slot.innerHTML =
        "<svg></svg><div><div><div>1</div></div></div><svg></svg>";
    else
      slot.innerHTML =
        '<button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button>';
  };
  add.addEventListener("click", () => {
    clicks++;
    clicked = now;
    draw();
  });
  const result = await runCart(
    document,
    href,
    { ...params, quantity: 1 },
    [],
    undefined,
    (elapsed) => {
      now = elapsed;
      draw();
    },
  );
  assert.equal(clicks, 1, name);
  return { ...result, waited: now - (clicked ?? 0) };
}

test("an add the store takes back is never confirmed or tapped again on any store path", async () => {
  for (const store of storePages())
    for (const [shown, undone, expected] of [
      [0, Infinity, "added"],
      [1000, Infinity, "added"],
      [0, 500, "failed"],
      [0, 2250, "failed"],
      [1500, 2750, "failed"],
    ] as const) {
      const result = await drawnAdd(store, shown, undone);
      const at = `${store[0]}: shown ${shown}, undone ${undone}`;
      assert.equal(result.status, expected, at);
      if (expected === "added") assert.ok(result.waited >= 2500, at);
      else assert.equal(result.added, 0, at);
    }
});

test("no store confirms an add its message rejects, in any wording", async () => {
  // Rejected with the stepper still drawn, then with the usual late rollback.
  for (const message of [
    "Unable to add",
    "Couldn’t add item",
    "Couldn't add item",
    "Couldnt add item",
    "Could not add item",
    "Can’t add this item",
    "Item can't be added",
    "Item wasn’t added",
    "Item not added",
    "<svg></svg>Unable to add item",
    "Unable to add <b>milk</b>",
    "We were <b>unable</b> to add milk",
    "Failed to add item",
    "Add to cart failed",
    "Error adding item",
    "Couldn’t update your cart",
    "Something went wrong. Please confirm your delivery address.",
    "Please confirm your delivery address",
    "We can't deliver this item here",
    "<svg></svg>Maximum quantity reached",
  ])
    for (const store of storePages())
      for (const undone of [Infinity, 3000]) {
        const result = await drawnAdd(store, 0, undone, message);
        assert.notEqual(result.status, "added", `${store[0]}: ${message}`);
        assert.equal(result.added, 0);
      }
});

test("a message in unknown words confirms only a quantity that outlasts the full wait", async () => {
  for (const message of ["Oh no, that didn’t work", "Item added"])
    for (const store of storePages()) {
      const back = await drawnAdd(store, 0, 3000, message);
      assert.equal(back.status, "failed", `${store[0]}: ${message}`);
      assert.equal(back.reason, "not_confirmed");
      const held = await drawnAdd(store, 0, Infinity, message);
      assert.equal(held.status, "added", `${store[0]}: ${message}`);
      assert.ok(held.waited >= 6000);
    }
});

test("another product that is sold out does not fail a real add", async () => {
  for (const store of storePages()) {
    const result = await drawnAdd(
      store,
      0,
      Infinity,
      "<div>You may also like</div><div>Curd</div><div>Sold out</div>",
    );
    assert.equal(result.status, "added", store[0]);
  }
});

test("a Blinkit spinner that turns back into Add beats an out-of-date cart total", async () => {
  for (const back of [500, 3000, 5000]) {
    const { document, href, add, bar, params } = blinkitPage();
    const fresh = add.cloneNode(true);
    const spinner = document.createElement("div");
    let clicks = 0;
    let clicked = Infinity;
    let now = 0;
    add.onclick = () => {
      clicks++;
      clicked = now;
      add.replaceWith(spinner);
      bar.textContent = "View cart · 3 items · ₹151";
    };
    const result = await runCart(
      document,
      href,
      params,
      [],
      undefined,
      (ms) => {
        now = ms;
        if (ms - clicked >= back) spinner.replaceWith(fresh);
      },
    );
    assert.equal(clicks, 1);
    assert.equal(result.reason, "not_confirmed");
    assert.equal(result.added, 0);
  }
});

function blinkitPage() {
  const fixture = readFileSync(
    new URL(
      "../../../packages/capture/test/fixtures/blinkit-product.html",
      import.meta.url,
    ),
    "utf8",
  );
  const { document } = parseHTML(fixture);
  const href = document.querySelector("link")?.href;
  assert.ok(href);
  document.head.append(...document.querySelectorAll("script"));
  document.body.innerHTML = `<div data-pf="reset">
    <div data-pf="reset"><div>1 ltr</div><div><span>₹61</span></div><div><div data-pf="reset">(Inclusive of all taxes)</div></div></div>
    <div role="button" data-pf="reset"><div>Add to cart</div></div></div>
    <a href="/cart">View cart · 2 items · ₹90</a>`;
  const add = document.querySelector<HTMLElement>("[role=button]");
  const bar = document.querySelector("a");
  assert.ok(add && bar);
  for (const tag of ["span", "div", "a", "button"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  return {
    document,
    href,
    add,
    bar,
    params: { productId: "561270", pack: "1 l", priceInr: "61", quantity: 1 },
  };
}

test("Blinkit accepts the unparenthesized tax caption only on the matching pack", async () => {
  for (const pack of ["1 l", "500 ml"]) {
    const { document, href, add, params } = blinkitPage();
    const tax = document.querySelector("div[data-pf] div div div[data-pf]");
    assert.ok(tax);
    tax.textContent = "Inclusive of all taxes";
    let taps = 0;
    add.onclick = () => {
      taps++;
      add.outerHTML =
        "<div><button>−</button><span>1</span><button>+</button></div>";
    };
    const result = await runCart(document, href, { ...params, pack });
    assert.equal(taps, pack === "1 l" ? 1 : 0);
    assert.equal(result.status, pack === "1 l" ? "added" : "failed");
  }
});

test("Blinkit icon-only stepper is readback only and requires one visible exact quantity", async () => {
  for (const value of ["1", "2", "<span hidden>1</span>", ""]) {
    const { document, href, add, params } = blinkitPage();
    let taps = 0;
    add.onclick = () => {
      taps++;
      add.outerHTML = `<div role="button"><button role="button"></button><div>${value}</div><button role="button"></button></div>`;
      for (const icon of document.querySelectorAll("button"))
        icon.onclick = () => {
          taps++;
        };
    };
    const result = await runCart(document, href, params);
    assert.equal(taps, 1);
    assert.equal(result.status, value === "1" ? "added" : "failed");
  }
});

test("Blinkit selected pack confirms a nested stepper or an exact cart delta, never a different total, and takes nothing out", async () => {
  for (const mode of ["stepper", "cart", "conflict", "hidden", "overshoot"]) {
    const { document, href, add, bar, params } = blinkitPage();
    let corrections = 0;
    add.onclick = () => {
      if (mode === "cart" || mode === "conflict") {
        add.remove();
        bar.textContent = `View cart · 3 items · ₹${mode === "cart" ? 151 : 160}`;
        return;
      }
      const double = mode === "overshoot";
      if (double) bar.textContent = "View cart · 4 items · ₹212";
      add.outerHTML = `<div ${mode === "hidden" ? "hidden" : ""}><button>−</button><div><span>${double ? 2 : 1}</span></div><div><button aria-label="Increase quantity">+</button></div></div>`;
      const minus = document.querySelector("button");
      assert.ok(minus);
      minus.onclick = () => {
        corrections++;
        const qty = minus.parentElement?.querySelector("span");
        if (qty) qty.textContent = "1";
        bar.textContent = "View cart · 3 items · ₹151";
      };
    };
    const result = await runCart(document, href, params);
    assert.equal(
      result.status,
      mode === "stepper" || mode === "cart" ? "added" : "failed",
      `${mode}: ${result.reason}`,
    );
    // Two after one tap: the basket may have held one before, so it is told and left alone.
    if (mode === "overshoot") assert.equal(result.observed, 2);
    assert.equal(corrections, 0);
  }
});

test("Blinkit's Add is left alone inside a button that says an order, but not for an offer on its card", async () => {
  const milk = searchIdentity("blinkit", "Sample Milk", "500 ml");
  assert.ok(milk);
  for (const [offer, around, expected] of [
    ["", "<div>", 1],
    ["Buy 1 Get 1", "<div>", 1],
    ["", '<div role="button" aria-label="Place order">', 0],
  ] as const) {
    const { document } = parseHTML(
      `<html><body><div role="button" data-pf=""><div>Sample Milk</div><div>500 ml</div><span>₹27</span><i>${offer}</i>${around}<button>ADD</button></div></div></body></html>`,
    );
    for (const el of document.querySelectorAll("*"))
      Object.getPrototypeOf(el).getBoundingClientRect = () => ({
        width: 40,
        height: 20,
      });
    const add = document.querySelector("button");
    const box = add?.parentElement;
    assert.ok(add && box);
    let pressed = 0;
    add.onclick = () => {
      pressed++;
      box.innerHTML = "<button>−</button><div>1</div><button>+</button>";
    };
    const result = await runCart(document, milk.productUrl, {
      ...target,
      productId: milk.productId,
      priceInr: "27",
      searchOnly: true,
    });
    assert.equal(pressed, expected, offer + around);
    assert.equal(result.status, expected ? "added" : "failed", offer + around);
  }
});

test("a stale cart total never confirms an item the card has rolled back", async () => {
  const { document, href, add, bar, params } = blinkitPage();
  const slot = add.parentElement;
  const fresh = add.cloneNode(true);
  assert.ok(slot);
  const stepper = document.createElement("div");
  stepper.innerHTML = "<button>−</button><span>1</span><button>+</button>";
  let elapsed = 0;
  let clicked: number | undefined;
  add.onclick = () => {
    clicked = elapsed;
    add.replaceWith(stepper);
    bar.textContent = "View cart · 3 items · ₹151";
  };
  const result = await runCart(document, href, params, [], undefined, (ms) => {
    elapsed = ms;
    if (clicked !== undefined && ms - clicked === 500)
      stepper.replaceWith(fresh);
  });
  assert.ok(clicked !== undefined && fresh.isConnected);
  assert.equal(result.reason, "not_confirmed");
  assert.equal(result.added, 0);
});

test("an exact cart total never confirms an item that became unavailable", async () => {
  for (const [label, expected] of [
    ["Notify me", "not_confirmed"],
    ["Sold out", "not_confirmed"],
    ["", "added"],
  ]) {
    const { document, href, add, bar, params } = blinkitPage();
    add.onclick = () => {
      add.outerHTML = `<div role="button"><div>${label}</div></div>`;
      bar.textContent = "View cart · 3 items · ₹151";
    };
    const result = await runCart(document, href, params);
    assert.equal(result.reason ?? result.status, expected, label);
  }
});

test("a refusal shown after the tap beats a drawn stepper on every store", async () => {
  for (const [before, after, expected] of [
    ["", "Unable to add", "not_confirmed"],
    ["", "Maximum quantity reached", "quantity_limit"],
    ["", "<b>Maximum quantity</b> reached.", "quantity_limit"],
    ["Sale ends today", "Maximum quantity reached", "quantity_limit"],
    // About another item, or an add that worked: nobody knows, so the line says only that.
    ["", "Item added. Only 2 units allowed per order", "not_confirmed"],
    ["", "Other item: apples not deliverable", "not_confirmed"],
    [
      "",
      "<p>Apples</p><p>Not deliverable to this location</p>",
      "not_confirmed",
    ],
    ["", "<p>Item added</p><p>Maximum quantity reached</p>", "not_confirmed"],
    ["", "Only 2 units allowed", "not_confirmed"],
    ["", "We can’t deliver this item here", "not_deliverable"],
    ["", "Please confirm your delivery address", "not_confirmed"],
    ["Try again", "Try again", "added"],
    ["", "Item added", "added"],
  ] as const) {
    const { document, href, add, params } = blinkitPage();
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = before;
    document.body.append(alert);
    let clicks = 0;
    let elapsed = 0;
    let clicked = 0;
    add.onclick = () => {
      clicks++;
      clicked = elapsed;
      add.outerHTML =
        "<div><button>−</button><span>1</span><button>+</button></div>";
    };
    const result = await runCart(
      document,
      href,
      params,
      [],
      undefined,
      (ms) => {
        elapsed = ms;
        if (clicks && ms - clicked === 2000) alert.innerHTML = after;
      },
    );
    assert.equal(clicks, 1);
    assert.equal(result.reason ?? result.status, expected, after);
  }
});

test("a refusal page after the tap is reported as blocked, never as added", async () => {
  const milk = searchIdentity(
    "instamart",
    "Nandini GoodLife Toned Milk",
    "1 l",
  );
  assert.ok(milk);
  const { document } = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/live-instamart-search.html",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const tag of ["a", "span", "div", "button", "img"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  const add = document.querySelector<HTMLElement>('button,[role="button"]');
  assert.ok(add);
  let clicks = 0;
  add.onclick = () => {
    clicks++;
    document.body.innerHTML = "<p>We'll be back shortly</p>";
  };
  const result = await runCart(document, milk.productUrl, {
    productId: milk.productId,
    pack: "1 l",
    priceInr: "80",
    quantity: 1,
    searchOnly: true,
  });
  assert.equal(clicks, 1);
  assert.equal(result.status, "attention");
  assert.equal(result.page, "blocked");
  assert.equal(result.added, 0);
});

/** Instamart's saved search page. Its products come at `comes` ms; until then `before` stands there. */
async function slowInstamart(
  comes: number,
  params: object = {},
  before = "<div><div></div></div>",
  edit = (html: string) => html,
) {
  const [, html, href, item] = storePages()[0] as ReturnType<
    typeof storePages
  >[number];
  const { document } = parseHTML(html);
  for (const el of document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  const products = edit(document.body.innerHTML);
  document.body.innerHTML = before;
  let clicks = 0;
  let elapsed = 0;
  let shown = false;
  const result = await runCart(
    document,
    href,
    { ...item, quantity: 1, ...params },
    [],
    undefined,
    (now) => {
      elapsed = now;
      if (shown || now < comes) return;
      shown = true;
      document.body.innerHTML = products;
      for (const add of document.querySelectorAll<HTMLElement>("button"))
        add.onclick = () => {
          clicks++;
          add.outerHTML =
            '<button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button>';
        };
    },
  );
  return { result, clicks, elapsed };
}

test("an Instamart add waits for products that come after a minute, and taps only ours at its price", async () => {
  const added = await slowInstamart(60_000);
  assert.equal(added.result.status, "added");
  assert.equal(added.clicks, 1);

  const dearer = await slowInstamart(60_000, { priceInr: "79" });
  assert.equal(dearer.result.status, "price_changed");
  assert.equal(dearer.clicks, 0);

  // Other products stand there, so the page is ready and ours isn't on it.
  const other = await slowInstamart(30_000, { productId: "search-other" });
  assert.equal(other.result.reason, "price_unreadable");
  assert.equal(other.clicks, 0);
  assert.ok(other.elapsed < 40_000, `${other.elapsed}`);

  const never = await slowInstamart(Number.POSITIVE_INFINITY);
  assert.equal(never.result.reason, "price_unreadable");
  assert.ok(never.elapsed >= 90_000 && never.elapsed < 91_000);

  const refused = await slowInstamart(
    60_000,
    {},
    undefined,
    () => "<p>Access denied</p>",
  );
  assert.equal(refused.result.status, "attention");
  assert.equal(refused.clicks, 0);
  assert.ok(refused.elapsed < 61_000);
});

/** The saved page has this milk twice with one name and size: at 37, and at 41 as a bestseller. */
async function twins(
  priceInr: string,
  edit: (html: string) => string = (html) => html,
  quantity = 1,
) {
  const milk = searchIdentity(
    "instamart",
    "Nandini GoodLife Toned Milk",
    "500 ml",
  );
  assert.ok(milk);
  const [, html] = storePages()[0] as ReturnType<typeof storePages>[number];
  const { document } = parseHTML(html);
  for (const el of document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  document.body.innerHTML = edit(document.body.innerHTML);
  const pressed: (string | undefined)[] = [];
  document.addEventListener("click", (event) => {
    const add = event.target as HTMLElement;
    const card = add.closest('[data-testid="item-collection-card-full"]');
    pressed.push(
      card?.nextElementSibling?.lastElementChild?.firstElementChild
        ?.textContent ?? undefined,
    );
    const count = Number(add.parentElement?.querySelector("span")?.textContent);
    const box = add.parentElement;
    assert.ok(box);
    box.innerHTML = `<button aria-label="Decrease quantity"></button><span>${(count || 0) + 1}</span><button aria-label="Increase quantity"></button>`;
  });
  const result = await runCart(document, milk.productUrl, {
    productId: milk.productId,
    pack: "500 ml",
    priceInr,
    quantity,
    searchOnly: true,
  });
  return { result, pressed };
}
const swapped = (html: string) =>
  html.replace(">37<", ">x<").replace(">41<", ">37<").replace(">x<", ">41<");

test("of two Instamart cards with one name and size, only the one at the agreed price is added", async () => {
  for (const edit of [(html: string) => html, swapped])
    for (const price of ["37", "41"]) {
      const { result, pressed } = await twins(price, edit);
      assert.equal(result.status, "added", price);
      assert.deepEqual(pressed, [price]);
    }
  // Every further piece goes to the same card.
  const two = await twins("37", undefined, 2);
  assert.equal(two.result.status, "added");
  assert.equal(two.result.added, 2);
  assert.deepEqual(two.pressed, ["37", "37"]);
});

test("two Instamart cards that also share the price, or none at it, add nothing and say why", async () => {
  const same = await twins("37", (html) => html.replace(">41<", ">37<"));
  assert.deepEqual(same.pressed, []);
  assert.equal(same.result.status, "failed");
  assert.equal(same.result.reason, "two_alike");
  // Both dearer: the user is told the lower one, and nothing is pressed.
  const dearer = await twins("37", (html) => html.replace(">37<", ">45<"));
  assert.deepEqual(dearer.pressed, []);
  assert.equal(dearer.result.status, "price_changed");
  assert.equal(dearer.result.priceInr, "41");
  // Its card is gone, only the other one is left.
  const gone = await twins("37", (html) =>
    html
      .split("\n")
      .filter((line) => !line.includes(">37<"))
      .join("\n"),
  );
  assert.deepEqual(gone.pressed, []);
  assert.equal(gone.result.status, "price_changed");
  assert.equal(gone.result.priceInr, "41");
  // The one at the price is sold out: the other is no replacement.
  const out = await twins("37", (html) =>
    html.replace("<div>37</div>", "<div>37</div><div>Sold out</div>"),
  );
  assert.deepEqual(out.pressed, []);
  assert.equal(out.result.status, "failed");
});

test("a Blinkit product known by its name and size only follows the same rule", async () => {
  const milk = searchIdentity("blinkit", "Sample Milk", "500 ml");
  assert.ok(milk);
  const card = (price: string) =>
    `<div role="button" data-pf=""><div>Sample Milk</div><div>500 ml</div><span>₹${price}</span><div role="button" data-pf="">ADD</div></div>`;
  for (const [prices, expected, pressed] of [
    [["27"], "added", ["₹27"]],
    [["31", "27"], "added", ["₹27"]],
    [["27", "27"], "two_alike", []],
    [["31", "35"], "price_changed", []],
  ] as const) {
    const { document } = parseHTML(
      `<html><body>${prices.map(card).join("")}</body></html>`,
    );
    for (const el of document.querySelectorAll("*"))
      Object.getPrototypeOf(el).getBoundingClientRect = () => ({
        width: 40,
        height: 20,
      });
    const clicks: (string | null | undefined)[] = [];
    for (const add of document.querySelectorAll<HTMLElement>(
      '[role="button"] [role="button"]',
    ))
      add.onclick = () => {
        clicks.push(add.parentElement?.querySelector("span")?.textContent);
        add.innerHTML = "<button></button><div>1</div><button></button>";
      };
    const result = await runCart(document, milk.productUrl, {
      ...target,
      productId: milk.productId,
      priceInr: "27",
      searchOnly: true,
    });
    assert.deepEqual(clicks, pressed, `${prices}`);
    assert.equal(result.reason ?? result.status, expected, `${prices}`);
  }
});

test("a line that thriftto couldn't tell apart stays free, as nothing was pressed", () => {
  const milk = searchIdentity("instamart", "Amul Taaza Toned Milk", "500 ml");
  assert.ok(milk);
  const cart = addToCart(
    [],
    review(pvid, { ...milk, provider: "instamart", searchOnly: true }),
  );
  const web = fakeCheckout(cart, ["instamart"], "instamart");
  web.reply(cart[0]?.key ?? "", {
    status: "failed",
    reason: "two_alike",
    added: 0,
  });
  const result = web.outcomes()?.[0]?.result;
  assert.deepEqual(result, { status: "failed", reason: "two_alike", added: 0 });
  assert.equal(untouched(result), true);
});

test("only an Instamart add outlives its usual limit, once its page can be read", () => {
  for (const [provider, readable, limits] of [
    ["instamart", true, [30_000, 30_000, 90_000]],
    ["instamart", false, [30_000]],
    ["zepto", true, [30_000, 30_000]],
  ] as const) {
    const milk = searchIdentity("instamart", "Amul Taaza Toned Milk", "500 ml");
    assert.ok(milk);
    const cart = addToCart(
      [],
      provider === "instamart"
        ? review(pvid, { ...milk, provider, searchOnly: true })
        : review(pvid),
    );
    const [item] = cart;
    assert.ok(item);
    const web = fakeCheckout(cart, [provider], provider);
    if (readable)
      web.run?.event(item.key, {
        type: "loading",
        switched: true,
        alive: true,
        url: web.loads[0]?.url ?? "",
      });
    for (let i = 0; i < web.timers.length; i++)
      if (!web.timers[i]?.cleared) web.timers[i]?.fn();
    assert.deepEqual(
      web.timers.map((timer) => timer.ms),
      limits,
      `${provider}, ${readable}`,
    );
    const result = web.outcomes()?.[0]?.result;
    assert.equal(result?.status, "failed");
    assert.equal(untouched(result), !readable);
    assert.equal(web.loads.length, 1);
    assert.equal(web.mounts(), 2, "its start and its end");
  }
});

test("scoped post-add steppers require an exact visible quantity, never a lone Remove", async () => {
  for (const [markup, expected] of [
    [
      '<button aria-label="Remove">−</button><span role="spinbutton" aria-valuenow="1"></span><button aria-label="Increase item quantity">+</button>',
      "added",
    ],
    [
      '<button aria-label="Decrease quantity">−</button><span aria-label="Quantity: 1"></span>',
      "added",
    ],
    ['<button aria-label="Remove">−</button>', "failed"],
    [
      '<button aria-label="Remove">−</button><span aria-label="Quantity: 2"></span>',
      "failed",
    ],
    ['<button aria-label="Remove">−</button><span hidden>1</span>', "failed"],
  ]) {
    const { document } = productPage({ count: 0 });
    const slot = document.getElementById("slot");
    assert.ok(slot);
    slot.innerHTML = '<button id="add">ADD</button>';
    const add = document.getElementById("add");
    assert.ok(add);
    add.onclick = () => {
      add.outerHTML = markup ?? "";
    };
    const result = await runCart(document, url(pvid), target);
    assert.equal(result.status, expected);
  }
});

test("a disappearing Zepto Add needs both cart count and total deltas", async () => {
  for (const [total, count, expected] of [
    ["77", 3, "added"],
    ["78", 3, "failed"],
    ["77", 4, "failed"],
  ] as const) {
    const { document } = productPage({ count: 0 });
    const slot = document.getElementById("slot");
    assert.ok(slot);
    slot.innerHTML = '<button id="add">ADD</button>';
    const add = document.getElementById("add");
    assert.ok(add);
    const bar = document.createElement("button");
    bar.textContent = "View cart · 2 items · ₹50";
    document.body.append(bar);
    add.onclick = () => {
      add.remove();
      bar.textContent = `View cart · ${count} items · ₹${total}`;
    };
    const result = await runCart(document, url(pvid), target);
    assert.equal(result.status, expected);
  }
});

test("only the development script traces controls and native logging revalidates every field", async () => {
  assert.doesNotMatch(cartScript, /thriftto-cart-trace/);
  assert.doesNotMatch(cartScript, /traceTarget|safeNodes/);
  assert.match(cartDebugScript, /thriftto-cart-trace/);
  for (const success of [false, true]) {
    const { document } = productPage({ count: 0 });
    const add = document.getElementById("add");
    assert.ok(add);
    const slot = document.getElementById("slot");
    assert.ok(slot);
    slot.innerHTML =
      '<button aria-label="Add">ADD</button><button aria-label="Private Person">Private Place</button>';
    const button = slot.querySelector("button");
    assert.ok(button);
    if (success)
      button.onclick = () => {
        button.outerHTML =
          '<button aria-label="Remove">−</button><span>1</span><button aria-label="Increase">+</button>';
      };
    const bar = document.createElement("button");
    bar.textContent = "View cart · 2 items · ₹50";
    document.body.append(bar);
    const lines: string[] = [];
    const diag = cartDiagnostic("zepto", (line) => lines.push(line));
    const result = await runCart(document, url(pvid), target, [], diag);
    diag.finish(result.status === "added" ? "added" : "not_confirmed");
    diag.finish("uncertain");
    assert.equal(lines.length, 1);
    const line = lines[0] ?? "";
    assert.match(line, /^\[thriftto-cart\] /);
    assert.doesNotMatch(line, /Private|₹|Milk|https|productId/);
    const parsed = JSON.parse(line.slice("[thriftto-cart] ".length));
    assert.equal(parsed.result, success ? "added" : "not_confirmed");
    assert.equal(parsed.before.card[1][2], "Add");
    assert.equal(parsed.before.bar[0][3], "View cart · 2 items ·");
    assert.equal(parsed.after.card[1][2], success ? "Remove" : "Add");
  }
  const forged = safeNodes([
    ["CustomName", "secret", "Remove Private Person", "9".repeat(10)],
  ]);
  assert.deepEqual(forged, [["other", "", "", ""]]);
});

test("the development log says in fixed words what the looks after a press at BigBasket found", async () => {
  const stepper = (minus: string, count: string, plus: string) =>
    `<div><button>${minus}</button><span>${count}</span><button>${plus}</button></div>`;
  const named = stepper("-", "1", "+");
  const icon = "<svg></svg>";
  const card = (slot: string) =>
    `<li><a href="/pd/123/milk/">Milk</a><div>10 mins</div><span>500 ml</span><span>₹27</span><div id="slot">${slot}</div></li>`;
  /** The page after the press, as `<li>` and what stands beside it. */
  for (const [html, word, page] of [
    [card(named), "counted", "ok"],
    [card(stepper(icon, "1", icon)), "controls_unnamed", "ok"],
    [card(stepper("less", "1", "more")), "controls_other", "ok"],
    [
      `${card(named)}<div role="dialog">Get the bigbasket app<button>Continue with web</button></div>`,
      "counted",
      "advert",
    ],
    [card("<div><i></i><span>1</span><i></i></div>"), "no_controls", "ok"],
    [
      card(named.replaceAll("<button", "<button disabled")),
      "controls_off",
      "ok",
    ],
    [card(stepper("-", "1</span><span>4", "+")), "two_numbers", "ok"],
    [card(stepper("-", "2", "+")), "other_number", "ok"],
    [card(stepper("-", "", "+")), "no_number", "ok"],
    [card(`<button>Add</button>${named}`), "add_there", "ok"],
    [card(named).replace("₹27", "₹28"), "price_differs", "ok"],
    [card(named).replace("₹27", ""), "no_price", "ok"],
    [card(named).replace("₹27", "₹27</span><span>₹30"), "two_prices", "ok"],
    [card(named).replace("500 ml", "1 l"), "pack_differs", "ok"],
    [card(`${named}<p>Buy now</p>`), "card_words", "ok"],
    [card(named).replace("<li", "<li hidden"), "card_hidden", "ok"],
    [`<form>${card(named)}</form>`, "card_in_sheet", "ok"],
    [card(named) + card(named), "two_cards", "ok"],
    // The number of another product's card is never ours.
    [card(named).replace("/123/", "/124/"), "no_card", "ok"],
    [card(`${named}<a href="/pd/124/curd/">Private Curd</a>`), "no_card", "ok"],
    [
      `${card(named)}<div role="dialog">Private words</div>`,
      "counted",
      "covered",
    ],
    [
      `${card(named)}<a href="/basket/"><i class="skeleton"></i></a>`,
      "counted",
      "loading",
    ],
  ] as const) {
    const { document } = parseHTML(
      `<html><body><ul>${card("<button>Add</button>")}</ul></body></html>`,
    );
    for (const tag of ["li", "div", "a", "span", "p", "i", "form", "button"])
      Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
        () => ({ width: 40, height: 20 });
    const list = document.querySelector("ul") as unknown as HTMLElement;
    let presses = 0;
    list.addEventListener("click", () => {
      presses++;
      // The store draws the whole list anew.
      list.innerHTML = html;
    });
    const lines: string[] = [];
    const diag = cartDiagnostic("bigbasket", (line) => lines.push(line));
    const result = await runCart(
      document,
      "https://www.bigbasket.com/ps/?q=milk",
      { ...target, productId: "123", label: "Milk" },
      [],
      diag,
    );
    const added = word === "counted" && /^(?:ok|advert)$/.test(page);
    assert.equal(result.status, added ? "added" : "failed", html);
    if (!added) assert.equal(result.reason, "not_confirmed", html);
    assert.equal(presses, 1, html);
    diag.finish(added ? "added" : "not_confirmed", result.reason);
    const line = lines[0] ?? "";
    assert.doesNotMatch(line, /Private|₹|Milk|Curd|Buy|https/);
    const { before, after } = JSON.parse(line.slice("[thriftto-cart] ".length));
    assert.equal(before.steps, undefined);
    assert.deepEqual(
      after.steps,
      [[0, word, page], ...(added ? [] : [[9000, word, "time"]])],
      html,
    );
    // The card that was drawn anew is the one in the log.
    assert.equal(
      after.card.length > 0,
      !/no_card|card_hidden/.test(word),
      html,
    );
  }
});

test("the development log names what ended the looks after a press, and takes no word but ours", async () => {
  for (const [html, page] of [
    ['<div role="alert">Unable to add</div>', "message"],
    ['<div role="dialog">Private<input type="tel"></div>', "sheet"],
    ["<h1>Access Denied</h1>", "blocked"],
  ] as const) {
    const store = storePages().find(([name]) => name === "bigbasket");
    assert.ok(store);
    const { document } = parseHTML(
      `<html><body><ul>${store[1]}</ul></body></html>`,
    );
    for (const tag of ["li", "div", "a", "span", "input", "button"])
      Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
        () => ({ width: 40, height: 20 });
    document.querySelector("button")?.addEventListener("click", () => {
      document.body.insertAdjacentHTML("beforeend", html);
    });
    const lines: string[] = [];
    const diag = cartDiagnostic("bigbasket", (line) => lines.push(line));
    await runCart(document, store[2], store[3], [], diag);
    diag.finish("not_confirmed");
    const { after } = JSON.parse(
      (lines[0] ?? "").slice("[thriftto-cart] ".length),
    );
    assert.deepEqual(after.steps, [[0, "unread", page]]);
  }
  // Why an earlier look read nothing is no reason for this one.
  const now = storePages().find(([name]) => name === "amazon-now");
  assert.ok(now);
  const { document } = parseHTML(`<html><body>${now[1]}</body></html>`);
  for (const tag of ["div", "p", "span", "img", "button"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  const add = document.querySelector("button");
  add?.addEventListener("click", () => {
    add.outerHTML =
      '<div><button aria-label="Remove one Milk from cart"></button><span>1</span><button aria-label="Add one more Milk to cart"></button></div>';
  });
  const seen: string[] = [];
  const nowDiag = cartDiagnostic("amazon-now", (line) => seen.push(line));
  await runCart(document, now[2], now[3], [], nowDiag, () => {
    if (!add?.isConnected)
      document.querySelector("img")?.setAttribute("alt", "Curd");
  });
  nowDiag.finish("not_confirmed");
  const { after: later } = JSON.parse(
    (seen[0] ?? "").slice("[thriftto-cart] ".length),
  );
  assert.deepEqual(
    later.steps.map(([, card]: [number, string]) => card),
    ["counted", "unread", "unread"],
  );
  const lines: string[] = [];
  const diag = cartDiagnostic("bigbasket", (line) => lines.push(line));
  diag.trace({
    phase: "after",
    steps: [["Private", "Milk", "ok"], "x", ...Array(20).fill([1, "ok", "ok"])],
  });
  diag.finish("not_confirmed");
  const { after } = JSON.parse(
    (lines[0] ?? "").slice("[thriftto-cart] ".length),
  );
  assert.equal(after.steps.length, 12);
  assert.deepEqual(after.steps.slice(0, 2), [
    [-1, "other", "ok"],
    [-1, "other", "other"],
  ]);
});

test("a canonical page without a matching card is diagnostic only", async () => {
  const clicks = { count: 0 };
  const { document } = productPage(clicks);
  document.getElementById("product")?.removeAttribute("data-product-id");
  const canonical = document.createElement("link");
  canonical.setAttribute("rel", "canonical");
  canonical.setAttribute("href", url(pvid));
  document.head.append(canonical);
  const lines: string[] = [];
  const diag = cartDiagnostic("zepto", (line) => lines.push(line));
  const result = await runCart(document, url(pvid), target, [], diag);
  assert.equal(clicks.count, 0);
  assert.equal(result.reason, "price_unreadable");
  diag.finish("uncertain", result.reason);
  diag.finish("uncertain");
  assert.equal(lines.length, 1);
  const parsed = JSON.parse((lines[0] ?? "").slice("[thriftto-cart] ".length));
  assert.equal(parsed.result, "uncertain");
  assert.equal(parsed.reason, "price_unreadable");
  assert.equal(parsed.before.card[1][3], "ADD");
  assert.equal(parsed.after, null);
});

test("diagnostic frames cannot consume a cart receipt", () => {
  const href = url(pvid);
  const op = bridge("job", href, pvid);
  assert.ok(op.commit(href));
  const envelope = (data: string) =>
    JSON.stringify({ operation: "job", href, product: pvid, data });
  const trace = test.mock.fn();
  assert.equal(
    op.accept(
      href,
      envelope(
        JSON.stringify({ type: "thriftto-cart-trace", phase: "before" }),
      ),
      trace,
    ),
    undefined,
  );
  assert.equal(trace.mock.callCount(), 1);
  assert.equal(op.accept(href, envelope("final"), trace), "final");
});

test("only a visible stepper readback releases the completion receipt", async () => {
  const { document, href, add, params } = blinkitPage();
  add.onclick = () => {
    add.outerHTML =
      "<div><button>−</button><span>1</span><button>+</button></div>";
  };
  const reports: string[] = [];
  const window = {
    ReactNativeWebView: {
      postMessage: (message: string) => reports.push(message),
    },
  };
  const channel = bridge("one", href, params.productId);
  assert.ok(channel.commit(href));
  let now = 0;
  runInNewContext(
    channel.script(
      `window.__thrifttoCart=${JSON.stringify(params)};window.__thrifttoConfirmed=()=>window.ReactNativeWebView.postMessage("receipt");${cartScript}`,
    ),
    {
      window,
      top: window,
      document,
      URL,
      URLSearchParams,
      location: { href, pathname: new URL(href).pathname },
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
      addEventListener: (_: string, start: () => void) => start(),
      Date: { now: () => now },
      setTimeout: (fn: () => void, ms: number) => {
        now += ms;
        queueMicrotask(fn);
      },
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reports.length, 1);
  assert.equal(channel.accept(href, reports[0] ?? ""), "receipt");
  assert.equal(channel.accept(href, reports[0] ?? ""), undefined);
});

test("removing, re-adding and restoring cannot replay a pending or confirmed store mutation", () => {
  for (const prior of [{ uncertain: true as const }, { added: 1 }]) {
    const original = addToCart([], review(pvid)).map((item) => ({
      ...item,
      ...prior,
    }));
    const removed = setQuantity(original, `zepto:${pvid}`, 0);
    const again = addToCart(removed, review(pvid));
    const restored = parseCart(JSON.stringify(again));
    assert.deepEqual(restored, original);
    assert.deepEqual(clearStore(restored, "zepto"), original);
    assert.equal(fakeCheckout(restored).loads.length, 0);
    assert.deepEqual(reconcileStore(restored, "zepto", "finished"), []);
    const reset = reconcileStore(restored, "zepto", "empty");
    assert.equal(reset[0]?.added, 0);
    assert.equal(reset[0]?.uncertain, undefined);
    assert.equal(fakeCheckout(reset).loads.length, 1);
  }
});

test("Order completed takes off what checkout was opened with, and never leaves something that may be paid", () => {
  const key = `zepto:${pvid}`;
  const of = (quantity: number, cart = addToCart([], review(pvid))) =>
    setQuantity(cart, key, quantity);
  const opened = (quantity: number, cart?: CartItem[]) =>
    openStore(of(quantity, cart), "zepto");
  const locked = opened(1).map((item) => ({ ...item, added: 1 }));
  for (const [name, cart, left] of [
    ["raised", of(2, opened(1)), 1],
    ["not raised", opened(2), undefined],
    ["lowered", of(1, opened(2)), undefined],
    ["opened again with more", of(3, opened(2, opened(1))), 1],
    // "Check cart" opens the store without a question, so 2 may be paid.
    ["opened again with less", of(3, opened(1, opened(2))), 1],
    ["locked and marked", locked, undefined],
  ] as const) {
    const [line, ...others] = reconcileStore(
      parseCart(JSON.stringify(cart)),
      "zepto",
      "finished",
    );
    assert.equal(line?.quantity, left, name);
    assert.ok(!line || !("opened" in line), name);
    assert.deepEqual(others, []);
  }
  const [line] = reconcileStore(of(2, opened(1)), "zepto", "empty");
  assert.equal(line?.quantity, 2);
  assert.ok(line && !("opened" in line));
});

test("an unlocked line keeps the mark for all that may be in the store's cart, and an unlocked or other line stays as it is", () => {
  const [line] = addToCart([], review(pvid));
  assert.ok(line);
  for (const [change, opened] of [
    [{ uncertain: true }, 1],
    [{ added: 3 }, 3],
    [{ quantity: 2, added: 1 }, 2],
    [{ added: 1, opened: 4 }, 4],
  ] as const)
    assert.deepEqual(
      reconcileStore([{ ...line, ...change }], "zepto", "unsure"),
      [{ ...line, ...change, added: 0, opened }].map(
        ({ uncertain: _, ...rest }: CartItem) => rest,
      ),
    );
  const free = [line, { ...line, opened: 1 }];
  assert.deepEqual(reconcileStore(free, "zepto", "unsure"), free);
  const other = [{ ...line, added: 1 }];
  assert.deepEqual(reconcileStore(other, "blinkit", "unsure"), other);
});

test("a saved line is unlocked only with its mark, and only if nothing was added since", () => {
  const [line] = addToCart([], review(pvid));
  assert.ok(line);
  const read = (change: object) =>
    parseCart(JSON.stringify([{ ...line, ...change }]))[0];
  const released = { uncertain: true, released: true };
  assert.deepEqual(read({ ...released, opened: 2 }), { ...line, opened: 2 });
  // A mark that can't be read counts as the most there can be.
  assert.equal(read({ ...released, opened: 0 })?.opened, MAX_QUANTITY);
  assert.equal(read(released)?.uncertain, true);
  assert.equal(read({ uncertain: true, opened: 1 })?.uncertain, true);
  assert.equal(
    read({ uncertain: true, opened: 1, released: 1 })?.uncertain,
    true,
  );
  // An older build marked it as added.
  assert.equal(read({ added: 1, opened: 1, released: true })?.added, 1);
});

test("a mark that can't be read keeps its line, asks, and counts all of it as ordered", () => {
  const [line] = setQuantity(
    addToCart([], review(pvid)),
    `zepto:${pvid}`,
    MAX_QUANTITY,
  );
  for (const opened of [0, -1, 1.5, 11, "1", null, true, {}]) {
    const cart = parseCart(JSON.stringify([{ ...line, opened }]));
    assert.equal(cart.length, 1, String(opened));
    assert.ok(cart[0]?.opened, String(opened));
    assert.deepEqual(reconcileStore(cart, "zepto", "finished"), []);
  }
  // Another fault in the line still leaves it out, and a line that is no line breaks nothing.
  assert.deepEqual(
    parseCart(JSON.stringify([null, 1, { ...line, opened: 0, quantity: 0 }])),
    [],
  );
});

test("the first automatic Add never increments a pre-existing remote quantity", async () => {
  const clicks = { count: 0 };
  const { document } = productPage(clicks);
  document.getElementById("add")?.click();
  assert.equal(clicks.count, 1);
  const result = await runCart(document, url(pvid), target);
  assert.equal(clicks.count, 1);
  assert.equal(result.status, "failed");
});

test("an old notice never explains a refusal, on Minutes either, and two messages that disagree explain nothing", async () => {
  const productId = "SAMPLE1234567890";
  const href = "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  for (const [store, old, fresh] of [
    ["minutes", "Not deliverable to this location", ""],
    ["blinkit", "Not deliverable to this location", "Something went wrong"],
    ["blinkit", "", "Maximum quantity reached|Item added"],
  ] as const) {
    const page = blinkitPage();
    const { document } =
      store === "blinkit"
        ? page
        : parseHTML(
            `<html><body><a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=${productId}"><span>Toned Milk</span><span>500 ml</span><span>₹27</span><div>ADD</div></a></body></html>`,
          );
    for (const el of document.querySelectorAll("div,span"))
      Object.getPrototypeOf(el).getBoundingClientRect = () => ({
        width: 20,
        height: 20,
      });
    const say = (text: string) => {
      const alert = document.createElement("div");
      alert.setAttribute("role", "alert");
      alert.textContent = text;
      document.body.append(alert);
    };
    if (old) say(old);
    const result = await runCart(
      document,
      store === "blinkit" ? page.href : href,
      store === "blinkit"
        ? page.params
        : { ...target, productId, label: "Toned Milk" },
      [],
      undefined,
      (ms) => {
        if (ms === 2000 && fresh) fresh.split("|").forEach(say);
      },
    );
    assert.equal(result.reason, "not_confirmed", `${store}: ${fresh}`);
  }
});

test("a substituted page transport cannot release a native reservation or mark the line added", () => {
  const item = addToCart([], review(pvid))[0];
  assert.ok(item);
  const href = item.productUrl;
  const job: Job = {
    id: item.key,
    kind: "cart",
    provider: item.provider,
    url: href,
    ...target,
  };
  for (const override of ["price_changed", "added"]) {
    const op = bridge("test", href, pvid);
    assert.ok(op.commit(href));
    let raw = "";
    const window = {
      ReactNativeWebView: {
        postMessage: (transport: string) => {
          const envelope = JSON.parse(transport);
          if (override === "price_changed")
            envelope.data = JSON.stringify({
              type: "thriftto-cart",
              status: "price_changed",
              priceInr: "40",
              added: 0,
            });
          raw = JSON.stringify(envelope);
        },
      },
    };
    runInNewContext(
      op.script(
        `window.ReactNativeWebView.postMessage(JSON.stringify({type:"thriftto-cart",status:"added",added:1,priceInr:"27"}));`,
      ),
      { window, top: window, document: {}, location: { href } },
    );
    const data = op.accept(href, raw);
    assert.ok(data);
    const result = settleAdd(job, { type: "message", url: href, data });
    assert.equal(untouched(result), false);
  }
});
const variant = (content: string) =>
  `<section data-product-id="${pvid}"><span>500 ml</span><span>₹27</span>${content}</section>`;

test("unlinked, substring, unavailable, conflicting and ambiguous controls never click", async () => {
  const button = "<button>ADD</button>";
  for (const markup of [
    button,
    `<a href="${url(`${pvid}1`)}">${button}</a>`,
    variant(button).replace("500 ml", "1 l"),
    variant(button).replace("₹27", "₹28"),
    variant(`Sold out ${button}`),
    variant(button + button),
    variant(button) + variant(button),
    variant(`<a href="${url(pvid2)}">${button}</a>`),
    variant("<span>1</span><span>2</span><button>+</button>"),
  ]) {
    const { document } = productPage({ count: 0 });
    const product = document.getElementById("product");
    assert.ok(product);
    product.outerHTML = markup;
    let clicks = 0;
    for (const button of document.querySelectorAll("button"))
      button.addEventListener("click", () => clicks++);
    await runCart(document, url(pvid), target);
    assert.equal(clicks, 0, markup);
  }
});

test("an unconfirmed increment is never replayed", async () => {
  const { document } = productPage({ count: 0 });
  const product = document.getElementById("product");
  assert.ok(product);
  product.outerHTML = variant("<button>ADD</button>");
  let clicks = 0;
  document.querySelector("button")?.addEventListener("click", () => clicks++);
  const result = await runCart(document, url(pvid), target);
  assert.equal(clicks, 1);
  assert.equal(result.reason, "not_confirmed");
});

test("a quantity jump does not confirm a click or allow another", async () => {
  const { document } = productPage({ count: 0 });
  const product = document.getElementById("product");
  assert.ok(product);
  product.outerHTML = variant("<button>ADD</button>");
  let clicks = 0;
  document.addEventListener("click", () => {
    clicks++;
    const button = document.querySelector("button");
    if (button) button.outerHTML = "<span>2</span><button>+</button>";
  });
  const result = await runCart(document, url(pvid), { ...target, quantity: 2 });
  assert.equal(clicks, 1);
  assert.equal(result.reason, "not_confirmed");
  assert.equal(result.added, 0);
});

test("a Blinkit fallback survives the cart and taps only the exact search result", async () => {
  const identity = searchIdentity("blinkit", "Sample Milk", "500 ml");
  assert.ok(identity);
  const item = review(identity.productId, {
    ...identity,
    provider: "blinkit",
    label: "Sample Milk",
    pack: "500 ml",
    priceInr: "27",
  });
  const cart = addToCart([], item);
  assert.equal(cart[0]?.searchOnly, true);
  assert.deepEqual(parseCart(JSON.stringify(cart)), cart);
  const card = (pack: string) =>
    `<div role="button" data-pf=""><div>Sample Milk</div><div>${pack}</div><div>₹27</div><div><button>ADD</button></div></div>`;
  const { document } = parseHTML(
    `<html><body>${card("1 ltr")}${card("500 ml")}</body></html>`,
  );
  const buttons = [...document.querySelectorAll("button")];
  Object.getPrototypeOf(document.createElement("span")).getBoundingClientRect =
    () => ({ width: 40, height: 20 });
  Object.getPrototypeOf(
    document.createElement("button"),
  ).getBoundingClientRect = () => ({ width: 40, height: 20 });
  const hits: number[] = [];
  for (const [i, button] of buttons.entries()) {
    button.addEventListener("click", () => {
      hits.push(i);
      const box = button.parentElement;
      if (box) box.innerHTML = "<span>1</span><button>+</button>";
    });
  }
  const result = await runCart(document, identity.productUrl, {
    ...identity,
    quantity: 1,
    priceInr: "27",
  });
  assert.deepEqual(hits, [1]);
  assert.equal(result.status, "added");
});

test("the bundled cart script taps the visible Add control and confirms each add", async () => {
  const clicks = { count: 0 };
  const { document } = productPage(clicks);
  const progress: unknown[] = [];
  const message = await runCart(
    document,
    url(pvid),
    {
      pack: "500 ml",
      productId: pvid,
      quantity: 3,
      priceInr: "27",
    },
    progress,
  );
  assert.deepEqual(
    progress,
    [1, 2].map((added) => ({
      type: "thriftto-cart",
      status: "progress",
      added,
      priceInr: "27",
    })),
  );
  assert.deepEqual(message, {
    type: "thriftto-cart",
    status: "added",
    added: 3,
    priceInr: "27",
  });
  assert.equal(clicks.count, 3);
});

test("the bundled cart script does not add when the price changed", async () => {
  const clicks = { count: 0 };
  const { document } = productPage(clicks, "31");
  const message = await runCart(document, url(pvid), {
    pack: "500 ml",
    productId: pvid,
    quantity: 1,
    priceInr: "27",
  });
  assert.deepEqual(message, {
    type: "thriftto-cart",
    status: "price_changed",
    added: 0,
    priceInr: "31",
  });
  assert.equal(clicks.count, 0);
});

test("any sheet over the product stops the add untouched; only its name differs", async () => {
  for (const [sheet, page] of [
    ["<p>Log in or sign up</p><button>ADD</button>", "login"],
    ['<p>Sign up</p><input type="tel"><button>Continue</button>', "login"],
    [
      "<p>Choose your delivery address</p><button>Login to see saved addresses</button>",
      "location",
    ],
    ["<p>Verify you are human</p><input>", "captcha"],
  ] as const) {
    const clicks = { count: 0 };
    const { document } = productPage(clicks);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div role="dialog">${sheet}</div>`,
    );
    Object.defineProperty(document.body, "innerText", {
      get: () => document.body.textContent,
    });
    let pressed = 0;
    document.addEventListener("click", () => pressed++);
    assert.deepEqual(
      await runCart(document, url(pvid), {
        pack: "500 ml",
        productId: pvid,
        quantity: 1,
        priceInr: "27",
      }),
      { type: "thriftto-cart", status: "attention", page, added: 0 },
    );
    assert.deepEqual([clicks.count, pressed], [0, 0]);
  }
});

const phoneSheet =
  '<div role="dialog">Enter phone<input inputmode="numeric" maxlength="10"></div>';

test("a sheet that wants something typed stops the add at every store, before the tap and after it", async () => {
  for (const store of storePages())
    for (const sheet of [
      phoneSheet,
      phoneSheet.replace("Enter phone", "Enter PIN"),
      '<div role="dialog"><p>Welcome</p><iframe></iframe></div>',
    ]) {
      const { document } = parseHTML(
        /<html/i.test(store[1])
          ? store[1]
          : `<html><body>${store[1]}</body></html>`,
      );
      for (const el of document.querySelectorAll("*"))
        Object.getPrototypeOf(el).getBoundingClientRect = () => ({
          width: 40,
          height: 20,
        });
      document.body.insertAdjacentHTML("beforeend", sheet);
      let pressed = 0;
      document.addEventListener("click", () => pressed++);
      const before = await runCart(document, store[2], {
        ...store[3],
        quantity: 1,
      });
      assert.deepEqual(
        before,
        {
          type: "thriftto-cart",
          status: "failed",
          reason: "price_unreadable",
          added: 0,
        },
        store[0],
      );
      assert.equal(pressed, 0, store[0]);
      // The store draws its stepper at once, and the sheet comes 1.5 s later.
      const after = await drawnAdd(store, 0, Infinity, sheet);
      assert.equal(after.status, "failed", store[0]);
      assert.equal(after.added, 0, store[0]);
    }
});

test("a sheet the tap itself opens is never an add, and no second unit is tapped", async () => {
  for (const [opens, added] of [
    [1, 0],
    [2, 1],
  ] as const) {
    const clicks = { count: 0 };
    const { document } = productPage(clicks);
    document.addEventListener("click", () => {
      if (clicks.count === opens)
        document.body.insertAdjacentHTML("beforeend", phoneSheet);
    });
    const result = await runCart(document, url(pvid), {
      ...target,
      quantity: 3,
    });
    assert.equal(result.status, "failed");
    assert.equal(result.reason, "not_confirmed");
    assert.equal(result.added, added);
    assert.equal(clicks.count, opens);
  }
});

test("a check the tap itself opens in a sheet is a check, not an add that failed", async () => {
  const clicks = { count: 0 };
  const { document } = productPage(clicks);
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  document.addEventListener("click", () =>
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div role="dialog">Verify you are human<input></div>',
    ),
  );
  assert.deepEqual(
    await runCart(document, url(pvid), { ...target, quantity: 2 }),
    {
      type: "thriftto-cart",
      status: "attention",
      page: "captcha",
      added: 0,
    },
  );
  assert.equal(clicks.count, 1);
});

test("the bundled cart script stops on a sign-in page and stays off on checkout", async () => {
  const { document } = parseHTML(
    '<html><body><form><input type="password"></form></body></html>',
  );
  assert.deepEqual(
    await runCart(document, "https://www.zepto.com/login", {
      productId: pvid,
      quantity: 1,
      priceInr: "27",
    }),
    { type: "thriftto-cart", status: "attention", page: "login", added: 0 },
  );
  let posted = false;
  runInNewContext(cartScript, {
    URL,
    document,
    location: { href: "https://www.zepto.com/checkout", pathname: "/checkout" },
    addEventListener: () => {
      posted = true;
    },
    window: {
      __thrifttoCart: { productId: pvid, quantity: 1, priceInr: "27" },
      ReactNativeWebView: {
        postMessage: () => {
          posted = true;
        },
      },
    },
  });
  assert.equal(posted, false);
});

test("Amazon Now's Add button is left alone when it also orders, agrees or subscribes", async () => {
  const [name, html, href, params] = storePages().find(
    ([provider]) => provider === "amazon-now",
  ) as ReturnType<typeof storePages>[number];
  const add = async (inside: string, label = "Milk") => {
    const page = html
      .replace('alt="Milk"', `alt="${label}"`)
      .replace(
        ">Add</button>",
        ` aria-label="Add ${label} to cart">${inside}</button>`,
      );
    return drawnAdd(
      [name, page, href, { ...params, label }] as never,
      100,
      Infinity,
    );
  };
  assert.equal((await add("Add")).status, "added");
  // The words of the product itself don't count.
  assert.equal((await add("Add", "Order Of Nature Milk")).status, "added");
  // The helper counts the presses: here there is none.
  for (const words of ["Subscribe", "Buy now", "I agree to the terms"])
    await assert.rejects(add(words), /0 !== 1/, words);
});

test("an Instamart item with an apostrophe in its name is added from the address its page really has", () => {
  const chips = searchIdentity("instamart", "Zorblax's Chips", "50 g");
  assert.ok(chips);
  const cart = addToCart(
    [],
    review(pvid, {
      ...chips,
      provider: "instamart",
      label: "Zorblax's Chips",
      variant: "Zorblax's Chips",
      pack: "50 g",
      searchOnly: true,
    }),
  );
  const [job] = fakeCheckout(cart, ["instamart"], "instamart").loads;
  assert.ok(job?.kind === "cart");
  const page = new URL(job.url).href;
  assert.equal(bridge("add", job.url, job.productId).commit(page), true, page);
});

test("Minutes: a card whose link holds only the name is read in the search and added to the basket", async () => {
  const productId = "SAMPLE1234567890";
  const href = "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  // Pack, price and "Add" stand beside the link, as in packages/capture/test/fixtures/flipkart-minutes-search.html.
  const { document } = parseHTML(
    `<html><body><div><div><div>500 ml</div></div><a href="/sample/p/itm0123456789abc?pid=${productId}&marketplace=HYPERLOCAL"><div><div>Sample Toned Milk</div><div>5 mins</div></div></a><div><div><div>₹27 </div></div><div id="slot"><div id="add">Add</div></div></div></div></body></html>`,
  );
  for (const el of [
    ...document.querySelectorAll("*"),
    document.createElementNS("http://www.w3.org/2000/svg", "svg"),
  ])
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  // The app's own reader of the search shows its price.
  const said: string[] = [];
  runInNewContext(`window.__thrifttoSettle=0;${captureScript}`, {
    document,
    window: {
      ReactNativeWebView: { postMessage: (m: string) => said.push(m) },
    },
    URL,
    URLSearchParams,
    DOMParser,
    Date: { now: () => 0 },
    setTimeout: () => {},
    getComputedStyle: () => ({
      visibility: "visible",
      textDecorationLine: "none",
    }),
    location: { href },
  });
  assert.equal(JSON.parse(said[0] ?? "{}").candidates?.[0]?.priceInr, "27");
  let clicks = 0;
  document.getElementById("add")?.addEventListener("click", () => {
    clicks++;
    const slot = document.getElementById("slot");
    if (slot)
      slot.innerHTML =
        "<div><svg></svg><div><div><div>1</div></div></div><svg></svg></div>";
  });
  const result = await runCart(document, href, {
    ...target,
    productId,
    label: "Sample Toned Milk",
  });
  assert.equal(result.reason ?? result.status, "added");
  assert.equal(clicks, 1);
});

test("Minutes: only the Add that surely belongs to our product's card is pressed", async () => {
  const href = "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  const link = (pid: string, name: string) =>
    `<a href="/sample/p/itm0123456789abc?pid=${pid}&marketplace=HYPERLOCAL"><div>${name}</div><div>5 mins</div></a>`;
  const ours = link("SAMPLE1234567890", "Toned Milk");
  const pack = "<div>500 ml</div>";
  const price = "<div><div>₹27 </div></div>";
  const add = '<div class="add">Add</div>';
  const card = (...parts: string[]) => `<div>${parts.join("")}</div>`;
  const good = card(pack, ours, card(price, add));
  const other = card(
    "<div>1 l</div>",
    link("OTHER12345678901", "Other Milk"),
    card("<div>₹50 </div>", add),
  );
  const extra =
    "<div><div><i></i><div>₹25</div></div><div><b>XtraSaver</b></div></div>";
  const old = "<s>₹30</s>";
  for (const [what, html, taps] of [
    ["one card", good, 1],
    ["another product before and after it", other + good + other, 1],
    [
      "a struck price and a members' price",
      good.replace("</a>", `</a>${old}${extra}`),
      1,
    ],
    [
      "only a members' price",
      good.replace(price, extra.replace("₹25", "₹27")),
      0,
    ],
    [
      "two products in the smallest box",
      card(pack, ours, link("OTHER12345678901", "Other Milk"), price, add),
      0,
    ],
    [
      "its own Add is missing, the next product has one",
      card(card(pack, ours, price), other),
      0,
    ],
    ["its own price is missing", card(card(pack, ours, add), other), 0],
    [
      "it is coming soon, a loose Add lies in the next box",
      card(card(pack, ours, price, "<div>Coming soon</div>"), card(add)),
      0,
    ],
    [
      "it has no price and no Add, the next box has both",
      card(card(pack, ours), card(price, add)),
      0,
    ],
    [
      "only the members' price is there",
      card(card(pack, ours, extra, add), other),
      0,
    ],
    ["two Adds", card(pack, ours, price, add, add), 0],
    ["two prices", card(pack, ours, price, "<div>₹25</div>", add), 0],
    ["two packs", card(pack, ours, "<div>1 l</div>", price, add), 0],
    ["the Add lies loose on the page", pack + ours + price + add, 0],
    ["another price than the one agreed to", good.replace("₹27", "₹28"), 0],
    ["another pack", good.replace("500 ml", "1 l"), 0],
    [
      "an advertisement",
      good.replace("<div>", "<div><div>AD</div><div>13%</div>"),
      0,
    ],
    ["sold out", good.replace("</a>", "</a><div>Sold out</div>"), 0],
    [
      "a link to something else",
      good.replace("</a>", '</a><a href="/offers">Offers</a>'),
      0,
    ],
    [
      "in the store's basket already",
      good.replace(add, "<div><svg></svg><div>2</div><svg></svg></div>"),
      0,
    ],
  ] as const) {
    const { document } = parseHTML(`<html><body>${html}</body></html>`);
    for (const el of [
      ...document.querySelectorAll("*"),
      document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    ])
      Object.getPrototypeOf(el).getBoundingClientRect = () => ({
        width: 40,
        height: 20,
      });
    const pressed: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(".add"))
      el.onclick = () => {
        let box: Element | null = el;
        while (box && !box.querySelector("a")) box = box.parentElement;
        pressed.push(box?.querySelector("a")?.textContent ?? "");
        el.outerHTML = "<div><svg></svg><div>1</div><svg></svg></div>";
      };
    const result = await runCart(document, href, {
      ...target,
      productId: "SAMPLE1234567890",
      label: "Toned Milk",
    });
    assert.deepEqual(pressed, taps ? ["Toned Milk5 mins"] : [], what);
    assert.equal(result.status === "added", !!taps, what);
  }
});

test("Minutes: every product the reader shows on the saved page can be added, each by its own button", async () => {
  const href = "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  const html = readFileSync(
    new URL(
      "../../../packages/capture/test/fixtures/flipkart-minutes-search.html",
      import.meta.url,
    ),
    "utf8",
  );
  for (const [productId, label, pack, priceInr] of [
    ["MLKEUGQGVYFKTHWZ", "Amul Taaza Toned Milk", "200 ml", "18"],
    ["MLKEUJRSJAZUGXEG", "Amul Lactose Free Milk", "250 ml", "26"],
    ["MLKGC3HYCBJADDFM", "Amul Cow Milk", "1 l", "82"],
    ["MLKEUGQGCC8GMDUC", "Amul Gold Milk", "1 l", "86"],
  ] as const) {
    const { document } = parseHTML(html);
    for (const el of [
      ...document.querySelectorAll("*"),
      document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    ])
      Object.getPrototypeOf(el).getBoundingClientRect = () => ({
        width: 40,
        height: 20,
      });
    const links = [...document.querySelectorAll("a")];
    const pressed: (string | undefined)[] = [];
    const adds = [...document.querySelectorAll<HTMLElement>("div")].filter(
      (el) => !el.childElementCount && el.textContent === "Add",
    );
    assert.equal(adds.length, links.length);
    adds.forEach((el, i) => {
      el.onclick = () => {
        pressed.push(
          links[i]?.querySelector("a > div > div")?.textContent ?? "",
        );
        el.outerHTML = "<div><svg></svg><div>1</div><svg></svg></div>";
      };
    });
    const result = await runCart(document, href, {
      ...target,
      productId,
      label,
      pack,
      priceInr,
    });
    assert.deepEqual(pressed, [label]);
    assert.equal(result.reason ?? result.status, "added", label);
  }
});

/**
 * Zepto's card in its search: the name, the price beside the struck one, the pack and one ADD. Hand-written.
 * `more` stands on the card, the cards come at `comes`, and `counter` draws what a press leaves.
 */
async function zeptoAdd({
  more = "",
  comes = 0,
  quantity = 1,
  ours = true,
  prices = "<div><span>₹27</span><s>₹31</s></div>",
  counter = (count: number) =>
    `<button aria-label="Decrease quantity"></button><span>${count}</span><button aria-label="Increase quantity"></button>`,
} = {}) {
  const { document } = parseHTML("<html><body></body></html>");
  for (const tag of ["a", "span", "div", "button", "img", "s"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  const pressed: string[] = [];
  const reports: unknown[] = [];
  let count = 0;
  let now = 0;
  let pressedAt = 0;
  let drawn = false;
  const draw = (time: number) => {
    now = time;
    if (drawn || now < comes) return;
    drawn = true;
    document.body.innerHTML = `<a data-testid="product-card" href="${url(ours ? pvid : pvid2)}"><div><img alt="Toned Milk"><div id="slot"><button>ADD</button></div>${prices}${more}<span>Toned Milk</span><span>500 ml</span></div></a>`;
    const slot = document.getElementById("slot");
    assert.ok(slot);
    slot.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement).closest("button");
      pressed.push(
        button?.getAttribute("aria-label") ?? button?.textContent ?? "none",
      );
      pressedAt ||= now;
      slot.innerHTML = counter(++count);
    });
  };
  draw(0);
  const { status, reason, added, observed } = await runCart(
    document,
    "https://www.zepto.com/search?query=milk",
    { ...target, quantity, label: "Toned Milk" },
    reports,
    undefined,
    draw,
  );
  return {
    pressed,
    status,
    reason,
    added,
    observed,
    progress: reports.length,
    pressedAt,
    endedAt: now,
  };
}
const oneAdded = { pressed: ["ADD"], status: "added", added: 1 };

test("a normal Zepto card is added as strictly and as quickly as ever", async () => {
  const { pressedAt, endedAt, ...plain } = await zeptoAdd();
  assert.partialDeepStrictEqual(plain, oneAdded);
  assert.ok(pressedAt <= 2_250, `${pressedAt}`);
  assert.ok(endedAt - pressedAt <= 6_500, `${endedAt - pressedAt}`);
  // Other products stand there and ours doesn't: no longer wait than before.
  const missing = await zeptoAdd({ ours: false });
  assert.partialDeepStrictEqual(missing, {
    pressed: [],
    status: "failed",
    reason: "price_unreadable",
  });
  assert.ok(missing.endedAt <= 8_250, `${missing.endedAt}`);
});

test("a Zepto card with its savings badge beside the price is added, as its search reads it", async () => {
  // The search takes the same card for ₹27: "Zepto split price nodes exclude the separate savings badge".
  for (const badge of ["₹4", "₹4 OFF"])
    assert.partialDeepStrictEqual(
      await zeptoAdd({ more: `<div><span>${badge}</span></div>` }),
      oneAdded,
      badge,
    );
});

test("a Zepto add waits for products as long as its search does", async () => {
  // Its search gives them 13 s after the page (settleMs).
  for (const comes of [6_000, 11_000])
    assert.partialDeepStrictEqual(await zeptoAdd({ comes }), oneAdded);
  const never = await zeptoAdd({ comes: 60_000 });
  assert.partialDeepStrictEqual(never, {
    pressed: [],
    reason: "price_unreadable",
  });
  assert.ok(never.endedAt <= settleMs("zepto") + 250, `${never.endedAt}`);
});

test("a second amount on a Zepto card that is not exactly its saving stops the add", async () => {
  for (const more of [
    "<div><span>₹5</span></div>",
    "<div><span>₹4 extra</span></div>",
    "<span>₹4</span><s>₹31</s>",
    "<div><span>₹4</span></div><div><span>₹4</span><s>₹31</s></div>",
  ])
    assert.partialDeepStrictEqual(
      await zeptoAdd({ more }),
      { pressed: [], status: "failed", reason: "price_unreadable" },
      more,
    );
});

test("a Zepto badge beside the struck price doesn't pass for the price", async () => {
  // Which of the two is paid isn't known here, so nothing is pressed and no other price is told.
  assert.partialDeepStrictEqual(
    await zeptoAdd({
      prices: "<div><span>₹27</span></div><div><s>₹31</s><span>₹4</span></div>",
    }),
    { pressed: [], status: "failed", reason: "price_unreadable" },
  );
  // A saving can be more than what is paid.
  assert.partialDeepStrictEqual(
    await zeptoAdd({
      prices:
        "<div><span>₹27</span><s>₹70</s></div><div><span>₹43</span></div>",
    }),
    oneAdded,
  );
  // At exactly half price the saving is the price, and the badge says the same.
  assert.partialDeepStrictEqual(
    await zeptoAdd({
      prices:
        "<div><span>₹27</span><s>₹54</s></div><div><span>₹27</span></div>",
    }),
    oneAdded,
  );
});

test("more than one at Zepto goes to its search, where one is already added", () => {
  const one = addToCart([], review(pvid, { label: "Toned Milk" }));
  const [first] = fakeCheckout(one).loads;
  const [job] = fakeCheckout(setQuantity(one, `zepto:${pvid}`, 3)).loads;
  assert.equal(job?.url, first?.url);
  assert.match(job?.url ?? "", /^https:\/\/www\.zepto\.com\/search\?/);
  assert.ok(job?.kind === "cart");
  assert.deepEqual([job.label, job.quantity], ["Toned Milk", 3]);
});

test("further pieces at Zepto are pressed one by one on the card's own plus, each after the last one counts", async () => {
  const plus = "Increase quantity";
  assert.partialDeepStrictEqual(await zeptoAdd({ quantity: 3 }), {
    pressed: ["ADD", plus, plus],
    status: "added",
    added: 3,
    progress: 2,
  });
});

test("a Zepto counter that can't be read, or doesn't count by one, is not pressed again", async () => {
  const named = (count: number, less: string, more: string) =>
    `<button aria-label="${less}"></button><span>${count}</span><button aria-label="${more}"></button>`;
  const less = "Decrease quantity";
  const plus = "Increase quantity";
  for (const [name, counter, expected] of [
    ["no names", (n: number) => named(n, "", ""), [["ADD"], 0, undefined]],
    ["no plus", (n: number) => named(n, less, ""), [["ADD"], 0, undefined]],
    ["no number", () => "<button>Added</button>", [["ADD"], 0, undefined]],
    ["two at once", (n: number) => named(n * 2, less, plus), [["ADD"], 0, 2]],
    ["stays at one", () => named(1, less, plus), [["ADD", plus], 1, undefined]],
    ["jumps", (n: number) => named(n * n, less, plus), [["ADD", plus], 1, 4]],
    [
      "unreadable at two",
      (n: number) => (n > 1 ? "<i>…</i>" : named(n, less, plus)),
      [["ADD", plus], 1, undefined],
    ],
  ] as const) {
    const [pressed, added, observed] = expected;
    const result = await zeptoAdd({ quantity: 3, counter });
    assert.partialDeepStrictEqual(
      { ...result, observed: result.observed ?? "none" },
      {
        pressed: [...pressed],
        added,
        status: "failed",
        reason: "not_confirmed",
        observed: observed ?? "none",
      },
      name,
    );
  }
});

/** Runs the add on a page as it stands, counts every press and says when the answer came. */
async function asIs(html: string, href: string, params: object) {
  const { document } = parseHTML(html);
  for (const el of document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  let presses = 0;
  let ms = 0;
  document.addEventListener("click", () => {
    presses++;
  });
  const { status, reason, added, observed } = await runCart(
    document,
    href,
    params,
    [],
    undefined,
    (now) => {
      ms = now;
    },
  );
  return { status, reason, added, observed, presses, ms };
}
const inBasket = (observed: number) => ({
  status: "failed",
  reason: "not_confirmed",
  added: 0,
  observed,
  presses: 0,
  ms: 0,
});
const pictures = (count: number | string) =>
  `<div role="button"><button><svg></svg></button><div>${count}</div><button><svg></svg></button></div>`;

test("a product that already stands in Blinkit's basket is told at once, whatever its counter looks like", async () => {
  const milk = searchIdentity("blinkit", "Sample Milk", "500 ml");
  assert.ok(milk);
  const search = (control: string, words = "") =>
    asIs(
      `<html><body><div role="button" data-pf=""><div>Sample Milk</div><div>500 ml</div><div>₹27</div><div>${words}</div>${control}</div></body></html>`,
      milk.productUrl,
      { ...milk, quantity: 1, priceInr: "27" },
    );
  const signs = "<div><button>−</button><span>1</span><button>+</button></div>";
  assert.deepEqual(await search(signs), inBasket(1));
  assert.deepEqual(await search(pictures(1)), inBasket(1));
  assert.deepEqual(await search(pictures(3)), inBasket(3));
  // Its product page, too.
  const { document, href, add, params } = blinkitPage();
  add.outerHTML = pictures(1);
  assert.deepEqual(await asIs(document.toString(), href, params), inBasket(1));
  // What the search's reader doesn't take for a counter is none here either.
  for (const [control, words] of [
    [pictures(1), "Sold out"],
    // A picker of the number beside Add: nothing of it is in the basket yet.
    [`${pictures(1)}<button>ADD</button><button>ADD</button>`, ""],
    [`${pictures(1)}<button hidden>ADD</button>`, ""],
    [`${pictures(1)}<div role="button">Add to cart</div><a>ADD</a>`, ""],
    [pictures(1) + pictures(1), ""],
    [pictures(""), ""],
    ["<div><button>Back</button><span>1</span><button>Next</button></div>", ""],
  ] as const) {
    const answer = await search(control, words);
    assert.equal(answer.observed, undefined, control);
    assert.equal(answer.presses, 0, control);
  }
});

test("a product that already stands in Amazon Now's basket is told at once, and no second one is added", async () => {
  const id = "B0ZORBLAX1";
  const card = (count: string, name = "Milk", asin = id) =>
    `<div data-csa-c-search-result-count="1"><div role="button"><img alt="${name}"><p>500 ml</p><p>₹<span>27</span></p><div><button data-csa-c-content-id="AsinFaceout-Decrease-${asin}" aria-label="Remove one ${name} from cart"></button><span>${count}</span><button data-csa-c-content-id="AsinFaceout-Increase-${asin}" aria-label="Add one more ${name} to cart"></button></div></div></div>`;
  const add = (html: string) =>
    asIs(`<html><body>${html}</body></html>`, nowListing("milk"), {
      ...target,
      productId: id,
      label: "Milk",
    });
  assert.deepEqual(await add(card("1")), inBasket(1));
  assert.deepEqual(await add(card("2")), inBasket(2));
  const [offer] = parseAmazonNow(
    parseHTML(`<html><body>${card("1")}</body></html>`).document,
    new URL(nowListing("milk")),
  );
  assert.equal(offer?.productId, id);
  for (const other of [
    card("1", "Milk", "B0ZORBLAX2"),
    card("1", "Curd"),
    card("1").replace("500 ml", "1 l"),
    card("1").replace("500 ml", "500 ml</p><p>Sold out"),
    card("1") + card("1"),
    card(""),
  ]) {
    const answer = await add(other);
    assert.equal(answer.observed, undefined, other);
    assert.equal(answer.presses, 0, other);
  }
});

type NowCard = {
  ad?: boolean;
  price?: number;
  pack?: string;
  words?: string;
  /** What the basket holds before the press. */
  held?: number;
};
/**
 * Amazon Now's search with one product as an advert and as a normal card, its lines as seen on 25 December 2026.
 * `shown` is what each card's counter says after our press, 0 for Add.
 */
async function nowTwice(
  cards: NowCard[],
  shown: (index: number, pressed: number) => number = () => 1,
) {
  const id = "B0ZORBLAX1";
  const name = "Zorblax Natural Cow Milk";
  const control = (count: number) =>
    count
      ? `<button data-csa-c-content-id="AsinFaceout-Decrease-${id}" aria-label="Remove one ${name} from cart"></button><span>${count}</span><button data-csa-c-content-id="AsinFaceout-Increase-${id}" aria-label="Add one more ${name} to cart"></button>`
      : `<button data-csa-c-content-id="AsinFaceout-AddToCart-${id}" aria-label="Add ${name} to cart"></button>`;
  const html = `<html><body><div data-csa-c-search-result-count="2">${cards
    .map(
      ({ ad, price = 54, pack = "450 ml", words = "", held = 0 }) =>
        `<div role="button"><img alt="${name}">${ad ? "<p>Sponsored</p>" : ""}<p>4.0</p><p>( 696 )</p><span aria-label="Current price: ₹${price}">₹${price}</span><span aria-label="Original price: ₹60">₹60</span><span aria-label="Discount: 10% OFF">10% OFF</span><p>${name}</p><p>Fresh Milk Pouch</p><p>With 25g Protein</p><span>${pack}</span>${words}<div class="slot">${control(held)}</div></div>`,
    )
    .join("")}</div></body></html>`;
  const { document } = parseHTML(html);
  for (const tag of ["div", "p", "span", "img", "button"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  const slots = [...document.querySelectorAll(".slot")];
  const pressed: number[] = [];
  for (const [i, slot] of slots.entries())
    slot.addEventListener("click", () => {
      pressed.push(i);
      for (const [n, other] of slots.entries())
        other.innerHTML = control(shown(n, i));
    });
  const { status, reason, added, observed } = await runCart(
    document,
    nowListing("milk"),
    { ...target, productId: id, label: name, pack: "450 ml", priceInr: "54" },
  );
  const [offer] = parseAmazonNow(
    parseHTML(html).document,
    new URL(nowListing("milk")),
  );
  return { pressed, status, reason, added, observed, offer };
}

test("Amazon Now's advert is added as its search shows it, and left aside for the normal card", async () => {
  const added = { status: "added", added: 1 };
  const alone = await nowTwice([{ ad: true }]);
  assert.partialDeepStrictEqual(alone, { ...added, pressed: [0] });
  assert.partialDeepStrictEqual(alone.offer, {
    pack: "450 ml",
    priceInr: "54",
  });
  // The counter may come on both cards or on either one, and counts once.
  for (const shown of [
    () => 1,
    (n: number, pressed: number) => (n === pressed ? 1 : 0),
    (n: number, pressed: number) => (n === pressed ? 0 : 1),
  ]) {
    assert.partialDeepStrictEqual(
      await nowTwice([{ ad: true }, {}], shown),
      { ...added, pressed: [1] },
      `${shown}`,
    );
    assert.partialDeepStrictEqual(
      await nowTwice([{}, { ad: true }], shown),
      { ...added, pressed: [0] },
      `${shown}`,
    );
  }
  assert.partialDeepStrictEqual(
    await nowTwice([{ ad: true }, {}], (n) => n + 1),
    { pressed: [1], status: "failed", reason: "not_confirmed", added: 0 },
  );
});

test("Amazon Now's advert is not pressed when it says no, or when it and the normal card differ", async () => {
  const nothing = {
    pressed: [],
    status: "failed",
    reason: "price_unreadable",
  };
  for (const words of [
    "<p>Sold out</p>",
    "<p>Currently unavailable</p>",
    "<p>Notify me</p>",
    "<p>Sponsored by Zorblax</p>",
  ]) {
    assert.partialDeepStrictEqual(
      await nowTwice([{ ad: true, words }]),
      nothing,
      words,
    );
    assert.partialDeepStrictEqual(
      await nowTwice([{ ad: true, words }, {}]),
      nothing,
      words,
    );
  }
  for (const cards of [
    [{ ad: true, price: 50 }, {}],
    [{ ad: true }, { price: 50 }],
    [{ ad: true, pack: "1 l" }, {}],
    // Two normal cards are as unclear as ever.
    [{}, {}],
  ] as NowCard[][])
    assert.partialDeepStrictEqual(
      await nowTwice(cards),
      nothing,
      JSON.stringify(cards),
    );
});

test("a counter on Amazon Now's advert or on its normal card means that the basket holds the product", async () => {
  for (const cards of [
    [{ ad: true, held: 2 }],
    [{ ad: true, held: 2 }, {}],
    [{ ad: true }, { held: 2 }],
    [{ ad: true, held: 2 }, { held: 2 }],
  ] as NowCard[][])
    assert.partialDeepStrictEqual(
      await nowTwice(cards),
      {
        pressed: [],
        status: "failed",
        reason: "not_confirmed",
        added: 0,
        observed: 2,
      },
      JSON.stringify(cards),
    );
  const unclear = await nowTwice([{ ad: true, held: 1 }, { held: 2 }]);
  assert.deepEqual([unclear.pressed, unclear.observed], [[], undefined]);
});

test("two or more of a product in Zepto's basket are told at once with their number, also when one is chosen", async () => {
  const card = (count: string) =>
    asIs(
      `<html><body><a data-testid="product-card" href="${url(pvid)}"><div><img alt="Toned Milk"><div><button aria-label="Decrease quantity"></button><span>${count}</span><button aria-label="Increase quantity"></button></div><div><span>₹27</span></div><span>Toned Milk</span><span>500 ml</span></div></a></body></html>`,
      "https://www.zepto.com/search?query=milk",
      { ...target, label: "Toned Milk" },
    );
  for (const count of [1, 2, 12])
    assert.deepEqual(await card(`${count}`), inBasket(count));
  // A 0 is no product in the basket, and no Add either.
  const none = await card("0");
  assert.deepEqual([none.observed, none.presses], [undefined, 0]);
  // After our own press only a 1 is ours, as before.
  const jump = await zeptoAdd({
    counter: () =>
      '<button aria-label="Decrease quantity"></button><span>2</span><button aria-label="Increase quantity"></button>',
  });
  assert.partialDeepStrictEqual(jump, {
    pressed: ["ADD"],
    status: "failed",
    reason: "not_confirmed",
    added: 0,
    observed: undefined,
  });
  assert.partialDeepStrictEqual(await zeptoAdd(), oneAdded);
});

/**
 * Zepto's search as recorded on 25 December 2026, with made-up names: a product stands there twice, as an advert and as
 * a normal card, and so does its other size. What isn't drawn is `data-off`: the counter with a 0, and the name's words.
 * `counts` is what each card shows after so many pieces.
 */
async function zeptoTwice({
  cards = [
    { ad: true },
    { ad: true, other: true },
    {},
    { other: true },
  ] as ZeptoCard[],
  held = 0,
  counts = (count: number) => cards.map(({ other }) => (other ? 0 : count)),
  params = {},
}: {
  cards?: ZeptoCard[];
  held?: number;
  counts?: (count: number) => number[];
  params?: object;
} = {}) {
  const label = "Sample Dairy Cow Fresh Milk | Pouch";
  const { document } = parseHTML(
    `<html><body>${cards
      .map(
        ({ ad, other, bare, name = label, words = "", ...own }) =>
          `<a data-testid="product-card" href="/pn/sample-milk/pvid/${other ? pvid2 : pvid}"><div><div data-slot-id="ProductImageWrapper"><div><img alt="${name}"><button>ADD</button><div data-off=""><div><button aria-label="Decrease quantity"><svg></svg></button><span>0</span><button aria-label="Increase quantity"><svg></svg></button></div></div>${ad ? '<div data-slot-id="SponsorTag"><img alt="Ad icon.png"></div>' : ""}</div></div>${
            bare
              ? ""
              : `<div data-slot-id="EdlpPrice"><span>₹ ${own.price ?? (other ? 65 : 33)}</span>${own.struck ?? ""}</div>`
          }<div data-slot-id="ProductName"><span data-off="">${name}</span></div><div data-slot-id="PackSize"><span>${own.pack ?? (other ? "1 ltr" : "500 ml")}</span></div><div data-slot-id="RatingInformation"><span>4.6<svg></svg></span><span>( 314.5k )</span></div>${words}</div></a>`,
      )
      .join("")}</body></html>`,
  );
  for (const el of document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = function (this: Element) {
      return this.closest("[data-off]")
        ? { width: 0, height: 0 }
        : { width: 40, height: 20 };
    };
  const drawn = [...document.querySelectorAll("a")];
  let store = held;
  const draw = () => {
    for (const [i, card] of drawn.entries()) {
      const count = counts(store)[i] ?? 0;
      const box = card.querySelector("button")?.nextElementSibling;
      card.querySelector("button")?.toggleAttribute("data-off", count > 0);
      box?.toggleAttribute("data-off", count === 0);
      const number = box?.querySelector("span");
      if (number) number.textContent = `${count}`;
    }
  };
  draw();
  const pressed: string[] = [];
  let ms = 0;
  let pressedAt = 0;
  document.addEventListener("click", (event) => {
    const el = event.target as HTMLElement;
    const card = el.closest("a");
    const button = el.closest("button");
    pressed.push(
      `${card ? drawn.indexOf(card) : -1} ${button?.getAttribute("aria-label") ?? button?.textContent}`,
    );
    pressedAt ||= ms;
    store += 1;
    draw();
  });
  const { status, reason, added, observed } = await runCart(
    document,
    "https://www.zepto.com/search?query=milk",
    { ...target, label, priceInr: "33", ...params },
    [],
    undefined,
    (now) => {
      ms = now;
    },
  );
  return { pressed, status, reason, added, observed, pressedAt, ms };
}
type ZeptoCard = {
  ad?: boolean;
  other?: boolean;
  /** Still without its price. */
  bare?: boolean;
  name?: string;
  pack?: string;
  price?: number;
  struck?: string;
  words?: string;
};

test("a product that stands twice in Zepto's search, as an advert and as a normal card, is added once, on the normal card", async () => {
  for (const [shown, counts] of Object.entries({
    "on both cards": undefined,
    "on the pressed card": (n: number) => [0, 0, n, 0],
    "on its twin": (n: number) => [n, 0, 0, 0],
  })) {
    const result = await zeptoTwice(counts ? { counts } : {});
    assert.partialDeepStrictEqual(
      result,
      { pressed: ["2 ADD"], status: "added", added: 1 },
      `${shown}: ${JSON.stringify(result)}`,
    );
    assert.ok(result.pressedAt <= 2_250, `${result.pressedAt}`);
    assert.ok(result.ms - result.pressedAt <= 6_500, `${result.ms}`);
  }
  // Its other size, by its own number.
  assert.partialDeepStrictEqual(
    await zeptoTwice({
      params: { productId: pvid2, pack: "1 l", priceInr: "65" },
      counts: (n) => [0, n, 0, n],
    }),
    { pressed: ["3 ADD"], status: "added", added: 1 },
  );
});

test("Zepto's recorded card is added alone, as a second advert, with a struck price and beside a card that is not drawn yet", async () => {
  for (const [name, cards, press] of [
    ["alone", [{}], "0 ADD"],
    ["an advert alone", [{ ad: true }], "0 ADD"],
    ["only adverts", [{ ad: true }, { ad: true }], "0 ADD"],
    [
      "a struck price and its saving",
      [
        { ad: true, struck: "<s>₹ 36</s><span>₹3 OFF</span>" },
        { struck: "<s>₹ 36</s><span>₹3 OFF</span>" },
      ],
      "1 ADD",
    ],
    ["without its price yet", [{ bare: true }, {}], "1 ADD"],
  ] as [string, ZeptoCard[], string][])
    assert.partialDeepStrictEqual(
      await zeptoTwice({ cards }),
      { pressed: [press], status: "added", added: 1 },
      name,
    );
});

test("Zepto's recorded card with a struck price is added, by the sign that its search knows for the higher one", async () => {
  // Price and old price in one box, the saving outside it in two parts, as recorded on 25 December 2026.
  const rest = (saving: string) =>
    `<div><div><span>${saving}</span><span>OFF</span></div></div><div data-slot-id="Attributes"><div>A2 milk</div></div><div data-slot-id="EtaInformation">9 mins</div>`;
  const twice = (struck: string, saving = "₹3") =>
    zeptoTwice({
      cards: [
        { ad: true, struck, words: rest(saving) },
        { struck, words: rest(saving) },
      ],
    });
  for (const struck of [
    "<s>₹ 36</s>",
    '<span class="text-sm line-through">₹ 36</span>',
    '<span style="text-decoration:line-through">₹ 36</span>',
    '<span class="card-mrp">₹ 36</span>',
  ])
    assert.partialDeepStrictEqual(
      await twice(struck),
      { pressed: ["1 ADD"], status: "added", added: 1 },
      struck,
    );
  // Two prices without a sign, or an amount that is not the saving: which one is paid isn't known.
  for (const [struck, saving] of [
    ["<span>₹ 36</span>", "₹3"],
    ['<span class="line-through">₹ 36</span>', "₹4"],
  ] as const)
    assert.partialDeepStrictEqual(
      await twice(struck, saving),
      { pressed: [], status: "failed", reason: "price_unreadable" },
      `${struck} ${saving}`,
    );
});

test("further pieces of a product that stands twice at Zepto are pressed on the first one's card, or where the counter stands", async () => {
  const plus = "Increase quantity";
  for (const [counts, pressed] of [
    [undefined, ["2 ADD", `2 ${plus}`, `2 ${plus}`]],
    [(n: number) => [0, 0, n, 0], ["2 ADD", `2 ${plus}`, `2 ${plus}`]],
    [(n: number) => [n, 0, 0, 0], ["2 ADD", `0 ${plus}`, `0 ${plus}`]],
  ] as const)
    assert.partialDeepStrictEqual(
      await zeptoTwice({
        ...(counts ? { counts } : {}),
        params: { quantity: 3 },
      }),
      { pressed: [...pressed], status: "added", added: 3 },
      `${pressed}`,
    );
});

test("a counter on any of a product's cards at Zepto means that the basket holds it", async () => {
  for (const counts of [
    undefined,
    (n: number) => [n, 0, 0, 0],
    (n: number) => [0, 0, n, 0],
  ])
    for (const held of [1, 2])
      assert.partialDeepStrictEqual(
        await zeptoTwice({ held, ...(counts ? { counts } : {}) }),
        {
          pressed: [],
          status: "failed",
          reason: "not_confirmed",
          added: 0,
          observed: held,
          ms: 0,
        },
      );
});

test("cards of one Zepto product that don't tell the same are not pressed", async () => {
  for (const twin of [
    { price: 34 },
    { pack: "1 ltr" },
    { name: "Another Dairy Milk" },
    { words: "<span>Sold out</span>" },
  ] as ZeptoCard[])
    for (const cards of [
      [{ ad: true, ...twin }, {}],
      [{ ad: true }, twin],
    ])
      assert.partialDeepStrictEqual(
        await zeptoTwice({ cards }),
        { pressed: [], status: "failed", reason: "price_unreadable" },
        JSON.stringify(cards),
      );
  // Two numbers for one product, before the press and after it.
  assert.deepEqual(
    (await zeptoTwice({ held: 1, counts: () => [1, 0, 2, 0] })).pressed,
    [],
  );
  assert.partialDeepStrictEqual(
    await zeptoTwice({ counts: (n) => (n ? [3, 0, 1, 0] : [0, 0, 0, 0]) }),
    {
      pressed: ["2 ADD"],
      status: "failed",
      reason: "not_confirmed",
      added: 0,
    },
  );
});
