import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { bridge, ELSEWHERE, NOW_SEARCH } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import {
  searchTarget,
  settleMs,
  settleSearch,
  storeTimeout,
} from "../search.ts";

const results = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/amazon-now-results.html",
    import.meta.url,
  ),
  "utf8",
);
const target = searchTarget("amazon-now", "milk");
const provider = "amazon-now";
/** The cards of the results page under its own address. */
const listing = `<div data-csa-c-search-result-count="1"><div role="button">
      <img alt="Sample Milk"><p>500 ml</p><p><span>₹</span><span>32</span></p>
      <button data-csa-c-content-id="AsinFaceout-AddToCart-TESTASIN01">Add</button></div></div>`;

function storefront(
  options: {
    gate?: boolean;
    guest?: boolean;
    covered?: boolean;
    lateHydration?: boolean;
    reroute?: boolean;
    noSubmit?: boolean;
    sheet?: "before" | "after";
    /** Markup the store lays over its page. */
    over?: string;
    /** The same, only once the search is sent and the results are there. */
    overResults?: string;
    sheetText?: string;
    /** The screen can be measured, and the sheet covers none of it. */
    bar?: boolean;
    /** A check or refusal page in place of the store. */
    stopped?: string;
    /** "Verify you are human" beside whatever the page shows: at once, or after so many ms. */
    check?: boolean | number;
    /** A slow page, in ms: ready so long after the search opened it, results so long after "Search". */
    slow?: { ready: number; results: number };
    /** Home's field can be typed in, stands in no form and only opens the search page. The page listens to it after so many ms. */
    opener?: number;
    /** What that home page says besides. */
    says?: string;
    /** What the home page's place control shows after so many ms, undefined while there is none. The results page has none. */
    header?: (ms: number) => string | undefined;
    /** The other PIN that the user has said yes to. */
    yes?: string;
  } = {},
) {
  const { slow, opener } = options;
  const { document, window: dom } = parseHTML(`<html><body>
  <div role="search">
    <input type="search" data-testid="search-input" role="searchbox">
    <button type="button" data-testid="search-submit" aria-label="Search">Search</button>
  </div>
  <button type="button" id="other">Add</button>
  </body></html>`);
  const { header } = options;
  const chip = document.createElement("div") as unknown as HTMLElement;
  chip.setAttribute("data-testid", "delivery-address");
  const draw = () => {
    const text = header?.(ms);
    chip.toggleAttribute("hidden", text === undefined);
    chip.innerHTML = text ?? "";
  };
  if (header) document.body.prepend(chip as never);
  const field = document.querySelector("input") as unknown as HTMLInputElement;
  field.readOnly = true;
  const button = document.querySelector("button") as unknown as HTMLElement;
  const clicks: string[] = [];
  field.addEventListener("click", () => {
    clicks.push("open");
    if (options.lateHydration && clicks.length === 1) return;
    field.readOnly = false;
  });
  field.addEventListener("input", () => clicks.push("input"));
  document.querySelector("#other")?.addEventListener("click", () => {
    throw Error("wrong control");
  });
  const location = { href: target.url, pathname: "/tez/browse/home" };
  if (options.guest) {
    location.href = `${NOW_SEARCH}&searchKeyword=milk`;
    location.pathname = "/tez/browse/search";
    document.body.innerHTML = `<p>Sign in to see products and offers available near you</p>
      ${listing}`;
  }
  const sheet = `<div role="dialog" ${options.sheetText ? "" : 'data-testid="address-bottom-sheet"'}>${options.sheetText ?? ""}<button>REDACTED</button></div>`;
  if (options.sheet === "before")
    document.body.insertAdjacentHTML("beforeend", sheet);
  if (options.over) document.body.insertAdjacentHTML("beforeend", options.over);
  if (options.stopped) document.body.innerHTML = options.stopped;
  const check = () =>
    document.body.insertAdjacentHTML(
      "beforeend",
      "<p>Verify you are human</p>",
    );
  if (options.check === true) check();
  // Read only to tell a check page from a page that stays without results.
  let reads = 0;
  Object.defineProperty(document.body, "innerText", {
    get() {
      reads++;
      return document.body.textContent;
    },
  });
  button.addEventListener("click", () => {
    clicks.push("submit");
    sentAt = ms;
    assert.equal(field.value, "milk");
    if (options.reroute) location.href = "https://www.amazon.in/cart";
    const show = () => {
      document.body.innerHTML = parseHTML(results).document.body.innerHTML;
    };
    if (slow) shows.push({ at: ms + slow.results, show });
    else show();
    if (options.sheet === "after")
      document.body.insertAdjacentHTML("beforeend", sheet);
    if (options.overResults) {
      location.href = `${NOW_SEARCH}&searchKeyword=milk`;
      document.body.insertAdjacentHTML("beforeend", options.overResults);
    }
  });
  if (options.noSubmit) button.remove();
  const front: Element[] = [];
  const place = (e: Element) => {
    front.push(e);
    const left = front.length * 100;
    Object.defineProperty(e, "getBoundingClientRect", {
      value: () => ({ width: 40, height: 20, left, top: 20 }),
    });
  };
  if (opener !== undefined) {
    document.body.innerHTML = `<div><div><input data-testid="search-input"></div></div><p>${options.says ?? ""}</p>`;
    const home = document.querySelector("input") as unknown as HTMLElement;
    home.addEventListener("input", () => clicks.push("typed at home"));
    home.addEventListener("click", () => {
      clicks.push(ms < opener ? "unheard" : "open");
      if (ms < opener) return;
      location.href = NOW_SEARCH;
      location.pathname = "/tez/browse/search";
      document.body.innerHTML =
        '<form><input type="search" data-testid="search-input" role="searchbox"></form>';
      const form = document.querySelector("form") as unknown as HTMLFormElement;
      const input = document.querySelector(
        "input",
      ) as unknown as HTMLInputElement;
      place(input);
      input.addEventListener("input", () => clicks.push("input"));
      Object.defineProperty(input, "form", { value: form });
      form.requestSubmit = () => {
        clicks.push("submit");
        assert.equal(input.value, "milk");
        location.href = `${NOW_SEARCH}&searchKeyword=milk`;
        document.body.innerHTML = listing;
      };
    });
  }
  if (options.gate) {
    const address = document.createElement("input");
    address.setAttribute("data-testid", "address-selection-search-input");
    address.addEventListener("click", () => {
      throw Error("address control touched");
    });
    address.addEventListener("input", () => {
      throw Error("address control touched");
    });
    document.body.append(address);
  }
  if (header) place(chip);
  for (const e of document.querySelectorAll("input,button"))
    place(e as unknown as Element);
  Object.defineProperty(document, "elementFromPoint", {
    value: (x: number) =>
      options.covered ? null : (front[Math.floor(x / 100) - 1] ?? null),
  });
  const channel = bridge("test", target.url, undefined, target.storefrontQuery);
  assert.ok(channel.commit(target.url));
  let ms = slow?.ready ?? 0;
  let sentAt: number | undefined;
  draw();
  const shows: { at: number; show: () => void }[] = [];
  const replies: string[] = [];
  const timers: (() => void)[] = [];
  const window = {
    ReactNativeWebView: { postMessage: (data: string) => replies.push(data) },
  };
  const context = {
    window,
    top: window,
    document,
    location,
    URL,
    Date: { now: () => ms },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    // So small that nothing stands at the nine points.
    ...(options.bar && { innerWidth: 80, innerHeight: 80 }),
    getComputedStyle: () => ({
      visibility: "visible",
      display: "block",
      textDecorationLine: "none",
    }),
    setTimeout: (fn: () => void, delay: number) =>
      timers.push(() => {
        if (
          typeof options.check === "number" &&
          ms < options.check &&
          ms + delay >= options.check
        )
          check();
        ms += delay;
        draw();
        if (shows[0] && ms >= shows[0].at) shows.shift()?.show();
        fn();
      }),
  };
  runInNewContext(
    channel.script(
      `${header ? `const target=${JSON.stringify({ provider, pin: "122009", locality: "DLF Phase 5, Gurugram", yes: options.yes })};` : ""}window.__thrifttoSettle=${slow ? settleMs(provider) : 8000};${slow ? `window.__thrifttoEnds=${storeTimeout(provider)};` : ""}${captureScript}`,
    ),
    context,
  );
  const limit = slow ? storeTimeout(provider) : 8000;
  while (timers.length && ms <= limit) timers.shift()?.();
  const raw = channel.accept(location.href, replies[0] ?? "");
  const result =
    raw &&
    settleSearch(
      { kind: "search", provider, id: provider, ...target },
      { type: "message", data: raw, url: target.url },
      new Date(),
    );
  return { clicks, result, replies, raw, reads, ms, sentAt };
}

test("a check on Now's home page is read before anything is typed or submitted", () => {
  // The search control works, and submitting would replace the check with products.
  const { clicks, result } = storefront({ check: true });
  assert.deepEqual(clicks, []);
  assert.ok(result && result.status === "attention");
  assert.equal(result.reason, "captcha");
});

test("Now waits behind a covering sheet, and a check that comes up there wins at once", () => {
  const phone = 'Enter phone<input inputmode="numeric" maxlength="10">';
  for (const guest of [false, true]) {
    const waited = storefront({ guest, sheet: "before", sheetText: phone });
    assert.ok(waited.ms >= 8_000, `${waited.ms}`);
    assert.deepEqual(waited.clicks, []);
    const run = storefront({
      guest,
      sheet: "before",
      sheetText: phone,
      check: 2_000,
    });
    assert.ok(run.result && run.result.status === "attention");
    assert.equal(run.result.reason, "captcha");
    assert.ok(run.ms < 2_500, `${run.ms}`);
    assert.deepEqual(run.clicks, []);
  }
});

test("a check beside Now's products wins: no price is taken", () => {
  const { result } = storefront({ guest: true, check: true });
  assert.ok(result && result.status === "attention");
  assert.equal(result.reason, "captcha");
});

test("the public Now listing reads guest prices without touching the login invitation", () => {
  const { clicks, result, reads } = storefront({ guest: true });
  assert.ok(reads > 0, "a check's words are looked for beside products too");
  assert.deepEqual(clicks, []);
  assert.ok(result && result.status === "found");
  assert.equal(result.items[0]?.priceInr, "32");
});

test("Now navigation stays bound to the exact query and service", () => {
  const channel = bridge("job", target.url, undefined, "milk");
  assert.ok(channel.commit(target.url));
  const results = `${NOW_SEARCH}&searchKeyword=milk`;
  assert.ok(channel.allows(NOW_SEARCH));
  assert.ok(channel.allows(results));
  const multi = bridge("job", target.url, undefined, "toned milk");
  const prefix = `${NOW_SEARCH}&searchKeyword=`;
  for (const term of ["toned%20milk", "toned+milk", "toned%2520milk"])
    assert.ok(multi.allows(prefix + term));
  for (const term of [
    "toned%2520bread",
    "toned%252520milk",
    "toned%2520milk&next=cart",
  ])
    assert.equal(multi.allows(prefix + term), false);
  for (const bad of [
    results.replace("milk", "bread"),
    `${results}&next=cart`,
    results.replace("amazon.in", "example.org"),
    `${results}#cart`,
  ])
    assert.equal(channel.allows(bad), false);
  assert.equal(bridge("other", target.url).allows(results), false);
});

test("Now opens and submits a visible product search once; no adjacent controls or MRP-only rows", () => {
  const { clicks, result, reads } = storefront();
  assert.ok(reads > 0, "a check's words are looked for beside products too");
  assert.deepEqual(clicks, ["open", "input", "submit"]);
  assert.ok(result && result.status === "found");
  assert.deepEqual(
    result.items.map((x) => [
      x.label,
      x.pack,
      x.priceInr,
      x.mrpInr,
      x.available,
    ]),
    [["Sample Toned Milk", "500 ml", "32", "38", true]],
  );
});

test("Now's page that is only ready 13 s after the search opened it still gives its prices, with one search", () => {
  for (const [ready, wait] of [
    [13_000, 6_000],
    [15_000, 10_000],
  ] as const) {
    const { clicks, result, ms, replies } = storefront({
      slow: { ready, results: wait },
    });
    const name = `ready at ${ready}, results ${wait} later: ${ms} ms`;
    assert.deepEqual(clicks, ["open", "input", "submit"], name);
    assert.equal(replies.length, 1, name);
    assert.ok(result && result.status === "found", name);
    assert.ok(ms < storeTimeout(provider), name);
  }
});

test("Now stops at a location gate, a covered control or navigation away", () => {
  const { clicks, result } = storefront({ gate: true });
  assert.deepEqual(clicks, []);
  assert.ok(
    result && result.status === "attention" && result.reason === "location",
  );
  assert.deepEqual(storefront({ covered: true }).clicks, []);
  const covered = storefront({ covered: true }).result;
  assert.ok(covered && covered.status === "attention");
  assert.match(covered.diagnostic ?? "", /0 cards · searchIncomplete/);
  assert.deepEqual(storefront({ noSubmit: true }).clicks, ["open", "input"]);
  assert.equal(storefront({ reroute: true }).replies.length, 0);
});

test("Now can reopen a home field that was inert before hydration without repeating the submission", () => {
  const { clicks, result } = storefront({ lateHydration: true });
  assert.deepEqual(clicks, ["open", "open", "input", "submit"]);
  assert.ok(result && result.status === "found");
});

test("Now's home field is pressed again until the page listens, and nothing is typed there", () => {
  for (const [listens, unheard] of [
    [0, 0],
    [2_000, 1],
    [6_000, 2],
    [14_000, 3],
  ] as const) {
    const { clicks, result, replies } = storefront({
      opener: listens,
      slow: { ready: 0, results: 0 },
    });
    const name = `listens after ${listens} ms`;
    assert.deepEqual(
      clicks,
      [...Array(unheard).fill("unheard"), "open", "input", "submit"],
      name,
    );
    assert.equal(replies.length, 1, name);
    assert.ok(result && result.status === "found", name);
  }
});

test("Now's home field is not pressed again on a page that says a refusal", () => {
  for (const says of ["Access denied", "Too many requests"]) {
    const { clicks, result } = storefront({ opener: Infinity, says });
    assert.deepEqual(clicks, ["unheard"], says);
    assert.ok(result && result.status === "attention");
    assert.equal(result.reason, "blocked", says);
  }
  // The first press goes ahead: such words may be a product's.
  const { clicks, result } = storefront({ opener: 0, says: "Access denied" });
  assert.deepEqual(clicks, ["open", "input", "submit"]);
  assert.ok(result && result.status === "found");
});

test("the development line says how far Now's search came", () => {
  const now = (options: Parameters<typeof storefront>[0]) => {
    const { raw, result } = storefront(options);
    // The app takes the line: one it doesn't know would cost the whole reading.
    assert.match(
      (result && "diagnostic" in result && result.diagnostic) || "",
      /0 cards · searchIncomplete/,
    );
    return JSON.parse(raw ?? "").diagnostic.facts;
  };
  const page = "none ready-0 loading hidden undrawn 0x0";
  assert.equal(
    now({ opener: Infinity }),
    `${page} now-home fields-1 shown-1 free-1 presses-3 untyped unsent`,
  );
  assert.equal(
    now({ covered: true }),
    `${page} now-home fields-1 shown-0 free-0 presses-0 untyped unsent`,
  );
  assert.equal(
    now({ noSubmit: true }),
    `${page} now-home fields-1 shown-1 free-1 presses-1 typed unsent`,
  );
});

test("Now never interacts with an address sheet before or after submission", () => {
  for (const sheet of ["before", "after"] as const) {
    const { clicks, result, replies } = storefront({ sheet });
    assert.deepEqual(
      clicks,
      sheet === "before" ? [] : ["open", "input", "submit"],
    );
    assert.ok(
      result && result.status === "attention" && result.reason === "location",
    );
    assert.ok(!replies.join("").includes("REDACTED"));
  }
});

test("Now marks a sign-in sheet, and nothing in it is tapped or typed", () => {
  const sheet = (inside: string) =>
    `<div role="dialog">Sign in to continue<button>Continue</button>${inside}</div>`;
  const marked = storefront({ over: sheet('<input type="tel">') });
  assert.deepEqual(marked.clicks, []);
  assert.match(marked.raw ?? "", /"sheet":true/);
  const { result } = marked;
  assert.ok(result && result.status === "attention");
  assert.equal(result.reason, "login");
});

test("Now marks no sheet on a password or code page", () => {
  for (const over of [
    '<input type="password">',
    '<div role="dialog">Sign in<input type="password"></div>',
    '<div role="dialog">Enter the OTP<input autocomplete="one-time-code"></div>',
  ]) {
    const { raw, result } = storefront({ over });
    assert.doesNotMatch(raw ?? "", /"sheet"/, over);
    assert.ok(result && result.status === "attention", over);
    assert.equal(result.reason, "login", over);
  }
});

test("Now marks no sheet beside a check page or a refusal", () => {
  const sheet = '<div role="dialog">Sign in to continue</div>';
  for (const stop of [
    '<iframe src="/captcha"></iframe>',
    '<form action="/errors/validateCaptcha"><button>Continue shopping</button></form>',
    "<p>Verify you are human</p>",
    "<p>Access Denied</p>",
  ]) {
    const { raw, clicks } = storefront({ over: `${stop}${sheet}` });
    assert.ok(raw, stop);
    assert.doesNotMatch(raw, /"sheet"/, stop);
    assert.deepEqual(clicks, [], stop);
  }
});

test("a sign-in sheet on Now's results page is not marked: the listing is already open", () => {
  const over = '<div role="dialog">Sign in to continue<input type="tel"></div>';
  for (const run of [
    // Its own load, and the home page's script gone on to the results.
    storefront({ guest: true, over }),
    storefront({ overResults: over }),
  ]) {
    assert.doesNotMatch(run.raw ?? "", /"sheet"/);
    assert.ok(run.result && run.result.status === "attention");
    assert.equal(run.result.reason, "login");
  }
});

test("Continue shopping at an Amazon Now search is answered as a check, and left alone", () => {
  const { clicks, result } = storefront({
    over: '<form action="/errors/validateCaptcha"><button>Continue shopping</button></form>',
  });
  assert.deepEqual(clicks, []);
  assert.ok(result && result.status === "attention");
  assert.equal(result.reason, "captcha");
});

test("Now types nothing behind a sign-in sheet, and names an address sheet that offers one", () => {
  for (const [sheetText, reason] of [
    ['<p>Welcome</p><input type="tel">', "login"],
    ["<p>We need your number</p><button>Use mobile number</button>", "login"],
    ["<p>Welcome</p><button>Continue</button>", "unverified"],
    ['<p>Log in</p><input type="tel">', "login"],
    ["<p>Sign in to continue</p>", "login"],
    ['Enter phone<input inputmode="numeric" maxlength="10">', "unverified"],
    [
      "<p>Choose your delivery address</p><p>Sign in to see your addresses</p>",
      "location",
    ],
    [
      '<p>Enter your PIN code</p><input type="tel"><p>Login to see saved addresses</p>',
      "location",
    ],
  ] as const) {
    const { clicks, result, replies } = storefront({
      sheet: "before",
      sheetText,
    });
    assert.deepEqual(clicks, []);
    // The development log says what stood there, also at this early end.
    assert.match(replies[0] ?? "", /facts.{5}(?:sheet|covered|none) sheet /);
    assert.ok(
      result && result.status === "attention" && result.reason === reason,
      sheetText,
    );
  }
});

test("a guest reads Now's prices beside a sign-in offer that covers nothing, never behind a sheet", () => {
  for (const sheetText of [
    "<p>Login for offers</p>",
    '<p>Login for offers</p><input type="tel" placeholder="Phone number">',
  ]) {
    const now = { guest: true, sheet: "before", sheetText } as const;
    const beside = storefront({ ...now, bar: true }).result;
    assert.ok(beside && beside.status === "found", sheetText);
    const { result } = storefront(now);
    assert.ok(
      result && result.status === "attention" && result.reason === "login",
    );
  }
  const { result } = storefront({
    guest: true,
    bar: true,
    sheet: "before",
    sheetText: '<p>Login for offers</p><input type="password">',
  });
  assert.ok(
    result && result.status === "attention" && result.reason === "login",
  );
});

test("Now names a check or a refusal page, never a page that didn't load", () => {
  for (const [stopped, reason] of [
    ["<p>Verify you are human</p>", "captcha"],
    ['<p>Verify you are human</p><input type="password">', "captcha"],
    ['<p>Access denied</p><div role="dialog">Log in</div>', "blocked"],
    ["<p>Access denied</p>", "blocked"],
    [
      '<div role="dialog">Verify you are human<input maxlength="6"></div>',
      "captcha",
    ],
  ] as const) {
    const run = storefront({ stopped });
    assert.equal(
      run.result && "reason" in run.result && run.result.reason,
      reason,
      stopped,
    );
    assert.deepEqual(run.clicks, []);
  }
});

test("Now's search isn't sent from a home page that keeps showing another place, and the app is told", () => {
  for (const header of [
    () => "Pune 411001",
    () => "Deliver to Zorblax - Pune 411001",
    // The same city: only the PIN tells.
    () => "Gurugram 122002",
    // Drawn late, but before the search is sent.
    (ms: number) => (ms < 900 ? undefined : "Pune 411001"),
  ]) {
    const { clicks, raw, replies, ms } = storefront({ header });
    assert.deepEqual(clicks, [], header(1_000));
    assert.equal(replies.length, 1, "one answer");
    assert.ok(raw?.startsWith(ELSEWHERE), header(1_000));
    assert.doesNotMatch(raw ?? "", /Pune|Zorblax|Gurugram|\d{6}/);
    assert.ok(ms < 7_000, `${ms}`);
  }
});

test("Now's search goes out as before from a home page that doesn't surely show another place", () => {
  const plain = storefront();
  for (const text of [
    undefined,
    "",
    "122009",
    "Gurugram 122009",
    "Gurgaon 122009",
    "Deliver to Zorblax - Gurugram 122009",
    "DLF Phase 5, Gurugram",
    "Sample Street 7, Gurugram 122009",
    "Home",
    "Deliver to Zorblax",
    "Select Location",
    "Loading...",
    // A number that is no PIN of the place.
    "Zorblax, Order 411001",
  ]) {
    const run = storefront({ header: () => text });
    assert.deepEqual(run.clicks, plain.clicks, text);
    assert.equal(run.sentAt, plain.sentAt, `${text}: not a moment later`);
    assert.equal(run.raw, plain.raw, text);
  }
  // Without a PIN a city may be the user's own name. What the answer then says is decided after the search, as before.
  for (const text of ["Deliver to Salem", "Pune"]) {
    const run = storefront({ header: () => text });
    assert.deepEqual(run.clicks, plain.clicks, text);
    assert.equal(run.sentAt, plain.sentAt, text);
  }
  // The user has said yes to this one.
  const yes = storefront({ header: () => "Gurugram 122002", yes: "122002" });
  assert.equal(yes.sentAt, plain.sentAt);
  assert.equal(yes.raw, plain.raw);
});

test("Now's home that draws the user's own place late is searched once it stands there", () => {
  for (const until of [600, 1_900, 3_000, 4_500]) {
    const { clicks, result, sentAt } = storefront({
      header: (ms) => (ms < until ? "Delhi 110001" : "Gurugram 122009"),
    });
    assert.deepEqual(clicks, ["open", "input", "submit"], `${until}`);
    assert.ok(sentAt && sentAt >= until && sentAt < until + 1_300, `${sentAt}`);
    assert.ok(result && result.status === "found", `${until}`);
  }
});

test("another place that left Now's home again doesn't keep the search back", () => {
  for (const after of [undefined, "Home"]) {
    const { clicks } = storefront({
      header: (ms) => (ms < 1_300 ? "Pune 411001" : after),
    });
    assert.deepEqual(clicks, ["open", "input", "submit"], after);
  }
});
