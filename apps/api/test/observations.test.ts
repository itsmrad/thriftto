import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { observationSchema } from "../../../packages/comparison/dist/catalog.js";
import { createConfiguredServer } from "../dist/catalog.js";

const token = "t".repeat(32);
const ref = "example-permission-record";
const observedAt = "2025-03-01T12:00:00.000Z";

const seed = {
  pin: "560001",
  provider: "blinkit",
  storeId: "sample-store",
  sku: "milk-500",
  label: "Milk",
  variant: "Toned",
  pack: "500 ml",
  available: true,
  pricePaise: 2900,
  observedAt,
};

function offer(change: Record<string, unknown> = {}) {
  return {
    provider: "blinkit",
    productUrl: "https://blinkit.com/prn/sample/prid/123",
    pin: "560001",
    storeId: "sample-store",
    sku: "milk-500",
    label: "Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr: "12.34",
    available: true,
    observedAt: new Date().toISOString(),
    ...change,
  };
}

async function listen(t: TestContext, env: NodeJS.ProcessEnv) {
  const server = createConfiguredServer(env);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST",
      ...init,
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
      text,
    };
  };
}

function catalogEnv(path: string, extra: NodeJS.ProcessEnv = {}) {
  return {
    THRIFTTO_CATALOG_PATH: path,
    THRIFTTO_AUTHORIZATION_REF: ref,
    THRIFTTO_INGEST_TOKEN: token,
    ...extra,
  };
}

test("500-row ingest does not validate catalog rows on the HTTP thread", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-ingest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  writeFileSync(
    path,
    JSON.stringify({ authorizationRef: ref, observations: [seed] }),
  );
  const post = await listen(t, catalogEnv(path));
  const parse = t.mock.method(observationSchema, "parse", { times: 1 });
  const rows = Array.from({ length: 500 }, (_, i) =>
    offer({ storeId: `store-${i}`, observedAt }),
  );
  const response = await post("/v2/observations", {
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(rows),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { accepted: 500, rejected: [] });
  assert.equal(parse.mock.callCount(), 0);
  const catalog = JSON.parse(readFileSync(path, "utf8")) as {
    observations: unknown[];
  };
  assert.equal(catalog.observations.length, 501);
});

test("concurrent ingests classify against the last published catalog", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-ingest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  writeFileSync(
    path,
    JSON.stringify({ authorizationRef: ref, observations: [seed] }),
  );
  const post = await listen(t, catalogEnv(path));
  const responses = await Promise.all(
    ["1", "2", "3"].map((priceInr) =>
      post("/v2/observations", {
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify([
          offer({ observedAt, storeId: "other", priceInr }),
        ]),
      }),
    ),
  );
  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200, 200],
  );
  assert.deepEqual(
    responses.map(({ body }) => body.accepted).sort(),
    [0, 0, 1],
  );
  for (const { body } of responses) {
    assert.deepEqual(
      body.rejected,
      body.accepted ? [] : [{ line: 1, reason: "invalid observation" }],
    );
  }
});

test("observation ingest stays disabled without a long token", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-ingest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  writeFileSync(
    path,
    JSON.stringify({ authorizationRef: ref, observations: [seed] }),
  );
  for (const ingestToken of [
    undefined,
    "short-token",
    `${"t".repeat(31)} `,
    "t".repeat(31),
  ]) {
    const env: NodeJS.ProcessEnv = {
      THRIFTTO_CATALOG_PATH: path,
      THRIFTTO_AUTHORIZATION_REF: ref,
    };
    if (ingestToken !== undefined) env.THRIFTTO_INGEST_TOKEN = ingestToken;
    const post = await listen(t, env);
    const hidden = await post("/v2/observations", {
      headers: { authorization: `Bearer ${token}` },
      body: "[]",
    });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.headers.get("access-control-allow-origin"), null);
  }
});

test("observation ingest rejects browsers, bad auth, and oversized bodies", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-ingest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  writeFileSync(
    path,
    JSON.stringify({ authorizationRef: ref, observations: [seed] }),
  );
  const post = await listen(t, catalogEnv(path));
  const auth = { authorization: `Bearer ${token}` };
  const origin = await post("/v2/observations", {
    headers: {
      ...auth,
      origin: "http://127.0.0.1",
      "content-type": "application/json",
    },
    body: "[]",
  });
  assert.equal(origin.status, 403);
  assert.equal(origin.headers.get("access-control-allow-origin"), null);
  const extension = await post("/v2/observations", {
    headers: {
      ...auth,
      origin: "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
      "content-type": "application/json",
    },
    body: "[]",
  });
  assert.equal(extension.status, 403);
  assert.equal((await post("/v2/observations", { body: "[]" })).status, 401);
  assert.equal(
    (
      await post("/v2/observations", {
        headers: { authorization: "Bearer wrong-token-wrong-token-wrong" },
        body: "[]",
      })
    ).status,
    401,
  );
  assert.equal(
    (await post("/v2/observations", { method: "GET", headers: auth })).status,
    405,
  );
  assert.equal(
    (
      await post("/v2/observations", {
        headers: { ...auth, "content-type": "text/plain" },
        body: "[]",
      })
    ).status,
    415,
  );
  const tooBig = await post("/v2/observations", {
    headers: { ...auth, "content-type": "application/json" },
    body: "x".repeat(256 * 1024 + 1),
  });
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.headers.get("cache-control"), "no-store");
  assert.equal(tooBig.text.includes(token), false);
  const prices = await post("/v2/prices", {
    headers: { "content-type": "application/json" },
    body: "x".repeat(8193),
  });
  assert.equal(prices.status, 413);
});

test("observation ingest merges valid rows and hot-reloads prices", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-ingest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  writeFileSync(
    path,
    JSON.stringify({ authorizationRef: ref, observations: [seed] }),
  );
  const post = await listen(t, catalogEnv(path));
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/jsonl",
  };
  const now = new Date().toISOString();
  const good = offer({ observedAt: now });
  const logs: unknown[][] = [];
  const write = console.log;
  const error = console.error;
  console.log = (...args: unknown[]) => logs.push(args);
  console.error = (...args: unknown[]) => logs.push(args);
  t.after(() => {
    console.log = write;
    console.error = error;
  });
  const saved = await post("/v2/observations", {
    headers,
    body: `${JSON.stringify(good)}\n{not json}\n${JSON.stringify(offer({ observedAt: now, priceInr: "1" }))}\n`,
  });
  assert.equal(logs.length, 0);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(saved.body, {
    accepted: 1,
    rejected: [
      { line: 2, reason: "invalid json" },
      { line: 3, reason: "invalid observation" },
    ],
  });
  assert.equal(saved.text.includes("blinkit.com"), false);
  assert.equal(saved.text.includes(token), false);
  const prices = await post("/v2/prices", {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: "560001", query: "milk 500ml" }),
  });
  assert.equal(prices.status, 200);
  assert.equal(
    (prices.body.groups as { lowestPricePaise: number }[])[0]?.lowestPricePaise,
    1234,
  );
  const again = await post("/v2/observations", {
    headers: { ...headers, "content-type": "application/json" },
    body: `${" ".repeat(9000)}${JSON.stringify([good])}`,
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.accepted, 1);
  const stored = readFileSync(path, "utf8");
  assert.equal(stored.includes("blinkit.com"), false);
  assert.equal(stored.includes(token), false);
  const catalog = JSON.parse(stored) as { observations: unknown[] };
  assert.equal(catalog.observations.length, 2);
});

test("observation ingest does not publish rejects or a mismatched catalog", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-ingest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  const original = JSON.stringify({
    authorizationRef: ref,
    observations: [seed],
  });
  writeFileSync(path, original);
  const post = await listen(t, catalogEnv(path));
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const conflict = await post("/v2/observations", {
    headers,
    body: JSON.stringify([offer({ observedAt, priceInr: "10" })]),
  });
  assert.equal(conflict.status, 200);
  assert.deepEqual(conflict.body, {
    accepted: 0,
    rejected: [{ line: 1, reason: "invalid observation" }],
  });
  assert.equal(readFileSync(path, "utf8"), original);
  writeFileSync(`${path}.lock`, "held");
  const locked = await post("/v2/observations", {
    headers,
    body: JSON.stringify([offer()]),
  });
  assert.equal(locked.status, 503);
  assert.deepEqual(locked.body, { error: "Ingest unavailable" });
  assert.equal(readFileSync(path, "utf8"), original);
  assert.equal(locked.text.includes(path), false);
  const missing = await listen(t, {
    THRIFTTO_INGEST_TOKEN: token,
    THRIFTTO_AUTHORIZATION_REF: ref,
  });
  assert.equal(
    (
      await missing("/v2/observations", {
        headers,
        body: JSON.stringify([offer()]),
      })
    ).status,
    503,
  );
  const mismatch = await listen(
    t,
    catalogEnv(path, { THRIFTTO_AUTHORIZATION_REF: "other-permission-record" }),
  );
  const denied = await mismatch("/v2/observations", {
    headers,
    body: JSON.stringify([offer()]),
  });
  assert.equal(denied.status, 503);
  assert.equal(denied.text.includes(ref), false);
  assert.equal(readFileSync(path, "utf8"), original);
  const tooMany = await post("/v2/observations", {
    headers: { ...headers, "content-type": "application/jsonl" },
    body: "{}\n".repeat(501),
  });
  assert.equal(tooMany.status, 400);
});
