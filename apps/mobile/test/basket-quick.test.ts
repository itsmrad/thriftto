import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { readBigbasket, readJiomart } from "@thriftto/capture";
import { parseHTML } from "linkedom";
import { cartScript } from "../capture.bundle.ts";
import type { Provider } from "../capture.ts";
import { type CartItem, startCheckout, untouched } from "../cart.ts";
import { type ListingMap, listingRows } from "../listing.ts";

// Redacted from a hydrated www.bigbasket.com/ps/ card, as in packages/capture/test/bigbasket.test.ts.
const bigbasketCard = (
  id: string,
  name: string,
  { price = "83", pack = "1 L", eta = "10 mins" } = {},
) =>
  `<li><div><a href="/pd/${id}/amul-milk/"><div><div><img alt="${name} ${pack} " src="https://www.bbassets.com/media/uploads/p/s/${id}_8-amul-milk.jpg"></div><span>₹1 OFF</span></div></a></div><div><h3><a href="/pd/${id}/amul-milk/"><div><div>Amul</div><div>${eta}</div></div><div>${name}</div></a><div><p>${pack} </p><button></button></div></h3></div><div><span>₹${price}</span><s>₹86</s></div><div><span>Har Din Sasta!</span><div role="group"><button><p>Add</p></button></div></div></li>`;
const GOLD = "40175764";
const TAAZA = "40114416";
const gold = (options = {}) =>
  bigbasketCard(GOLD, "Amul Gold Homogenised Milk", options);
const taaza = bigbasketCard(TAAZA, "Amul Taaza Toned Milk", { price: "72" });

const jiomartPage = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/live-jiomart-search.html",
    import.meta.url,
  ),
  "utf8",
).match(/<body>([\s\S]+)<\/body>/)?.[1] as string;
const jiomartCards = jiomartPage.split(/(?=<div class="productContainer")/);

const stores = {
  bigbasket: {
    href: "https://www.bigbasket.com/ps/?q=milk",
    html: gold() + taaza,
    read: readBigbasket,
    later: (html: string) => html.replace("10 mins", "5 hrs"),
    unmarked: (html: string) => html.replace("<div>10 mins</div>", ""),
  },
  jiomart: {
    href: "https://www.jiomart.com/products?q=milk",
    html: jiomartPage,
    read: readJiomart,
    later: (html: string) =>
      html
        .replace("cardWrapper quickDelivery", "cardWrapper")
        .replace("Delivery Before 8:00 AM", "Delivery in 2 days"),
    unmarked: (html: string) =>
      html.replace("cardWrapper quickDelivery", "cardWrapper"),
  },
};
type Store = keyof typeof stores;
const names = Object.keys(stores) as Store[];

/** The first product as the search saves it. */
function saved(store: Store) {
  const { href, html, read } = stores[store];
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const row = read(document as unknown as Document, new URL(href))
    .candidates[0];
  assert.ok(row?.quickService);
  const { productId, label, pack, priceInr } = row;
  return { productId, label, pack, priceInr, quantity: 1 };
}

/** Runs the add on a page that shows `html` after `comes` ms, and counts every press on every button. */
async function add(
  store: Store,
  options: {
    html?: string;
    comes?: number;
    before?: string;
    params?: object;
    listing?: ListingMap;
    /** The page's address, and the one it gives itself after `at` ms. */
    href?: string;
    rewritten?: { at: number; href: string };
    /** When BigBasket's page has the answer to its own second question for the list. */
    refetched?: number;
    /** How long the page was open when the script came. */
    opened?: number;
    /** Called at every step of the clock. */
    tick?: (elapsed: number, document: Document) => void;
    /** Called once the script has found the card, before its last look and the press. */
    found?: (document: Document) => void;
  } = {},
) {
  const { html } = stores[store];
  const href = options.href ?? stores[store].href;
  const { document } = parseHTML(
    `<html><body><main>${options.before ?? ""}</main></body></html>`,
  );
  for (const tag of ["div", "button", "span"])
    Object.getPrototypeOf(document.createElement(tag)).getBoundingClientRect =
      () => ({ width: 40, height: 20 });
  for (const el of parseHTML(
    `<html><body>${html}</body></html>`,
  ).document.querySelectorAll("*"))
    Object.getPrototypeOf(el).getBoundingClientRect = () => ({
      width: 40,
      height: 20,
    });
  const pressed: string[] = [];
  let shown = false;
  let elapsed = 0;
  const step = () => {
    if (!shown && elapsed >= (options.comes ?? 0)) {
      shown = true;
      const main = document.querySelector("main") as unknown as HTMLElement;
      main.innerHTML = options.html ?? html;
      for (const button of main.querySelectorAll("button"))
        button.onclick = () => {
          const card = button.closest("li,[data-product-slug]");
          pressed.push(
            card?.getAttribute("data-product-slug") ??
              card?.querySelector("a")?.getAttribute("href") ??
              "",
          );
          button.outerHTML =
            "<div><button>-</button><button>1</button><button>+</button></div>";
        };
    }
    options.tick?.(elapsed, document as unknown as Document);
  };
  step();
  let coded = false;
  let reads = 0;
  const result = await new Promise<Record<string, unknown>>((resolve) => {
    runInNewContext(cartScript, {
      URL,
      URLSearchParams,
      Date: class extends Date {
        static override now() {
          // Once the card has stood still, three reads belong to the look that finds it, the fourth to the check right before the press.
          if (elapsed >= 2000 && ++reads === 4)
            options.found?.(document as unknown as Document);
          return elapsed;
        }
      },
      setTimeout: (fn: () => void, ms: number) => {
        elapsed += ms;
        step();
        queueMicrotask(fn);
      },
      document,
      location: {
        get href() {
          const { rewritten } = options;
          return rewritten && elapsed >= rewritten.at ? rewritten.href : href;
        },
        pathname: new URL(href).pathname,
      },
      performance: {
        now: () => (options.opened ?? 0) + elapsed,
        getEntriesByType: () =>
          elapsed >= (options.refetched ?? Infinity)
            ? [
                {
                  name: "https://www.bigbasket.com/listing-svc/v4/products?type=ps",
                },
              ]
            : [],
      },
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
      addEventListener: (_: string, fn: () => void) => queueMicrotask(fn),
      __thrifttoListing: options.listing,
      window: {
        __thrifttoCart: { ...saved(store), ...options.params },
        __thrifttoUntapped: "untapped:",
        ReactNativeWebView: {
          postMessage: (message: string) => {
            coded = message.startsWith("untapped:");
            resolve(JSON.parse(message.replace(/^untapped:/, "")));
          },
        },
      },
    });
  });
  // The code that frees a line never goes out after a press.
  assert.ok(!coded || !pressed.length);
  return { result, pressed, elapsed, coded };
}

const first = {
  bigbasket: `/pd/${GOLD}/amul-milk/`,
  jiomart:
    "nandini-shubham-pasteurised-standardised-milk-500-ml-pouch-mffn44-7529451",
};

for (const store of names)
  test(`${store}: the saved real card is added with one press, on that product alone`, async () => {
    const { result, pressed } = await add(store);
    assert.equal(result.status, "added", JSON.stringify(result));
    assert.deepEqual(pressed, [first[store]]);
  });

test("BigBasket's list answer names the product without its brand, and the id still finds it", async () => {
  const listing = listingRows("bigbasket", {
    tabs: [
      {
        product_info: {
          products: [
            {
              id: GOLD,
              desc: "Gold Homogenised Milk",
              brand: { name: "Amul" },
              w: "1 L",
              pricing: { discount: { prim_price: { sp: "83" }, mrp: "86" } },
              availability: { avail_status: "001" },
            },
          ],
        },
      },
    ],
  });
  assert.equal(listing.size, 1);
  for (const label of [
    "Gold Homogenised Milk",
    "Amul Gold Homogenised Milk 1 L",
  ]) {
    const { result, pressed } = await add("bigbasket", {
      listing,
      params: { label },
    });
    assert.equal(result.status, "added", label);
    assert.deepEqual(pressed, [first.bigbasket], label);
  }
  // Its pack and price still have to agree.
  for (const change of [{ pack: "500 ml" }, { priceInr: "72" }]) {
    const row = listing.get(GOLD);
    assert.ok(row);
    const { pressed } = await add("bigbasket", {
      listing: new Map([[GOLD, { ...row, ...change }]]),
    });
    assert.deepEqual(pressed, [], JSON.stringify(change));
  }
});

test("a neighbour of the same brand is never pressed: another flavour, pack or price", async () => {
  for (const [html, params] of [
    // Another flavour, at the same pack and price.
    [bigbasketCard(TAAZA, "Amul Taaza Toned Milk"), {}],
    // The very same words under another product's link.
    [bigbasketCard(TAAZA, "Amul Gold Homogenised Milk"), {}],
    [gold({ pack: "500 ml" }), {}],
    [gold({ price: "84" }), {}],
    // Two products in one card.
    [gold().replace(`/pd/${GOLD}/`, `/pd/${TAAZA}/`), {}],
    [gold() + gold(), {}],
  ] as const) {
    const { result, pressed } = await add("bigbasket", { html, params });
    assert.deepEqual(pressed, [], html);
    assert.notEqual(result.status, "added");
  }
  const [head, mine, ...rest] = jiomartCards as [string, string, ...string[]];
  for (const html of [
    head + rest.join(""),
    head + mine.replace("500 ml</span>", "1 L</span>") + rest.join(""),
    head + mine.replace("₹32", "₹33") + rest.join(""),
    head + mine + mine + rest.join(""),
  ]) {
    const { result, pressed } = await add("jiomart", { html });
    assert.deepEqual(pressed, [], html);
    assert.notEqual(result.status, "added");
  }
});

for (const store of names)
  test(`${store}: products that come after 10 or 25 s are waited for, and pressed at once and once`, async () => {
    // A page that doesn't show how much its basket holds is watched for longer after the press.
    for (const [basket, takes] of [
      ['<a href="/basket/">Basket <b>2</b></a>', 5_000],
      ["", 9_000],
    ] as const)
      for (const comes of [10_000, 25_000]) {
        const { result, pressed, elapsed } = await add(store, {
          comes,
          html: stores[store].html + basket,
        });
        assert.equal(result.status, "added", `${comes}`);
        assert.deepEqual(pressed, [first[store]], `${comes}`);
        assert.ok(elapsed < comes + takes, `${elapsed}`);
      }
  });

test("a page without our product ends 8 s after its other products, or after 30 s without any", async () => {
  for (const store of names) {
    const without =
      store === "bigbasket" ? taaza : jiomartCards.toSpliced(1, 1).join("");
    // A menu with offers is no list of products.
    const before = '<ul><li><a href="/offers">Under ₹99</a></li></ul>';
    const other = await add(store, { html: without, comes: 12_000, before });
    assert.equal(other.result.reason, "price_unreadable");
    assert.ok(
      other.elapsed >= 20_000 && other.elapsed < 21_000,
      `${store}: ${other.elapsed}`,
    );
    const never = await add(store, { comes: Number.POSITIVE_INFINITY, before });
    assert.equal(never.result.reason, "price_unreadable");
    assert.ok(never.elapsed >= 30_000 && never.elapsed < 31_000);
    assert.ok(never.coded);
    assert.deepEqual([other.pressed, never.pressed], [[], []]);
  }
});

test("BigBasket: a card in hours that the page's second list turns to minutes is added, and one that stays in hours is not", async () => {
  const change = (at: number) => (elapsed: number, document: Document) => {
    if (elapsed < at) return;
    for (const el of document.querySelectorAll("li div"))
      if (el.textContent === "2 hrs") el.textContent = "5 mins";
  };
  const html = gold({ eta: "2 hrs" }) + taaza.replace("10 mins", "2 hrs");
  for (const at of [6_500, 9_000, 11_000]) {
    const { result, pressed } = await add("bigbasket", {
      html,
      tick: change(at),
    });
    assert.equal(result.status, "added", `${at}: ${JSON.stringify(result)}`);
    assert.deepEqual(pressed, [first.bigbasket]);
  }
  const stays = await add("bigbasket", { html });
  assert.equal(stays.result.reason, "not_quick");
  assert.deepEqual(stays.pressed, []);
  assert.ok(
    stays.elapsed >= 12_000 && stays.elapsed < 13_000,
    `${stays.elapsed}`,
  );
});

const opened =
  "https://www.bigbasket.com/ps/?q=farm%20eggs&sorted_on=relevance&page=1";
test("BigBasket: Add is pressed once, on the card of the page's second list, though the first one is in minutes, too", async () => {
  for (const refetched of [0, 3_000, 6_500, 9_000]) {
    let drawn = 0;
    const { result, pressed, elapsed } = await add("bigbasket", {
      href: opened,
      refetched,
      // The new list is drawn half a second after its answer: other elements for the same product.
      tick: (now, document) => {
        const main = document.querySelector("main");
        if (!main || drawn || now < refetched + 500) return;
        drawn = now;
        const old = main.querySelector("li") as HTMLElement;
        const button = old.querySelector('[role="group"] button');
        const card = old.cloneNode(true) as HTMLElement;
        const fresh = card.querySelector(
          '[role="group"] button',
        ) as HTMLButtonElement;
        const press = (button as HTMLButtonElement).onclick;
        assert.ok(press);
        (button as HTMLButtonElement).onclick = () =>
          assert.fail("the old card was pressed");
        fresh.onclick = press.bind(fresh);
        old.replaceWith(card);
      },
    });
    assert.ok(drawn, `${refetched}: pressed before the second list`);
    assert.ok(elapsed >= drawn + 2_000, `${refetched}: ${elapsed}`);
    // The card counts its press on the old button's element, so only the number of presses is read here.
    assert.equal(pressed.length, 1, `${refetched}: ${JSON.stringify(result)}`);
  }
});

test("BigBasket: without a second list the first one counts after 12 s, and hours still end the add", async () => {
  const { result, pressed, elapsed } = await add("bigbasket", { href: opened });
  assert.equal(result.status, "added", JSON.stringify(result));
  assert.deepEqual(pressed, [first.bigbasket]);
  assert.ok(elapsed >= 14_000 && elapsed < 24_000, `${elapsed}`);
  const hours = await add("bigbasket", {
    href: opened,
    html: gold({ eta: "2 hrs" }),
  });
  assert.equal(hours.result.reason, "not_quick");
  assert.deepEqual(hours.pressed, []);
});

test("BigBasket: on a slow device the add waits for the minutes of a page that says no time yet", async () => {
  for (const [comes, minutes] of [
    [9_000, 17_500],
    [19_900, 35_000],
  ] as const) {
    const { result, pressed, elapsed } = await add("bigbasket", {
      href: opened,
      comes,
      refetched: minutes - 500,
      html: gold({ eta: "" }),
      tick: (now, document) => {
        if (now < minutes) return;
        for (const el of document.querySelectorAll("li div"))
          if (!el.childElementCount && !el.textContent)
            el.textContent = "5 mins";
      },
    });
    assert.equal(result.status, "added", `${comes}: ${JSON.stringify(result)}`);
    assert.deepEqual(pressed, [first.bigbasket]);
    assert.ok(elapsed >= minutes + 2_000, `${elapsed}`);
  }
  const never = await add("bigbasket", {
    href: opened,
    comes: 28_000,
    html: gold({ eta: "" }),
  });
  assert.equal(never.result.reason, "not_quick");
  assert.deepEqual(never.pressed, []);
  assert.ok(never.elapsed >= 53_000 && never.elapsed < 54_000);
});

test("BigBasket: an add goes on where the page writes the same search in another way", async () => {
  const same = await add("bigbasket", {
    href: opened,
    refetched: 3_000,
    rewritten: {
      at: 2_000,
      href: "https://www.bigbasket.com/ps/?page=1&q=farm+eggs&sorted_on=relevance",
    },
  });
  assert.equal(same.result.status, "added", JSON.stringify(same.result));
  assert.deepEqual(same.pressed, [first.bigbasket]);
});

test("JioMart: an add goes on where the page writes the same search in another way", async () => {
  const same = await add("jiomart", {
    href: "https://www.jiomart.com/products?q=Toned%20milk%20(500%20ml)",
    comes: 4_000,
    rewritten: {
      at: 2_000,
      href: "https://www.jiomart.com/products?q=toned+milk+%28500+ml%29",
    },
  });
  assert.equal(same.result.status, "added", JSON.stringify(same.result));
  assert.deepEqual(same.pressed, [first.jiomart]);
});

/** One line at the store's checkout, with timers that only run when told to. */
function checkout(provider: Provider, quantity = 1) {
  const { href } = stores[provider as Store] ?? {
    href: "https://www.zepto.com/search?query=milk",
  };
  const productUrl = {
    bigbasket: `https://www.bigbasket.com/pd/${GOLD}/amul-milk/`,
    jiomart: `https://www.jiomart.com/product/${first.jiomart}`,
  }[provider as Store];
  const timers: { fn: () => void; ms: number }[] = [];
  let outcome: Parameters<typeof untouched>[0];
  let url = href;
  const run = startCheckout({
    provider,
    cart: [
      {
        ...saved(provider as Store),
        quantity,
        key: "line",
        provider,
        productUrl,
        added: 0,
      } as CartItem,
    ],
    connected: [provider],
    mount: ([job]) => {
      url = job?.url ?? url;
    },
    update: (_, result) => {
      outcome = result;
    },
    done: () => {},
    timers: {
      set: (fn, ms) => timers.push({ fn, ms }) - 1,
      clear: (n) => {
        timers[n as number] = { fn: () => {}, ms: 0 };
      },
    },
  });
  return {
    timers,
    outcome: () => outcome,
    begun: () => run?.event("line", { type: "loading", alive: true, url }),
    started: () =>
      run?.event("line", { type: "loading", switched: true, alive: true, url }),
    says: (message: object) =>
      run?.event("line", {
        type: "message",
        data: JSON.stringify({ type: "thriftto-cart", ...message }),
        url,
      }),
  };
}

test("the app keeps the page open until the script has waited, pressed and read the proof", () => {
  for (const store of names) {
    const page = checkout(store);
    page.started();
    page.timers[1]?.fn();
    assert.equal(page.outcome(), undefined, `${store}: still at work`);
    assert.ok((page.timers[2]?.ms ?? 0) >= 60_000);
    page.says({
      status: "added",
      added: 1,
      priceInr: saved(store).priceInr,
    });
    assert.equal(page.outcome()?.status, "added");

    // A page that never got the script is given up as early as before.
    const dead = checkout(store);
    assert.equal(dead.timers[0]?.ms, 30_000);
    dead.timers[0]?.fn();
    // Its page may only be about to begin: once more as long.
    assert.equal(dead.outcome(), undefined);
    assert.equal(dead.timers[1]?.ms, 30_000);
    dead.timers[1]?.fn();
    assert.ok(untouched(dead.outcome()));
    // More pieces have a longer limit, but no page is waited for longer than 120 s.
    const many = checkout(store, 10);
    assert.equal(many.timers[0]?.ms, 84_000);
    many.timers[0]?.fn();
    assert.equal(many.timers[1]?.ms, 36_000);
    many.timers[1]?.fn();
    assert.ok(untouched(many.outcome()));
    // It begins after the first 30 s, and has the longer time from then on.
    const tardy = checkout(store);
    tardy.timers[0]?.fn();
    tardy.begun();
    assert.equal(tardy.timers[1]?.ms, 0, "the short time is over");
    assert.ok((tardy.timers[2]?.ms ?? 0) >= 60_000);
    tardy.started();
    tardy.says({
      status: "added",
      added: 1,
      priceInr: saved(store).priceInr,
    });
    assert.equal(tardy.outcome()?.status, "added");
  }
});

for (const store of names)
  test(`${store}: a page that has begun keeps its 120 s though its load ends late, and the line stays free without a press`, () => {
    const slow = () => {
      const page = checkout(store);
      page.begun();
      page.timers[0]?.fn();
      assert.equal(page.outcome(), undefined, "30 s are not its end");
      assert.equal(page.timers[1]?.ms, 90_000);
      return page;
    };
    // Its load never ends: nothing can have been pressed.
    const never = slow();
    never.timers[1]?.fn();
    const outcome = never.outcome();
    assert.equal(outcome?.status === "failed" && outcome.reason, "too_slow");
    assert.ok(untouched(outcome));
    // Its load ends after 35 s, and the script says how it went.
    const late = slow();
    late.started();
    late.says({
      status: "added",
      added: 1,
      priceInr: saved(store).priceInr,
    });
    assert.equal(late.outcome()?.status, "added");
    // From the script on a press is possible, so without an answer the line isn't free.
    const silent = slow();
    silent.started();
    for (const { fn, ms } of [...silent.timers]) if (ms) fn();
    assert.ok(silent.outcome());
    assert.ok(!untouched(silent.outcome()));
  });

test("BigBasket: a document after 12 s, cards after 20 s and minutes after 33 s are one press; without minutes none", async () => {
  const [comes, minutes] = [8_000, 21_000];
  const { result, pressed } = await add("bigbasket", {
    href: opened,
    comes,
    opened: 12_000,
    refetched: minutes - 500,
    html: gold({ eta: "2 hrs" }),
    tick: (now, document) => {
      if (now < minutes) return;
      for (const el of document.querySelectorAll("li div"))
        if (el.textContent === "2 hrs") el.textContent = "5 mins";
    },
  });
  assert.equal(result.status, "added", JSON.stringify(result));
  assert.deepEqual(pressed, [first.bigbasket]);
  for (const eta of ["", "2 hrs"]) {
    const never = await add("bigbasket", {
      href: opened,
      comes,
      opened: 12_000,
      html: gold({ eta }),
    });
    assert.equal(never.result.reason, "not_quick");
    assert.deepEqual(never.pressed, []);
    assert.ok(never.coded);
    assert.ok(never.elapsed >= 33_000 && never.elapsed < 34_000);
  }
  // Its load ended so late that no time is left to prove a press.
  const late = await add("bigbasket", {
    href: opened,
    opened: 95_000,
    html: gold({ eta: "2 hrs" }),
  });
  assert.equal(late.result.reason, "too_slow");
  assert.deepEqual(late.pressed, []);
  assert.ok(late.elapsed <= 5_250, `${late.elapsed}`);
});

for (const store of names)
  test(`${store}: a card that lost its quick mark since the search isn't pressed, and the line stays free`, async () => {
    const { html, later, unmarked } = stores[store];
    for (const change of [later, unmarked]) {
      const { result, pressed, coded } = await add(store, {
        html: change(html),
      });
      assert.deepEqual(pressed, []);
      assert.deepEqual(result, {
        type: "thriftto-cart",
        status: "failed",
        reason: "not_quick",
        added: 0,
      });
      assert.ok(coded);
    }
    const page = checkout(store);
    page.started();
    page.says({ status: "failed", reason: "not_quick", added: 0 });
    assert.deepEqual(page.outcome(), {
      status: "failed",
      reason: "not_quick",
      added: 0,
    });
    assert.ok(untouched(page.outcome()));
  });

for (const store of names)
  test(`${store}: a quick mark that comes a little after the card is waited for`, async () => {
    const { html, unmarked } = stores[store];
    const { result, pressed } = await add(store, {
      html: unmarked(html),
      tick: (elapsed, document) => {
        if (elapsed < 3_000) return;
        if (store === "jiomart")
          document
            .querySelector(".productCard__cardWrapper")
            ?.classList.add("quickDelivery");
        else if (!document.querySelector("#eta")) {
          const eta = document.createElement("div");
          eta.id = "eta";
          eta.textContent = "10 mins";
          document.querySelector("h3 a div")?.append(eta);
        }
      },
    });
    assert.equal(result.status, "added");
    assert.deepEqual(pressed, [first[store]]);
  });

test("JioMart: the same product in the later list doesn't hide the quick one, and only that is pressed", async () => {
  const { html, later } = stores.jiomart;
  const copy = later(html);
  const { result, pressed } = await add("jiomart", { html: copy + html });
  assert.equal(result.status, "added");
  assert.deepEqual(pressed, [first.jiomart]);
});

test("what changed between the look and the press is told, and nothing is pressed", async () => {
  const edit =
    (selector: string, from: string, to: string) => (doc: Document) => {
      const el = [...doc.querySelectorAll(selector)].find(
        (el) => el.textContent === from,
      );
      assert.ok(el);
      el.textContent = to;
    };
  for (const [store, found, expected] of [
    ["bigbasket", edit("div", "10 mins", "5 hrs"), { reason: "not_quick" }],
    ["bigbasket", edit("span", "₹83", "₹84"), { priceInr: "84" }],
    [
      "jiomart",
      (doc: Document) =>
        doc
          .querySelector(".productCard__cardWrapper")
          ?.classList.remove("quickDelivery"),
      { reason: "not_quick" },
    ],
    ["jiomart", edit("span", "₹32", "₹33"), { priceInr: "33" }],
  ] as const) {
    const { result, pressed, coded } = await add(store, { found });
    assert.deepEqual(pressed, []);
    assert.deepEqual(result, {
      type: "thriftto-cart",
      status: "reason" in expected ? "failed" : "price_changed",
      added: 0,
      ...expected,
    });
    assert.ok(coded);
  }
});

test("BigBasket: a quick mark elsewhere on the page says nothing about our card", async () => {
  // The same product in a row of another shape, and in the page's own data, which stays as it was loaded.
  const row = `<div><a href="/pd/${GOLD}/amul-milk/">Amul Gold Homogenised Milk</a><p>1 L</p><div>10 mins</div><span>₹83</span></div>`;
  const data = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      products: [
        {
          id: GOLD,
          desc: "Amul Gold Homogenised Milk",
          w: "1 L",
          bbnow: true,
          pricing: { discount: { prim_price: { sp: "83" }, mrp: "86" } },
        },
      ],
    },
  )}</script>`;
  for (const other of [row, data]) {
    for (const eta of ["", "2 days"]) {
      const { result, pressed } = await add("bigbasket", {
        html: gold({ eta }) + taaza + other,
      });
      assert.deepEqual(pressed, [], `${eta} ${other}`);
      assert.equal(result.reason, "not_quick", `${eta} ${other}`);
    }
    // The mark goes only just before the press.
    const { result, pressed } = await add("bigbasket", {
      html: gold() + taaza + other,
      found: (doc) => {
        const mark = [...doc.querySelectorAll("li div")].find(
          (el) => el.textContent === "10 mins",
        );
        assert.ok(mark);
        mark.textContent = "2 days";
      },
    });
    assert.deepEqual(pressed, [], other);
    assert.equal(result.reason, "not_quick", other);
    // Beside a marked card of our own it does no harm.
    const both = await add("bigbasket", {
      html: gold() + taaza + other,
    });
    assert.deepEqual(both.pressed, [first.bigbasket], other);
  }
});

test("an Add button that shows an order or a payment is never pressed", async () => {
  for (const words of ["Pay", "Place order"]) {
    const { document } = parseHTML(`<main>${jiomartPage}</main>`);
    const button = [
      ...document.querySelectorAll("[data-product-slug] button"),
    ].find((el) =>
      /^add/i.test(el.getAttribute("aria-label") ?? el.textContent ?? ""),
    );
    assert.ok(button);
    button.setAttribute("aria-label", "Add to cart");
    button.textContent = words;
    const { result, pressed } = await add("jiomart", {
      html: document.querySelector("main")?.innerHTML ?? "",
    });
    assert.deepEqual(pressed, [], words);
    assert.equal(result.status, "failed", words);
  }
});

/** JioMart's button for a product with several sizes, and the window its press opens. All sizes and prices are made up. */
const withOptions = (html: string) =>
  html
    .replace(
      "add-button__addButton hasFocus",
      "add-button__addButton   add-button__addButtonWithOptions  hasFocus",
    )
    .replace(
      '<span class="add-button__addLabel">Add</span>',
      '<span class="add-button__addLabel add-button__addLabelTop">ADD</span><span>2 options</span>',
    );
const size = (name: string, price: string) =>
  `<div class="ProductOptionsDialog__variantCard"><div class="ProductOptionsDialog__variantName"><div>${name}</div></div><div class="ProductOptionsDialog__effectivePrice"><div>${price}</div></div><button class="ProductOptionsDialog__addButton" aria-label="Add item to cart"><span>ADD</span></button></div>`;
const sizes = `<div class="ProductOptionsDialog__mobileOverlay ProductOptionsDialog__visible"><div class="ProductOptionsDialog__mobileSheetWrap ProductOptionsDialog__visible"><button aria-label="Close dialog"></button><div class="ProductOptionsDialog__mobileHeaderTitle">Sample milk</div>${size("500 ml", "₹32")}${size("1 L", "₹60")}<div>Item Total:</div><div>₹0</div><button aria-label="Confirm selection">Confirm</button></div></div>`;

test("JioMart: a button that says it has options is never pressed, and the line stays free", async () => {
  const html = withOptions(jiomartPage);
  assert.notEqual(html, jiomartPage);
  const answer = {
    type: "thriftto-cart",
    status: "failed",
    reason: "pick_size",
    added: 0,
  };
  for (const options of [
    { html },
    // Either sign is enough.
    { html: html.replace("<span>2 options</span>", "") },
    { html: html.replace("add-button__addButtonWithOptions", "") },
    // The button's own words name them.
    { html: html.replace('aria-label="Add to cart"', "") },
    {
      html: html.replace(
        'aria-label="Add to cart"',
        'aria-label="ADD 12 options"',
      ),
    },
    // It says so only just before the press.
    {
      found: (doc: Document) =>
        doc
          .querySelector("[data-product-slug] button")
          ?.classList.add("add-button__addButtonWithOptions"),
    },
  ]) {
    const { result, pressed, elapsed, coded } = await add("jiomart", options);
    assert.deepEqual(pressed, []);
    assert.deepEqual(result, answer);
    assert.ok(coded);
    assert.ok(elapsed < 3_000, `${elapsed}`);
  }
  const page = checkout("jiomart");
  page.started();
  page.says(answer);
  assert.ok(untouched(page.outcome()));
  // Another product's sizes say nothing about ours.
  const [head, mine, ...rest] = jiomartCards as [string, string, ...string[]];
  const other = await add("jiomart", {
    html: head + mine + withOptions(rest.join("")),
  });
  assert.equal(other.result.status, "added");
  assert.deepEqual(other.pressed, [first.jiomart]);
  // Nor does a product's own name.
  const named = jiomartPage.replace(
    /(<h3 class="productCard__productTitle">)[^<]*/,
    "$1Sample 2 options Milk 500 ml",
  );
  assert.notEqual(named, jiomartPage);
  const mild = await add("jiomart", { html: named });
  assert.equal(mild.result.status, "added");
  assert.deepEqual(mild.pressed, [first.jiomart]);
});

test("BigBasket: what its basket holds already is told at once with its number, and nothing is pressed", async () => {
  const counted = (card: string, id: string, count: string) =>
    card.replace(
      "<button><p>Add</p></button>",
      `<button data-testid="decrement_qty_${id}">-</button><button><p data-testid="sku_deck_stepper_count_${id}">${count}</p></button><button data-testid="increment_qty_${id}">+</button>`,
    );
  for (const count of [1, 2, 12]) {
    const { result, pressed, elapsed, coded } = await add("bigbasket", {
      html: counted(gold(), GOLD, `${count}`) + taaza,
    });
    assert.deepEqual(pressed, []);
    assert.deepEqual(result, {
      type: "thriftto-cart",
      status: "failed",
      reason: "not_confirmed",
      added: 0,
      observed: count,
    });
    // So the line is locked.
    assert.ok(!coded);
    assert.ok(elapsed < 3_000, `${elapsed}`);
  }
  // Another product's counter on our card, or a 0, is no number of ours.
  for (const html of [
    counted(gold(), TAAZA, "1"),
    counted(gold(), GOLD, "0"),
  ]) {
    const { result, pressed } = await add("bigbasket", { html });
    assert.deepEqual(pressed, []);
    assert.equal(result.observed, undefined);
    assert.notEqual(result.status, "added");
  }
  // The neighbour's counter doesn't stop our own add.
  const own = await add("bigbasket", {
    html: gold() + counted(taaza, TAAZA, "1"),
  });
  assert.equal(own.result.status, "added", JSON.stringify(own.result));
  assert.deepEqual(own.pressed, [first.bigbasket]);
});

test("JioMart: a piece that is on our card already is told at once, and nothing is pressed", async () => {
  const counter = (html: string) =>
    html.replace(
      /<button[^>]*add-button__addButton[\s\S]*?<\/button>/,
      "<div><button>-</button><span>1</span><button>+</button></div>",
    );
  const html = counter(jiomartPage);
  assert.notEqual(html, jiomartPage);
  const { result, pressed, elapsed, coded } = await add("jiomart", { html });
  assert.deepEqual(pressed, []);
  assert.deepEqual(result, {
    type: "thriftto-cart",
    status: "failed",
    reason: "not_confirmed",
    added: 0,
    observed: 1,
  });
  // So the line is locked.
  assert.ok(!coded);
  assert.ok(elapsed < 3_000, `${elapsed}`);
  // With several sizes the number may count another one, wherever the card says so: then only the size is asked for.
  for (const sized of [
    html.replace(
      "<button>+</button>",
      '<button class="add-button__addButtonWithOptions">+</button>',
    ),
    html.replace("<button>+</button>", "<button>+</button><p>2 options</p>"),
    // Any other number, too, and an Add of its own beside the button with the sizes.
    html
      .replace("<span>1</span>", "<span>2</span>")
      .replace(
        "<button>+</button>",
        '<button class="add-button__addButtonWithOptions">+</button>',
      ),
    html
      .replace("<span>1</span>", "<span>2</span>")
      .replace("<button>+</button>", "<button>+ 2 options</button>"),
    jiomartPage.replace(
      /<button[^>]*add-button__addButton[\s\S]*?<\/button>/,
      "$&<button>2 options</button>",
    ),
  ]) {
    assert.notEqual(sized, html);
    const asked = await add("jiomart", { html: sized });
    assert.deepEqual(asked.pressed, []);
    assert.deepEqual(asked.result, {
      type: "thriftto-cart",
      status: "failed",
      reason: "pick_size",
      added: 0,
    });
    assert.ok(asked.coded);
  }
  // Another product's counter says nothing about ours.
  const [head, mine, ...rest] = jiomartCards as [string, string, ...string[]];
  const other = await add("jiomart", {
    html: head + mine + counter(rest.join("")),
  });
  assert.equal(other.result.status, "added");
  assert.deepEqual(other.pressed, [first.jiomart]);
});

test("JioMart: a size window that stood there before the press says nothing about it", async () => {
  const { result, pressed } = await add("jiomart", {
    tick: (_, doc) => {
      if (doc.querySelector("#sizes")) return;
      const sheet = doc.createElement("div");
      sheet.id = "sizes";
      sheet.innerHTML = sizes;
      doc.body.append(sheet);
    },
  });
  assert.equal(result.status, "added", JSON.stringify(result));
  assert.deepEqual(pressed, [first.jiomart]);
});

test("JioMart: after a press that opens the size window the line is never free, and nothing in it is pressed", async () => {
  // Whether the card counts as well or not, and whether the window comes with the press or later.
  for (const counted of [false, true])
    for (const wait of [0, 1_500]) {
      const seen = `${counted} ${wait}`;
      let presses = 0;
      let at = 0;
      const open = (doc: Document) => {
        const sheet = doc.createElement("div");
        sheet.id = "sizes";
        sheet.innerHTML = sizes;
        for (const button of sheet.querySelectorAll("button"))
          button.onclick = () => {
            presses++;
          };
        doc.body.append(sheet);
      };
      const { result, elapsed, coded } = await add("jiomart", {
        found: (doc) => {
          const button = doc.querySelector<HTMLElement>(
            "[data-product-slug] button",
          );
          assert.ok(button);
          const count = button.onclick;
          button.onclick = (event) => {
            presses++;
            if (counted) count?.call(button, event);
            if (!wait) open(doc);
          };
        },
        tick: (now, doc) => {
          if (!presses) at = now;
          else if (now - at >= wait && !doc.querySelector("#sizes")) open(doc);
        },
      });
      assert.equal(presses, 1, seen);
      assert.equal(result.reason, "not_confirmed", seen);
      assert.equal(result.added, 0, seen);
      assert.ok(!coded, seen);
      assert.ok(elapsed - at < 2_500, `${seen} ${elapsed - at}`);
    }
});

test("two or more of a product in JioMart's basket are told at once with their number, also when one is chosen", async () => {
  const counter = (count: number) =>
    jiomartPage.replace(
      /<button[^>]*add-button__addButton[\s\S]*?<\/button>/,
      `<div><button>-</button><span>${count}</span><button>+</button></div>`,
    );
  for (const count of [2, 12]) {
    const { result, pressed, elapsed, coded } = await add("jiomart", {
      html: counter(count),
    });
    assert.deepEqual(pressed, []);
    assert.deepEqual(result, {
      type: "thriftto-cart",
      status: "failed",
      reason: "not_confirmed",
      added: 0,
      observed: count,
    });
    assert.ok(!coded);
    assert.ok(elapsed < 3_000, `${elapsed}`);
  }
  // A 0 is no product in the basket, and no Add either.
  const none = await add("jiomart", { html: counter(0) });
  assert.deepEqual([none.result.observed, none.pressed], [undefined, []]);
  // After our own press only a 1 is ours, as before.
  const jump = await add("jiomart", {
    tick: (_, document) => {
      for (const el of document.querySelectorAll("button"))
        if (el.textContent === "1") el.textContent = "2";
    },
  });
  assert.deepEqual(jump.pressed, [first.jiomart]);
  assert.deepEqual(
    [jump.result.reason, jump.result.added, jump.result.observed],
    ["not_confirmed", 0, undefined],
  );
  assert.equal((await add("jiomart")).result.status, "added");
});
