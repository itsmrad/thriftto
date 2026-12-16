import assert from "node:assert/strict";
import test from "node:test";
import { PROVIDERS } from "../capture.ts";
import { livePrices, pricesEndpoint, storeCoverage } from "../prices.ts";

const endpoint = "http://100.69.234.6:8084/v2/prices";
const observedAt = "2026-12-15T10:00:00.000Z";
const body = {
  mode: "pilot",
  pin: "560001",
  query: "milk",
  currency: "INR",
  comparison: "item-price-only",
  fees: "unknown",
  groups: [
    {
      sku: "milk-500ml",
      label: "Toned Milk",
      variant: "Toned",
      pack: "500 ml",
      lowestPricePaise: 2900,
      truncated: false,
      offers: [
        {
          provider: "jiomart",
          storeId: "s1",
          pricePaise: 2900,
          available: true,
          observedAt,
          fresh: true,
          lowest: true,
          history: [{ pricePaise: 3000, available: true, observedAt }],
        },
      ],
    },
  ],
  truncated: false,
  coverage: PROVIDERS.map((provider) => ({
    provider,
    status: provider === "jiomart" ? "in_stock" : "no_data",
  })),
};

function mock(t: test.TestContext, status: number, json: unknown) {
  return t.mock.fn<typeof fetch>(
    async () => new Response(JSON.stringify(json), { status }),
  );
}

test("live mode only turns on for a credential-free /v2/prices URL", () => {
  assert.equal(pricesEndpoint({}), undefined);
  assert.equal(
    pricesEndpoint({ EXPO_PUBLIC_PRICES_ENDPOINT: new URL(endpoint).origin }),
    endpoint,
  );
  assert.equal(
    pricesEndpoint({ EXPO_PUBLIC_PRICES_ENDPOINT: endpoint }),
    endpoint,
  );
  for (const raw of [
    "",
    "not a url",
    "ftp://host/v2/prices",
    "http://user:pass@host/v2/prices",
    "http://host/v2/observations",
  ])
    assert.equal(
      pricesEndpoint({ EXPO_PUBLIC_PRICES_ENDPOINT: raw }),
      undefined,
    );
});

test("connected store search progress overrides catalog gaps", () => {
  const gap = { provider: "blinkit", status: "no_data" } as const;
  const now = new Date(observedAt);
  assert.equal(storeCoverage("loading", gap, [], now), "Searching…");
  assert.equal(
    storeCoverage({ status: "no_results" }, gap, [], now),
    "No matches",
  );
  assert.equal(storeCoverage(undefined, gap, [], now), "No prices yet");
});

test("comparison thumbnails must match a store in the group", async (t) => {
  const read = (imageUrl: string) =>
    livePrices(
      endpoint,
      body.pin,
      body.query,
      new AbortController().signal,
      mock(t, 200, { ...body, groups: [{ ...body.groups[0], imageUrl }] }),
    );
  const image = "https://www.jiomart.com/images/milk.webp";
  const result = await read(`${image}?size=100#fragment`);
  assert.ok(typeof result !== "string");
  assert.equal(result.groups[0]?.imageUrl, image);
  assert.equal(
    typeof (await read("https://cdn.grofers.com/milk.webp")),
    "string",
  );
});

test("live search posts pin and query and returns groups with coverage", async (t) => {
  const fetchImpl = mock(t, 200, body);
  const result = await livePrices(
    endpoint,
    "560001",
    " milk ",
    new AbortController().signal,
    fetchImpl,
  );
  assert.deepEqual(result, body);
  const [url, init] = fetchImpl.mock.calls[0]?.arguments ?? [];
  assert.equal(url, endpoint);
  assert.equal(init?.method, "POST");
  assert.equal(init?.credentials, "omit");
  assert.equal(init?.redirect, "error");
  assert.deepEqual(JSON.parse(String(init?.body)), {
    pin: "560001",
    query: "milk",
  });
});

test("invalid input never reaches the network", async (t) => {
  const fetchImpl = mock(t, 200, body);
  const signal = new AbortController().signal;
  assert.match(
    (await livePrices(endpoint, "560001", " ", signal, fetchImpl)) as string,
    /Enter a grocery/,
  );
  for (const query of ["m", "x".repeat(81), "milk\u0000", "milk\u200b", "!!"])
    assert.match(
      (await livePrices(
        endpoint,
        "560001",
        query,
        signal,
        fetchImpl,
      )) as string,
      /2–80 characters/,
    );
  assert.match(
    (await livePrices(endpoint, "012345", "milk", signal, fetchImpl)) as string,
    /six digits/,
  );
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test("bad statuses and malformed bodies show a safe message", async (t) => {
  const signal = new AbortController().signal;
  assert.match(
    (await livePrices(
      endpoint,
      "560001",
      "milk",
      signal,
      mock(t, 400, {}),
    )) as string,
    /2–80 characters/,
  );
  const group = body.groups[0];
  const offer = group?.offers[0];
  for (const [status, json] of [
    [503, body],
    [200, { ...body, pin: "400001" }],
    [200, { ...body, coverage: body.coverage.slice(1) }],
    [200, { ...body, coverage: [...body.coverage.slice(1), body.coverage[1]] }],
    [
      200,
      {
        ...body,
        coverage: body.coverage.map((c) => ({ ...c, status: "demo" })),
      },
    ],
    [
      200,
      {
        ...body,
        groups: [{ ...group, offers: [{ ...offer, provider: "demo" }] }],
      },
    ],
    [
      200,
      {
        ...body,
        groups: [{ ...group, offers: [{ ...offer, pricePaise: -1 }] }],
      },
    ],
    [200, "nope"],
  ] as const)
    assert.match(
      (await livePrices(
        endpoint,
        "560001",
        "milk",
        signal,
        mock(t, status, json),
      )) as string,
      /Live prices are unavailable/,
    );
  const failing = t.mock.fn<typeof fetch>(async () => {
    throw new TypeError("offline");
  });
  assert.match(
    (await livePrices(endpoint, "560001", "milk", signal, failing)) as string,
    /Live prices are unavailable/,
  );
});

test("an aborted search rejects instead of showing a result", async () => {
  const controller = new AbortController();
  const fetchImpl: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      ),
    );
  const pending = livePrices(
    endpoint,
    "560001",
    "milk",
    controller.signal,
    fetchImpl,
  );
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});
