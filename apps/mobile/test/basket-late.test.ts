import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { searchIdentity } from "@thriftto/capture";
import { nowListing } from "../bridge.ts";
import { cartScript } from "../capture.bundle.ts";
import { settleAdd, untouched } from "../cart.ts";
import { layout } from "./layout.ts";

const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad01";
const milk = { label: "Milk", pack: "500 ml", priceInr: "27", quantity: 1 };
const minus =
  '<button aria-label="Decrease quantity" box="20 200 30 40"></button>';
const plus =
  '<button aria-label="Increase quantity" box="80 200 30 40"></button>';
const stepper = (count: number) =>
  `${minus}<span box="50 200 30 40">${count}</span>${plus}`;
const add = '<button box="20 200 80 40">Add</button>';

const saved = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/blinkit-product.html",
    import.meta.url,
  ),
  "utf8",
);
const results = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/live-instamart-search.html",
    import.meta.url,
  ),
  "utf8",
);
const nandini = searchIdentity(
  "instamart",
  "Nandini GoodLife Toned Milk",
  "1 l",
);
assert.ok(nandini);
const link = /<link rel="canonical" href="([^"]+)"[^>]*>/.exec(saved);
assert.ok(link?.[1]);
/** Hand-written pages with one product each. `slot` is where Add or the counter stands. */
const pages = {
  zepto: {
    href: "https://www.zepto.com/search?query=milk",
    params: { ...milk, productId: pvid },
    html: `<a data-testid="product-card" href="/pn/milk/pvid/${pvid}"><div><span>Milk</span><span>500 ml</span><span>₹27</span><div id="slot"></div></div></a>`,
    add,
    stepper,
  },
  bigbasket: {
    href: "https://www.bigbasket.com/ps/?q=milk",
    params: { ...milk, productId: "123" },
    html: '<ul><li><a href="/pd/123/milk/">Milk</a><div>10 mins</div><span>500 ml</span><span>₹27</span><div id="slot"></div></li></ul>',
    add,
    stepper,
  },
  jiomart: {
    href: "https://www.jiomart.com/products?q=milk",
    params: { ...milk, productId: "123" },
    html: '<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123"><div class="productCard__cardWrapper quickDelivery"><h3>Milk</h3><span>500 ml</span><span class="PriceContainer__currentPrice">₹27</span><div id="slot"></div></div></div></div>',
    add,
    stepper,
  },
  "amazon-now": {
    href: nowListing("milk"),
    params: { ...milk, productId: "SAMPLE1234" },
    html: '<div data-csa-c-search-result-count="1"><div role="button"><img alt="Milk"><p>500 ml</p><p>₹<span>27</span></p><div id="slot"></div></div></div>',
    add: '<button box="20 200 80 40" data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE1234">Add</button>',
    stepper,
  },
  "flipkart-minutes": {
    href: "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL",
    params: { ...milk, productId: "SAMPLE1234567890" },
    html: '<a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890"><span>Milk</span><span>500 ml</span><span>₹27</span><div id="slot"></div></a>',
    add: '<div box="20 200 80 40">ADD</div>',
    stepper: (count: number) =>
      `<svg></svg><div><div><div>${count}</div></div></div><svg></svg>`,
  },
  instamart: {
    href: nandini.productUrl,
    params: {
      productId: nandini.productId,
      pack: "1 l",
      priceInr: "80",
      quantity: 1,
      searchOnly: true,
    },
    // Only the first card, which is ours. Its picture and words have no box, so its button must lie above them.
    html: (/<body>\s*(.*)/.exec(results)?.[1] ?? "").replace(
      /<button.*?<\/button>/,
      '<div id="slot" style="z-index:1"></div>',
    ),
    add: '<button type="button" aria-label="Add item to cart" data-testid="buttonpair-add" box="20 200 80 40"></button>',
    stepper,
  },
  blinkit: {
    href: link[1],
    params: { productId: "561270", pack: "1 l", priceInr: "61", quantity: 1 },
    html: `${link[0]}${saved.match(/<script[\s\S]*?<\/script>/g)?.join("")}<div data-pf="" box="0 60 400 300"><div data-pf=""><div>1 ltr</div><div><span>₹61</span></div><div><div data-pf="">(Inclusive of all taxes)</div></div></div><div id="slot"></div></div>`,
    add: '<div role="button" data-pf="" box="20 200 80 40"><div>Add to cart</div></div>',
    stepper,
  },
};
type Page = (typeof pages)[keyof typeof pages];

type Play = {
  /** The products stand there only after so many ms. */
  comes?: number;
  /** Changes the page at every step of the clock. */
  tick?: (document: Document, now: number, presses: number) => void;
  params?: object;
  /** How long the page was open when the script came. */
  opened?: number;
  /** How long the page stands still at a step of the clock, on top of the step. */
  still?: (step: number, presses: number) => number;
};
/** The store's own basket holds `held` of the product; the page hears of it `heard` ms after our script began. */
async function basket(
  page: Page,
  held: number,
  heard: number,
  { comes = 0, tick, params, still, opened = 0 }: Play = {},
) {
  const screen = layout(comes ? "" : page.html);
  const document = screen.document as unknown as Document;
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  let now = 0;
  let store = held;
  let presses = 0;
  let pressed = 0;
  let step = 0;
  let shown = "";
  const draw = () => {
    if (comes && now >= comes && !document.getElementById("slot"))
      document.body.innerHTML = page.html;
    tick?.(document, now, presses);
    const slot = document.getElementById("slot");
    const count = now >= heard ? store : store - held;
    const next = count ? page.stepper(count) : page.add;
    if (!slot || next === shown) return;
    shown = next;
    slot.innerHTML = next;
  };
  draw();
  document.addEventListener("click", (event) => {
    const el = event.target as HTMLElement;
    if (!el.closest("#slot")) return;
    presses++;
    pressed ||= now;
    store += el.closest('[aria-label^="Dec"],[data-less]') ? -1 : 1;
    draw();
  });
  const answer = await new Promise<Record<string, unknown>>((resolve) => {
    runInNewContext(cartScript, {
      ...screen,
      URL,
      URLSearchParams,
      Date: { now: () => now },
      performance: { now: () => opened + now, getEntriesByType: () => [] },
      setTimeout: (fn: () => void, ms: number) => {
        now += ms + (still?.(step++, presses) ?? 0);
        draw();
        queueMicrotask(fn);
      },
      location: { href: page.href, pathname: new URL(page.href).pathname },
      addEventListener: (_: string, fn: () => void) => queueMicrotask(fn),
      window: {
        __thrifttoCart: { ...page.params, ...params },
        __thrifttoUntapped: "untapped:",
        ReactNativeWebView: {
          postMessage: (raw: string) => {
            const message = JSON.parse(raw.replace(/^untapped:/, ""));
            if (message.status !== "progress") resolve(message);
          },
        },
      },
    });
  });
  return { presses, pressed, store, answer, now };
}

for (const [name, page] of Object.entries(pages)) {
  test(`${name}: an empty store basket gets one`, async () => {
    const { presses, store, answer } = await basket(page, 0, 1000);
    assert.equal(answer.status, "added", JSON.stringify(answer));
    assert.deepEqual([presses, store], [1, 1]);
  });
  test(`${name}: what the store's basket already holds is left alone, also when the page hears of it a second later`, async () => {
    for (const heard of [0, 500, 1000]) {
      const { presses, store, answer } = await basket(page, 2, heard);
      assert.deepEqual(
        [presses, store],
        [0, 2],
        `heard after ${heard} ms: ${JSON.stringify(answer)}`,
      );
    }
  });
}

const names = Object.keys(pages) as (keyof typeof pages)[];

test("a page that hears of its basket only after the press is never answered with one added, and never pressed twice", async () => {
  for (const name of names)
    for (const heard of [2250, 3000, 4000, 6000, 7500]) {
      const { presses, answer } = await basket(pages[name], 2, heard);
      const at = `${name}, heard after ${heard} ms: ${JSON.stringify(answer)}`;
      assert.equal(presses, 1, at);
      assert.deepEqual(
        [answer.status, answer.reason, answer.added],
        ["failed", "not_confirmed", 0],
        at,
      );
    }
});

/** Signs of a page that still waits for its basket. */
const signs = {
  "a busy page": (document: Document, on: boolean) =>
    document.body.setAttribute("aria-busy", `${on}`),
  "a spinner in the button": (document: Document, on: boolean) => {
    const add = document.querySelector("#slot > *");
    if (!on) add?.querySelector("i")?.remove();
    else if (add && !add.querySelector("i"))
      add.append(
        Object.assign(document.createElement("i"), {
          className: "Spinner_x1",
          ariaHidden: "true",
        }),
      );
  },
  "a placeholder in the basket's link": (document: Document, on: boolean) => {
    if (!document.getElementById("bar"))
      document.body.insertAdjacentHTML(
        "beforeend",
        '<a id="bar" href="/cart" box="0 700 400 60"></a>',
      );
    const bar = document.getElementById("bar") as HTMLElement;
    bar.innerHTML = on ? '<i class="skeleton" aria-hidden="true"></i>' : "";
  },
  ...Object.fromEntries(
    ["0", "₹000", "0 items"].map((text) => [
      `a placeholder over ${text}`,
      (document: Document, on: boolean) => {
        if (!document.getElementById("bar"))
          document.body.insertAdjacentHTML(
            "beforeend",
            '<a id="bar" href="/cart" box="0 700 400 60"></a>',
          );
        const bar = document.getElementById("bar") as HTMLElement;
        bar.innerHTML = on ? `<i class="skeleton">${text}</i>` : "Cart";
      },
    ]),
  ),
  "a busy box around the basket's link": (document: Document, on: boolean) => {
    if (!document.getElementById("box"))
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div id="box" box="0 700 400 60"><a href="/cart">Cart</a></div>',
      );
    document.getElementById("box")?.setAttribute("aria-busy", `${on}`);
  },
};

test("while the page says that it still loads its basket nothing is pressed, and what comes then decides", async () => {
  for (const name of names)
    for (const [sign, show] of Object.entries(signs)) {
      const heard = 5000;
      const tick = (document: Document, now: number) =>
        show(document, now < heard);
      const full = await basket(pages[name], 2, heard, { tick });
      const at = `${name}, ${sign}`;
      assert.deepEqual([full.presses, full.store], [0, 2], at);
      const empty = await basket(pages[name], 0, heard, { tick });
      assert.equal(empty.answer.status, "added", at);
      assert.deepEqual([empty.presses, empty.store], [1, 1], at);
      // It never knows: told as too slow, and the line stays free.
      const never = await basket(pages[name], 2, Infinity, {
        tick: (document) => show(document, true),
      });
      assert.deepEqual([never.presses, never.store], [0, 2], at);
      // There an Add with something in it is no Add at all.
      const none =
        sign === "a spinner in the button" &&
        ["zepto", "flipkart-minutes"].includes(name);
      assert.equal(
        never.answer.reason,
        none ? "price_unreadable" : "too_slow",
        at,
      );
      assert.ok(never.now < (name === "instamart" ? 91_000 : 31_000), at);
    }
});

test("a price that changes on the card starts its two seconds again", async () => {
  for (const name of ["zepto", "bigbasket", "jiomart"] as const) {
    const { answer, pressed } = await basket(pages[name], 0, 0, {
      tick: (document, now) => {
        const price = [...document.querySelectorAll("span")].find((el) =>
          /^₹2[67]$/.test(el.textContent ?? ""),
        );
        if (price) price.textContent = now < 1750 ? "₹26" : "₹27";
      },
    });
    assert.equal(answer.status, "added", name);
    assert.ok(pressed >= 3750, `${name}: ${pressed}`);
  }
});

test("a page that stood still is not pressed before it ran for two seconds", async () => {
  for (const name of names) {
    // It stands still at the start, or just before the press, and hears of its basket right after.
    for (const [at, ms, heard] of [
      [0, 1200, 2750],
      [0, 2000, 2250],
      [0, 2500, 3500],
      [7, 4000, 6500],
    ] as const) {
      const { presses, store } = await basket(pages[name], 2, heard, {
        still: (step) => (step === at ? ms : 0),
      });
      assert.deepEqual([presses, store], [0, 2], `${name}: ${at}, ${ms}`);
    }
    // A slow phone, or a page whose clock only runs once a second, still gets its add.
    const slow = await basket(pages[name], 0, 0, { still: () => 750 });
    assert.equal(slow.answer.status, "added", name);
    assert.equal(slow.presses, 1, name);
  }
});

/** The basket's link: with a count the page is watched for less. */
const basketLink = (document: Document, inside: string) => {
  if (!document.getElementById("bar"))
    document.body.insertAdjacentHTML(
      "beforeend",
      '<a id="bar" href="/cart" box="0 700 400 60"></a>',
    );
  const bar = document.getElementById("bar") as HTMLElement;
  if (bar.innerHTML !== inside) bar.innerHTML = inside;
};
/** Stores whose page here takes a second unit. */
const several = ["blinkit", "instamart"];

test("a page that stood still after the press is watched on, and gets no second press before it ran", async () => {
  // Right after the press, and when the shorter watch was nearly over.
  for (const name of names)
    for (const inside of ["Cart", "Cart<b>3</b>"])
      for (const age of [0, 2000])
        for (const quantity of several.includes(name) ? [1, 2] : [1]) {
          const play = (): Play => {
            let looks = 0;
            return {
              params: { quantity },
              tick: (document) => basketLink(document, inside),
              still: (_, presses) =>
                presses && looks++ === age / 250 ? 8000 : 0,
            };
          };
          const at = `${name}, ${inside}, ${age}, ${quantity}`;
          // The press comes at 2 s; the page hears of its basket 0.75 s after it goes on.
          const full = await basket(pages[name], 2, 2000 + age + 9000, play());
          assert.deepEqual([full.presses, full.store], [1, 3], at);
          assert.equal(full.answer.reason, "not_confirmed", at);
          assert.equal(full.answer.added, 0, at);
          const empty = await basket(pages[name], 0, 0, play());
          assert.equal(empty.answer.status, "added", at);
          assert.equal(empty.store, quantity, at);
        }
});

test("a loading sign that comes with the press is waited for, and what comes then decides", async () => {
  for (const name of names)
    for (const inside of ["Cart", "Cart<b>3</b>"])
      for (const quantity of several.includes(name) ? [1, 2] : [1]) {
        const play = (wait: number): Play => ({
          params: { quantity },
          tick: (document, now, presses) =>
            basketLink(
              document,
              presses && now < 2000 + wait
                ? `${inside}<i class="spinner"></i>`
                : inside,
            ),
        });
        for (const wait of [3000, 7000, Infinity]) {
          const at = `${name}, ${inside}, ${quantity}, ${wait}`;
          // The counter is drawn a moment after the sign has gone.
          const full = await basket(
            pages[name],
            2,
            2000 + wait + 500,
            play(wait),
          );
          assert.deepEqual([full.presses, full.store], [1, 3], at);
          assert.equal(full.answer.reason, "not_confirmed", at);
          assert.equal(full.answer.added, 0, at);
          assert.ok(full.now < 12_000, `${at}: ${full.now}`);
        }
        for (const wait of [1000, 7000]) {
          const at = `${name}, ${inside}, ${quantity}, ${wait}`;
          const empty = await basket(pages[name], 0, 0, play(wait));
          assert.equal(empty.answer.status, "added", at);
          assert.equal(empty.store, quantity, at);
        }
      }
});

test("a card drawn anew, gone for a look, covered or with a counter starts its two seconds again", async () => {
  const changes = {
    "drawn anew": (document: Document, now: number, done: boolean) => {
      const old = document.getElementById("slot")?.firstElementChild;
      if (now >= 1750 && !done) old?.replaceWith(old.cloneNode(true));
    },
    gone: (document: Document, now: number) =>
      document
        .getElementById("slot")
        ?.toggleAttribute("hidden", now >= 1750 && now < 2000),
    "a busy page": (document: Document, now: number) =>
      document.body.setAttribute("aria-busy", `${now >= 1750 && now < 2000}`),
  };
  for (const name of names)
    for (const [change, play] of Object.entries(changes)) {
      let done = false;
      const tick = (document: Document, now: number) => {
        play(document, now, done);
        done ||= now >= 1750;
      };
      const at = `${name}, ${change}`;
      const empty = await basket(pages[name], 0, 0, { tick });
      assert.equal(empty.answer.status, "added", at);
      assert.ok(empty.pressed >= 3750, `${at}: ${empty.pressed}`);
      done = false;
      const full = await basket(pages[name], 2, 2250, { tick });
      assert.deepEqual([full.presses, full.store], [0, 2], at);
    }
});

test("Blinkit: a basket heard of after the press is told, and nothing is taken out again", async () => {
  // The bar shows another thing first, so the page seems to know its basket.
  for (const quantity of [1, 2])
    for (const heard of [2500, 3000, 4000, 5000, 7000]) {
      let after = false;
      const { presses, store, answer } = await basket(pages.blinkit, 1, heard, {
        params: { quantity },
        tick: (document, now, pressed) => {
          after = now >= heard;
          if (!document.getElementById("bar"))
            document.body.insertAdjacentHTML(
              "beforeend",
              '<a id="bar" href="/cart" box="0 700 400 60"></a>',
            );
          const ours = pressed + (after ? 1 : 0);
          const bar = document.getElementById("bar") as HTMLElement;
          bar.textContent = `View cart · ${1 + ours} items · ₹${50 + ours * 61}`;
        },
      });
      const at = `${quantity}, heard after ${heard} ms: ${JSON.stringify(answer)}`;
      // Only presses of plus: each one is still in the basket.
      assert.equal(store, 1 + presses, at);
      if (after) assert.equal(answer.status, "failed", at);
    }
});

test("a picture that still loads, a spinner nobody sees, a bar with a value and a counter stop no add", async () => {
  for (const name of names)
    for (const inside of [
      '<i class="spinner" hidden></i>',
      '<i class="spinner" style="opacity:0"></i>',
      '<b style="opacity:0"><i class="spinner"></i></b>',
      '<div role="progressbar" aria-valuenow="40">Nearly free delivery</div>',
      '<span class="qty-spinner">2</span>',
    ]) {
      const { answer, now } = await basket(pages[name], 0, 0, {
        tick: (document) => {
          if (document.querySelector(".shimmer")) return;
          document
            .getElementById("slot")
            ?.insertAdjacentHTML(
              "beforebegin",
              '<div class="shimmer" box="0 0 40 40"></div>',
            );
          document.body.insertAdjacentHTML(
            "beforeend",
            `<a href="/cart" box="0 700 400 60">${inside}</a>
            <div aria-hidden="true" box="0 700 400 60"><a href="/cart"><i class="skeleton"></i></a></div>`,
          );
        },
      });
      assert.equal(answer.status, "added", `${name} ${inside}`);
      assert.ok(now < 9000, `${name} ${inside}: ${now}`);
    }
});

test("a counter that is away for one look late in the watch is still added, once", async () => {
  for (const name of ["zepto", "blinkit"] as const)
    for (const gone of [4500, 4750, 5250, 5500]) {
      let pressed = 0;
      const { answer, presses } = await basket(pages[name], 0, 0, {
        tick: (document, now, done) => {
          if (done) pressed ||= now;
          const age = pressed ? now - pressed : 0;
          document
            .getElementById("slot")
            ?.toggleAttribute("hidden", age >= gone && age < gone + 250);
        },
      });
      assert.equal(answer.status, "added", `${name}, ${gone}`);
      assert.equal(presses, 1);
    }
});

test("only a page that shows what its basket holds is watched for less after the press", async () => {
  for (const [bar, short] of [
    ['<a href="/cart"><b>2</b></a>', true],
    ['<a href="/cart">Cart<span>12</span></a>', true],
    ['<button data-testid="cart-button">2 items</button>', true],
    ['<button aria-label="View cart, 1 item">₹90</button>', true],
    ['<a href="/cart">View cart · 3 items · ₹1,187</a>', true],
    ['<a href="/cart"><b>3 items</b><b>₹187</b><b>View cart</b></a>', true],
    ["", false],
    ['<a href="/cart">Cart</a>', false],
    ['<a href="/cart">Add 2 items more for free delivery</a>', false],
    ['<a href="/cart">2 items more for free delivery</a>', false],
    ['<a href="/cart">Buy 3 items, get 10% off. View cart</a>', false],
    ['<a href="/cart">Cart: 3 items at ₹99</a>', false],
    // Before a page knows, a 0 can stand there, too.
    ['<a href="/cart">Cart<span>0</span></a>', false],
    ['<a href="/cart">Cart 0 items</a>', false],
    ['<a href="/cart">₹2</a>', false],
    ['<a href="/cart">₹<span>27</span></a>', false],
    ['<a href="/cart">Cart <b>10</b> mins</a>', false],
    ['<a href="/cart">Cart <i>Offers</i><b>3</b></a>', false],
    ['<a href="/cart">Cart<b hidden>2</b></a>', false],
    ['<a href="/cart" hidden><b>2</b></a>', false],
    ['<a href="/offers"><b>2</b></a>', false],
  ] as const)
    for (const name of names) {
      const { answer, now } = await basket(pages[name], 0, 0, {
        tick: (document) => {
          if (!document.getElementById("top"))
            document.body.insertAdjacentHTML(
              "beforeend",
              `<div id="top" box="0 700 400 60">${bar}</div>`,
            );
        },
      });
      assert.equal(answer.status, "added", `${name} ${bar}`);
      // At Flipkart and Amazon such a link may be the ordinary cart.
      const own = !["flipkart-minutes", "amazon-now"].includes(name);
      assert.equal(now < 5000, short && own, `${name} ${bar}: ${now}`);
      assert.ok(now < 9000, `${name} ${bar}: ${now}`);
    }
});

test("a number in Flipkart's or Amazon's ordinary cart says nothing about ours", async () => {
  for (const [name, link] of [
    ["flipkart-minutes", '<a href="/viewcart?marketplace=FLIPKART">'],
    ["flipkart-minutes", '<a href="/viewcart?marketplace=HYPERLOCAL">'],
    ["amazon-now", '<a href="/cart?ref=nav">'],
  ] as const) {
    const tick = (document: Document) => {
      if (!document.getElementById("top"))
        document.body.insertAdjacentHTML(
          "beforeend",
          `<div id="top" box="0 700 400 60">${link}<b>7</b></a></div>`,
        );
    };
    const { answer, now } = await basket(pages[name], 0, 0, { tick });
    assert.equal(answer.status, "added", link);
    assert.ok(now >= 8000, `${link}: ${now}`);
    const late = await basket(pages[name], 2, 5000, { tick });
    assert.equal(late.answer.reason, "not_confirmed", link);
  }
});

test("a card that comes just before the script's limit is still added, inside the app's own", async () => {
  for (const [name, comes, limit] of [
    ["zepto", 8000, 30_000],
    ["blinkit", 8000, 30_000],
    ["amazon-now", 8000, 30_000],
    ["flipkart-minutes", 8000, 30_000],
    ["bigbasket", 30_000, 120_000],
    ["jiomart", 30_000, 120_000],
    ["instamart", 87_500, 120_000],
  ] as const) {
    const { presses, answer, now } = await basket(pages[name], 0, 0, { comes });
    assert.equal(answer.status, "added", `${name}: ${JSON.stringify(answer)}`);
    assert.equal(presses, 1, name);
    assert.ok(now < limit, `${name}: ${now}`);
  }
  // The longest of all: ten at Instamart.
  const ten = await basket(pages.instamart, 0, 0, {
    comes: 87_500,
    params: { quantity: 10 },
  });
  assert.deepEqual([ten.answer.added, ten.store], [10, 10]);
  assert.ok(ten.now < 120_000, `${ten.now}`);
});

test("one on the card is not added when the basket's own bar gained three of it", async () => {
  for (const [gained, status] of [
    [1, "added"],
    [3, "failed"],
  ] as const) {
    const { answer } = await basket(pages.blinkit, 0, 0, {
      tick: (document, _, presses) => {
        if (!document.getElementById("bar"))
          document.body.insertAdjacentHTML(
            "beforeend",
            '<a id="bar" href="/cart" box="0 700 400 60"></a>',
          );
        const count = 1 + (presses ? gained : 0);
        const bar = document.getElementById("bar") as HTMLElement;
        bar.textContent = `View cart · ${count} items · ₹${count * 61}`;
      },
    });
    assert.equal(answer.status, status, `${gained}`);
  }
});

test("a store that was too slow to say what its basket holds leaves the line free", () => {
  const url = "https://www.zepto.com/search?query=milk";
  const result = settleAdd(
    {
      id: "line",
      kind: "cart",
      provider: "zepto",
      url,
      productId: pvid,
      pack: "500 ml",
      priceInr: "27",
      quantity: 1,
    },
    {
      type: "message",
      url,
      data: JSON.stringify({
        type: "thriftto-cart",
        status: "failed",
        reason: "too_slow",
        added: 0,
      }),
    },
  );
  assert.deepEqual(result, { status: "failed", reason: "too_slow", added: 0 });
  assert.ok(untouched(result));
});

test("Minutes: a card with pack, price and Add beside its link waits for the store's basket, too", async () => {
  const page = {
    ...pages["flipkart-minutes"],
    html: '<div><div>500 ml</div><a href="/sample/p/itm0123456789abc?pid=SAMPLE1234567890&marketplace=HYPERLOCAL"><div>Milk</div><div>5 mins</div></a><div><div>₹27 </div><div id="slot"></div></div></div>',
  };
  const empty = await basket(page, 0, 0);
  assert.deepEqual([empty.presses, empty.answer.status], [1, "added"]);
  for (const heard of [0, 500, 1000]) {
    const { presses, store } = await basket(page, 2, heard);
    assert.deepEqual([presses, store], [0, 2], `heard after ${heard} ms`);
  }
  const late = await basket(page, 2, 4000);
  assert.deepEqual(
    [late.presses, late.answer.status, late.answer.reason, late.answer.added],
    [1, "failed", "not_confirmed", 0],
  );
  const busy = await basket(page, 2, 60_000, {
    tick: (document) => document.body.setAttribute("aria-busy", "true"),
  });
  assert.deepEqual(
    [busy.presses, busy.answer.status, busy.answer.reason],
    [0, "failed", "too_slow"],
  );
});

/**
 * Blinkit's counter as seen in the store on 25 Dec 2026: a "button" of a div with a number and two buttons that hold
 * pictures and no name. That the right one adds is assumed. `data-less` is only for this test's store.
 */
const pictures = (
  count: number,
  { left = "20 200 30 40", right = "80 200 30 40", more = "" } = {},
) =>
  `<div role="button" data-pf="" box="20 200 120 40"><button box="${left}" data-less=""><svg></svg></button><div box="50 200 30 40">${count}</div><button box="${right}"><svg></svg></button>${more}</div>`;
const milkCard = searchIdentity("blinkit", "Sample Milk", "500 ml");
assert.ok(milkCard);
const blinkitPages = {
  "product page": { ...pages.blinkit, stepper: pictures },
  search: {
    href: milkCard.productUrl,
    params: {
      productId: milkCard.productId,
      pack: "500 ml",
      priceInr: "27",
      quantity: 1,
      searchOnly: true,
    },
    html: '<div role="button" data-pf="" box="0 60 400 300"><div>Sample Milk</div><div>500 ml</div><div>₹27</div><div id="slot"></div></div>',
    add: '<div role="button" data-pf="" box="20 200 80 40">ADD</div>',
    stepper: pictures,
  },
};

test("Blinkit: two and three pieces are pressed one by one on the picture right of the number", async () => {
  for (const [name, page] of Object.entries(blinkitPages))
    for (const quantity of [2, 3]) {
      const { presses, store, answer } = await basket(page, 0, 0, {
        params: { quantity },
      });
      const at = `${name}, ${quantity}: ${JSON.stringify(answer)}`;
      assert.deepEqual([answer.status, answer.added], ["added", quantity], at);
      assert.deepEqual([presses, store], [quantity, quantity], at);
    }
});

test("Blinkit: one piece is added exactly as with named buttons, wherever the pictures stand", async () => {
  const named = await basket(pages.blinkit, 0, 0);
  assert.equal(named.answer.status, "added");
  for (const stepper of [
    pictures,
    (count: number) =>
      pictures(count, { left: "80 200 30 40", right: "20 200 30 40" }),
  ])
    assert.deepEqual(await basket({ ...pages.blinkit, stepper }, 0, 0), named);
});

test("Blinkit: a further piece is not pressed on pictures that could be anything else", async () => {
  for (const [name, stepper] of Object.entries({
    "the other way round on the screen": (count: number) =>
      pictures(count, { left: "80 200 30 40", right: "20 200 30 40" }),
    "one above the other": (count: number) =>
      pictures(count, { left: "50 160 30 40", right: "50 240 30 40" }),
    "both behind the number": (count: number) =>
      `<div role="button" box="20 200 120 40"><div box="50 200 30 40">${count}</div><button box="20 200 30 40" data-less=""></button><button box="80 200 30 40"></button></div>`,
    "a third button": (count: number) =>
      pictures(count, { more: '<button box="110 200 30 40"></button>' }),
    "a link": (count: number) =>
      pictures(count, { more: '<a box="110 200 30 40"></a>' }),
    "another number": (count: number) =>
      pictures(count, { more: '<div box="110 200 30 40">5</div>' }),
    "a button with another name": (count: number) =>
      pictures(count).replace(
        '<button box="80 200 30 40">',
        '<button box="80 200 30 40" aria-label="Share">',
      ),
    "a picture with another name": (count: number) =>
      pictures(count).replace(
        "<svg></svg></button></div>",
        "<svg><title>Save</title></svg></button></div>",
      ),
    "a second counter": (count: number) => pictures(count) + pictures(count),
  })) {
    const { presses, store, answer } = await basket(
      { ...pages.blinkit, stepper },
      0,
      0,
      { params: { quantity: 2 } },
    );
    const at = `${name}: ${JSON.stringify(answer)}`;
    assert.deepEqual([presses, store], [1, 1], at);
    assert.deepEqual(
      [answer.status, answer.reason, answer.added],
      ["failed", "not_confirmed", 0],
      at,
    );
  }
});

test("Blinkit: a number that falls, stays or jumps after the picture was pressed ends the add", async () => {
  // The right one takes away: the number falls and "Add" comes back.
  const less = (count: number) =>
    pictures(count)
      .replace(' data-less=""', "")
      .replace(
        '<button box="80 200 30 40">',
        '<button box="80 200 30 40" data-less="">',
      );
  for (const [name, stepper] of Object.entries({
    falls: less,
    stays: () => pictures(1),
    jumps: (count: number) => pictures(count > 1 ? count + 1 : count),
  })) {
    const { presses, answer } = await basket(
      { ...pages.blinkit, stepper },
      0,
      0,
      { params: { quantity: 3 } },
    );
    const at = `${name}: ${JSON.stringify(answer)}`;
    assert.equal(presses, 2, at);
    assert.deepEqual(
      [answer.status, answer.reason, answer.added],
      ["failed", "not_confirmed", 1],
      at,
    );
  }
});

test("Blinkit: the same counter outside our product is never pressed, and one that stands there first is left alone", async () => {
  const beside = `<div box="0 500 400 60"><a href="/cart">Cart</a>${pictures(4).replaceAll(" 200 ", " 510 ")}</div>`;
  const page = blinkitPages["product page"];
  const around = await basket({ ...page, html: page.html + beside }, 0, 0, {
    params: { quantity: 2 },
  });
  assert.deepEqual(
    [around.answer.status, around.presses, around.store],
    ["added", 2, 2],
    JSON.stringify(around.answer),
  );
  const held = await basket(page, 1, 0, { params: { quantity: 2 } });
  assert.deepEqual([held.presses, held.store], [0, 1]);
  assert.equal(held.answer.observed, 1);
});

/** JioMart's card in its search, before and after a press, as recorded on 25 December 2026 with a made-up name. */
const jioCounter = (count: number) =>
  `<button class="productCard__quantityBtn" aria-label="decrease" data-less="" box="20 200 30 40"></button><span class="productCard__quantityValue" box="50 200 30 40">${count}</span><button class="productCard__quantityBtn " aria-label="increase" box="80 200 30 40"></button>`;
const jioCard = {
  href: "https://www.jiomart.com/products?q=milk",
  params: {
    productId: "7000001",
    label: "Sample A2 Buffalo Milk 1 L",
    pack: "1 l",
    priceInr: "86",
    quantity: 2,
  },
  html: '<div class="product-listing__searchResultGrid"><div data-product-slug="sample-a2-buffalo-milk-1-l-abc123-7000001"><div class="productCard__cardWrapper quickDelivery"><div id="slot" style="z-index:1"></div><span class="productCard__sizeSpan">1 L</span><span class="PriceContainer__currentPrice">₹86</span><h3 class="productCard__productTitle">Sample A2 Buffalo Milk 1 L</h3><span class="productCard__slaTimeText">25 mins</span></div></div></div>',
  add: '<button class="add-button__addButton" aria-label="Add to cart" box="20 200 80 40"><span class="add-button__addLabel">ADD</span></button>',
  stepper: jioCounter,
};

test("JioMart: one, two and three pieces are pressed one by one on the card in its search", async () => {
  for (const quantity of [1, 2, 3]) {
    const { presses, store, answer } = await basket(jioCard, 0, 0, {
      params: { quantity },
    });
    assert.deepEqual(
      [answer.status, answer.added, presses, store],
      ["added", quantity, quantity, quantity],
      JSON.stringify(answer),
    );
  }
});

test("JioMart: a page whose load ended late still gets one press for each piece, and none once their proof has no time left", async () => {
  // The app's own limit is 30 s for one piece, 36 s for two and 84 s for ten. The page has 120 s from its opening.
  for (const [quantity, opened, comes] of [
    [1, 45_000, 20_000],
    [1, 95_000, 0],
    [2, 45_000, 20_000],
    [3, 70_000, 0],
    // Its load ended within the app's limit, so the 120 s begin there.
    [10, 75_000, 20_000],
  ] as const) {
    const at = `${quantity} pieces, load after ${opened} ms`;
    const { presses, store, answer, now } = await basket(jioCard, 0, 0, {
      params: { quantity },
      opened,
      comes,
    });
    assert.deepEqual(
      [answer.status, answer.added, presses, store],
      ["added", quantity, quantity, quantity],
      `${at}: ${JSON.stringify(answer)}`,
    );
    assert.ok(now < 120_000 - (quantity < 10 ? opened : 0), `${at}: ${now}`);
  }
  for (const [quantity, opened] of [
    [1, 99_000],
    [2, 90_000],
    [10, 84_000],
  ] as const) {
    const { presses, answer, now } = await basket(jioCard, 0, 0, {
      params: { quantity },
      opened,
    });
    const at = `${quantity} pieces, load after ${opened} ms: ${JSON.stringify(answer)}`;
    assert.deepEqual([presses, answer.reason], [0, "too_slow"], at);
    assert.ok(now < 2000, at);
  }
});

test("JioMart: a second piece that is refused leaves one told, and is not pressed again", async () => {
  for (const [name, stepper] of Object.entries({
    stays: () => jioCounter(1),
    jumps: (count: number) => jioCounter(count > 1 ? count + 1 : count),
    falls: (count: number) => (count > 1 ? jioCard.add : jioCounter(count)),
  })) {
    const { presses, answer } = await basket({ ...jioCard, stepper }, 0, 0, {
      params: { quantity: 3 },
    });
    assert.deepEqual(
      [presses, answer.status, answer.reason, answer.added],
      [2, "failed", "not_confirmed", 1],
      `${name}: ${JSON.stringify(answer)}`,
    );
  }
});

test("JioMart: two pieces of what its basket holds already, or without its quick mark, are not pressed", async () => {
  const held = await basket(jioCard, 1, 0);
  assert.deepEqual([held.presses, held.answer.observed], [0, 1]);
  const later = await basket(
    { ...jioCard, html: jioCard.html.replace(" quickDelivery", "") },
    0,
    0,
  );
  assert.deepEqual([later.presses, later.answer.reason], [0, "not_quick"]);
  // Another product's number is another product, whatever its name says.
  const other = await basket(
    { ...jioCard, html: jioCard.html.replace("-7000001", "-7000002") },
    0,
    0,
  );
  assert.deepEqual(
    [other.presses, other.answer.status, other.answer.added],
    [0, "failed", 0],
  );
});

test("JioMart: a page that asks for the place still stops the add of one and of two", async () => {
  for (const quantity of [1, 2])
    for (const words of [
      "Enter pincode for delivery",
      "Select your delivery location",
    ]) {
      const { presses, answer } = await basket(
        { ...jioCard, html: `<p>${words}</p>${jioCard.html}` },
        0,
        0,
        { params: { quantity } },
      );
      assert.deepEqual(
        [presses, answer.status, answer.page],
        [0, "attention", "location"],
        `${quantity} ${words}`,
      );
    }
});
