import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  COMPARED,
  PROVIDERS,
  type Provider,
  type ReviewItem,
} from "../capture.ts";
import { closedMinutes, minutesClosure } from "../minutes-hours.ts";
import {
  activeSyncStores,
  closeLatePage,
  connectionState,
  deliver,
  groupByPack,
  type Job,
  type JobEvent,
  LATE_PAGE_MS,
  listingFor,
  MAX_PARALLEL,
  openStoreCount,
  parseConnected,
  restoreConnections,
  SEARCH_PAGES,
  type StoreResult,
  searchNavigation,
  searchUrl,
  startSearch,
  takeLatePlace,
} from "../search.ts";

const now = new Date("2026-12-15T10:00:00.000Z");

test("location sync keeps pickers apart while unrelated stores fill the second slot", () => {
  assert.deepEqual(activeSyncStores([]), []);
  assert.deepEqual(activeSyncStores(PROVIDERS), ["blinkit", "zepto"]);
  for (const picker of ["bigbasket", "flipkart-minutes"] as const) {
    for (const other of ["amazon-now", "blinkit", "zepto"] as const) {
      assert.deepEqual(activeSyncStores([picker, other, "instamart"]), [
        picker,
        other,
      ]);
      assert.deepEqual(activeSyncStores([other, picker, "instamart"]), [
        other,
        picker,
      ]);
    }
    for (const next of [
      "bigbasket",
      "jiomart",
      "flipkart-minutes",
      "instamart",
    ] as const) {
      if (next !== picker) {
        assert.deepEqual(activeSyncStores([picker, next, "zepto"]), [picker]);
        assert.deepEqual(activeSyncStores([next, picker]), [next]);
      }
    }
  }
});

test("no other store's setup runs beside JioMart's", () => {
  for (const other of PROVIDERS) {
    if (other === "jiomart") continue;
    assert.deepEqual(activeSyncStores(["jiomart", other, "zepto"]), [
      "jiomart",
    ]);
    assert.deepEqual(activeSyncStores([other, "jiomart", "zepto"]), [other]);
  }
});

test("Minutes closure excludes prices and expires at the next opening in India", () => {
  const provider = "flipkart-minutes";
  const web = fakeWebViews([provider]);
  const data = minutesClosure("Closed for the day! We'll be back at 6 AM.");
  assert.ok(data);
  web.fire(provider, {
    type: "message",
    url: searchUrl(provider, "toned milk"),
    data,
  });
  const result = web.updates[0]?.[1];
  assert.ok(result);
  assert.deepEqual(connectionState(result), {
    status: "closed",
    opens: "6 AM",
    until: Date.parse("2026-12-16T00:30:00Z"),
  });
  assert.deepEqual(web.finished(), []);
  assert.equal(
    openStoreCount({ [provider]: connectionState(result) }),
    COMPARED.length - 1,
  );
  assert.equal(
    minutesClosure("Closed for the day! We'll be back at 16 AM"),
    undefined,
  );
  assert.equal(minutesClosure("We'll be back at 6 AM"), undefined);
});

test("verification distinguishes delivery gates from login, prices and retry on every store", () => {
  for (const provider of PROVIDERS) {
    const url = searchUrl(provider, "milk");
    const attention = (
      reason: "login" | "location" | "error" | "captcha" | "blocked",
    ) => ({ status: "attention", reason, url }) as const;
    assert.equal(
      connectionState({
        status: "found",
        items: [{ provider, priceInr: "42" } as ReviewItem],
      }),
      "connected",
    );
    assert.equal(connectionState(attention("location")), "address");
    assert.equal(connectionState(attention("login")), "login");
    const failures: StoreResult[] = [
      attention("error"),
      attention("captcha"),
      attention("blocked"),
      { status: "timed_out", url } as const,
      { status: "no_results" } as const,
      { status: "found", items: [] },
    ];
    for (const failure of failures)
      assert.equal(connectionState(failure), "retry");
    const stored = JSON.stringify({
      [provider]: "address",
      other: "connected",
    });
    assert.deepEqual(restoreConnections(stored, null, null), {
      [provider]: "address",
    });
    assert.deepEqual(
      restoreConnections(null, JSON.stringify([provider]), null),
      { [provider]: "connected" },
    );
    assert.deepEqual(
      restoreConnections(null, null, JSON.stringify([provider])),
      { [provider]: "retry" },
    );
    assert.deepEqual(
      restoreConnections(
        "{}",
        JSON.stringify([provider]),
        JSON.stringify([provider]),
      ),
      {},
    );
  }
});
test("Minutes that opened while the app was closed comes back as a store that needs a check", () => {
  const closed = closedMinutes("closed:10:00 AM", new Date());
  const restore = (until?: number) =>
    restoreConnections(
      JSON.stringify({ "flipkart-minutes": { ...closed, until } }),
      null,
      null,
    )["flipkart-minutes"];
  assert.deepEqual(restore(closed?.until), closed);
  assert.equal(restore((closed?.until ?? 0) - 86_400_000), "address");
});
const pvid = "2a231315-2b07-4de0-af4a-3a4f9c48ad0c";

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    productUrl: `https://www.zepto.com/pn/amul-taaza/pvid/${pvid}`,
    productId: pvid,
    storeId: "web",
    label: "Amul Taaza Toned Milk",
    variant: "Amul Taaza Toned Milk",
    pack: "500 ml",
    priceInr: "27",
    mrpInr: "29",
    imageUrl: "https://cdn.zeptonow.com/a.jpg",
    available: true,
    ...overrides,
  };
}

const capture = (candidates: unknown[], page = "ok") =>
  JSON.stringify({ type: "thriftto-capture", candidates, page });

type Timer = { fn: () => void; ms: number; cleared: boolean };

// Stands in for HiddenPages: records every page mount and lets the test fire WebView events.
function fakeWebViews(connected: readonly Provider[]) {
  const timers: Timer[] = [];
  const loads: Job[] = [];
  let mounted: readonly Job[] = [];
  const updates: [Provider, StoreResult][] = [];
  let finished: ReviewItem[] | undefined;
  const run = startSearch({
    query: " toned milk ",
    connected,
    now: () => now,
    mount: (active) => {
      for (const job of active)
        if (!mounted.some((entry) => entry.id === job.id)) loads.push(job);
      mounted = active;
    },
    update: (provider, result) => updates.push([provider, result]),
    done: (items) => {
      finished = items;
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
  return {
    run,
    timers,
    loads,
    updates,
    mounted: () => mounted,
    finished: () => finished,
    fire: (provider: Provider, event: JobEvent) => run.event(provider, event),
  };
}

test("BigBasket reports missing quick delivery evidence without accepting regular offers", () => {
  const provider = "bigbasket";
  for (const quickService of [false, undefined, true]) {
    const web = fakeWebViews([provider]);
    web.fire(provider, {
      type: "message",
      url: searchUrl(provider, "toned milk"),
      data: capture([
        candidate({
          productId: "123",
          productUrl: "https://www.bigbasket.com/pd/123/milk/",
          imageUrl: undefined,
          quickService,
        }),
      ]),
    });
    const result = web.updates[0]?.[1];
    assert.ok(result);
    // Nothing quick for one search is no fault of the set-up.
    assert.equal(connectionState(result), "connected");
    if (!quickService) {
      assert.equal(result.status, "attention");
      assert.equal(result.reason, "quickService");
      assert.match(result.diagnostic ?? "", /quickServiceUnknown$/);
      assert.deepEqual(web.finished(), []);
    }
  }
});

test("Zepto searches product terms without a pack, but preserves size-only queries", () => {
  assert.equal(
    searchUrl("zepto", "amul milk 500 ml"),
    searchUrl("zepto", "amul milk"),
  );
  assert.equal(
    searchUrl("zepto", "500 ml"),
    "https://www.zepto.com/search?query=500%20ml",
  );
  assert.equal(
    searchUrl("blinkit", "milk 500 ml"),
    "https://blinkit.com/s/?q=milk%20500%20ml",
  );
});

test("each store encodes its search query in a link or exclusively in the Now search job", () => {
  for (const provider of PROVIDERS) {
    const url = new URL(searchUrl(provider, " milk & eggs "));
    assert.equal(url.protocol, "https:");
    assert.equal(SEARCH_PAGES[provider].verified, false);
    assert.ok(SEARCH_PAGES[provider].source.length > 10);
    if (provider === "amazon-now") {
      assert.equal(url.href, "https://www.amazon.in/tez/browse/home");
      const web = fakeWebViews([provider]);
      assert.deepEqual(web.loads, [
        {
          kind: "search",
          id: provider,
          provider,
          url: url.href,
          storefrontQuery: "toned milk",
        },
      ]);
      web.run.cancel();
    } else assert.ok(url.href.includes("milk%20%26%20eggs"));
  }
});

test("only connected stores are searched, each loaded exactly once", () => {
  const web = fakeWebViews(["zepto", "blinkit"]);
  assert.deepEqual(
    web.loads.map((job) => [job.provider, job.url]),
    [
      ["blinkit", "https://blinkit.com/s/?q=toned%20milk"],
      ["zepto", "https://www.zepto.com/search?query=toned%20milk"],
    ],
  );
  web.fire("zepto", {
    type: "message",
    data: capture([candidate()]),
    url: "https://www.zepto.com/search?query=toned%20milk",
  });
  web.fire("zepto", {
    type: "message",
    data: capture([candidate({ priceInr: "1" })]),
    url: "https://www.zepto.com/search?query=toned%20milk",
  });
  assert.deepEqual(
    web.mounted().map((job) => job.provider),
    ["blinkit"],
  );
  web.fire("blinkit", {
    type: "message",
    data: capture([]),
    url: "https://blinkit.com/s/?q=toned%20milk",
  });
  assert.equal(web.loads.length, 2);
  assert.deepEqual(web.mounted(), []);
  assert.deepEqual(
    web.updates.map(([provider, result]) => [provider, result.status]),
    [
      ["zepto", "found"],
      // It didn’t say that it has nothing.
      ["blinkit", "attention"],
    ],
  );
  const items = web.finished() ?? [];
  assert.equal(items.length, 1);
  assert.equal(items[0]?.priceInr, "27");
  assert.equal(items[0]?.mrpInr, "29");
  assert.equal(items[0]?.imageUrl, "https://cdn.zeptonow.com/a.jpg");
  assert.equal(items[0]?.productId, pvid);
  assert.ok(web.timers.every((timer) => timer.cleared));
});

test("Blinkit redirects stay on store hosts; diagnostics exclude queries, private paths and arbitrary messages", () => {
  const url = "https://www.blinkit.com/s/?q=private#fragment";
  assert.ok(searchNavigation("blinkit", url));
  for (const invalid of [
    "https://www.blinkit.com.evil.example/s/",
    "https://www.blinkit.com/cart",
    "https://www.zepto.com/search",
    "https://private@www.blinkit.com/s/",
  ])
    assert.equal(searchNavigation("blinkit", invalid), false);
  const message = (diagnostic: unknown) => {
    const web = fakeWebViews(["blinkit"]);
    web.fire("blinkit", {
      type: "message",
      url,
      data: JSON.stringify({
        type: "thriftto-capture",
        candidates: [],
        page: "ok",
        diagnostic,
      }),
    });
    return web;
  };
  for (const bad of [
    { cards: 2, reason: "private" },
    { cards: -1, reason: "priceAmbiguous" },
    { cards: 1, reason: "priceAmbiguous", secret: "private" },
    { cards: 0, reason: "none", unread: "private" },
  ])
    assert.equal(
      message(bad).updates[0]?.[1].diagnostic,
      "www.blinkit.com/s/ · ok · 0 ms · 0 cards · parserError",
    );
  const web = message({ cards: 3, reason: "priceAmbiguous" });
  assert.equal(web.loads.length, 1);
  assert.equal(web.updates[0]?.[1].status, "attention");
  assert.equal(
    web.updates[0]?.[1].diagnostic,
    "www.blinkit.com/s/ · ok · 0 ms · 3 cards · priceAmbiguous",
  );
  const slow = fakeWebViews(["blinkit"]);
  slow.fire("blinkit", {
    type: "loading",
    url: "https://www.blinkit.com/search/private?q=secret",
  });
  slow.timers[0]?.fn();
  assert.equal(
    slow.updates[0]?.[1].diagnostic,
    "www.blinkit.com/search/… · timeout · 30000 ms · 0 cards · no response",
  );
  const blocked = fakeWebViews(["blinkit"]);
  blocked.fire("blinkit", { type: "error", reason: "blocked", url });
  assert.equal(
    blocked.updates[0]?.[1].diagnostic,
    "www.blinkit.com/s/ · blocked · 0 ms · 0 cards · not parsed",
  );
  assert.equal(blocked.loads.length, 1);
});

test("JioMart opens one products search with the encoded query", () => {
  const web = fakeWebViews(["jiomart"]);
  assert.deepEqual(
    web.loads.map((job) => job.url),
    ["https://www.jiomart.com/products?q=toned%20milk"],
  );
  web.run.cancel();
});

test("cart handoff keeps only canonical variations of the original search", () => {
  const provider = "jiomart";
  const url = searchUrl(provider, "toned milk");
  const normalized = url.replace("%20", "+");
  for (const listingUrl of [
    normalized,
    normalized.replace("milk", "tea"),
    "https://www.jiomart.com/cart",
  ]) {
    const web = fakeWebViews([provider]);
    web.fire(provider, {
      type: "message",
      url,
      listingUrl,
      data: capture([
        candidate({
          productId: "123",
          productUrl: "https://www.jiomart.com/product/milk-abc123-123",
          quickService: true,
          imageUrl: undefined,
        }),
      ]),
    });
    const offer = web.finished()?.[0];
    assert.ok(offer);
    assert.equal(
      listingFor(offer),
      listingUrl === normalized ? normalized : url,
    );
  }
});

test("a queued store's diagnostic measures only its own load time", () => {
  let ms = 0;
  const updates: StoreResult[] = [];
  const run = startSearch({
    connected: ["blinkit", "zepto"],
    parallel: 1,
    query: "milk",
    mount: () => {},
    update: (_, result) => updates.push(result),
    done: () => {},
    now: () => new Date(ms),
  });
  ms = 9_000;
  run.event("blinkit", { type: "error", url: searchUrl("blinkit", "milk") });
  ms = 10_000;
  run.event("zepto", { type: "error", url: searchUrl("zepto", "milk") });
  assert.match(updates[0]?.diagnostic ?? "", / · 9000 ms · /);
  assert.match(updates[1]?.diagnostic ?? "", / · 1000 ms · /);
});

test("the technical search line goes to the development log only", (t) => {
  const log = t.mock.method(console, "log", () => {});
  const search = () => {
    const run = startSearch({
      connected: ["blinkit"],
      query: "milk",
      mount: () => {},
      update: () => {},
      done: () => {},
      now: () => new Date(0),
    });
    run.event("blinkit", { type: "error", url: searchUrl("blinkit", "milk") });
  };
  search();
  assert.equal(log.mock.callCount(), 0);
  Object.assign(globalThis, { __DEV__: true });
  t.after(() => Reflect.deleteProperty(globalThis, "__DEV__"));
  search();
  assert.deepEqual(log.mock.calls[0]?.arguments, [
    "[thriftto-search] blinkit: blinkit.com/s/ · error · 0 ms · 0 cards · not parsed · loads 0",
  ]);
});

test("no connected store means no page loads", () => {
  const web = fakeWebViews([]);
  assert.equal(web.loads.length, 0);
  assert.deepEqual(web.finished(), []);
});

test("only one Minutes address switch can renew a search deadline", () => {
  const web = fakeWebViews(["flipkart-minutes"]);
  const url = web.loads[0]?.url;
  assert.ok(url);
  for (let i = 0; i < 2; i++)
    web.fire("flipkart-minutes", { type: "loading", switched: true, url });
  assert.equal(web.timers.length, 2);
  assert.equal(web.timers[0]?.cleared, true);
  web.timers[1]?.fn();
  assert.equal(web.updates[0]?.[1].status, "timed_out");
});

test("Now can renew its deadline once for the guest listing", () => {
  const web = fakeWebViews(["amazon-now"]);
  const url = web.loads[0]?.url;
  assert.ok(url);
  for (let i = 0; i < 2; i++)
    web.fire("amazon-now", { type: "loading", switched: true, url });
  assert.equal(web.timers.length, 2);
  assert.equal(web.timers[0]?.cleared, true);
  web.timers[1]?.fn();
  assert.equal(web.updates[0]?.[1].status, "timed_out");
});

test("all seven can run in parallel with per-store deadlines", () => {
  const web = fakeWebViews(PROVIDERS);
  assert.equal(MAX_PARALLEL, 7);
  assert.equal(web.mounted().length, 7);
  assert.equal(web.timers.length, 7);
  assert.deepEqual(
    web.timers.map((timer) => timer.ms),
    web
      .mounted()
      .map((job) =>
        ["zepto", "instamart"].includes(job.provider)
          ? 20_000
          : ["amazon-now", "jiomart", "bigbasket", "blinkit"].includes(
                job.provider,
              )
            ? 30_000
            : 15_000,
      ),
  );
  for (const timer of web.timers) timer.fn();
  assert.ok(web.updates.every(([, result]) => result.status === "timed_out"));
  assert.deepEqual(web.finished(), []);
  assert.equal(web.loads.length, 7);
});

test("login, location, captcha and error pages need attention and are never retried", () => {
  const web = fakeWebViews(["blinkit", "zepto", "bigbasket", "jiomart"]);
  web.fire("blinkit", {
    type: "message",
    data: capture([], "login"),
    url: "https://blinkit.com/login",
  });
  web.fire("zepto", {
    type: "message",
    data: capture([candidate()], "location"),
    url: "https://www.zepto.com/search?query=toned%20milk",
  });
  web.fire("bigbasket", {
    type: "message",
    data: capture([], "captcha"),
    url: "https://www.bigbasket.com/ps/?q=toned%20milk",
  });
  web.fire("jiomart", {
    type: "error",
    url: "https://www.jiomart.com/search/toned%20milk",
  });
  assert.deepEqual(
    web.updates.map(([provider, result]) => [
      provider,
      result.status === "attention" ? result.reason : result.status,
    ]),
    [
      ["blinkit", "login"],
      ["zepto", "location"],
      ["bigbasket", "captcha"],
      ["jiomart", "error"],
    ],
  );
  assert.equal(web.loads.length, 4);
  assert.deepEqual(web.finished(), []);
});

test("messages from another host are ignored until timeout", () => {
  const web = fakeWebViews(["zepto"]);
  web.fire("zepto", {
    type: "message",
    data: capture([candidate()]),
    url: "https://evil.example/search",
  });
  assert.equal(web.updates.length, 0);
  web.timers[0]?.fn();
  assert.equal(web.updates[0]?.[1].status, "timed_out");
});

test("an answer that can't be used is an error at once, never prices and never silence", () => {
  for (const data of [
    "{not json",
    capture([], "admin"),
    capture(Array.from({ length: 101 }, () => candidate())),
  ]) {
    const web = fakeWebViews(["zepto"]);
    web.fire("zepto", {
      type: "message",
      data,
      url: "https://www.zepto.com/search",
    });
    const result = web.updates[0]?.[1];
    assert.ok(result?.status === "attention");
    assert.equal(result.reason, "unreadable");
    assert.match(result.diagnostic ?? "", / · 0 cards · parserError$/);
    assert.deepEqual(web.finished(), []);
  }
});

test("cancel unmounts every page and ignores late events", () => {
  const web = fakeWebViews(["zepto", "blinkit"]);
  web.run.cancel();
  assert.deepEqual(web.mounted(), []);
  web.fire("zepto", {
    type: "message",
    data: capture([candidate()]),
    url: "https://www.zepto.com/search",
  });
  assert.equal(web.updates.length, 0);
  assert.equal(web.finished(), undefined);
  assert.ok(web.timers.every((timer) => timer.cleared));
});

function item(overrides: Partial<ReviewItem>): ReviewItem {
  return {
    id: "x",
    needsSkuMapping: true,
    provider: "zepto",
    productUrl: "https://www.zepto.com/pn/a/pvid/x",
    productId: "x",
    storeId: "web",
    sku: "zepto:x",
    label: "Milk",
    variant: "Milk",
    pack: "500 ml",
    priceInr: "27",
    available: true,
    observedAt: now.toISOString(),
    ...overrides,
  };
}

test("pack thumbnails prefer the best offer and fall back within the same pack", () => {
  const best = "https://cdn.zeptonow.com/best.jpg";
  const other = "https://cdn.zeptonow.com/other.jpg";
  const offers = [
    item({ priceInr: "32", imageUrl: other }),
    item({ priceInr: "30", imageUrl: best }),
  ];
  assert.equal(groupByPack(offers, [])[0]?.imageUrl, best);
  assert.equal(
    groupByPack([item({ priceInr: "25" }), ...offers], [])[0]?.imageUrl,
    best,
  );
});

test("results group by exact pack with the cheapest in-stock offer first", () => {
  const groups = groupByPack(
    [
      item({ id: "a", provider: "zepto", priceInr: "27" }),
      item({ id: "b", provider: "blinkit", priceInr: "25", available: false }),
      item({
        id: "c",
        provider: "instamart",
        priceInr: "26.5",
        pack: "500  ML",
      }),
      item({ id: "d", provider: "bigbasket", priceInr: "26.50" }),
      item({ id: "e", provider: "jiomart", priceInr: "50", pack: "1 l" }),
      item({
        id: "f",
        provider: "blinkit",
        priceInr: "20",
        pack: "200 ml",
        available: false,
      }),
    ],
    [],
  );
  assert.deepEqual(
    groups.map((group) => [group.pack, group.items.map((row) => row.id)]),
    [
      ["500 ml", ["c", "d", "a", "b"]],
      ["1 l", ["e"]],
      ["200 ml", ["f"]],
    ],
  );
});

test("observations are sent only with a token, otherwise kept on the device", async (t) => {
  const items = [item({ id: "a" })];
  let store: string | null = null;
  const io = {
    read: async () => store,
    write: async (value: string) => {
      store = value;
    },
  };
  const send = t.mock.fn(async () => {});
  assert.equal(
    await deliver({
      items,
      pin: "560001",
      token: undefined,
      endpoint: "http://127.0.0.1:3000/v2/observations",
      send,
      ...io,
    }),
    "kept",
  );
  assert.equal(send.mock.callCount(), 0);
  assert.equal(JSON.parse(store ?? "[]").length, 1);
  assert.equal(
    await deliver({
      items,
      pin: undefined,
      token: "tok",
      endpoint: "http://127.0.0.1:3000/v2/observations",
      send,
      ...io,
    }),
    "kept",
  );
  assert.equal(send.mock.callCount(), 0);
  assert.equal(
    await deliver({
      items,
      pin: "560001",
      token: "tok",
      endpoint: "http://127.0.0.1:3000/v2/observations",
      send,
      ...io,
    }),
    "sent",
  );
  assert.equal(send.mock.callCount(), 1);
  const [, token, body] = (send.mock.calls[0]?.arguments ??
    []) as unknown as string[];
  assert.equal(token, "tok");
  const row = JSON.parse(String(body));
  assert.equal(row.pin, "560001");
  assert.equal("imageUrl" in row || "mrpInr" in row, false);
  const failing = t.mock.fn(async () => {
    throw new Error("down");
  });
  assert.equal(
    await deliver({
      items,
      pin: "560001",
      token: "tok",
      endpoint: "http://127.0.0.1:3000/v2/observations",
      send: failing,
      ...io,
    }),
    "kept",
  );
  assert.equal(JSON.parse(store ?? "[]").length, 3);
  assert.equal(
    await deliver({
      items: [],
      pin: "560001",
      token: "tok",
      endpoint: "x",
      send,
      ...io,
    }),
    "none",
  );
});

test("connected stores are parsed strictly from storage", () => {
  assert.deepEqual(parseConnected('["zepto","blinkit","evil"]'), [
    "blinkit",
    "zepto",
  ]);
  for (const raw of [null, "", "nope", '{"zepto":true}'])
    assert.deepEqual(parseConnected(raw), []);
});

/** The main search on a fake clock: two pages at once, and a place for a late one. */
function lateSearch(t: TestContext, connected: Provider[]) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const updates: [Provider, string, boolean | undefined][] = [];
  const state = { open: [] as string[], late: "" as string, done: 0 };
  const run = startSearch({
    query: "milk",
    connected,
    parallel: 2,
    late: true,
    mount: (active, late) => {
      state.open = active.map((job) => job.id);
      state.late = late?.id ?? "";
    },
    update: (provider, result, late) =>
      updates.push([provider, result.status, late]),
    done: () => state.done++,
  });
  t.after(run.cancel);
  const alive = (id: Provider) =>
    run.event(id, { type: "loading", url: searchUrl(id, "milk"), alive: true });
  return { run, state, updates, alive };
}

test("a slow page that lives gives its place to the next store and still counts once", (t) => {
  const { state, updates, alive, run } = lateSearch(t, [
    "blinkit",
    "jiomart",
    "zepto",
    "bigbasket",
  ]);
  const [first, second] = state.open as Provider[];
  assert.ok(first && second);
  alive(second);
  t.mock.timers.tick(20_000);
  const waiting = state.late;
  assert.equal(waiting, second);
  assert.equal(state.open.length, 3, "two that work, and the late one");
  // The same store never gets a second page, nor a second late page beside it.
  assert.equal(new Set(state.open).size, 3);
  for (const id of state.open) alive(id as Provider);
  t.mock.timers.tick(20_000);
  assert.equal(state.late, second);
  // Blinkit's page keeps its place for 60 s, BigBasket's ends after its 30, then JioMart's never begins.
  for (let s = 0; s < 70; s++) t.mock.timers.tick(1_000);
  assert.deepEqual(state.open, [second]);
  assert.equal(state.done, 1, "the search is done without the late store");
  run.event(second, {
    type: "error",
    url: searchUrl(second, "milk"),
    statusCode: 500,
  });
  assert.deepEqual(state.open, []);
  assert.equal(state.done, 1);
  assert.equal(updates.length, 4);
  assert.deepEqual(updates.at(-1), [second, "attention", true]);
  assert.equal(updates.filter(([, , late]) => late).length, 1);
});

test("a late page ends at LATE_PAGE_MS, counted from its opening, and never loads again by itself", (t) => {
  const { state, updates, alive } = lateSearch(t, ["instamart"]);
  alive("instamart");
  t.mock.timers.tick(20_000);
  t.mock.timers.tick(LATE_PAGE_MS - 20_001);
  assert.deepEqual(state.open, ["instamart"]);
  assert.equal(updates.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(updates, [["instamart", "timed_out", true]]);
  assert.deepEqual(state.open, []);
  t.mock.timers.tick(LATE_PAGE_MS);
  assert.deepEqual(state.open, []);
});

test("a page becomes the late one as soon as its reader has waited in vain", (t) => {
  const { state, updates, run } = lateSearch(t, [
    "blinkit",
    "zepto",
    "instamart",
  ]);
  t.mock.timers.tick(14_000);
  const nothing = {
    type: "message",
    url: searchUrl("zepto", "milk"),
    data: `loading:${JSON.stringify({
      type: "thriftto-capture",
      page: "ok",
      candidates: [],
      diagnostic: { cards: 0, reason: "searchIncomplete" },
    })}`,
  } as const;
  run.event("zepto", nothing);
  assert.equal(state.late, "zepto");
  assert.ok(state.open.includes("instamart"), "the next store has its place");
  run.event("zepto", nothing);
  assert.equal(updates.length, 0);
  // Two minutes from its opening, not from here.
  t.mock.timers.tick(LATE_PAGE_MS - 14_000);
  assert.deepEqual(
    updates.find(([provider]) => provider === "zepto"),
    ["zepto", "timed_out", true],
  );
});

test("a cancelled search frees the late place, and its late answer counts nowhere", (t) => {
  const { state, updates, alive, run } = lateSearch(t, ["instamart"]);
  alive("instamart");
  t.mock.timers.tick(20_000);
  assert.equal(
    takeLatePlace(() => {}),
    undefined,
    "one late page in the app",
  );
  run.cancel();
  assert.deepEqual(state.open, []);
  const release = takeLatePlace(() => {});
  assert.ok(release);
  release();
  run.event("instamart", {
    type: "error",
    url: searchUrl("instamart", "milk"),
  });
  t.mock.timers.tick(LATE_PAGE_MS);
  assert.equal(updates.length, 0);
});

test("ending one store's page leaves the others' pages, answers and time limits alone", (t) => {
  const { state, updates, alive, run } = lateSearch(t, [
    "blinkit",
    "amazon-now",
    "zepto",
    "bigbasket",
  ]);
  const error = (id: Provider) =>
    run.event(id, { type: "error", url: searchUrl(id, "milk") });
  const [first = "", second = ""] = state.open;
  assert.equal(state.open.length, 2);
  // Open: the next store takes its place, and the other page stays.
  run.end(first as Provider);
  assert.equal(state.open.length, 2);
  assert.equal(state.open[0], second);
  // Waiting: it never opens.
  const waiting = ["blinkit", "amazon-now", "zepto", "bigbasket"].find(
    (id) => id !== first && !state.open.includes(id),
  );
  run.end(waiting as Provider);
  error(first as Provider);
  assert.equal(updates.length, 0);
  error(second as Provider);
  assert.equal(state.open.length, 1);
  assert.equal(state.done, 0);
  // The last one is slow and holds the late place. Ended, it frees that place.
  const last = state.open[0] as Provider;
  alive(last);
  t.mock.timers.tick(30_000);
  assert.equal(state.late, last);
  run.end(last);
  assert.deepEqual([state.open, state.late, state.done], [[], "", 1]);
  const release = takeLatePlace(() => {});
  assert.ok(release);
  release();
  t.mock.timers.tick(LATE_PAGE_MS);
  assert.deepEqual(
    updates.map(([id]) => id),
    [second],
  );
});

const milkAt = (id: Provider) =>
  ({ type: "error", url: searchUrl(id, "milk"), statusCode: 500 }) as const;

test("two stores past their limits both count when they answer later, and one that never begins ends", (t) => {
  const { state, updates, alive, run } = lateSearch(t, [
    "blinkit",
    "zepto",
    "amazon-now",
  ]);
  const opened = new Map<string, number>();
  let most = 0;
  const until = (seconds: number) => {
    while (Date.now() < 1_000_000 + seconds * 1_000) {
      t.mock.timers.tick(500);
      most = Math.max(most, state.open.length);
      for (const id of state.open)
        if (!opened.has(id)) opened.set(id, (Date.now() - 1_000_000) / 1_000);
    }
  };
  // Neither Blinkit nor Zepto has begun: Zepto gets the late place, and the next store starts as before.
  until(20);
  assert.equal(state.late, "zepto");
  assert.equal(opened.get("amazon-now"), 20);
  alive("amazon-now");
  // Blinkit never begins, and holds up nobody.
  until(30);
  assert.deepEqual(updates, [["blinkit", "timed_out", false]]);
  until(35);
  alive("zepto");
  until(55);
  assert.deepEqual(state.open.toSorted(), ["amazon-now", "zepto"]);
  run.event("amazon-now", milkAt("amazon-now"));
  assert.equal(state.done, 1);
  until(100);
  run.event("zepto", milkAt("zepto"));
  assert.deepEqual(updates.slice(1), [
    ["amazon-now", "attention", false],
    ["zepto", "attention", true],
  ]);
  assert.equal(most, 3);
  assert.deepEqual([state.open, state.done], [[], 1]);
});

test("a page that hasn't begun waits twice its limit in the late place, not longer", (t) => {
  const { state, updates } = lateSearch(t, ["zepto"]);
  t.mock.timers.tick(20_000);
  t.mock.timers.tick(19_999);
  assert.deepEqual([state.open, state.late], [["zepto"], "zepto"]);
  t.mock.timers.tick(1);
  assert.deepEqual(updates, [["zepto", "timed_out", true]]);
  assert.deepEqual([state.open, state.done], [[], 1]);
});

test("a slow page keeps its working place until the late one is free, and the stores in line go on beside it", (t) => {
  const { state, updates, alive, run } = lateSearch(t, [
    "blinkit",
    "zepto",
    "bigbasket",
    "amazon-now",
    "jiomart",
  ]);
  alive("blinkit");
  alive("zepto");
  t.mock.timers.tick(20_000);
  assert.deepEqual(state.open, ["blinkit", "zepto", "bigbasket"]);
  alive("bigbasket");
  t.mock.timers.tick(10_000);
  assert.deepEqual(state.open, ["blinkit", "zepto", "bigbasket"]);
  assert.equal(updates.length, 0);
  // One is kept already: a third slow page leaves its place, so the line moves.
  t.mock.timers.tick(20_000);
  assert.deepEqual(updates, [["bigbasket", "timed_out", false]]);
  assert.deepEqual(state.open, ["blinkit", "zepto", "amazon-now"]);
  // The late place is free: Blinkit's page moves there, with its longer time, and the last store starts.
  run.event("zepto", milkAt("zepto"));
  assert.equal(state.late, "blinkit");
  assert.deepEqual(state.open, ["blinkit", "amazon-now", "jiomart"]);
  t.mock.timers.tick(LATE_PAGE_MS - 50_001);
  assert.ok(state.open.includes("blinkit"));
  t.mock.timers.tick(1);
  assert.deepEqual(updates.at(-1), ["blinkit", "timed_out", true]);
});

test("with the late place taken a slow page ends at its limit if it hasn't begun, else at twice its limit", (t) => {
  const release = takeLatePlace(() => {});
  t.after(() => release?.());
  const { state, updates, alive } = lateSearch(t, ["zepto", "instamart"]);
  alive("instamart");
  t.mock.timers.tick(20_000);
  assert.deepEqual(updates, [["zepto", "timed_out", false]]);
  assert.deepEqual([state.open, state.late], [["instamart"], ""]);
  t.mock.timers.tick(20_000);
  assert.deepEqual(updates.at(-1), ["instamart", "timed_out", false]);
  assert.deepEqual(state.open, []);
});

/** Seconds from the start of the search: the clock goes on in steps, as each timer counts from the moment it is set. */
const clock = (t: TestContext) => (seconds: number) => {
  while (Date.now() < 1_000_000 + seconds * 1_000) t.mock.timers.tick(500);
};

test("a page that hadn't begun at its limit costs no price of one that had", (t) => {
  const { state, updates, alive, run } = lateSearch(t, ["blinkit", "zepto"]);
  const until = clock(t);
  alive("blinkit");
  until(20);
  assert.equal(state.late, "zepto");
  until(35);
  alive("zepto");
  until(59);
  assert.deepEqual(state.open, ["blinkit", "zepto"], "both go on");
  // Blinkit needs the longer time now.
  until(61);
  assert.deepEqual([state.open, state.late], [["blinkit"], "blinkit"]);
  assert.deepEqual(updates, [["zepto", "timed_out", false]]);
  until(75);
  run.event("blinkit", milkAt("blinkit"));
  assert.deepEqual(updates.at(-1), ["blinkit", "attention", true]);
});

for (const begins of [undefined, 35])
  test(`four slow stores as seen on 25 Dec 2026: only Zepto is lost, which ${begins ? `begins at ${begins} s and stays silent` : "never begins"}`, (t) => {
    const { state, updates, alive, run } = lateSearch(t, [
      "blinkit",
      "zepto",
      "bigbasket",
      "amazon-now",
    ]);
    const until = clock(t);
    const answers = (id: Provider) => {
      assert.ok(state.open.includes(id), `${id} is still open`);
      run.event(id, milkAt(id));
      assert.deepEqual(updates.at(-1)?.slice(0, 2), [id, "attention"]);
    };
    alive("blinkit");
    until(20.5);
    alive("bigbasket");
    until(begins ?? 38);
    if (begins) alive("zepto");
    until(39);
    // Zepto's page and the two that work: the last store had to wait.
    assert.deepEqual(state.open, ["blinkit", "zepto", "bigbasket"]);
    answers("blinkit");
    assert.deepEqual(state.open, ["zepto", "bigbasket", "amazon-now"]);
    alive("amazon-now");
    until(68.5);
    assert.equal(state.open.includes("zepto"), !!begins);
    // Amazon Now is at its limit now, and gets the late place.
    until(69.5);
    assert.deepEqual(state.open, ["bigbasket", "amazon-now"]);
    until(70);
    answers("bigbasket");
    until(150);
    answers("amazon-now");
    assert.deepEqual(
      updates.filter(([, status]) => status === "timed_out").map(([id]) => id),
      ["zepto"],
    );
    assert.deepEqual([state.open, state.done], [[], 1]);
  });

test("a late page that the app closes, as in the background, moves no other page and opens none", (t) => {
  const { state, updates, alive } = lateSearch(t, [
    "blinkit",
    "zepto",
    "bigbasket",
    "amazon-now",
  ]);
  const until = clock(t);
  alive("blinkit");
  alive("zepto");
  until(31);
  assert.deepEqual(
    [state.open, state.late],
    [["blinkit", "zepto", "bigbasket"], "zepto"],
  );
  closeLatePage();
  assert.deepEqual(updates, [["zepto", "timed_out", true]]);
  assert.deepEqual([state.open, state.late], [["blinkit", "bigbasket"], ""]);
  until(45);
  assert.deepEqual([state.open, state.late], [["blinkit", "bigbasket"], ""]);
});
