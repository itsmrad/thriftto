import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { bridge, NOW_SEARCH, STILL_LOADING } from "../bridge.ts";
import { captureDebugScript, captureScript } from "../capture.bundle.ts";
import { COMPARED, PROVIDERS, type Provider } from "../capture.ts";
import { deliveryTrace, safeDelivery } from "../delivery-trace.ts";
import {
  closeLatePage,
  connectionState,
  type Job,
  jobEnds,
  LATE_PAGE_MS,
  missingStores,
  replied,
  type StoreResult,
  settleMs,
  startSearch,
  storeTimeout,
  takeLatePlace,
} from "../search.ts";

const require = createRequire(import.meta.url);
const { DOMParser, parseHTML } = require(
  require.resolve("linkedom", {
    paths: [new URL("../../../packages/capture", import.meta.url).pathname],
  }),
) as typeof import("linkedom");

const cards: Partial<Record<Provider, (n: number) => string>> = {
  zepto: (n) =>
    `<div><a href="/pn/milk-${n}/pvid/2a231315-2b07-4de0-af4a-3a4f9c48ad0${n}"><img src="https://cdn.example/${n}.jpg" alt="Sample Milk ${n}"><span>500 ml</span><span>₹2${n}</span></a><button>ADD</button></div>`,
  blinkit: (n) =>
    `<div role="button" data-pf="" data-product-id="23${n}"><div>Sample Milk ${n}</div><div>500 ml</div><span>₹2${n}</span><div role="button" data-pf="">ADD</div></div>`,
  instamart: (n) =>
    `<div><div data-testid="item-collection-card-full"><img alt="Sample Milk ${n}"><button data-testid="buttonpair-add" aria-label="Add item to cart"></button></div><div><div>500 ml</div><div><div>₹2${n}</div></div></div></div>`,
  bigbasket: (n) =>
    `<li><div><a href="/pd/40012${n}/sample-milk-${n}/"><img alt="Sample Milk ${n} 1 L" src="https://www.bbassets.com/media/uploads/p/s/40012${n}_8-sample-milk.jpg"></a></div><div><h3><a href="/pd/40012${n}/sample-milk-${n}/"><div><div>Sample</div><div>10 mins</div></div><div>Sample Milk ${n}</div></a><div><p>1 L </p></div></h3></div><div><span>₹2${n}</span></div><div role="group"><button><p>Add</p></button></div></li>`,
  "flipkart-minutes": (n) =>
    `<article data-id="SAMPLE123456789${n}"><a href="/sample/p/itm0123456789ab${n}?marketplace=HYPERLOCAL&pid=SAMPLE123456789${n}" aria-label="Sample Milk ${n}">Milk</a><span>500 ml</span><span>₹2${n}</span><button>Add</button></article>`,
};
/** Those that only the Android tests need. */
const drawnCards: typeof cards = {
  ...cards,
  // These stores' product IDs have a fixed length.
  "flipkart-minutes": (n) =>
    (cards["flipkart-minutes"]?.(n) ?? "")
      .replaceAll(
        /SAMPLE123456789\d+/g,
        `SAMPLE12345678${`${n}`.padStart(2, "0")}`,
      )
      .replace(
        /itm0123456789ab\d+/,
        `itm0123456789a${`${n}`.padStart(2, "0")}`,
      ),
  zepto: (n) =>
    (cards.zepto?.(n) ?? "").replace(/ad0\d+/, `ad${`${n}`.padStart(2, "0")}`),
  jiomart: (n) =>
    `<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-12${n}"><div class="productCard__cardWrapper quickDelivery"><h3 class="productCard__productTitle">Sample Milk ${n}</h3><span class="productCard__sizeSpan">500 ml</span><span class="PriceContainer__currentPrice">₹2${n}</span><button aria-label="Add to cart">Add</button></div></div></div>`,
  "amazon-now": (n) =>
    `<div data-csa-c-search-result-count="1"><div role="button"><img alt="Sample Milk ${n}"><p>500 ml</p><p>₹<span>2${n}</span></p><button data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE12${`${n}`.padStart(2, "0")}">Add</button></div></div>`,
};
const headers: Record<Provider, string> = {
  blinkit: 'class="LocationBar__Container-sc-x8ezho-6"',
  zepto: 'data-testid="user-address"',
  instamart: 'data-testid="address-bar"',
  bigbasket: 'data-testid="addressDropdown"',
  jiomart: 'class="DeliverySection__addressCntAndDropdown"',
  "amazon-now": 'data-testid="delivery-address"',
  "flipkart-minutes": 'data-testid="delivery-pincode"',
};
const area = { pin: "560001", locality: "Sample Nagar, Bengaluru" };
const ours = "Sample Nagar, Bengaluru 560001";
/** A page with a header that shows this place, and so many products. */
const shop = (provider: Provider, count: number, place = ours) =>
  `<header><div ${headers[provider]}>${place}</div></header><main>${Array.from({ length: count }, (_, i) => drawnCards[provider]?.(i + 1)).join("")}</main>`;
const listing = (provider: Provider, count: number) =>
  Array.from({ length: count }, (_, i) => cards[provider]?.(i + 1)).join("");

type Play = {
  provider: Provider;
  /** When each load of the page reaches its document end, in ms from the job's start. */
  ends: number[];
  /** What stands on the page at that moment. */
  page: (ms: number) => string;
  timeoutMs?: number;
  /** As the reader ran before it knew the limit. */
  blind?: boolean;
  breaks?: boolean;
  /** A slow page may stay open, as in the app's main search. */
  late?: boolean;
  /** When the page itself has begun, before its document end. */
  begins?: number;
  each?: (ms: number) => void;
  /** Only the store's reader asks for the page's scripts, so only it throws. */
  readerBreaks?: boolean;
  /** Where the page stands when it isn't the job's own address. */
  at?: string;
  /** On an 800 px high screen: what lies on top at this height. An <i> dims the page if it is that. */
  on?: (y: number) => string | undefined;
  /** The user's place, as the app tells it to the page. */
  area?: { pin: string; locality: string };
  /** Something on the page was pressed. */
  pressed?: (control: Element) => void;
  /** An open window marks the whole body as hidden for a screen reader, with itself in it. */
  marked?: (ms: number) => boolean;
  /** The development build's reader, and what its scroll does. */
  debug?: () => void;
  /** A slow phone: every timer of a second or more comes this much later. */
  slow?: number;
  /** When BigBasket's page has the answer to its own second question for its list, in ms from the job's start. */
  refetched?: number;
  /** Android: when the page is drawn, before its only load ends. The early reader starts then. */
  drawn?: number;
};

/** Each element has a line of its own on the screen, so that nothing lies on another. */
function layOut(document: Document) {
  const all = [...document.querySelectorAll("*")];
  for (const [top, el] of all.entries())
    el.getBoundingClientRect = () =>
      ({ left: 0, top, width: 40, height: 1 }) as DOMRect;
  document.elementFromPoint = (_, y) => all[Math.floor(y)] ?? null;
}

/** One search on a fake clock: the app's own job limit, and the reader inside each load of the page. */
function play(t: TestContext, options: Play) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const start = Date.now();
  const { provider } = options;
  const updates: { ms: number; result: StoreResult }[] = [];
  let posted = 0;
  const reads: number[] = [];
  let live: { document: Document; html: string } | undefined;
  let job: Job | undefined;
  const run = startSearch({
    query: "milk",
    connected: [provider],
    ...(options.timeoutMs && { timeoutMs: options.timeoutMs }),
    ...(options.late && { late: true }),
    mount: (active) => {
      job ??= active[0];
      if (options.late && !active.length) live = undefined;
    },
    update: (_, result) => updates.push({ ms: Date.now() - start, result }),
    done: () => {},
  });
  assert.ok(job);
  const { url, id } = job;
  const at = options.at ?? url;
  const typed = "storefrontQuery" in job ? job.storefrontQuery : undefined;
  const placed = (code: string) =>
    options.area
      ? `(()=>{const target=${JSON.stringify({ provider, ...options.area })};${code}})();`
      : code;
  const channel = bridge("job", url, undefined, typed);
  assert.ok(channel.commit(at));
  const ends = jobEnds(job);
  const reader = (more = "") =>
    channel.script(
      placed(
        `${more}${typed ? `window.__thrifttoQuery=${JSON.stringify(typed)};` : ""}window.__thrifttoSettle=${settleMs(provider)};${options.blind ? "" : `window.__thrifttoEnds=${ends};`}${options.debug ? captureDebugScript : captureScript}`,
      ),
    );
  let context: Record<string, unknown> | undefined;
  const loads = [...options.ends];
  const limit = options.late
    ? LATE_PAGE_MS
    : (options.timeoutMs ?? storeTimeout(provider));
  for (let ms = 0; ms <= limit + 3_000; ms += 25) {
    const html = options.page(ms);
    options.each?.(ms);
    if (options.begins === ms)
      run.event(id, { type: "loading", url, alive: true });
    if (live && live.html !== html) {
      live.document.body.innerHTML = html;
      live.html = html;
      if (options.area) layOut(live.document);
    }
    if (live && options.marked)
      live.document.body.setAttribute(
        "aria-hidden",
        String(options.marked(ms)),
      );
    // The app closes the page of a job that has its answer.
    if (context && loads[0] === ms && !updates.length) {
      loads.shift();
      context.__thrifttoLoaded = true;
      runInNewContext(reader(), context);
    } else if ((loads[0] === ms || options.drawn === ms) && !updates.length) {
      if (options.drawn === undefined) loads.shift();
      run.event(id, { type: "loading", url: at });
      const { document, DOMParser } = parseHTML(
        `<html><body aria-hidden="${!!options.marked?.(ms)}">${html}</body></html>`,
      );
      if (options.breaks)
        document.querySelector = () => {
          throw new Error("REDACTED");
        };
      const all = document.querySelectorAll.bind(document);
      if (options.readerBreaks)
        document.querySelectorAll = ((selector: string) => {
          if (selector === "script") throw new Error("REDACTED");
          return all(selector);
        }) as typeof document.querySelectorAll;
      // Rendered text leaves out what is hidden.
      Object.defineProperty(document.body, "innerText", {
        get() {
          reads.push(Date.now() - start);
          const copy = document.body.cloneNode(true) as Element;
          for (const hidden of copy.querySelectorAll("[hidden]"))
            hidden.remove();
          return copy.textContent;
        },
      });
      if (options.pressed) {
        document.addEventListener("click", (event) =>
          options.pressed?.(event.target as Element),
        );
        // Each element has a line of its own on the screen, so that nothing lies on another.
        const all = () => [...document.querySelectorAll("*")];
        for (const el of all())
          Object.getPrototypeOf(el).getBoundingClientRect = function () {
            return { left: 0, top: all().indexOf(this), width: 40, height: 1 };
          };
        Object.assign(document, {
          elementFromPoint: (_: number, y: number) => all()[Math.floor(y)],
        });
      }
      if (options.area) layOut(document);
      const { on } = options;
      for (const [selector, top] of [
        ["i", 0],
        ["[role=dialog]", 710],
      ] as const) {
        const el = on && document.querySelector(selector);
        if (el)
          el.getBoundingClientRect = () =>
            ({
              left: 0,
              top,
              right: 400,
              bottom: 800,
              width: 400,
              height: 800 - top,
            }) as DOMRect;
      }
      if (on)
        Object.assign(document, {
          elementFromPoint: (_: number, y: number) =>
            document.querySelector(on(y) ?? "body"),
        });
      const page = { document, html };
      live = page;
      const window = {
        ReactNativeWebView: {
          postMessage: (text: string) => {
            // A page that was loaded again is gone, with its timers.
            if (live !== page) return;
            if (!text.includes(STILL_LOADING)) posted++;
            assert.doesNotMatch(text, /REDACTED/);
            const data = channel.accept(at, text);
            if (data) run.event(id, { type: "message", data, url: at });
            // The app closes the page of a job that has its answer.
            if (updates.length) live = undefined;
          },
        },
      };
      const shownPage = {
        document,
        location: new URL(at),
        window,
        top: window,
        ...(options.debug && { scrollTo: options.debug }),
        URL,
        URLSearchParams,
        performance: {
          now: () => 0,
          getEntriesByType: () =>
            Date.now() - start >= (options.refetched ?? Infinity)
              ? [{ name: "https://www.bigbasket.com/listing-svc/v4/products" }]
              : [],
        },
        DOMParser,
        ...(on && {
          innerWidth: 400,
          innerHeight: 800,
          getComputedStyle: (el: Element) => ({
            visibility: "visible",
            position: el.matches("i,[role=dialog]") ? "fixed" : "static",
            zIndex: el.matches("[role=dialog]") ? "1" : "auto",
            backgroundColor: `rgba(0, 0, 0, ${el.matches("i") && on(400) === "i" ? 0.5 : 0})`,
            opacity: "1",
            transform: "none",
            textDecorationLine: "none",
          }),
        }),
        Date,
        setTimeout: (fn: () => void, delay: number) =>
          setTimeout(
            () => live === page && fn(),
            delay + (delay >= 1_000 ? (options.slow ?? 0) : 0),
          ),
      };
      if (options.drawn !== undefined) context = shownPage;
      runInNewContext(
        reader(context && "window.__thrifttoEarly=true;"),
        shownPage,
      );
    }
    t.mock.timers.tick(25);
  }
  assert.equal(updates.length, 1, "one answer for one job");
  assert.ok(posted <= 1, "the reader answers once at most");
  const [answer] = updates;
  assert.ok(answer);
  const { ms, result } = answer;
  return {
    ms,
    result,
    posted,
    reads,
    count: result.status === "found" ? result.items.length : 0,
    outcome: result.status === "attention" ? result.reason : result.status,
  };
}

test("a store's reader answers before the limit, however late its page is ready", (t) => {
  for (const provider of ["instamart", "zepto", "blinkit"] as const)
    for (const end of [1_000, 8_000, 18_000])
      for (const count of [0, 2]) {
        const limit = storeTimeout(provider);
        const { ms, posted, outcome, result } = play(t, {
          provider,
          ends: [end],
          page: () => listing(provider, count),
        });
        const name = `${provider}, ready at ${end}, ${count} cards: ${result.diagnostic}`;
        if (end >= limit) {
          assert.equal(outcome, "timed_out", name);
          assert.equal(posted, 0, "nothing is read after the job ended");
          continue;
        }
        assert.ok(ms < limit - 1_000, `${name} at ${ms}`);
        // A wait cut short proves nothing about the store's range, so it is never "no matches".
        assert.equal(outcome, count ? "found" : "unreadable", name);
        if (!count && end !== 1_000)
          assert.match(
            result.diagnostic ?? "",
            / · ok · \d+ ms · 0 cards · searchIncomplete$/,
          );
      }
});

test("loading the page again doesn't start the wait anew", (t) => {
  for (const provider of ["instamart", "zepto"] as const)
    for (const [count, outcome] of [
      [0, "unreadable"],
      [2, "found"],
    ] as const) {
      const run = play(t, {
        provider,
        ends: [1_000, 9_000],
        page: (ms) => (ms < 9_000 ? "" : listing(provider, count)),
      });
      assert.equal(run.outcome, outcome);
      assert.ok(run.ms < 19_000, `${run.ms}`);
    }
});

test("an error inside the reader is an answer, not silence", (t) => {
  const { ms, outcome, result } = play(t, {
    provider: "instamart",
    ends: [1_000],
    page: () => "",
    breaks: true,
  });
  assert.equal(outcome, "unreadable");
  assert.ok(ms < 2_000);
  assert.match(result.diagnostic ?? "", / · 0 cards · parserError$/);
  // Nor does "0 Items" speak for a page that the store's reader couldn't read.
  const counter = play(t, {
    provider: "bigbasket",
    ends: [1_000],
    page: () => "<div>\n0 Items\n</div>",
    readerBreaks: true,
  });
  assert.equal(counter.outcome, "unreadable");
  assert.match(counter.result.diagnostic ?? "", / · 0 cards · parserError$/);
  assert.ok(
    counter.ms >= settleMs("bigbasket"),
    "not the reader's last resort",
  );
});

test("BigBasket's slow page gets the time it needs, and goods that only come later are told within 15 s of their cards", (t) => {
  const provider = "bigbasket";
  const late = play(t, {
    provider,
    begins: 17_000,
    ends: [20_000],
    page: () => listing(provider, 2),
  });
  assert.equal(late.outcome, "found", "a page that begins after 15 s");
  const empty = play(t, {
    provider,
    ends: [14_000],
    page: (ms) =>
      ms < 25_000
        ? "<p>Select location to view product availability in your area</p>"
        : listing(provider, 2),
  });
  assert.equal(empty.outcome, "found", "products 11 s after the page");
  const slots = play(t, {
    provider,
    ends: [1_000],
    refetched: 6_500,
    page: () => listing(provider, 2).replaceAll("10 mins", "Tomorrow"),
  });
  assert.ok(slots.ms < 15_000, `${slots.ms}`);
});

test("cards that keep changing are read just before the limit", (t) => {
  const run = play(t, {
    provider: "zepto",
    ends: [9_000],
    page: (ms) => listing("zepto", 1 + (Math.floor(ms / 300) % 8)),
  });
  assert.equal(run.outcome, "found");
  assert.ok(run.ms > 18_000 && run.ms < 19_000, `${run.ms}`);
});

test("knowing the limit never costs a card, nor an earlier answer outside the last moments", (t) => {
  for (const end of [1_000, 6_000, 6_400, 6_750, 8_000])
    for (let first = end; first < 20_000; first += 700)
      for (const gap of [0, 700, 1_100]) {
        const options: Play = {
          provider: "zepto",
          ends: [end],
          page: (ms) =>
            listing("zepto", ms < first ? 0 : ms < first + gap ? 1 : 3),
        };
        const before = play(t, { ...options, blind: true });
        const after = play(t, options);
        const name = `ready ${end}, cards ${first} + ${gap}: ${before.count} at ${before.ms}, now ${after.count} at ${after.ms}`;
        assert.ok(after.count >= before.count, name);
        assert.ok(after.ms === before.ms || after.ms >= 18_750, name);
        assert.ok(after.ms < 20_000, name);
      }
});

test("a reader that answers after the limit adds no second answer", (t) => {
  const run = play(t, {
    provider: "zepto",
    ends: [8_000],
    page: () => listing("zepto", 0),
    blind: true,
  });
  assert.equal(run.outcome, "timed_out");
  assert.equal(run.ms, 20_000);
  assert.equal(run.posted, 1);
});

test("a job with a longer limit keeps its whole wait", (t) => {
  const run = play(t, {
    provider: "instamart",
    timeoutMs: 40_000,
    ends: [18_000],
    page: (ms) => listing("instamart", ms < 28_000 ? 0 : 2),
  });
  assert.equal(run.outcome, "found");
  assert.ok(run.ms > 28_000);
});

test("prompts that may pass are not blamed when the wait was cut short", (t) => {
  for (const [provider, ends, html] of [
    ["instamart", 18_000, "Log in to continue<button>Log in</button>"],
    // 2 s before its limit of 30 s.
    ["blinkit", 28_000, "<p>Select your delivery location</p>"],
  ] as const) {
    const run = play(t, { provider, ends: [ends], page: () => html });
    assert.equal(run.outcome, "unreadable", provider);
    assert.match(run.result.diagnostic ?? "", /searchIncomplete$/);
  }
});

test("a store's check page is reported as one", (t) => {
  for (const [html, outcome] of [
    ['<iframe src="https://example.com/challenge"></iframe>', "captcha"],
    ["<p>Unusual traffic</p>", "captcha"],
    ["<p>Access denied</p>", "blocked"],
    // They can come with status 200, too.
    ["<title>Just a moment...</title><p>www.example.com</p>", "captcha"],
    ["<h1>Press &amp; Hold</h1>", "captcha"],
    ["<p>Access to this page has been denied.</p>", "blocked"],
    [
      "<p>Access to this page has been denied</p><p>Press &amp; Hold to confirm you are a human</p>",
      "captcha",
    ],
    ["<h1>429 Too Many Requests</h1>", "blocked"],
    ["<p>Request blocked.</p>", "blocked"],
  ] as const)
    for (const provider of everyStore)
      assert.equal(
        play(t, { provider, ends: [1_000], page: () => html }).outcome,
        outcome,
        `${provider}: ${html}`,
      );
  // A store's own loading words are none, nor a toy to press and hold beside its price.
  for (const words of ["Just a moment", "Press and hold toy"])
    assert.equal(
      play(t, {
        provider: "zepto",
        ends: [1_000],
        page: (ms) =>
          `<p>${words}</p>${ms < 2_000 && words === "Just a moment" ? "" : listing("zepto", 2)}`,
      }).outcome,
      "found",
      words,
    );
});

// Constructed pages: no real sign-in wall of a store has been saved yet.
const everyStore: Provider[] = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "jiomart",
  "flipkart-minutes",
];

test("two offers to sign in and no products are no proof of a sign-in, and never no matches", (t) => {
  const offers = "<header><button>Log in</button></header> <p>Log in</p>";
  for (const provider of everyStore)
    for (const [html, reason] of [
      [offers, " · searchIncomplete"],
      [offers.replaceAll("Log in", "Login"), " · searchIncomplete"],
      // One button in the header is on every page of a guest. It proves nothing, nor does a wall in words we don't know.
      ["<header><button>Log in</button></header>", " · notProduct"],
      [
        "<h1>Members only</h1><p>Continue with your number</p>",
        " · notProduct",
      ],
    ] as const) {
      const run = play(t, { provider, ends: [1_000], page: () => html });
      assert.equal(run.outcome, "unreadable", `${provider}: ${html}`);
      // These two may still show placeholders then, so nothing on them is an answer yet.
      const slow = ["instamart", "flipkart-minutes"].includes(provider);
      assert.ok(
        run.result.diagnostic?.endsWith(slow ? " · searchIncomplete" : reason),
        run.result.diagnostic,
      );
    }
  for (const prompt of [
    "Re-check your address to see if we deliver to your location",
    "Select your delivery location",
  ])
    assert.equal(
      play(t, {
        provider: "instamart",
        ends: [1_000],
        page: () => `${offers} <p>${prompt}</p>`,
      }).outcome,
      "location",
    );
});

test("an offer to sign in for the cart, a checkout or items added before is no wall on an empty page", (t) => {
  const header = "<header><button>Log in</button></header>";
  for (const provider of everyStore) {
    const read = (html: string) =>
      play(t, { provider, ends: [1_000], page: () => html }).outcome;
    for (const words of [
      "Login to see the items you added previously",
      "Log in to view items in your cart",
      "Login to see products in your cart",
      "Login to proceed to checkout",
      "Sign in to continue shopping",
      "Log in to continue with your order",
    ]) {
      // There it is the wall itself.
      if (provider === "instamart" && /shopping$/.test(words)) continue;
      assert.equal(read(`<p>${words}</p>`), "unreadable", provider + words);
      // Two offers stay unproven, as on any empty page.
      assert.equal(read(`${header} <p>${words}</p>`), "unreadable", words);
    }
    for (const words of [
      "Log in to see prices",
      "Log in to continue",
      "Sign in to view our products",
      "Login to see all results",
      "Sign in to continue to the store",
    ])
      assert.equal(read(`<p>${words}</p>`), "login", provider + words);
  }
});

test("Instamart's own wall for a guest is a sign-in: its words, and no product by the last look", (t) => {
  const words = "Log in to continue shopping";
  const header = "<header><button>Log in</button></header>";
  const wall = `${header}<main><p>${words}</p></main>`;
  const run = (page: (ms: number) => string, more: Partial<Play> = {}) =>
    play(t, { provider: "instamart", ends: [1_000], page, ...more });
  for (const html of [
    wall,
    `<div><p>${words}</p></div>`,
    "<main><button>Log in</button> <span>to continue shopping</span></main>",
    `<main><p>Re-check your address to see if we deliver</p><p>${words}</p></main>`,
  ])
    assert.equal(run(() => html).outcome, "login", html);
  // It comes late: any time before the last look, and also where the app's limit cuts the wait short.
  for (const [at, ends] of [
    [13_000, 1_000],
    [18_000, 12_000],
  ] as const)
    assert.equal(
      run((ms) => (ms < at ? header : wall), { ends: [ends] }).outcome,
      "login",
      `${at}`,
    );
  // Products win, beside it or after it.
  for (const page of [
    () => wall + listing("instamart", 2),
    (ms: number) => (ms < 9_000 ? wall : listing("instamart", 2)),
    // Still changing at the last look.
    (ms: number) => wall + listing("instamart", 1 + (Math.floor(ms / 500) % 2)),
  ])
    assert.equal(run(page).outcome, "found");
  for (const html of [
    `<p>Milk</p><p hidden>${words}</p>`,
    `<header>${words}</header>`,
    `<div><footer>${words}</footer></div>`,
    `<aside>Your cart is empty. ${words}</aside>`,
    `<div data-testid="cart-panel">${words}</div>`,
    `<main><p>No results for milk</p><p>${words}</p></main>`,
  ])
    assert.notEqual(run(() => html).outcome, "login", html);
  for (const provider of everyStore)
    if (provider !== "instamart")
      assert.notEqual(
        play(t, { provider, ends: [1_000], page: () => wall }).outcome,
        "login",
        provider,
      );
});

test("a sign-in wall is reported as one at every store: by its field, its sheet or its words", (t) => {
  for (const provider of everyStore)
    for (const html of [
      '<input type="password">',
      '<input autocomplete="one-time-code">',
      '<div role="dialog"><p>Log in with your phone</p><input type="tel"></div>',
      '<div role="dialog"><p>We deliver to your address</p><p>Sign up</p><input placeholder="Mobile number"></div>',
      '<div role="dialog"><p>Log in or sign up</p></div>',
      '<div role="dialog"><p>Sign in</p><input aria-label="Email address"></div>',
      "<p>Log in to continue</p>",
      "<p>Please login or sign up to see prices</p> <p>Re-check your address to see if we deliver</p>",
    ])
      assert.equal(
        play(t, { provider, ends: [1_000], page: () => html }).outcome,
        "login",
        `${provider}: ${html}`,
      );
});

test("a check or a refusal is read before a sign-in or a place prompt", (t) => {
  const secret = '<input type="password">';
  const sheet = '<div role="dialog">Log in to continue</div>';
  const robot = "<p>Verify you are human</p>";
  const denied = "<p>Access denied</p>";
  for (const provider of ["instamart", "blinkit", "flipkart-minutes"] as const)
    for (const [html, outcome] of [
      [robot + secret, "captcha"],
      [denied + sheet, "blocked"],
      [robot + sheet, "captcha"],
      [denied, "blocked"],
      [robot, "captcha"],
      // Also inside a sheet that wants something typed: never "couldn't check", which would be tried again.
      [`<div role="dialog">${robot}<input></div>`, "captcha"],
      [`<div role="dialog">${robot}<iframe></iframe></div>`, "captcha"],
      [`<div role="dialog">${denied}<input type="tel"></div>`, "blocked"],
    ] as const)
      assert.equal(
        play(t, { provider, ends: [9_000], page: () => html }).outcome,
        outcome,
        `${provider}: ${html}`,
      );
});

test("an address sheet that also offers a sign-in asks for the address, with or without prices", (t) => {
  for (const provider of everyStore)
    for (const sheet of [
      "<p>Choose your delivery address</p><button>Login to see your saved addresses</button>",
      '<input type="tel" placeholder="Enter PIN code"><button>Sign in</button>',
      '<input type="tel" placeholder="Phone"><input placeholder="Search for your area"><button>Log in</button>',
      "<p>Login to see your saved addresses</p>",
    ])
      for (const count of cards[provider] ? [0, 2] : [0])
        assert.equal(
          play(t, {
            provider,
            ends: [1_000],
            page: () =>
              `<div role="dialog">${sheet}</div>${listing(provider, count)}`,
          }).outcome,
          "location",
          `${provider}, ${count} cards: ${sheet}`,
        );
});

test("a phone keypad's field for the PIN, named only by the words beside it, asks for a place", (t) => {
  const offer = "<button>Login to see saved addresses</button>";
  const field = '<input type="tel" maxlength="6">';
  const read = (provider: Provider, sheet: string, count: number) =>
    play(t, {
      provider,
      ends: [1_000],
      page: () =>
        `<div role="dialog">${sheet}</div>${listing(provider, count)}`,
    }).outcome;
  for (const provider of everyStore)
    for (const count of cards[provider] ? [0, 2] : [0]) {
      for (const sheet of [
        `<p>Enter your PIN code</p>${field}${offer}`,
        `<div><p>Enter your PIN code</p><div>${field}</div></div>${offer}`,
        `<div><span>Pincode</span>${field}</div><p>Log in with your phone for offers</p>`,
        `<p>Enter your PIN code</p>${field.replace("tel", "number")}${offer}`,
      ])
        assert.equal(
          read(provider, sheet, count),
          "location",
          provider + sheet,
        );
      for (const sheet of [
        `<p>Enter phone number</p>${field}<button>Log in</button>`,
        `<div><p>Log in</p>${field}</div><p>We deliver to your PIN code</p>`,
        `<p>Log in with your phone. We deliver to your PIN code</p>${field}`,
        // The words belong to the field beside the phone's.
        `<div><p>PIN code</p><input>${field}</div><p>Log in</p>`,
      ])
        assert.equal(read(provider, sheet, count), "login", provider + sheet);
    }
});

test("a sheet beside prices that asks for nothing doesn't hide them", (t) => {
  for (const html of [
    '<div role="dialog"><p>Get the app on your phone</p></div>',
    '<div role="dialog" hidden><input type="tel"></div>',
    "<p>Log in to continue</p>",
  ])
    assert.equal(
      play(t, {
        provider: "zepto",
        ends: [1_000],
        page: () => html + listing("zepto", 2),
      }).count,
      2,
      html,
    );
});

const nowResults = `${NOW_SEARCH}&searchKeyword=milk`;
/** Constructed pages without a readable product. No store's own empty words are known. */
const nothing = {
  blank: "",
  "half loaded": "<header>Search</header><h1>Results for milk</h1>",
  "an error page": "<p>Something went wrong</p>",
  "a 503 text": "<h1>503 Service Temporarily Unavailable</h1>",
  "a banner with a price": "<p>Free delivery above ₹199</p>",
  "words we haven't seen at that store": "<p>No results found for milk</p>",
};

test("a page without a readable product is never no matches, at any store", (t) => {
  for (const provider of PROVIDERS)
    for (const [name, html] of Object.entries(nothing)) {
      const run = play(t, {
        provider,
        ends: [1_000],
        ...(provider === "amazon-now" && { at: nowResults }),
        page: () => `${html}<p hidden>0 Items</p>`,
      });
      const { result } = run;
      assert.equal(run.outcome, "unreadable", `${provider}, ${name}`);
      assert.deepEqual(missingStores({ [provider]: result }, [provider]), [
        ...COMPARED,
      ]);
      assert.equal(connectionState(result), "retry");
    }
  // As it was seen at Zepto on 23 December.
  const seen = play(t, { provider: "zepto", ends: [1_000], page: () => "" });
  assert.match(
    seen.result.diagnostic ?? "",
    / · ok · \d+ ms · 0 cards · notProduct$/,
  );
  assert.equal(seen.outcome, "unreadable");
});

test("a page of placeholders is never no matches and never counted, at any store", (t) => {
  // Constructed: grey boxes without a word, from the time the page is ready until the end.
  const boxes = '<div class="shimmer"><div></div><div></div></div>'.repeat(8);
  for (const provider of PROVIDERS)
    for (const end of [1_000, 6_900, 7_000, 9_000]) {
      const run = play(t, {
        provider,
        ends: [end],
        ...(provider === "amazon-now" && { at: nowResults }),
        page: () => boxes,
      });
      const name = `${provider}, ready at ${end}`;
      // At 7 s the whole wait ends with the app's limit, and the limit wins: "Didn't load".
      assert.equal(
        run.outcome,
        end === 7_000 ? "timed_out" : "unreadable",
        name,
      );
      assert.equal(replied(run.result), false, name);
      assert.deepEqual(
        missingStores({ [provider]: run.result }, [provider]),
        [...COMPARED],
        name,
      );
    }
});

test('BigBasket\'s "0 Items" is never no matches, and cards beside it still count', (t) => {
  const at = (provider: Provider, html: string) =>
    play(t, { provider, ends: [1_000], page: () => html });
  // A basket's counter reads the same, so cards that follow it still count.
  const counter = "<div>\n0 Items\n</div>";
  const card =
    '<li><h3><a href="/pd/12345/amul-gold/"><div><div>Amul</div><div>10 mins</div></div><div>Amul Gold Milk</div></a><div><p>1 L</p></div></h3><div><span>₹83</span></div><button>Add</button></li>';
  const late = play(t, {
    provider: "bigbasket",
    ends: [1_000],
    page: (ms) => counter + (ms < 4_000 ? "" : card),
  });
  assert.equal(late.outcome, "found");
  assert.equal(late.count, 1);
  // Constructed pages that are broken or slow, each with the line on it.
  const beside = (html: string) => () => counter + html;
  for (const [name, page] of Object.entries({
    alone: beside(""),
    offline: beside("<p>You are offline. Check your network.</p>"),
    "no connection": beside("<p>No internet connection</p>"),
    "no products": beside("<p>Unable to load products. Try again.</p>"),
    oops: beside("<p>Oops! Something isn't right</p>"),
    "500": beside("<h1>500 Internal Server Error</h1>"),
    skeleton: beside('<ul><li class="skeleton"></li></ul>'),
    loading: beside("<p>Loading...</p>"),
    "a title only": beside("<h1>Results for milk</h1>"),
    "blank until 6 s": (ms: number) => (ms < 6_000 ? "" : counter),
    "cards at 24.5 s": (ms: number) => counter + (ms < 24_500 ? "" : card),
  })) {
    const run = play(t, { provider: "bigbasket", ends: [1_000], page });
    assert.equal(run.outcome, "unreadable", name);
    // Not in "Lowest", and the list and cart don't say it lacks the item.
    assert.equal(replied(run.result), false, name);
    assert.deepEqual(
      missingStores({ bigbasket: run.result }, ["bigbasket"]),
      [...COMPARED],
      name,
    );
  }
  for (const against of [
    "<p>Free delivery above ₹199</p>",
    "<p>Something went wrong</p>",
    "<p>Login to shop </p><p>Sign in for offers</p>",
  ])
    assert.equal(at("bigbasket", counter + against).outcome, "unreadable");
  // A page that came so late that the wait was cut short hasn't had its say.
  const cut = play(t, {
    provider: "bigbasket",
    ends: [storeTimeout("bigbasket") - 2_000],
    page: () => counter,
  });
  assert.equal(cut.outcome, "unreadable");
  assert.equal(at("zepto", "<div>\n0 Items\n</div>").outcome, "unreadable");
  assert.equal(
    at("bigbasket", "<div>\n10 Items\n</div>").outcome,
    "unreadable",
  );
});

test("a sign-up for offers by email that can be closed leaves a guest the prices", (t) => {
  const read = (words: string, button: string, more = "") =>
    play(t, {
      provider: "zepto",
      ends: [1_000],
      page: () =>
        `<div role="dialog"><p>${words}</p><input type="email" placeholder="Email address">${more}${button}</div>${listing("zepto", 2)}`,
    }).outcome;
  const close = '<button aria-label="Close">✕</button>';
  assert.equal(read("Sign up for offers", close), "found");
  assert.equal(
    read("Sign up for offers", "<button>No thanks</button>"),
    "found",
  );
  for (const [words, button, more] of [
    ["Sign up for offers", "<button>Sign up</button>"],
    ["Sign up for offers", '<button hidden aria-label="Close"></button>'],
    ["Sign in to continue", close],
    ["Sign in to see offers", close],
    ["Welcome", close],
    ["Sign up for offers", close, '<input type="tel">'],
    ["Sign up for offers", close, '<input type="password">'],
    ["Sign up for offers", close, '<input placeholder="Enter OTP">'],
    ["Sign up for offers", close, "<button>Continue with Google</button>"],
  ] as const)
    assert.equal(read(words, button, more), "login", words + button + more);
});

const phoneSheet =
  '<div role="dialog">Enter phone<input inputmode="numeric" maxlength="10"></div>';

test("no price counts behind a sheet that wants something typed, and it's never no matches", (t) => {
  for (const provider of everyStore)
    for (const [sheet, outcome] of [
      [phoneSheet, "unverified"],
      [
        '<div data-testid="phone-bottom-sheet"><p>Welcome</p><input maxlength="10"></div>',
        "unverified",
      ],
      [
        '<div aria-modal="true"><p>Enter PIN</p><input inputmode="numeric" maxlength="6"></div>',
        "unverified",
      ],
      [
        '<div role="dialog"><p>Enter the 4 digit code</p><div role="textbox"></div></div>',
        "unverified",
      ],
      [
        '<div role="dialog"><p>Verify your phone</p><button>1</button></div>',
        "unverified",
      ],
      [
        '<div role="dialog"><p>Welcome</p><iframe></iframe></div>',
        "unverified",
      ],
      // Words we can't judge, or none.
      ['<div role="dialog"><button>Continue</button></div>', "unverified"],
      ['<div role="dialog"><img alt=""></div>', "unverified"],
      [
        '<div role="dialog">App जारी रखें <button>जारी रखें</button></div>',
        "unverified",
      ],
      [
        '<div role="dialog">Offers for members <button>OK</button></div>',
        "unverified",
      ],
      // A field for a number or an email, or another way to sign in, is the proof.
      // Beside each other the words of two buttons run together.
      [
        '<div role="dialog">Get our app<button>Not now</button><button>Log in</button></div>',
        "login",
      ],
      [
        '<div role="dialog">Get our app<button>Not now</button><a href="#">Log in</a></div>',
        "login",
      ],
      [
        '<div role="dialog"><p>Your address book</p><input type="tel"></div>',
        "login",
      ],
      [
        '<div role="dialog"><p>Download our app. Send me the link</p><input type="tel"></div>',
        "login",
      ],
      [
        '<div role="dialog"><p>Subscribe to alerts</p><input type="tel"></div>',
        "login",
      ],
      [
        '<div role="dialog"><p>Enter your mobile number to continue</p><input type="tel"></div>',
        "login",
      ],
      ['<div role="dialog"><p>Welcome</p><input type="email"></div>', "login"],
      [
        '<div role="dialog"><button>Continue with Google</button></div>',
        "login",
      ],
      [
        '<div role="dialog"><p>We need your mobile number to show prices.</p><button>Use mobile number</button></div>',
        "login",
      ],
      [
        '<div role="dialog"><p>Get the app</p><button>Log in</button></div>',
        "login",
      ],
    ] as const)
      for (const count of cards[provider] ? [0, 2] : [0]) {
        const run = play(t, {
          provider,
          ends: [1_000],
          page: () => sheet + listing(provider, count),
        });
        const at = `${provider}, ${count} cards: ${sheet}`;
        assert.equal(run.outcome, outcome, at);
        assert.match(
          run.result.diagnostic ?? "",
          outcome === "login" ? / · not captured$/ : / · searchIncomplete$/,
          at,
        );
      }
});

test("a sheet over the page counts for as long as it's open", (t) => {
  const zepto = (page: (ms: number) => string) =>
    play(t, { provider: "zepto", ends: [1_000], page });
  const cards = listing("zepto", 2);
  assert.equal(zepto((ms) => (ms < 4_000 ? phoneSheet : "") + cards).count, 2);
  // It opens over cards that were seen, but not yet held steady.
  assert.equal(
    zepto((ms) => (ms > 1_500 ? phoneSheet : "") + cards).outcome,
    "unverified",
  );
  assert.equal(
    zepto(
      () =>
        '<div role="dialog"><p>Select your area</p><input placeholder="Search city or society"></div>' +
        cards,
    ).outcome,
    "location",
  );
});

test("a sheet that covers nothing leaves the prices, one over the middle or with a dimmed page doesn't", (t) => {
  const bar =
    '<div role="dialog"><p>Download our app</p><input type="tel"></div>';
  const read = (on: (y: number) => string | undefined, html = bar) =>
    play(t, {
      provider: "zepto",
      ends: [1_000],
      page: () => `${html}<i></i>${listing("zepto", 2)}`,
      on,
    });
  assert.equal(read(() => "a").count, 2);
  for (const html of [bar, bar.replace("role", 'aria-modal="true" role')])
    assert.equal(
      read((y) => (y > 700 ? "[role=dialog]" : "a"), html).count,
      2,
      html,
    );
  for (const [name, on] of [
    ["over the middle", (y: number) => (y > 300 ? "[role=dialog] p" : "a")],
    ["the page is dimmed", () => "i"],
  ] as const) {
    assert.equal(read(on).outcome, "login", name);
    const other = read(on, '<div role="dialog"><p>Welcome</p></div>');
    assert.equal(other.outcome, "unverified", name);
    // Nothing but an offer: a guest keeps the prices.
    const offer = read(on, '<div role="dialog"><p>Get our app</p></div>');
    assert.equal(offer.count, 2, name);
  }
});

test("a sign-in offer that covers nothing leaves a guest the prices, at every store", (t) => {
  const jiomart = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/live-jiomart-search.html",
        import.meta.url,
      ),
      "utf8",
    ),
  ).document.body.innerHTML;
  const offers = [
    "<p>Login for offers</p>",
    "<p>Sign in for free delivery</p><button>Not now</button>",
    '<p>Login for offers</p><input type="tel" placeholder="Phone number">',
  ];
  for (const provider of everyStore) {
    const products = provider === "jiomart" ? jiomart : listing(provider, 2);
    const read = (sheet: string, on: Play["on"], page = products) =>
      play(t, {
        provider,
        ends: [1_000],
        page: () => `${sheet}<i></i>${page}`,
        ...(on && { on }),
      });
    const free = read("", () => "body").count;
    assert.ok(free > 0, provider);
    for (const offer of offers) {
      const sheet = `<div role="dialog">${offer}</div>`;
      const at = `${provider}: ${offer}`;
      // A bar at the bottom edge, below the lowest of the nine points.
      const bar = (y: number) => (y > 700 ? "[role=dialog]" : "body");
      assert.equal(read(sheet, bar).count, free, at);
      assert.equal(read(sheet, bar, "").outcome, "unreadable", at);
      const modal = sheet.replace("role", 'aria-modal="true" role');
      assert.equal(read(modal, bar).count, free, at);
      // Over the middle, dimming the page or not measurable, it is a wall.
      for (const [html, on] of [
        [sheet, (y: number) => (y > 300 ? "[role=dialog] p" : "body")],
        [sheet, () => "i"],
        [sheet, undefined],
      ] as const)
        assert.equal(read(html, on).outcome, "login", at);
    }
    for (const secret of [
      '<input type="password">',
      '<input autocomplete="one-time-code">',
      '<input placeholder="Enter OTP">',
    ])
      assert.equal(
        read(`<div role="dialog">Login${secret}</div>`, () => "body").outcome,
        "login",
        provider + secret,
      );
    // The phone sheet over the page still stops every price.
    assert.equal(read(phoneSheet, () => "[role=dialog]").outcome, "unverified");
  }
});

test("a sign-in address that shows a check is a check", () => {
  const { document } = parseHTML(
    "<html><body><p>Verify you are human</p></body></html>",
  );
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  // The reader's own page check, as it is bundled into a page.
  const { buildSync } = require("esbuild") as typeof import("esbuild");
  const [script] = buildSync({
    entryPoints: [require.resolve("../page-state.ts")],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "reader",
  }).outputFiles;
  assert.equal(
    runInNewContext(`${script?.text}reader.pageState(0)`, {
      document,
      location: new URL("https://www.zepto.com/login"),
    }),
    "captcha",
  );
});

test("a lost location permission is a place prompt, not a refusal", (t) => {
  for (const provider of ["blinkit", "instamart", "flipkart-minutes"] as const)
    assert.equal(
      play(t, {
        provider,
        ends: [9_000],
        page: () =>
          '<div role="dialog">Location access denied. Select your delivery location</div>',
      }).outcome,
      "location",
      provider,
    );
  assert.equal(
    play(t, {
      provider: "blinkit",
      ends: [9_000],
      page: () =>
        "<p>Our systems have detected unusual traffic from your computer network.</p>",
    }).outcome,
    "captcha",
  );
});

test("a check beside products wins over them at every store", (t) => {
  for (const provider of ["blinkit", "zepto"] as const)
    assert.equal(
      play(t, {
        provider,
        ends: [9_000],
        page: () => `<p>Verify you are human</p>${listing(provider, 2)}`,
      }).outcome,
      "captcha",
      provider,
    );
});

test("a check seen once is the answer at once, though the products beside it stay", (t) => {
  for (const provider of [
    "blinkit",
    "zepto",
    "instamart",
    "flipkart-minutes",
  ] as const) {
    const run = play(t, {
      provider,
      ends: [1_000],
      page: (ms) =>
        (ms < 1_500 ? "<p>Verify you are human</p>" : "") +
        listing(provider, 2),
    });
    assert.equal(run.outcome, "captcha", provider);
    assert.ok(run.ms < 1_500, `${provider} at ${run.ms}`);
  }
});

test("a listing that only mentions a refusal keeps its prices", (t) => {
  for (const provider of ["blinkit", "zepto"] as const) {
    const run = play(t, {
      provider,
      ends: [9_000],
      page: () => `<p>Access denied</p>${listing(provider, 2)}`,
    });
    assert.equal(run.outcome, "found", provider);
  }
});

const bubble = "Re-check your address to see if we deliver to your location";

test("Instamart's address check is named once no cards came", (t) => {
  for (const end of [1_000, 9_000]) {
    const run = play(t, {
      provider: "instamart",
      ends: [end],
      page: () => `<div>${bubble}</div>`,
    });
    assert.equal(run.outcome, "location");
    // Only at the end: until then cards may still come.
    assert.ok(run.ms >= end + 9_000, `${run.ms}`);
  }
  const dialog = play(t, {
    provider: "instamart",
    ends: [1_000],
    page: () => `<div role="dialog">${bubble}</div>`,
  });
  assert.equal(dialog.outcome, "location");
  const beside = play(t, {
    provider: "instamart",
    ends: [1_000],
    page: () => `<div>${bubble}</div>${listing("instamart", 2)}`,
  });
  assert.equal(beside.outcome, "found");
  assert.equal(beside.count, 2);
  for (const [provider, html] of [
    ["instamart", "<p>Check your address book. We deliver fast</p>"],
    ["instamart", `<div hidden>${bubble}</div>`],
    ["instamart", `<div hidden role="dialog">${bubble}</div>`],
    ["zepto", `<div>${bubble}</div>`],
  ] as const)
    assert.equal(
      play(t, { provider, ends: [1_000], page: () => html }).outcome,
      "unreadable",
    );
});

test("prices on the page that nobody could read show in the technical line", (t) => {
  const read = (html: string) =>
    play(t, { provider: "instamart", ends: [1_000], page: () => html }).result;
  const unread = read("<div>Milk ₹30</div>");
  assert.equal(unread.status, "attention");
  assert.match(unread.diagnostic ?? "", / · 0 cards · \w+ · prices unread$/);
  assert.doesNotMatch(read("<p>Nothing here</p>").diagnostic ?? "", /unread/);
});

const placeholders = "<div><div></div><div></div></div>";

test("Instamart's prices are read when they come after a minute and more", (t) => {
  for (const cards of [21_000, 60_000, 100_000])
    for (const end of [1_000, 9_000, 30_000]) {
      const run = play(t, {
        provider: "instamart",
        late: true,
        begins: 3_000,
        ends: [end],
        page: (ms) =>
          ms < cards
            ? placeholders
            : listing("instamart", ms < cards + 500 ? 1 : 3),
      });
      const name = `ready ${end}, cards ${cards}: ${run.outcome} at ${run.ms}`;
      assert.equal(run.count, 3, name);
      assert.ok(run.ms >= cards && run.ms < Math.max(cards, end) + 6_000, name);
      assert.equal(run.posted, 1);
    }
});

test("Minutes' prices are read after either of its waits, 8 s for the page and 15 s in all", (t) => {
  for (const end of [1_000, 9_000]) {
    const run = play(t, {
      provider: "flipkart-minutes",
      late: true,
      ends: [end],
      page: (ms) =>
        ms < 40_000 ? placeholders : listing("flipkart-minutes", 2),
    });
    assert.equal(
      run.outcome,
      "found",
      `ready ${end}: ${run.result.diagnostic}`,
    );
    assert.equal(run.count, 2);
    assert.ok(run.ms >= 40_000 && run.ms < 46_000, `${run.ms}`);
  }
});

test("a layer over a slow page is no answer: its prices are read once it is gone", (t) => {
  for (const provider of ["instamart", "flipkart-minutes"] as const)
    for (const end of [1_000, 9_000]) {
      const run = play(t, {
        provider,
        late: true,
        ends: [end],
        page: (ms) =>
          ms < 40_000
            ? `<p>Milk</p><i></i>${placeholders}`
            : listing(provider, 2),
        on: () => "i",
      });
      const name = `${provider}, ready ${end}: ${run.outcome} at ${run.ms}`;
      assert.equal(run.count, 2, name);
      assert.ok(run.ms >= 40_000 && run.ms < 47_000, name);
    }
});

test("placeholders are never an answer, and a late page is read until its last moment only", (t) => {
  const run = play(t, {
    provider: "instamart",
    late: true,
    ends: [1_000],
    page: () => placeholders,
  });
  assert.equal(run.outcome, "timed_out");
  assert.equal(run.ms, LATE_PAGE_MS);
  assert.equal(run.posted, 0);
  assert.ok((run.reads.at(-1) ?? 0) <= LATE_PAGE_MS);
  const between = (from: number, to: number) =>
    new Set(run.reads.filter((ms) => ms >= from && ms < to)).size;
  // Twice a second for the first 13 s, then once in 3 s.
  assert.ok(between(2_000, 12_000) >= 19, `${between(2_000, 12_000)}`);
  assert.ok(between(20_000, 50_000) <= 11, `${between(20_000, 50_000)}`);
  assert.ok(between(20_000, 50_000) >= 9);
});

test("a closed late page is not read again", (t) => {
  const run = play(t, {
    provider: "instamart",
    late: true,
    ends: [1_000],
    page: () => placeholders,
    each: (ms) => {
      if (ms === 40_000) closeLatePage();
    },
  });
  assert.equal(run.ms, 40_000);
  assert.equal(run.outcome, "timed_out");
  assert.ok((run.reads.at(-1) ?? 0) <= 40_000);
});

test("a page that hasn't begun at its limit still counts when it comes, and ends at twice its limit if it doesn't", (t) => {
  for (const [ends, outcome] of [
    [30_000, "found"],
    [41_000, "timed_out"],
  ] as const) {
    const run = play(t, {
      provider: "instamart",
      late: true,
      ends: [ends],
      page: () => listing("instamart", 2),
    });
    assert.equal(run.outcome, outcome);
    if (outcome === "found") assert.ok(run.ms < 33_000, `${run.ms}`);
    else assert.equal(run.ms, 40_000);
  }
});

test("a check, a refusal or a sign-in ends a late page at once", (t) => {
  for (const [html, outcome] of [
    ["<p>Verify you are human</p>", "captcha"],
    ["<p>Access denied</p>", "blocked"],
    ['<div role="dialog">Log in to continue</div>', "login"],
  ] as const) {
    const run = play(t, {
      provider: "instamart",
      late: true,
      ends: [1_000],
      page: (ms) => (ms < 50_000 ? placeholders : html),
    });
    assert.equal(run.outcome, outcome);
    assert.ok(run.ms < 53_500, `${run.ms}`);
  }
});

test("another store's late page without products is settled after its whole wait", (t) => {
  const run = play(t, {
    provider: "zepto",
    late: true,
    ends: [15_000],
    page: () => "<p>Nothing here</p>",
  });
  assert.equal(run.outcome, "unreadable");
  assert.ok(run.ms > 20_000 && run.ms <= 15_000 + settleMs("zepto") + 1_000);
});

test("the development log names the sign-in rule and what stood on the page, without a word of it", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  const facts = (html: string) => {
    lines.length = 0;
    play(t, {
      provider: "instamart",
      ends: [1_000],
      page: () => `${html} <p>Hello Private Person</p>`,
    });
    return lines.map((line) => / · sign-in: (.*?) · loads/.exec(line)?.[1]);
  };
  const wall = "<p>Log in to continue</p>";
  assert.deepEqual(facts(wall), [], "nothing outside development");
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  for (const [html, expected] of [
    [wall, "words"],
    ['<input type="password">', "field field unread"],
    [
      '<div role="dialog">Log in<input type="tel"></div>',
      "sheet sheet field unread",
    ],
    ['<div role="dialog"><input type="tel"></div>', "sheet sheet field unread"],
    ['<div role="dialog">Sign in</div>', "sheet sheet unread"],
    ["<p>Log in</p> <p>Log in</p> <p>₹30</p>", "offers rupee"],
    [
      '<div role="dialog">Your address. Log in</div>',
      "none sheet unread address",
    ],
    [phoneSheet, "covered sheet unread"],
    ["<p>Nothing here</p>", "none"],
    ["<h1>Something went wrong</h1>", "none broken"],
  ] as const) {
    assert.deepEqual(facts(html), [expected], html);
    assert.doesNotMatch(lines.join(), /private|your address|nothing here/i);
  }
  // Products need no such line.
  assert.deepEqual(facts(listing("instamart", 2)), [undefined]);
});

test("the development log says how often a page loaded and its last error status", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const search = () =>
    startSearch({
      query: "private",
      connected: ["instamart"],
      mount: () => {},
      update: () => {},
      done: () => {},
    });
  const url = "https://www.swiggy.com/instamart/search?query=private";
  search();
  t.mock.timers.tick(20_000);
  const loaded = search();
  loaded.event("instamart", { type: "loading", url });
  loaded.event("instamart", { type: "loading", url });
  t.mock.timers.tick(20_000);
  const refused = search();
  refused.event("instamart", { type: "loading", url });
  refused.event("instamart", { type: "error", url, statusCode: 503 });
  assert.deepEqual(lines, [
    "[thriftto-search] instamart: www.swiggy.com/instamart/search · timeout · 20000 ms · 0 cards · no response · loads 0",
    "[thriftto-search] instamart: www.swiggy.com/instamart/search · timeout · 20000 ms · 0 cards · no response · loads 2",
    "[thriftto-search] instamart: www.swiggy.com/instamart/search · error · 0 ms · 0 cards · not parsed · loads 1 · status 503",
  ]);
});

test("JioMart's own question for a place counts with products behind it", () => {
  const { buildSync } = require("esbuild") as typeof import("esbuild");
  const [script] = buildSync({
    entryPoints: [require.resolve("../page-state.ts")],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "reader",
  }).outputFiles;
  const read = (
    html: string,
    found: number,
    url = "https://www.jiomart.com/products?q=milk",
  ) => {
    const { document } = parseHTML(`<html><body>${html}</body></html>`);
    Object.defineProperty(document.body, "innerText", {
      get: () => document.body.textContent,
    });
    return runInNewContext(`${script?.text}reader.pageState(${found})`, {
      document,
      location: new URL(url),
      URL,
      innerWidth: 390,
      innerHeight: 844,
    });
  };
  const products = "<main><article>Sample Milk 500 ml ₹29</article></main>";
  const ask = (button = "<button><svg></svg> Select manually</button>") =>
    `<div><h2>Select your location</h2><p>Please enable location permission</p>${button}<button>Use my location</button></div>`;
  assert.equal(read(products + ask(), 14), "location");
  assert.equal(read(products + ask(), 0), "location");
  assert.equal(read(products, 14), "ok");
  // Only one half of it, a closed one, or another store's page.
  assert.equal(read(`<p>Select your location</p>${products}`, 14), "ok");
  assert.equal(read(`<button>Select manually</button>${products}`, 14), "ok");
  assert.equal(
    read(products + ask("<button hidden>Select manually</button>"), 14),
    "ok",
  );
  assert.equal(
    read(products + ask(), 14, "https://www.zepto.com/search?query=milk"),
    "ok",
  );
});

test("a window over JioMart's results that speaks of a place gets five seconds to go, its own question none", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  const cards = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/live-jiomart-search.html",
        import.meta.url,
      ),
      "utf8",
    ),
  ).document.body.innerHTML;
  const read = (
    page: (ms: number) => string,
    provider: Provider = "jiomart",
  ) => {
    lines.length = 0;
    const { ms, outcome, count } = play(t, { provider, ends: [1_000], page });
    const facts = lines.map((line) => / · sign-in: (.*?) · /.exec(line)?.[1]);
    return { ms, outcome, count, facts: facts[0] };
  };
  const usual = read(() => cards);
  assert.ok(usual.count > 0);
  assert.equal(usual.facts, undefined);
  const windows = {
    place: '<div role="dialog">Select delivery location</div>',
    advert:
      '<div role="dialog">Get the JioMart app for offers at your location</div>',
    other: '<div role="dialog">Updating your location</div>',
  };
  for (const [what, sheet] of Object.entries(windows)) {
    // The products may come with the window, or only once it is gone.
    for (const behind of ["", cards]) {
      const { outcome, count, facts } = read((ms) =>
        ms < 4_000 ? sheet + behind : ms < 4_500 && !behind ? "" : cards,
      );
      assert.deepEqual([outcome, count], [usual.outcome, usual.count], what);
      assert.match(facts ?? "", new RegExp(`window-${what}$`));
    }
    // It stays: no price from behind it, and the end is today's.
    const stays = read(() => sheet + cards);
    assert.deepEqual([stays.outcome, stays.count], ["location", 0], what);
    assert.ok(stays.ms >= 6_000 && stays.ms < 7_000, `${stays.ms}`);
    assert.equal(stays.facts, `none sheet unread address window-${what}`);
  }
  const question =
    '<div role="dialog"><h2>Select your location</h2><button>Select manually</button></div>';
  const asked = read(() => question + cards);
  assert.deepEqual([asked.outcome, asked.count], ["location", 0]);
  assert.ok(asked.ms < 2_000, `${asked.ms}`);
  assert.equal(asked.facts, "none sheet unread address window-question");
  // It may also follow another window.
  const later = read((ms) => (ms < 3_000 ? windows.other : question) + cards);
  assert.equal(later.outcome, "location");
  assert.ok(later.ms < 4_000, `${later.ms}`);
  // A check on such a window is a check, at once.
  const check = read(
    () => '<div role="dialog">Your location. Are you a robot?</div>',
  );
  assert.equal(check.outcome, "captcha");
  assert.ok(check.ms < 2_000);
  for (const provider of everyStore) {
    if (provider === "jiomart") continue;
    const { ms, outcome, facts } = read(() => windows.other, provider);
    assert.equal(outcome, "location", provider);
    assert.ok(ms < 3_000, `${provider} ${ms}`);
    // Blinkit's numbers may follow.
    assert.match(
      facts ?? "",
      /^none sheet unread address(?: ready-|$)/,
      provider,
    );
  }
});

test("JioMart's advert for its app over the results is closed by its own cross, once, and proves nothing", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  const cards = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/live-jiomart-search.html",
        import.meta.url,
      ),
      "utf8",
    ),
  ).document.body.innerHTML;
  const area = { pin: "560001", locality: "Sample Nagar, Bengaluru" };
  // The words are ours; it has an offer, a line about signing in and one about addresses, as the real one.
  const advert = (more = "", title = "Get the JioMart app") =>
    `<div role="dialog"><button class="AppDownloadSheet__closeBtn" aria-label="Close"></button><h2>${title}</h2><p>5% back on each order</p><button>Download the app now</button><a>Continue on web</a><p>Sign in to use your saved addresses</p>${more}</div>`;
  // The page's own strip for the app has a cross as well.
  const strip =
    '<div><b>Get the App</b><button aria-label="Close" id="strip"></button><button>Use app</button></div>';
  const read = (
    /** Since the cross was pressed, or undefined. */
    page: (since: number | undefined, ms: number) => string,
    provider: Provider = "jiomart",
  ) => {
    lines.length = 0;
    const presses: string[] = [];
    let now = 0;
    let at: number | undefined;
    const { ms, outcome, count, result } = play(t, {
      provider,
      ends: [1_000],
      area,
      page: (ms) => {
        now = ms;
        return strip + page(at === undefined ? undefined : ms - at, ms);
      },
      pressed: (control) => {
        presses.push(control.className || control.id || control.localName);
        at ??= now;
      },
    });
    const facts = lines.map((line) => / · sign-in: (.*?) · /.exec(line)?.[1]);
    assert.doesNotMatch(lines.join(), /saved addresses|5% back|Sample Nagar/);
    return { ms, outcome, count, presses, facts: facts[0], result };
  };
  const cross = ["AppDownloadSheet__closeBtn"];
  const usual = read(() => cards);
  assert.ok(usual.count > 0);
  assert.deepEqual(usual.presses, []);
  // The products stand behind it, or come only once it is gone. It may need a moment to go.
  for (const page of [
    (since?: number) => (since === undefined ? advert() + cards : cards),
    (since?: number) =>
      since === undefined ? advert() : since < 1_500 ? "" : cards,
    (since?: number) => ((since ?? 0) < 900 ? advert() + cards : cards),
  ]) {
    const { outcome, count, presses, facts } = read(page);
    assert.deepEqual([outcome, count], [usual.outcome, usual.count]);
    assert.deepEqual(presses, cross);
    assert.match(facts ?? "", /advert-closed page-same$/);
  }
  // Its last line may be text or a link: it is never pressed, and nothing else gets by with it.
  const line = "Sign in for saved addresses and faster checkout";
  for (const [html, kind] of [
    [`<p>${line}</p>`, "text"],
    [`<a href="/login">${line}</a>`, "link"],
  ] as const) {
    const { outcome, count, presses, facts } = read((since) =>
      since === undefined ? advert(html) + cards : cards,
    );
    assert.deepEqual([outcome, count], [usual.outcome, usual.count], kind);
    assert.deepEqual(presses, cross, kind);
    assert.match(
      facts ?? "",
      new RegExp(`advert-closed line-${kind} page-same$`),
    );
  }
  const ends = (page: Parameters<typeof read>[0]) => {
    const { outcome, count, presses, facts } = read(page);
    assert.deepEqual([outcome, count], ["location", 0]);
    return { presses, facts: facts ?? "" };
  };
  // It doesn't go, or it comes back: no second press, and no price.
  for (const page of [
    () => advert() + cards,
    (since?: number) =>
      since === undefined || since > 700 ? advert() + cards : cards,
  ]) {
    const { presses, facts } = ends(page);
    assert.deepEqual(presses, cross);
    assert.match(facts, /window-advert advert-left$/);
  }
  // Anything else on it is the user's to answer. The log names its kind and number.
  for (const [more, named] of [
    ['<input type="text" placeholder="Pincode">', "field1"],
    ['<input type="checkbox">', "box1"],
    ["<button>Select manually</button>", "button1"],
    ["<div>Use my location</div>", "button1"],
    ["<button>Sign in</button>", "button1"],
    ['<button>Later</button><a href="/x">More</a>', "button1 link1"],
    ["<button></button>", "button1"],
    [`<a href="/login">${line}</a><a href="/x">More</a>`, "link1"],
  ] as const) {
    const { presses, facts } = ends(() => advert(more) + cards);
    assert.deepEqual(presses, [], more);
    assert.match(facts, new RegExp(`advert-left ${named}$`), more);
  }
  // A cross that can't be told from a control around it, or that holds more itself.
  for (const [from, to] of [
    ['aria-label="Close"></button>', `>${line}</button>`],
    [/(<button class.*?<\/button>)/, '<a href="/login">$1</a>'],
  ] as const) {
    const joined = advert().replace(from, to);
    assert.notEqual(joined, advert());
    assert.deepEqual(ends(() => joined + cards).presses, []);
  }
  const other = ends(() => advert("", "Set your address") + cards);
  assert.deepEqual(other.presses, []);
  assert.doesNotMatch(other.facts, /advert-/);
  // Behind it the same rules count: another place in the header, a question for a place, no quick delivery, a check.
  const behind = (page: string) =>
    read((since) => (since === undefined ? advert() : "") + page);
  const header =
    '<header><div class="DeliverySection__addressCntAndDropdown">Example Park 500001</div></header>';
  for (const page of [
    header + cards,
    `<h2>Select your location</h2><button>Select manually</button>${cards}`,
    cards
      .replaceAll("cardWrapper quickDelivery", "cardWrapper")
      .replaceAll("Delivery Before 8:00 AM", "Delivery in 2 days"),
  ]) {
    const { result, count, presses } = behind(page);
    const plain = read(() => page);
    assert.equal(count, 0);
    assert.deepEqual(presses, cross);
    assert.deepEqual(
      { ...result, diagnostic: "" },
      { ...plain.result, diagnostic: "" },
    );
  }
  const check = read(() => `${advert()}<p>Are you a robot?</p>`);
  assert.equal(check.outcome, "captcha");
  assert.deepEqual(check.presses, []);
  // Without a word that hides the prices it stays, and no other store's page is touched.
  const harmless =
    '<div role="dialog"><button class="AppDownloadSheet__closeBtn"></button>Get the JioMart app</div>';
  assert.deepEqual(read(() => harmless + cards).presses, []);
  assert.deepEqual(read(() => advert(), "zepto").presses, []);
});

test("JioMart's header that asks for a place on a page ready only after 24 seconds is answered before the limit", (t) => {
  const cards = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/live-jiomart-search.html",
        import.meta.url,
      ),
      "utf8",
    ),
  ).document.body.innerHTML;
  const page = (header: string, rest = "") =>
    `<header><div class="DeliverySection__addressCntAndDropdown">${header}</div></header>${rest}`;
  const read = (html: (ms: number) => string) =>
    play(t, { provider: "jiomart", ends: [24_000], page: html });
  const asks = "Select your location";
  for (const first of [page(asks), page(asks, cards)]) {
    const { outcome, count, ms } = read((ms) =>
      ms < 26_000 ? first : page("Delivery to: Gurugram 122002", cards),
    );
    assert.equal(outcome, "found");
    assert.ok(count > 0);
    assert.ok(ms < 30_000, `${ms}`);
    const stays = read(() => first);
    assert.equal(stays.count, 0);
    assert.notEqual(stays.outcome, "timed_out");
    assert.ok(stays.ms < 30_000, `${stays.ms}`);
  }
});

/**
 * A card of Blinkit's search as read on 24 December 2026, names of elements and shapes only: a number as its id, no link.
 */
const blinkitCard = (id: number, name: string, pack: string, price: number) =>
  `<div data-pf="reset"><div data-pf="reset" class="tw-relative tw-flex tw-h-full tw-flex-col" role="button" tabindex="0" id="${id}">
    <div data-pf="reset"><div data-pf="reset"><img data-pf="reset"></div></div>
    <div data-pf="reset" class="tw-w-full tw-px-3"><div data-pf="reset"><div data-pf="reset" class="tw-uppercase">8 mins</div></div>
      <div data-pf="reset"><div data-pf="reset" class="tw-line-clamp-2">${name}</div></div>
      <div data-pf="reset"><div data-pf="reset" class="tw-line-clamp-1">${pack}</div></div>
      <div data-pf="reset"><div data-pf="reset" class="tw-font-semibold">₹${price}</div>
        <div data-pf="reset" role="button" tabindex="0"><div data-pf="reset">ADD</div></div></div></div></div></div>`;
const blinkitLists = {
  milk: [1, 2, 3]
    .map((n) => blinkitCard(23_000 + n, `Sample Milk ${n}`, "500 ml", 30 + n))
    .join(""),
  eggs: [1, 2, 3]
    .map((n) => blinkitCard(45_000 + n, `Table White ${n}`, "10 pcs", 110 + n))
    .join(""),
};
/** A window of Blinkit's: its library lays it into the body, which it marks as hidden. */
const blinkitWindow = (inside: string) =>
  `<div class="ReactModalPortal"><div class="ReactModal__Overlay"><div class="ReactModal__Content" role="dialog" aria-modal="true">${inside}</div></div></div>`;
const blinkitApp = `<p>Get the blinkit app</p> <button>Download the app now</button> <a>Continue on web</a>`;

for (const [what, cards] of Object.entries(blinkitLists))
  test(`Blinkit's ${what} are read behind the advert for its app, for which it marks its whole page as hidden`, (t) => {
    // The advert was seen 7 s after the opening. It may stand before the cards, come after them, and stay or go.
    for (const [end, from, to, come] of [
      [1_000, 7_000, Infinity, 0],
      [1_000, 7_000, Infinity, 8_000],
      [1_000, 1_500, Infinity, 0],
      [1_000, 1_500, 5_000, 3_000],
      [14_000, 7_000, Infinity, 0],
      [17_500, 7_000, Infinity, 0],
      [17_500, 7_000, Infinity, 24_000],
      [17_500, 19_000, 20_000, 22_000],
    ] as const) {
      const open = (ms: number) => ms >= from && ms < to;
      const run = play(t, {
        provider: "blinkit",
        late: true,
        begins: 1_000,
        ends: [end],
        marked: open,
        page: (ms) =>
          `<p>Free delivery above ₹199</p>${ms >= come ? cards : ""}${open(ms) ? blinkitWindow(blinkitApp) : ""}`,
      });
      const name = `ready ${end}, advert ${from} to ${to}, cards ${come}: ${run.outcome} at ${run.ms}`;
      assert.equal(run.count, 3, name);
      assert.ok(run.ms <= Math.max(end, come) + 2_500, name);
    }
  });

test("Blinkit's products count on a page as slow as the real one was", (t) => {
  // "Eggs", 24 Dec: given up after 25.8 s, which is 8 s after its document's end.
  const eggs = play(t, {
    provider: "blinkit",
    late: true,
    begins: 1_000,
    ends: [17_800],
    page: (ms) => (ms < 27_000 ? "<p>₹50</p>" : blinkitLists.eggs),
  });
  assert.equal(eggs.count, 3, `${eggs.outcome} at ${eggs.ms}`);
  assert.ok(eggs.ms <= 29_000, `${eggs.ms}`);
});

test("Blinkit's page that ends after 15 s counts, though another store's has the one place for late ones", (t) => {
  const release = takeLatePlace(() => {});
  assert.ok(release);
  const milk = play(t, {
    provider: "blinkit",
    late: true,
    begins: 1_000,
    ends: [17_000],
    page: () => blinkitLists.milk,
  });
  release();
  assert.equal(milk.count, 3, `${milk.outcome} at ${milk.ms}`);
});

test("Blinkit's longer limit delays no check, refusal, sign-in field or question about the address", (t) => {
  for (const [html, outcome] of [
    ["<p>Are you a robot?</p>", "captcha"],
    ["<p>Access denied</p>", "blocked"],
    ['<input type="password">', "login"],
    ["<p>Select your delivery location</p>", "location"],
    ['<div role="dialog">Select your delivery location</div>', "location"],
  ] as const) {
    const run = play(t, {
      provider: "blinkit",
      late: true,
      begins: 500,
      ends: [1_000],
      page: () => html,
    });
    assert.equal(run.outcome, outcome, html);
    assert.ok(run.ms <= 3_000, `${html} at ${run.ms}`);
  }
});

test("behind any other window under Blinkit's mark no price counts, and what it asks for is told", (t) => {
  // Before the cards are read, or while they are.
  for (const [inside, outcome] of [
    [
      '<h2>Select your Location</h2><input placeholder="search delivery location">',
      "location",
    ],
    ["<p>Use current location</p>", "location"],
    ['<p>Log in to continue</p><input type="tel">', "login"],
    ["<p>Something new</p><button>Go</button>", "unverified"],
    ["", "unverified"],
    // The advert's words with something else that wants the user, or only some of them.
    [`${blinkitApp}<p>Select your delivery location</p>`, "location"],
    [`${blinkitApp}<input type="text">`, "unverified"],
    [`${blinkitApp}<button>Sign in</button>`, "login"],
    [blinkitApp.replace("Continue on web", "Accept"), "unverified"],
    ["<p>Are you a robot?</p>", "captcha"],
    ["<p>Access denied</p>", "blocked"],
  ] as const)
    for (const beside of ["", blinkitWindow(blinkitApp)])
      for (const from of [0, 1_500]) {
        const run = play(t, {
          provider: "blinkit",
          late: true,
          ends: [1_000],
          marked: (ms) => ms >= from,
          page: (ms) =>
            blinkitLists.milk +
            (ms >= from ? beside + blinkitWindow(inside) : ""),
        });
        const name = `${inside}, from ${from}, ${beside && "beside the advert"}`;
        assert.equal(run.outcome, outcome, name);
        assert.equal(run.count, 0, name);
        // A window in words we don't know may still go: it gets the whole wait. The others are told as soon as before.
        const latest = outcome === "unverified" ? 24_500 : 9_500;
        assert.ok(run.ms <= latest, `${name} at ${run.ms}`);
      }
  const none = play(t, {
    provider: "blinkit",
    ends: [1_000],
    marked: () => true,
    page: () => blinkitLists.milk,
  });
  assert.equal(none.outcome, "unverified", "a mark without a window we know");
});

test("a window of Blinkit's that goes again costs no price, also on a slow page", (t) => {
  for (const [end, from, to] of [
    [1_000, 1_000, 6_000],
    [1_000, 1_500, 4_000],
    [17_500, 7_000, 21_000],
  ] as const) {
    const open = (ms: number) => ms >= from && ms < to;
    const run = play(t, {
      provider: "blinkit",
      late: true,
      begins: 1_000,
      ends: [end],
      marked: open,
      page: (ms) =>
        blinkitLists.eggs +
        (open(ms) ? blinkitWindow("<p>One moment</p>") : ""),
    });
    assert.equal(run.count, 3, `${end}, ${from} to ${to}: ${run.outcome}`);
    assert.ok(run.ms >= to && run.ms < to + 3_000, `${run.ms}`);
  }
});

test("under a mark on the whole body the other stores are read as before", (t) => {
  for (const [provider, count] of [
    ["zepto", 0],
    ["instamart", 2],
    ["bigbasket", 0],
    ["flipkart-minutes", 0],
  ] as const) {
    const run = play(t, {
      provider,
      ends: [1_000],
      marked: () => true,
      page: () => listing(provider, 2) + blinkitWindow(blinkitApp),
    });
    assert.equal(run.count, count, provider);
  }
});

test("the development log says why Blinkit's page showed no cards, in numbers and fixed words only", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  const line = (options: Partial<Play>) => {
    lines.length = 0;
    play(t, {
      provider: "blinkit",
      late: true,
      ends: [1_000],
      page: () => "",
      ...options,
    });
    assert.doesNotMatch(lines.join(), /private|199|free delivery/i);
    return lines[0] ?? "";
  };
  const numbers = (text: string) =>
    text.replace(/^.* · sign-in: /, "").replace(/ · loads.*$/, "");
  assert.equal(
    numbers(
      line({
        page: () =>
          '<p>Private Person</p><p>Free delivery above ₹199</p><a href="/cart">₹50</a>',
      }),
    ),
    "none rupee ready-0 loading hidden undrawn 0x0 cards-0 skipped-0 asked-none came-none rows-none basket-1 other-1",
  );
  assert.match(
    line({
      marked: () => true,
      page: () => blinkitLists.milk + blinkitWindow("<p>Private</p>"),
    }),
    /covered sheet marked unread ready-\d+ .* cards-3 skipped-3 /,
  );
  // Told with prices too, where the page is marked: that is the state in question.
  assert.match(
    line({
      marked: () => true,
      page: () => blinkitLists.milk + blinkitWindow(blinkitApp),
    }),
    /3 cards .* marked .* cards-3 skipped-3 /,
  );
  // Without a word from the reader: had the page begun at all?
  assert.match(line({ ends: [200_000] }), / · no response · loads 0$/);
  assert.match(
    line({ ends: [200_000], begins: 3_000 }),
    / · no response · page had begun · loads 0$/,
  );
});

test("the development log says what BigBasket's cards tell of their delivery, before and after a scroll", (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => lines.push(line));
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  const card = (n: number, badge: string) =>
    (cards.bigbasket?.(n) ?? "").replace("<div>10 mins</div>", badge);
  const header =
    "<header><button>Delivers in 6 mins Private Lane 26A, 122002</button></header><p>Private Person</p>";
  const badges = [
    "<div>\u26a16 mins</div>",
    '<img alt="Express" src="https://www.bbassets.com/static/bbnow-6min.svg?u=99">',
    "<div><b>6</b> <i>mins</i></div>",
    '<div aria-label="Private 10 hrs"></div>',
    "<div>Tomorrow, 7 AM - 9 AM</div>",
  ];
  const look = (options: Partial<Play>) => {
    lines.length = 0;
    const run = play(t, {
      provider: "bigbasket",
      late: true,
      ends: [1_000],
      page: () => "",
      debug: () => {},
      ...options,
    });
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines.join(), /private|lane|26a|122002|sample|99/i);
    const [, now, waited, scrolled] =
      / · delivery: read-.*? now: (.*) waited: (.*) scrolled: (.*) · loads/.exec(
        lines[0] ?? "",
      ) ?? [];
    return { run, now, waited, scrolled, line: lines[0] ?? "" };
  };

  let down = false;
  const mixed = look({
    page: () =>
      header +
      badges
        .concat(down ? "<div>10 mins</div>" : [])
        .map((badge, i) => card(i + 1, badge))
        .join(""),
    debug: () => {
      down = true;
    },
  });
  assert.equal(
    mixed.now,
    "cards-5 quick-0 minutes-3 hours-1 later-1 none-0 words [ text * 6 mins x1 ] [ alt express x1 ] [ icon bbnow - 6min . svg x1 ] [ split 6 mins x1 ] [ text mins x1 ] [ aria … 10 hrs x1 ] [ text tomorrow , 7 am - 9 am x1 ] switch [ button delivers in 6 mins … , … ]",
  );
  assert.equal(mixed.waited, mixed.now);
  assert.match(mixed.scrolled ?? "", /^cards-6 quick-1 minutes-3 /);

  // A time that comes even after the wait for it, on a page that was slow already.
  const tabs =
    '<button role="tab" aria-selected="true">Slot delivery</button><button role="tab">bbnow</button>';
  const late = look({
    ends: [6_000],
    page: (ms) =>
      ms < 27_000
        ? ""
        : tabs + card(1, ms < 54_000 ? "" : "<div>10 mins</div>"),
  });
  assert.match(late.line, / · delivery: read-\d+ first-21\d\d\d now: /);
  assert.equal(
    late.now,
    "cards-1 quick-0 minutes-0 hours-0 later-0 none-1 words-none switch [ tab-on slot delivery ] [ tab bbnow ]",
  );
  assert.match(late.waited ?? "", /^cards-1 quick-1 .* \[ text 10 mins x1 \]/);
  // The looks change no answer.
  assert.equal(late.run.outcome, "quickService");

  // On a slow phone the looks take longer than what is left: the first one has asked for more time.
  const slow = look({
    page: () => card(1, ""),
    slow: 1_500,
  });
  assert.equal(slow.run.outcome, "quickService");
  const read = Number(/read-(\d+)/.exec(slow.line)?.[1]) + 1_000;
  assert.ok(read > 26_000 && read < 28_800, `${read}`);

  // Nothing of it for the user.
  assert.doesNotMatch(captureScript, /scrolled|superfast|waited:/);
  play(t, {
    provider: "bigbasket",
    late: true,
    ends: [1_000],
    page: () => card(1, ""),
  });
  assert.doesNotMatch(lines.at(-1) ?? "", /delivery:/);
  Reflect.deleteProperty(globalThis, "__DEV__");
  lines.length = 0;
  play(t, {
    provider: "bigbasket",
    late: true,
    ends: [1_000],
    page: () => card(1, ""),
    debug: () => {},
  });
  assert.deepEqual(lines, []);
});

test("a house number is no time in the development log", () => {
  const { document } = parseHTML(
    "<html><body><button>Delivery 12 H Block 7 m</button></body></html>",
  );
  assert.match(
    deliveryTrace(document as unknown as Document),
    / switch \[ button delivery … \]$/,
  );
  for (const line of ["text 12 h", "text 12h", "text 7m"])
    assert.equal(safeDelivery(line), false);
});

test("a delivery line with any other word is not taken", () => {
  assert.ok(safeDelivery("now: cards-5 words [ text 6 mins x2 ] switch-none"));
  for (const line of ["now: Private", "text 122002", "text 6 mins\nLane", 5])
    assert.equal(safeDelivery(line), false);
});

test("BigBasket's cards that come late get time for their minutes too", (t) => {
  const provider = "bigbasket";
  // The place stands, every card has its price; only the "10 mins" on them follows 2 s later.
  for (const late of [false, true])
    for (const cardsAt of [2_000, 7_000, 9_000, 14_000, 20_000]) {
      const run = play(t, {
        provider,
        late,
        ends: [1_000],
        page: (ms) =>
          ms < cardsAt
            ? "<main></main>"
            : ms < cardsAt + 2_000
              ? listing(provider, 2).replaceAll("10 mins", "")
              : listing(provider, 2),
      });
      assert.equal(run.outcome, "found", `cards after ${cardsAt} ms`);
      assert.equal(run.count, 2, `cards after ${cardsAt} ms`);
    }
});

test("BigBasket's cards that are only for later give no price, early or late, and wait little longer", (t) => {
  const provider = "bigbasket";
  // Their minutes may come until the page's second list stands there. Without a place to stay open, the app's limit ends a page before that.
  for (const [cardsAt, answered, late, outcome] of [
    [2_000, 12_000, false, "quickService"],
    [9_000, 19_000, false, "quickService"],
    [22_000, 32_000, true, "quickService"],
    [22_000, 30_000, false, "quickService"],
  ] as const) {
    const run = play(t, {
      provider,
      late,
      begins: 1_000,
      ends: [1_000],
      refetched: cardsAt + 4_500,
      page: (ms) =>
        ms < cardsAt
          ? "<main></main>"
          : listing(provider, 2).replaceAll("10 mins", "Tomorrow"),
    });
    assert.equal(run.outcome, outcome, `cards after ${cardsAt} ms`);
    assert.ok(run.ms <= answered, `cards after ${cardsAt} ms: ${run.ms}`);
    t.diagnostic(`${cardsAt} -> ${run.ms}`);
  }
});

/** BigBasket's cards of one list: what stands where the minutes do, and what each price begins with. */
const bigbasketList = (badge: string, price: string, count = 5) =>
  listing("bigbasket", count)
    .replaceAll("10 mins", badge)
    .replaceAll("₹2", `₹${price}`);
const pricesOf = ({ result }: { result: StoreResult }) =>
  result.status === "found" ? result.items.map((item) => item.priceInr) : [];

test("BigBasket's page asks for its cards again: the minutes that replace the hours count, with their own prices", (t) => {
  // The page's own second list comes about 6.5 s after its document, on a slow phone later: here 10 s and more.
  for (const fresh of [11_000, 11_700, 12_500])
    for (const between of ["", "none"]) {
      const run = play(t, {
        provider: "bigbasket",
        ends: [1_000],
        page: (ms) =>
          ms < 1_700
            ? bigbasketList("", "2")
            : ms < fresh - 500
              ? bigbasketList("2 hrs", "2")
              : ms < fresh
                ? between
                  ? ""
                  : bigbasketList("2 hrs", "2")
                : bigbasketList("5 mins", "3"),
      });
      const at = `minutes after ${fresh} ms, ${between || "hours"} before`;
      assert.equal(run.outcome, "found", at);
      assert.deepEqual(pricesOf(run), ["31", "32", "33", "34", "35"], at);
      assert.ok(run.ms <= fresh + 2_250, `${at}: ${run.ms}`);
    }
});

test("BigBasket's document that comes just before the app's limit, or after it, still gets its second list", (t) => {
  for (const end of [25_000, 35_000])
    for (const badge of ["2 hrs", ""]) {
      const at = `document at ${end} ms, first cards: ${badge || "no time"}`;
      const first = bigbasketList(badge, "2");
      const page: Omit<Play, "page"> = {
        provider: "bigbasket",
        late: true,
        begins: 1_000,
        ends: [end],
      };
      const run = play(t, {
        ...page,
        page: (ms) => (ms < end + 6_500 ? first : bigbasketList("5 mins", "3")),
      });
      assert.equal(run.outcome, "found", at);
      assert.deepEqual(pricesOf(run), ["31", "32", "33", "34", "35"], at);
      assert.ok(run.ms <= end + 9_000, `${at}: ${run.ms}`);
      // Minutes at once are told at once, also then.
      const quick = play(t, {
        ...page,
        page: () => bigbasketList("5 mins", "3"),
      });
      assert.equal(quick.count, 5, at);
      assert.ok(quick.ms <= end + 3_000, `${at}: ${quick.ms}`);
    }
});

test("BigBasket's minutes count on a slow device, however long after the first cards they come", (t) => {
  // Two real searches on 25 Dec 2026: ms from the reader's start to the first cards and to the minutes.
  for (const [cardsAt, minutesAt] of [
    [9_000, 17_500],
    [19_900, 35_000],
  ] as const)
    for (const end of [1_000, 14_000, 59_000]) {
      const at = `document at ${end} ms, cards ${cardsAt}, minutes ${minutesAt}`;
      const run = play(t, {
        provider: "bigbasket",
        late: true,
        begins: 1_000,
        ends: [end],
        page: (ms) =>
          `<header>Delivers in ${ms < end + minutesAt ? "..." : "5 mins"}</header>${
            ms < end + cardsAt
              ? ""
              : ms < end + minutesAt
                ? bigbasketList("", "2")
                : bigbasketList("5 mins", "3")
          }`,
      });
      assert.equal(run.outcome, "found", at);
      assert.deepEqual(pricesOf(run), ["31", "32", "33", "34", "35"], at);
      assert.ok(run.ms <= end + minutesAt + 2_250, `${at}: ${run.ms}`);
    }
});

test("BigBasket's cards that never say a time are unconfirmed only 25 s after they came, and unfinished before that", (t) => {
  for (const [end, late, outcome, from, to] of [
    [1_000, true, "quickService", 26_000, 28_500],
    [20_000, true, "quickService", 45_000, 47_500],
    // The app's limit comes first and the page can't stay.
    [20_000, false, "quickService", 28_000, 30_000],
  ] as const) {
    const run = play(t, {
      provider: "bigbasket",
      late,
      begins: 500,
      ends: [end],
      page: () => bigbasketList("", "2"),
    });
    const at = `document at ${end} ms, late place ${late}: ${run.ms}`;
    assert.equal(run.outcome, outcome, at);
    assert.equal(run.count, 0, at);
    // A set-up's check for prices has no late place: the store answered with products, so it is connected.
    assert.equal(connectionState(run.result), "connected", at);
    assert.ok(!("says" in run.result), `no "only for later" is claimed, ${at}`);
    assert.ok(run.ms >= from && run.ms <= to, at);
  }
});

test("BigBasket's hours wait for its page's second list, and a card without a time is never quick", (t) => {
  // Hours first, as in the page's own data, and minutes long after them.
  const waiting = play(t, {
    provider: "bigbasket",
    late: true,
    begins: 500,
    ends: [1_000],
    refetched: 19_000,
    page: (ms) => bigbasketList(ms < 20_500 ? "2 hrs" : "5 mins", "3"),
  });
  assert.equal(waiting.count, 5, waiting.outcome);
  // Three cards in minutes count at once, two without a time never.
  const mixed = (badge: string) =>
    play(t, {
      provider: "bigbasket",
      ends: [1_000],
      refetched: 6_500,
      page: () =>
        [1, 2, 3, 4, 5]
          .map((n) =>
            (cards.bigbasket?.(n) ?? "").replace("10 mins", n < 4 ? badge : ""),
          )
          .join(""),
    });
  const quick = mixed("5 mins");
  assert.equal(quick.count, 3);
  assert.ok(quick.ms < 3_000, `${quick.ms}`);
  // Some cards say hours, so the second list has its times.
  const hours = mixed("2 hrs");
  assert.equal(hours.outcome, "quickService");
  assert.ok(hours.ms <= 12_000, `${hours.ms}`);
});

test("BigBasket's fast page answers as soon as its minutes stand still", (t) => {
  const run = play(t, {
    provider: "bigbasket",
    ends: [500],
    page: (ms) =>
      ms < 2_000
        ? ""
        : ms < 6_500
          ? bigbasketList("", "2")
          : bigbasketList("5 mins", "3"),
  });
  assert.deepEqual(pricesOf(run), ["31", "32", "33", "34", "35"]);
  assert.ok(run.ms < 8_750, `${run.ms}`);
});

test("BigBasket's hours for good are told as hours after a late document, too, and at once where the page can't stay", (t) => {
  for (const [end, late, latest] of [
    [25_000, true, 36_500],
    [35_000, true, 46_500],
    [25_000, false, 30_000],
  ] as const) {
    const run = play(t, {
      provider: "bigbasket",
      late,
      begins: 1_000,
      ends: [end],
      refetched: end + 6_500,
      page: () => bigbasketList("2 hrs", "2"),
    });
    const at = `document at ${end} ms, late place ${late}: ${run.ms}`;
    assert.deepEqual(
      [run.outcome, run.result.status === "no_results" && run.result.says],
      ["no_results", "hoursOnly:2-2"],
      at,
    );
    assert.ok(run.ms <= latest, at);
  }
});

test("BigBasket's cards that are in minutes at once are not waited for", (t) => {
  const run = play(t, {
    provider: "bigbasket",
    ends: [1_000],
    page: () => bigbasketList("5 mins", "3"),
  });
  assert.equal(run.count, 5);
  assert.ok(run.ms < 3_000, `${run.ms}`);
});

test("BigBasket's hours stay hours: soon after the second list, or 25 s after the cards if none is seen", (t) => {
  for (const [refetched, latest] of [
    [6_500, 11_500],
    [Infinity, 28_500],
  ] as const) {
    const run = play(t, {
      provider: "bigbasket",
      ends: [1_000],
      refetched,
      page: (ms) => bigbasketList(ms < 1_700 ? "" : "2 hrs", "2"),
    });
    assert.deepEqual(
      [run.outcome, run.result.status === "no_results" && run.result.says],
      ["no_results", "hoursOnly:2-2"],
    );
    assert.ok(run.ms <= latest, `${run.ms}`);
  }
});

test("BigBasket's photos, minutes and header that change all the time keep no price back", (t) => {
  const run = play(t, {
    provider: "bigbasket",
    ends: [1_000],
    page: (ms) => {
      const n = Math.floor(ms / 500);
      const list = bigbasketList(`${5 + (n % 4)} mins`, "3");
      return `<header><button>${n % 2 ? "Login" : "Account"}</button></header>${list.replaceAll("_8-", `_${n}-`)}`;
    },
  });
  assert.equal(run.count, 5);
  assert.ok(run.ms < 4_000, `${run.ms}`);
});

test("BigBasket's list that changes card by card is read once it stands still, each card for itself", (t) => {
  const run = play(t, {
    provider: "bigbasket",
    ends: [1_000],
    page: (ms) => {
      // One second per card, always five of them.
      const done = Math.max(0, Math.floor((ms - 6_500) / 1_000));
      return Array.from({ length: 5 }, (_, i) =>
        (cards.bigbasket?.(i + 1) ?? "")
          .replace("10 mins", i < done ? "5 mins" : "2 hrs")
          .replace("₹2", i < done ? "₹3" : "₹2"),
      ).join("");
    },
  });
  assert.deepEqual(pricesOf(run), ["31", "32", "33", "34", "35"]);
  // Two of them stay with the slow store: their old price is no hit.
  const part = play(t, {
    provider: "bigbasket",
    ends: [1_000],
    page: (ms) =>
      ms < 7_500
        ? bigbasketList("2 hrs", "2")
        : bigbasketList("5 mins", "3", 3) +
          [4, 5]
            .map((n) =>
              (cards.bigbasket?.(n) ?? "").replace("10 mins", "2 hrs"),
            )
            .join(""),
  });
  assert.deepEqual(pricesOf(part), ["31", "32", "33"]);
});

const unbadged = (html: string) => html.replaceAll("10 mins", "");
test("Android: BigBasket's and Zepto's late products count as if the reader had only begun at the end of the load", (t) => {
  for (const [provider, end, first] of [
    ["bigbasket", 8_000, 25_000],
    ["bigbasket", 10_000, 25_000],
    ["zepto", 8_000, 17_000],
  ] as const) {
    const run = play(t, {
      provider,
      area,
      drawn: 1_000,
      ends: [end],
      page: (ms) => shop(provider, ms < first ? 0 : 2),
    });
    assert.equal(run.count, 2, `${provider}: ${run.outcome} at ${run.ms}`);
  }
  // The minutes come late, too.
  const badge = play(t, {
    provider: "bigbasket",
    area,
    drawn: 1_000,
    ends: [15_000],
    page: (ms) =>
      ms < 20_000 ? unbadged(shop("bigbasket", 2)) : shop("bigbasket", 2),
  });
  assert.equal(badge.count, 2, `${badge.outcome} at ${badge.ms}`);
});

test("Android: a good page's prices come before its load ends, also if that never ends", (t) => {
  for (const provider of PROVIDERS)
    for (const ends of [[15_000], []]) {
      const run = play(t, {
        provider,
        area,
        ...(provider === "amazon-now" && { at: nowResults }),
        drawn: 1_000,
        ends,
        page: (ms) => shop(provider, ms < 2_000 ? 0 : 2),
      });
      assert.equal(run.count, 2, `${provider}: ${run.outcome}`);
      assert.ok(run.ms < 7_000, `${provider}: ${run.ms}`);
    }
});

test("Android: products drawn in steps are all there, and the usual reader waits for none of it", (t) => {
  for (const provider of PROVIDERS) {
    const at = provider === "amazon-now" && { at: nowResults };
    const start = { provider, area, ...at, drawn: 1_000 };
    for (const rest of [1_300, 2_500]) {
      const run = play(t, {
        ...start,
        ends: [],
        page: (ms) =>
          shop(provider, ms < 2_000 ? 0 : ms < 2_000 + rest ? 4 : 20),
      });
      assert.equal(run.count, 20, `${provider}, rest ${rest}: ${run.outcome}`);
    }
    // The load ends while the early reader still waits.
    const page = (ms: number) => shop(provider, ms < 2_000 ? 0 : 9);
    const run = play(t, { ...start, ends: [2_500], page });
    const main = play(t, { provider, area, ...at, ends: [2_500], page });
    assert.equal(run.count, 9);
    assert.equal(run.ms, main.ms, provider);
  }
  // As many cards, but one gets its minutes later.
  const late = (shown: string) =>
    shop("bigbasket", 1) +
    (cards.bigbasket?.(2) ?? "").replace("10 mins", shown);
  const run = play(t, {
    provider: "bigbasket",
    area,
    drawn: 1_000,
    ends: [],
    page: (ms) => late(ms < 3_500 ? "" : "10 mins"),
  });
  assert.equal(run.count, 2);
});

test("Android: products under a header without the user's place don't count before the end of the load", (t) => {
  for (const provider of PROVIDERS) {
    const start = {
      provider,
      area,
      ...(provider === "amazon-now" && { at: nowResults }),
      ends: [12_000],
    };
    for (const before of ["", "Example Park 500001"]) {
      // The default place's three products, then the header, then the user's two.
      const run = play(t, {
        ...start,
        drawn: 1_000,
        ends: [],
        page: (ms) =>
          ms < 7_000
            ? shop(provider, 3, before)
            : shop(provider, ms < 8_000 ? 3 : 2),
      });
      assert.equal(run.count, 2, `${provider}, "${before}": ${run.outcome}`);
      assert.ok(run.ms >= 11_000, `${provider}: ${run.ms}`);
    }
    // A header that stays empty: the usual reader answers, as ever.
    const page = () => shop(provider, 2, "");
    const run = play(t, { ...start, drawn: 1_000, page });
    const main = play(t, { ...start, page });
    assert.equal(run.outcome, main.outcome, provider);
    assert.equal(run.count, main.count, provider);
    assert.equal(run.ms, main.ms, provider);
    assert.ok(run.ms > 12_000, provider);
  }
});

test("Android: reading from the drawn page on never gives up earlier, says less or ends later than from the load's end on", (t) => {
  const words = (html: string) => (provider: Provider) =>
    shop(provider, 0, "") + html;
  const pages: [string, (provider: Provider) => string][] = [
    ["blank", () => ""],
    ["empty shop", (provider) => shop(provider, 0)],
    ["place prompt", words("<p>Select your delivery location</p>")],
    ["sign-in", words("<p>Log in to continue</p>")],
    ["sheet", words('<div role="dialog"><p>Welcome</p></div>')],
    ["check", words("<p>Verify you are human</p>")],
    ["no minutes", (provider) => unbadged(shop(provider, 2))],
    ["another place", (provider) => shop(provider, 2, "Example Park 500001")],
  ];
  let early = 0;
  for (const provider of PROVIDERS)
    for (const late of [false, true])
      for (const end of [1_025, 8_000, 14_000])
        for (const [name, before] of pages)
          for (const first of [3_000, 12_000, 25_000, Infinity]) {
            const options: Play = {
              provider,
              area,
              late,
              begins: 500,
              ends: [end],
              ...(provider === "amazon-now" && { at: nowResults }),
              page: (ms) => (ms < first ? before(provider) : shop(provider, 2)),
            };
            const main = play(t, options);
            const run = play(t, { ...options, drawn: 1_000 });
            const what = `${provider}, late ${late}, load ${end}, ${name} until ${first}: ${main.outcome} ${main.count} at ${main.ms}, now ${run.outcome} ${run.count} at ${run.ms}`;
            assert.ok(run.ms <= main.ms, what);
            assert.ok(run.count >= main.count, what);
            if (run.ms < main.ms) early++;
            if (!run.count) {
              assert.equal(run.outcome, main.outcome, what);
              assert.equal(run.ms, main.ms, what);
            }
          }
  assert.ok(early > 100, `the early reader answered ${early} times`);
});
