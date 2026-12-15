import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdtempSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { catalogEnv } from "../../../packages/comparison/test/fixture.ts";
import { createConfiguredServer } from "../dist/catalog.js";

const input = { pin: "560001", query: "milk 500ml" };

async function listen(t: TestContext, env: NodeJS.ProcessEnv) {
  const server = createConfiguredServer(env);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return async (options: RequestInit = {}, path = "/v2/prices") => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      ...options,
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, body: await response.json() };
  };
}

test("prices uses the same HTTP boundary and strict input as v1", async (t) => {
  const post = await listen(t, catalogEnv(t));
  const v1 = await post({}, "/v1/search");
  assert.equal(v1.status, 200);
  assert.ok(!("coverage" in v1.body));
  const v2 = await post();
  assert.equal(v2.status, 200);
  const { coverage, ...result } = v2.body;
  assert.deepEqual(result, v1.body);
  assert.ok(coverage.length);
  assert.equal((await post({ method: "GET", body: null })).status, 405);
  assert.equal((await post({ headers: { origin: "null" } })).status, 403);
  assert.equal((await post({ headers: {} })).status, 415);
  assert.equal((await post({ body: "x".repeat(8193) })).status, 413);
  for (const body of [
    "{",
    JSON.stringify({ ...input, extra: true }),
    JSON.stringify({ ...input, pin: "000000" }),
    JSON.stringify({ ...input, query: "?!" }),
  ]) {
    assert.equal((await post({ body })).status, 400);
  }
});

test("prices follows atomic snapshots, fails closed, then recovers", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-api-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "catalog.json");
  const temp = join(dir, "next.json");
  const observedAt = new Date().toISOString();
  function replace(pricePaise: number, count = 1) {
    const row = {
      pin: input.pin,
      provider: "jiomart",
      storeId: "store-a",
      sku: "milk-500",
      label: "Milk",
      variant: "Toned",
      pack: "500 ml",
      pricePaise,
      observedAt,
      available: true,
    };
    writeFileSync(
      temp,
      JSON.stringify({
        authorizationRef: "private",
        observations: Array.from({ length: count }, (_, i) => ({
          ...row,
          sku: `milk-${i}`,
        })),
      }),
    );
    utimesSync(temp, 1, 1);
    renameSync(temp, path);
  }
  replace(3000);
  const post = await listen(t, { THRIFTTO_CATALOG_PATH: path });
  const initial = await post();
  assert.equal(initial.status, 200);
  assert.equal(initial.body.groups[0].lowestPricePaise, 3000);
  assert.doesNotMatch(JSON.stringify(initial.body), /private|authorizationRef/);
  assert.equal(initial.body.coverage.length, 7);
  assert.ok(
    initial.body.coverage.some(
      (entry: { provider: string; status: string }) =>
        entry.provider === "jiomart" && entry.status === "in_stock",
    ),
  );
  replace(2900);
  for (const response of await Promise.all(
    Array.from({ length: 8 }, () => post()),
  )) {
    assert.equal(response.body.groups[0].lowestPricePaise, 2900);
  }
  assert.equal(
    (await post({}, "/v1/search")).body.groups[0].lowestPricePaise,
    2900,
  );
  writeFileSync(temp, "private invalid catalog");
  renameSync(temp, path);
  const unavailable = {
    status: 503,
    body: { error: "Search data unavailable" },
  };
  assert.deepEqual(await post(), unavailable);
  assert.deepEqual(await post(), unavailable);
  replace(2800);
  assert.equal((await post()).body.groups[0].lowestPricePaise, 2800);
  rmSync(path);
  assert.deepEqual(await post(), unavailable);
  assert.deepEqual(await post({}, "/v1/search"), unavailable);
  assert.equal((await post({ body: "{}" })).status, 400);
  replace(2700, 10_000);
  const start = performance.now();
  assert.equal((await post()).body.groups[0].lowestPricePaise, 2700);
  t.diagnostic(`10k-row reload: ${(performance.now() - start).toFixed(2)} ms`);
  const times: number[] = [];
  for (let i = 0; i < 50; i++) {
    const start = performance.now();
    assert.equal((await post()).body.groups[0].lowestPricePaise, 2700);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  t.diagnostic(`10k-row loopback prices p95: ${times[47]?.toFixed(2)} ms`);
});
