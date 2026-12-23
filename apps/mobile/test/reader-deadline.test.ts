import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { bridge } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import type { Provider } from "../capture.ts";
import {
  type Job,
  jobEnds,
  type StoreResult,
  settleMs,
  startSearch,
  storeTimeout,
} from "../search.ts";

const require = createRequire(import.meta.url);
const { parseHTML } = require(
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
  /** On an 800 px high screen: what lies on top at this height. An <i> dims the page if it is that. */
  on?: (y: number) => string | undefined;
};

/** One search on a fake clock: the app's own job limit, and the reader inside each load of the page. */
function play(t: TestContext, options: Play) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const start = Date.now();
  const { provider } = options;
  const updates: { ms: number; result: StoreResult }[] = [];
  let posted = 0;
  let job: Job | undefined;
  const run = startSearch({
    query: "milk",
    connected: [provider],
    ...(options.timeoutMs && { timeoutMs: options.timeoutMs }),
    mount: ([first]) => {
      job ??= first;
    },
    update: (_, result) => updates.push({ ms: Date.now() - start, result }),
    done: () => {},
  });
  assert.ok(job);
  const { url, id } = job;
  const channel = bridge("job", url);
  assert.ok(channel.commit(url));
  const script = channel.script(
    `window.__thrifttoSettle=${settleMs(provider)};${options.blind ? "" : `window.__thrifttoEnds=${jobEnds(job)};`}${captureScript}`,
  );
  let live: { document: Document; html: string } | undefined;
  const loads = [...options.ends];
  const limit = options.timeoutMs ?? storeTimeout(provider);
  for (let ms = 0; ms <= limit + 3_000; ms += 25) {
    const html = options.page(ms);
    if (live && live.html !== html) {
      live.document.body.innerHTML = html;
      live.html = html;
    }
    // The app closes the page of a job that has its answer.
    if (loads[0] === ms && !updates.length) {
      loads.shift();
      run.event(id, { type: "loading", url });
      const { document, DOMParser } = parseHTML(
        `<html><body>${html}</body></html>`,
      );
      if (options.breaks)
        document.querySelector = () => {
          throw new Error("REDACTED");
        };
      // Rendered text leaves out what is hidden.
      Object.defineProperty(document.body, "innerText", {
        get() {
          const copy = document.body.cloneNode(true) as Element;
          for (const hidden of copy.querySelectorAll("[hidden]"))
            hidden.remove();
          return copy.textContent;
        },
      });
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
            posted++;
            assert.doesNotMatch(text, /REDACTED/);
            const data = channel.accept(url, text);
            if (data) run.event(id, { type: "message", data, url });
          },
        },
      };
      runInNewContext(script, {
        document,
        location: new URL(url),
        window,
        top: window,
        URL,
        URLSearchParams,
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
          setTimeout(() => live === page && fn(), delay),
      });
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
        assert.equal(
          outcome,
          count ? "found" : end === 1_000 ? "no_results" : "error",
          name,
        );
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
      [0, "error"],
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
  assert.equal(outcome, "error");
  assert.ok(ms < 2_000);
  assert.match(result.diagnostic ?? "", / · 0 cards · parserError$/);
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
    provider: "instamart",
    ends: [8_000],
    page: () => listing("instamart", 0),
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
    ["blinkit", 13_000, "<p>Select your delivery location</p>"],
  ] as const) {
    const run = play(t, { provider, ends: [ends], page: () => html });
    assert.equal(run.outcome, "error", provider);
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
    for (const [html, outcome] of [
      [offers, "error"],
      [offers.replaceAll("Log in", "Login"), "error"],
      // One button in the header is on every page of a guest.
      ["<header><button>Log in</button></header>", "no_results"],
    ] as const) {
      const run = play(t, { provider, ends: [1_000], page: () => html });
      assert.equal(run.outcome, outcome, `${provider}: ${html}`);
      if (outcome === "error")
        assert.match(run.result.diagnostic ?? "", / · searchIncomplete$/);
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
      assert.equal(read(`<p>${words}</p>`), "no_results", provider + words);
      // Two offers stay unproven, as on any empty page.
      assert.equal(read(`${header} <p>${words}</p>`), "error", words);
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
      assert.equal(read(sheet, bar, "").outcome, "no_results", at);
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
      "no_results",
    );
});

test("prices on the page that nobody could read show in the technical line", (t) => {
  const read = (html: string) =>
    play(t, { provider: "instamart", ends: [1_000], page: () => html }).result;
  const unread = read("<div>Milk ₹30</div>");
  assert.equal(unread.status, "no_results");
  assert.match(unread.diagnostic ?? "", / · 0 cards · \w+ · prices unread$/);
  assert.doesNotMatch(read("<p>Nothing here</p>").diagnostic ?? "", /unread/);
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
