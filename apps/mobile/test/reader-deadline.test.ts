import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { bridge, STILL_LOADING } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import type { Provider } from "../capture.ts";
import {
  closeLatePage,
  type Job,
  jobEnds,
  LATE_PAGE_MS,
  type StoreResult,
  settleMs,
  startSearch,
  storeTimeout,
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
  "flipkart-minutes": (n) =>
    `<article data-id="SAMPLE123456789${n}"><a href="/sample/p/itm012345678${n}abc?marketplace=HYPERLOCAL&pid=SAMPLE123456789${n}" aria-label="Sample Milk ${n}">Milk</a><span>500 ml</span><span>₹2${n}</span><button>Add</button></article>`,
  instamart: (n) =>
    `<div><div data-testid="item-collection-card-full"><img alt="Sample Milk ${n}"><button data-testid="buttonpair-add" aria-label="Add item to cart"></button></div><div><div>500 ml</div><div><div>₹2${n}</div></div></div></div>`,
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
  /** A slow page may stay open, as in the app's main search. */
  late?: boolean;
  /** When the page itself has begun, before its document end. */
  begins?: number;
  each?: (ms: number) => void;
};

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
  const channel = bridge("job", url);
  assert.ok(channel.commit(url));
  const script = channel.script(
    `window.__thrifttoSettle=${settleMs(provider)};${options.blind ? "" : `window.__thrifttoEnds=${jobEnds(job)};`}${captureScript}`,
  );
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
    }
    // The app closes the page of a job that has its answer.
    if (loads[0] === ms && !updates.length) {
      loads.shift();
      run.event(id, { type: "loading", url });
      const { document } = parseHTML(`<html><body>${html}</body></html>`);
      if (options.breaks)
        document.querySelector = () => {
          throw new Error("REDACTED");
        };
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
      const page = { document, html };
      live = page;
      const window = {
        ReactNativeWebView: {
          postMessage: (text: string) => {
            // A page that was loaded again is gone, with its timers.
            if (live !== page) return;
            if (!text.includes(STILL_LOADING)) posted++;
            assert.doesNotMatch(text, /REDACTED/);
            const data = channel.accept(url, text);
            if (data) run.event(id, { type: "message", data, url });
            // The app closes the page of a job that has its answer.
            if (updates.length) live = undefined;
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
        assert.equal(
          outcome,
          count
            ? "found"
            : end === 1_000 && provider !== "instamart"
              ? "no_results"
              : "error",
          name,
        );
        if (outcome === "error")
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
  ] as const)
    assert.equal(
      play(t, { provider: "instamart", ends: [9_000], page: () => html })
        .outcome,
      outcome,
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
    ] as const)
      assert.equal(
        play(t, { provider, ends: [9_000], page: () => html }).outcome,
        outcome,
        `${provider}: ${html}`,
      );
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
      provider === "instamart" ? "error" : "no_results",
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
  assert.equal(run.outcome, "error");
  assert.ok((run.reads.at(-1) ?? 0) <= 40_000);
});

test("a page without a sign of life still ends at its limit", (t) => {
  const run = play(t, {
    provider: "instamart",
    late: true,
    ends: [30_000],
    page: () => listing("instamart", 2),
  });
  assert.equal(run.outcome, "timed_out");
  assert.equal(run.ms, 20_000);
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
  assert.equal(run.outcome, "no_results");
  assert.ok(run.ms > 20_000 && run.ms <= 15_000 + settleMs("zepto") + 1_000);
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
