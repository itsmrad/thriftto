import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { bridge, NOW_SEARCH } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import { searchTarget, settleSearch } from "../search.ts";

const results = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/amazon-now-results.html",
    import.meta.url,
  ),
  "utf8",
);
const target = searchTarget("amazon-now", "milk");
const provider = "amazon-now";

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
  } = {},
) {
  const { document, window: dom } = parseHTML(`<html><body>
  <div role="search">
    <input type="search" data-testid="search-input" role="searchbox">
    <button type="button" data-testid="search-submit" aria-label="Search">Search</button>
  </div>
  <button type="button" id="other">Add</button>
  </body></html>`);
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
      <div data-csa-c-search-result-count="1"><div role="button">
      <img alt="Sample Milk"><p>500 ml</p><p><span>₹</span><span>32</span></p>
      <button data-csa-c-content-id="AsinFaceout-AddToCart-TESTASIN01">Add</button></div></div>`;
  }
  const sheet = `<div role="dialog" data-testid="address-bottom-sheet"><button>REDACTED</button></div>`;
  if (options.sheet === "before")
    document.body.insertAdjacentHTML("beforeend", sheet);
  if (options.over) document.body.insertAdjacentHTML("beforeend", options.over);
  // Only a sign-in sheet makes the script read the page's words, for a refusal.
  Object.defineProperty(document.body, "innerText", {
    get() {
      if (options.over || options.overResults) return document.body.textContent;
      throw new Error("must not read the whole page");
    },
  });
  button.addEventListener("click", () => {
    clicks.push("submit");
    assert.equal(field.value, "milk");
    if (options.reroute) location.href = "https://www.amazon.in/cart";
    document.body.innerHTML = parseHTML(results).document.body.innerHTML;
    if (options.sheet === "after")
      document.body.insertAdjacentHTML("beforeend", sheet);
    if (options.overResults) {
      location.href = `${NOW_SEARCH}&searchKeyword=milk`;
      document.body.insertAdjacentHTML("beforeend", options.overResults);
    }
  });
  if (options.noSubmit) button.remove();
  const front: Element[] = [];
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
  for (const e of document.querySelectorAll("input,button")) {
    front.push(e as unknown as Element);
    const left = front.length * 100;
    Object.defineProperty(e, "getBoundingClientRect", {
      value: () => ({ width: 40, height: 20, left, top: 20 }),
    });
  }
  Object.defineProperty(document, "elementFromPoint", {
    value: (x: number) =>
      options.covered ? null : front[Math.floor(x / 100) - 1],
  });
  const channel = bridge("test", target.url, undefined, target.storefrontQuery);
  assert.ok(channel.commit(target.url));
  let ms = 0;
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
    getComputedStyle: () => ({
      visibility: "visible",
      display: "block",
      textDecorationLine: "none",
    }),
    setTimeout: (fn: () => void, delay: number) =>
      timers.push(() => {
        ms += delay;
        fn();
      }),
  };
  runInNewContext(
    channel.script(`window.__thrifttoSettle=8000;${captureScript}`),
    context,
  );
  while (timers.length && ms <= 8000) timers.shift()?.();
  const raw = channel.accept(location.href, replies[0] ?? "");
  const result =
    raw &&
    settleSearch(
      { kind: "search", provider, id: provider, ...target },
      { type: "message", data: raw, url: target.url },
      new Date(),
    );
  return { clicks, result, replies, raw };
}

test("the public Now listing reads guest prices without touching the login invitation", () => {
  const { clicks, result } = storefront({ guest: true });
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
  const { clicks, result } = storefront();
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
