import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { DOMParser, parseHTML } from "linkedom";
import {
  bridge,
  canInspect,
  leftSearch,
  minutesLocationGate,
  NOW_SEARCH,
  nowListing,
  searchDestinations,
} from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import {
  amazonNowEntry,
  PROVIDERS,
  type Provider,
  STORES,
} from "../capture.ts";
import { sensitivePath } from "../paths.ts";
import {
  ADDRESS_PAGES,
  minutesFallback,
  parseConnected,
  searchTarget,
  searchUrl,
  settleSearch,
} from "../search.ts";

const original = searchUrl("instamart", "milk");
const canonical =
  "https://www.swiggy.com/instamart/search?custom_back=true&query=milk";
const html = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/live-instamart-search.html",
    import.meta.url,
  ),
  "utf8",
);

test("JioMart may normalize search spaces without changing the query", () => {
  const url = searchUrl("jiomart", "milk + tea");
  const normalized = url.replaceAll("%20", "+");
  assert.equal(bridge("job", url).commit(normalized), true);
  assert.equal(
    bridge("job", url).commit(normalized.replace("%2B", "+")),
    false,
  );
});

test("Instamart permits only the exact same search with custom_back=true", () => {
  assert.ok(canInspect(canonical));
  for (const bad of [
    canonical.replace("milk", "bread"),
    canonical.replace("www.swiggy.com", "www.swiggy.com.evil.example"),
    canonical.replace("www.swiggy.com", "swiggy.com"),
    canonical.replace("search", "checkout"),
    canonical.replace("search", "account"),
    canonical.replace("true", "false"),
    `${canonical}#cart`,
    `${canonical}&query=milk`,
    `${canonical}&custom_back=true`,
    `${canonical}&next=profile`,
  ])
    assert.equal(bridge("job", original).commit(bad), false, bad);
  assert.equal(bridge("cart", original, "item").commit(canonical), false);
  assert.equal(
    bridge("job", searchUrl("instamart", "milk & tea")).commit(
      "https://www.swiggy.com/instamart/search?query=milk+%26+tea&custom_back=true",
    ),
    true,
  );
});

test("the signed-in fixture settles after a canonical commit or a same-document URL update", () => {
  for (const first of [original, canonical]) {
    const channel = bridge("job", original);
    assert.ok(channel.commit(first));
    const location = { href: first, pathname: "/instamart/search" };
    const document = parseHTML(
      first === original ? "<html><body></body></html>" : html,
    ).document;
    const replies: string[] = [];
    const window = {
      ReactNativeWebView: {
        postMessage: (payload: string) => replies.push(payload),
      },
    };
    const timers: (() => void)[] = [];
    let now = 0;
    runInNewContext(
      channel.script(`window.__thrifttoSettle=13000;${captureScript}`),
      {
        document,
        location,
        window,
        top: window,
        URL,
        URLSearchParams,
        Date: { now: () => now },
        setTimeout: (f: () => void, delay: number) =>
          timers.push(() => {
            now += delay;
            f();
          }),
      },
    );
    if (first === original) {
      location.href = canonical;
      document.body.innerHTML = parseHTML(html).document.body.innerHTML;
      timers.shift()?.();
    }
    assert.equal(replies.length, 0);
    while (timers.length && now < 2000) timers.shift()?.();
    assert.equal(replies.length, 1);
    const payload = channel.accept(canonical, replies[0] ?? "");
    assert.ok(payload);
    const result = settleSearch(
      { id: "job", kind: "search", provider: "instamart", url: original },
      { type: "message", url: original, data: payload },
      new Date(),
    );
    assert.ok(result?.status === "found");
    assert.deepEqual(
      result.items.map((item) => item.priceInr),
      ["80", "37"],
    );
  }
});

test("Instamart's temporary refusal is not an empty listing or a login request", () => {
  const document = parseHTML(
    "<html><body>We'll be back shortly</body></html>",
  ).document;
  const replies: string[] = [];
  runInNewContext(captureScript, {
    document,
    location: new URL(original),
    window: {
      __thrifttoSettle: 0,
      ReactNativeWebView: { postMessage: (text: string) => replies.push(text) },
    },
    URL,
    URLSearchParams,
    setTimeout: (f: () => void) => f(),
  });
  assert.equal(JSON.parse(replies[0] ?? "{}").page, "blocked");
});

test("Instamart's location sheet asks for a location, not a login, despite its sign-in line", () => {
  const { document } = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/instamart-location-sheet.html",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const replies: string[] = [];
  runInNewContext(captureScript, {
    document,
    location: new URL(original),
    window: {
      __thrifttoSettle: 0,
      ReactNativeWebView: { postMessage: (text: string) => replies.push(text) },
    },
    URL,
    URLSearchParams,
    setTimeout: (f: () => void) => f(),
  });
  assert.equal(JSON.parse(replies[0] ?? "{}").page, "location");
});

test("Instamart waits for hydration before reporting the login prompt instead of zero results", () => {
  const document = parseHTML(
    "<html><body>Log in to continue<button>Log in</button></body></html>",
  ).document;
  const replies: string[] = [];
  const window = {
    __thrifttoSettle: 8000,
    ReactNativeWebView: { postMessage: (text: string) => replies.push(text) },
  };
  const timers: (() => void)[] = [];
  let now = 0;
  runInNewContext(captureScript, {
    document,
    location: new URL(canonical),
    window,
    URL,
    URLSearchParams,
    Date: { now: () => now },
    setTimeout: (f: () => void) => timers.push(f),
  });
  assert.equal(replies.length, 0);
  now = 8000;
  timers.shift()?.();
  assert.equal(JSON.parse(replies[0] ?? "{}").page, "login");
});

test("a canonical replacement rejects stale replies and cannot be committed twice", () => {
  const channel = bridge("job", original);
  assert.ok(channel.commit(original));
  assert.ok(channel.commit(canonical));
  assert.equal(
    channel.accept(
      canonical,
      JSON.stringify({ operation: "job", href: original, data: "stale" }),
    ),
    undefined,
  );
  assert.equal(
    channel.accept(
      canonical,
      JSON.stringify({ operation: "job", href: canonical, data: "new" }),
    ),
    "new",
  );
  assert.equal(channel.commit(canonical), false);
});

test("Flipkart preview is a location gate, never an inspection target", () => {
  const url = searchUrl("flipkart-minutes", "milk");
  const preview =
    "https://www.flipkart.com/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=" +
    encodeURIComponent(url);
  assert.ok(minutesLocationGate(preview));
  assert.equal(canInspect(preview), false);
  assert.equal(bridge("job", url).commit(preview), false);
  for (const bad of [
    preview.replace("HYPERLOCAL", "STANDARD"),
    preview.replace(".com/", ".com.evil/"),
    preview.replace("hyperlocal-preview-page", "checkout"),
  ])
    assert.equal(minutesLocationGate(bad), false);
  const result = settleSearch(
    { id: "job", kind: "search", provider: "flipkart-minutes", url },
    { type: "error", url, reason: "location" },
    new Date(),
  );
  assert.ok(result?.status === "attention");
  assert.equal(result.reason, "location");
  assert.equal(result.url, url);
});

test("Amazon Now uses the verified storefront and restricts configurable entries", () => {
  assert.equal(
    STORES["amazon-now"].start,
    "https://www.amazon.in/tez/browse?qcbrand=qqfsWw9RkO",
  );
  assert.equal(canInspect(STORES["amazon-now"].start), true);
  assert.deepEqual(parseConnected('["amazon-now","jiomart"]'), [
    "amazon-now",
    "jiomart",
  ]);
  const allowed = "https://www.amazon.in/tez/browse?qcbrand=Example";
  assert.equal(amazonNowEntry(allowed), allowed);
  for (const bad of [
    `${allowed}&other=x`,
    allowed.replace("www.amazon.in", "example.com"),
    allowed.replace("browse", "address"),
    `${allowed}#payment`,
  ]) {
    assert.equal(canInspect(bad), false);
    assert.equal(amazonNowEntry(bad), STORES["amazon-now"].start);
  }
  for (const url of Object.values(ADDRESS_PAGES)) {
    assert.ok(sensitivePath(url));
    assert.equal(canInspect(url), false);
    assert.equal(bridge("manual", url).commit(url), false);
    assert.equal(bridge("cart", url, "item").commit(url), false);
  }
});

test("Minutes fallback is limited to an explicit primary-route 404", () => {
  const url = searchUrl("flipkart-minutes", "milk & tea");
  const fallback =
    "https://www.flipkart.com/hyperlocal/pr?q=milk%20%26%20tea&marketplace=HYPERLOCAL&sid=search.flipkart.com";
  assert.equal(minutesFallback(url, 404), fallback);
  const result = settleSearch(
    { id: "job", kind: "search", provider: "flipkart-minutes", url },
    { type: "error", url, statusCode: 404 },
    new Date(),
  );
  assert.ok(result?.status === "attention");
  assert.equal(result.url, fallback);
  for (const status of [200, 403, 429, 500])
    assert.equal(minutesFallback(url, status), undefined);
  assert.equal(minutesFallback(fallback, 404), undefined);
  assert.ok(canInspect(fallback));
  assert.equal(canInspect(`${fallback}&next=address`), false);
  assert.equal(canInspect(fallback.replace("sid=search", "sid=other")), false);
  for (const href of [url, fallback]) {
    const page = fixture(
      href,
      `<div data-testid="address-gate">REDACTED</div>`,
    );
    assert.equal(page.result()?.page, "location");
    const listing = fixture(
      href,
      `<header>REDACTED</header><article data-id="SAMPLE1234567890"><a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890" aria-label="Toned Milk">Milk</a><span>500 ml</span><span>₹42</span><button>Add</button></article>`,
    );
    assert.equal(listing.result()?.candidates[0]?.priceInr, "42");
    assert.ok(listing.reads() > 0);
    const robot = "<p>Verify you are human</p>";
    const card = `<article data-id="SAMPLE1234567890"><a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890" aria-label="Toned Milk">Milk</a><span>500 ml</span><span>₹42</span><button>Add</button></article>`;
    const checked = fixture(href, robot + card).result();
    assert.equal(checked?.page, "captcha");
    assert.deepEqual(checked?.candidates, []);
    // Seen once, it stays the answer: a check that goes away doesn't turn into a price.
    const passing = fixture(href, robot + card, (document) => {
      for (const p of document.querySelectorAll("p")) p.remove();
    }).result();
    assert.equal(passing?.page, "captcha");
    assert.deepEqual(passing?.candidates, []);
    // A card the reader saw but couldn't read: "denied" may be one of the page's own words.
    const unread = card.replace("₹42", "");
    assert.notEqual(
      fixture(href, `<p>Access denied</p>${unread}`).result()?.page,
      "blocked",
    );
  }
});

test("Minutes recognizes visible Add labels and styled MRP on rendered cards", () => {
  const href = searchUrl("flipkart-minutes", "milk");
  const listing = fixture(
    href,
    `<article><a href="/sample/p/itmabcde1234abcd?marketplace=HYPERLOCAL&pid=SAMPLEABCD1234EF"><img alt="Image">Toned Milk</a><div>500 ml</div><div>₹42</div><div class="old">₹49</div><div>ADD</div></article>`,
  );
  const item = listing.result()?.candidates[0];
  assert.equal(item?.label, "Toned Milk");
  assert.equal(item?.priceInr, "42");
  assert.equal(item?.mrpInr, "49");
  assert.equal(item?.available, true);
});

function fixture(
  href: string,
  html: string,
  /** What the page does before each of the reader's later looks. */
  change?: (document: Document) => void,
) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const replies: string[] = [];
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => replies.push(text) },
  };
  const channel = bridge("job", href);
  assert.ok(channel.commit(href));
  let now = 0;
  // Read only behind a prompt, to tell a check page from it. A listing is read without.
  let reads = 0;
  Object.defineProperty(document.body, "innerText", {
    get() {
      reads++;
      return document.body.textContent;
    },
  });
  runInNewContext(
    channel.script(`window.__thrifttoSettle=8000;${captureScript}`),
    {
      document,
      window,
      top: window,
      URL,
      URLSearchParams,
      DOMParser,
      Date: { now: () => now },
      setTimeout: (f: () => void, delay: number) => {
        now += delay;
        change?.(document);
        f();
      },
      getComputedStyle: (el: Element) => ({
        visibility: "visible",
        textDecorationLine: el.matches(".old") ? "line-through" : "none",
      }),
      location: { href },
    },
  );
  return {
    reads: () => reads,
    result: () => {
      assert.ok(!replies.join("").includes("REDACTED"));
      const text = channel.accept(href, replies[0] ?? "");
      return text ? JSON.parse(text) : undefined;
    },
  };
}

// The ways each store's page is known to write our address. The first is how any page does: `URL` has %27 for an apostrophe.
const ownWays: Partial<Record<Provider, (page: string) => string[]>> = {
  jiomart: (page) => [page.replaceAll("%20", "+")],
  instamart: (page) => [
    `${page}&custom_back=true`,
    page.replace("?", "?custom_back=true&"),
    `${page.replaceAll("%20", "+")}&custom_back=true`,
  ],
};

for (const provider of PROVIDERS)
  test(`${provider}: a search for a name with an apostrophe is read from the page's own address`, () => {
    const query = "Zorblax's chips";
    const now = provider === "amazon-now";
    const url = now ? nowListing(query) : searchUrl(provider, query);
    const page = new URL(url).href;
    assert.equal(url, page, "asked for as the page writes it");
    const read = (at: string) =>
      (now
        ? bridge("job", ADDRESS_PAGES[provider] as string, undefined, query)
        : bridge("job", url)
      ).commit(at);
    for (const at of [page, ...(ownWays[provider]?.(page) ?? [])])
      assert.equal(read(at), true, at);
  });

test("Amazon Now's other ways of writing a search, and Minutes' second address, keep the apostrophe", () => {
  const query = "Zorblax's chips";
  const now = nowListing(query);
  const channel = () =>
    bridge("job", ADDRESS_PAGES["amazon-now"] as string, undefined, query);
  for (const at of [
    now.replaceAll("%20", "+"),
    now
      .replace("Zorblax%27s%20chips", "Zorblax's%2520chips")
      .replace("'", "%27"),
  ])
    assert.equal(channel().commit(at), true, at);
  const fallback = minutesFallback(searchUrl("flipkart-minutes", query), 404);
  assert.ok(fallback);
  assert.equal(fallback, new URL(fallback).href);
});

// Made-up searches with what a page may write in another way.
const odd = [
  "Milk",
  "milk (500 ml)",
  "50% milk & tea",
  "a+b soda",
  "milk, toned",
  "7~up!",
  "half/half",
  "jalapeño",
  "दूध",
  "Zorblax’s chips",
];
const results = `${NOW_SEARCH}&searchKeyword=`;
for (const [provider, prefix] of [
  ["amazon-now", results],
  ["jiomart", "https://www.jiomart.com/products?q="],
] as const)
  test(`${provider}: a page may write the same words in another way, but no other words and no other part`, () => {
    const search = (words: string) =>
      provider === "amazon-now"
        ? bridge("job", ADDRESS_PAGES[provider] as string, undefined, words)
        : bridge("job", searchUrl(provider, words));
    // An add's page is that search, opened at its address.
    const add = (words: string) =>
      bridge(
        "job",
        provider === "amazon-now"
          ? nowListing(words)
          : searchUrl(provider, words),
        "product",
      );
    for (const [words, open] of odd.flatMap(
      (words) =>
        [
          [words, search],
          [words, add],
        ] as const,
    )) {
      const allows = (at: string) => open(words).commit(at);
      const encoded = encodeURIComponent(words);
      const form = new URLSearchParams({ q: words }).toString().slice(2);
      for (const same of [
        encoded,
        encoded.replaceAll("%20", "+"),
        form,
        form.replaceAll("+", "%20"),
        encodeURIComponent(words.toLowerCase()),
        encoded.replaceAll("%2C", ",").replaceAll("%2F", "/"),
      ])
        assert.equal(
          allows(prefix + same),
          // For an add at Amazon Now `canInspect` wants these signs encoded, as before.
          open === search ||
            provider === "jiomart" ||
            !/[~,/]/.test(words.includes("~") ? words : same),
          prefix + same,
        );
      for (const other of [
        `${encoded}s`,
        `${encoded}%20tea`,
        `${encoded}&next=cart`,
        `${encoded}#cart`,
        encoded.slice(0, 1),
        "",
      ])
        assert.equal(allows(prefix + other), false, prefix + other);
    }
  });

test("two spaces, or one at the end, are the same search as one and none, at every store", () => {
  for (const provider of PROVIDERS)
    assert.deepEqual(
      searchTarget(provider, " toned  milk "),
      searchTarget(provider, "toned milk"),
      provider,
    );
});

test("the development line says how a page left its search, never the word or the address", () => {
  const from = searchDestinations(searchUrl("jiomart", "Secret milk"));
  const base = "https://www.jiomart.com";
  for (const [to, line] of [
    [undefined, "opened a window"],
    [
      `${base}/products?q=secret++milk&sort=private`,
      "site same yes · path same yes · word same yes · parts added 1 · after # no",
    ],
    [
      `${base}/c/private#private`,
      "site same yes · path same no · word same no · parts added 0 · after # yes",
    ],
    [
      "https://example.org/products?q=silk",
      "site same no · path same yes · word same no · parts added 0 · after # no",
    ],
  ] as const)
    assert.equal(leftSearch(from, "Secret milk", to), line);
});
