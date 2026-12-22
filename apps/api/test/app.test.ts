import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";
import pg from "pg";
import { MADE_UP_SHARED_OBSERVATION } from "../../../packages/core/test/samples.ts";
import { createApp } from "../dist/app/app.js";
import { createPool } from "../dist/app/db.js";

const serverUrl = process.env.THRIFTTO_TEST_DATABASE_URL;

const KEY = MADE_UP_SHARED_OBSERVATION.key;
const HISTORY = `/app/v1/products/${KEY.store}/${KEY.storeProductId}/history`;
const observation = (change: object = {}) => ({
  ...MADE_UP_SHARED_OBSERVATION,
  id: randomUUID(),
  seen: { ...MADE_UP_SHARED_OBSERVATION.seen, at: new Date().toISOString() },
  ...change,
});

test("a database that never answers gives 503, not a hang", async (t) => {
  const silent = createServer(() => {}).listen(0, "127.0.0.1");
  await once(silent, "listening");
  const { port } = silent.address() as { port: number };
  const pool = createPool(`postgres://nobody:nothing@127.0.0.1:${port}/none`);
  const app = createApp(pool);
  t.after(async () => {
    await app.close();
    silent.close();
  });
  const started = Date.now();
  const response = await app.inject(HISTORY);
  assert.equal(response.statusCode, 503);
  assert.equal(response.headers["retry-after"], "60");
  assert.deepEqual(response.json(), { error: "Unavailable" });
  assert.ok(Date.now() - started < 4_500);
});

test("a remote database without checked TLS is refused", () => {
  for (const address of [
    "db.example.com/x",
    "db.example.com/x?sslmode=require",
    "db.example.com/x?sslmode=disable",
    "db.example.com/x?sslmode=verify-full&sslmode=disable",
    "db.example.com/x?sslmode=verify-full&sslmode=no-verify",
    "localhost/x?host=db.example.com",
  ]) {
    assert.throws(
      () => createPool(`postgres://a:b@${address}`),
      /verify-full/,
      address,
    );
  }
  const { options } = createPool(
    "postgres://a:b@db.example.com/x?sslmode=verify-full&ssl=0&port=1",
  );
  const client = new pg.Client(options);
  assert.equal(client.host, "db.example.com");
  assert.equal(client.port, 5432);
  assert.deepEqual(client.ssl, { rejectUnauthorized: true });
});

test("refused calls count against the address, and then skip the key check", async (t) => {
  let checks = 0;
  const query = async () => {
    checks++;
    return { rows: [], rowCount: 0 };
  };
  const calls = async (keys: (string | undefined)[]) => {
    const app = createApp({ query } as unknown as pg.Pool);
    t.after(() => app.close());
    checks = 0;
    const seen: Record<number, number> = {};
    for (const key of keys) {
      const { statusCode } = await app.inject({
        method: "POST",
        url: "/app/v1/observations",
        headers: key ? { authorization: `Bearer ${key}` } : {},
        payload: {},
      });
      seen[statusCode] = (seen[statusCode] ?? 0) + 1;
    }
    return seen;
  };
  const wrong = (i: number) => String(i).padStart(43, "A");
  assert.deepEqual(
    await calls(Array.from({ length: 700 }, (_, i) => wrong(i))),
    {
      401: 600,
      429: 100,
    },
  );
  assert.equal(checks, 600);
  assert.deepEqual(await calls(Array(700).fill(undefined)), {
    401: 600,
    429: 100,
  });
  assert.equal(checks, 0);
  // One key over its own limit stops reaching the database too.
  assert.deepEqual(await calls(Array(100).fill(wrong(1))), {
    401: 60,
    429: 40,
  });
  assert.equal(checks, 60);
});

describe("with Postgres", { skip: !serverUrl && "no test database" }, () => {
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let owner: pg.Pool;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;

  before(async () => {
    admin = new pg.Client({ connectionString: serverUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(serverUrl as string);
    url.pathname = `/${name}`;
    await runner({
      databaseUrl: url.href,
      dir: fileURLToPath(new URL("../migrations", import.meta.url)),
      direction: "up",
      migrationsTable: "pgmigrations",
      log: () => {},
    });
    owner = new pg.Pool({ connectionString: url.href });
    // Dropping the database cuts a connection that is still closing.
    owner.on("error", () => {});
    await owner.query(
      "GRANT thriftto_api TO CURRENT_USER WITH SET TRUE, INHERIT FALSE",
    );
    // Everything below runs with the API's own rights, not the owner's.
    url.searchParams.set("options", "-c role=thriftto_api");
    if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
      url.searchParams.set("sslmode", "verify-full");
    }
    pool = createPool(url.href);
    app = createApp(pool);
  });

  after(async () => {
    await app?.close();
    await pool?.end();
    await owner?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin?.end();
  });

  async function device() {
    const response = await app.inject({
      method: "POST",
      url: "/app/v1/devices",
    });
    assert.equal(response.statusCode, 201);
    return { authorization: `Bearer ${response.json().key}` };
  }
  const post = async (
    url: string,
    headers: Record<string, string>,
    payload: object,
  ) => app.inject({ method: "POST", url: `/app/v1${url}`, headers, payload });
  const count = async (table: string) =>
    Number((await owner.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

  test("stores a price once, and deleting the device removes its data", async () => {
    const headers = await device();
    const row = observation();
    const send = () => post("/observations", headers, { observations: [row] });
    assert.deepEqual((await send()).json(), { accepted: 1 });
    assert.deepEqual((await send()).json(), { accepted: 0 });
    const report = {
      id: randomUUID(),
      key: KEY,
      shownPaise: 5499900,
      actualPaise: null,
    };
    const reported = await post("/price-reports", headers, report);
    assert.deepEqual(reported.json(), { accepted: 1 });
    assert.equal(await count("price_observations"), 1);
    assert.equal(await count("price_reports"), 1);

    const gone = await app.inject({
      method: "DELETE",
      url: "/app/v1/devices/me",
      headers,
    });
    assert.equal(gone.statusCode, 204);
    for (const table of ["devices", "price_observations", "price_reports"]) {
      assert.equal(await count(table), 0, table);
    }
    assert.equal((await send()).statusCode, 401);
  });

  test("refuses unknown, blocked and missing keys", async () => {
    const body = { observations: [observation()] };
    const wrong = { authorization: `Bearer ${"A".repeat(43)}` };
    assert.equal((await post("/observations", {}, body)).statusCode, 401);
    assert.equal((await post("/observations", wrong, body)).statusCode, 401);
    const headers = await device();
    await owner.query("UPDATE devices SET blocked_at = now()");
    assert.equal((await post("/observations", headers, body)).statusCode, 401);
  });

  test("refuses rows that are private, wrong, old or from the future", async () => {
    const headers = await device();
    const seen = MADE_UP_SHARED_OBSERVATION.seen;
    const at = (ms: number) => ({
      seen: { ...seen, at: new Date(Date.now() + ms).toISOString() },
    });
    const image = "https://m.media-amazon.com/images/I/a.jpg";
    const wrong: string[] = [];
    for (const change of [
      { audience: "member" },
      { seller: "Example Retail" },
      { place: { pin: "560001", storeId: "web" } },
      { key: { ...KEY, store: "blinkit" } },
      { key: { ...KEY, storeProductId: "../../x" } },
      { pricePaise: 1_000_000_001 },
      { image: "https://tracker.example.com/a.jpg" },
      { image: `${image}?user=1` },
      { image: "nope" },
      { image: "" },
      { image: "//m.media-amazon.com/images/I/a.jpg" },
      { title: "Phone case \ud83d" },
      { brand: "Example \udc00" },
      { key: { ...KEY, variantKey: "\ud83d" } },
      { pricePaise: 1000, mrpPaise: 999 },
      at(10 * 60_000),
      at(-49 * 3_600_000),
    ]) {
      const response = await post("/observations", headers, {
        observations: [observation(change)],
      });
      if (response.statusCode !== 400) {
        wrong.push(`${response.statusCode} ${JSON.stringify(change)}`);
      }
    }
    assert.deepEqual(wrong, []);
    const good = await post("/observations", headers, {
      observations: [observation({ image, title: "Phone case 📱" })],
    });
    assert.deepEqual(good.json(), { accepted: 1 });
  });

  test("history names no device, and survives the database going away", async () => {
    const { rows } = await owner.query(
      `INSERT INTO products (store, store_product_id, variant_key, title, first_seen_at, last_seen_at)
       VALUES ('myntra', '12345', '', 'Example shirt', now(), now()) RETURNING id`,
    );
    await owner.query(
      "INSERT INTO daily_prices VALUES ($1, '2026-12-21', 100, 300, 200, 2, true)",
      [rows[0].id],
    );
    const url = "/app/v1/products/myntra/12345/history";
    const first = await app.inject(url);
    assert.equal(first.headers["cache-control"], "public, max-age=300");
    assert.deepEqual(first.json().days, [
      {
        day: "2026-12-21",
        lowPaise: 100,
        highPaise: 300,
        lastPaise: 200,
        reports: 2,
        confirmed: true,
      },
    ]);
    assert.deepEqual((await app.inject(HISTORY)).json().days, []);

    const query = pool.query;
    pool.query = (() =>
      Promise.reject(new Error("quota"))) as unknown as typeof query;
    try {
      assert.equal((await app.inject(url)).body, first.body);
      const unknown = await app.inject("/app/v1/products/myntra/99999/history");
      assert.equal(unknown.statusCode, 503);
    } finally {
      pool.query = query;
    }
  });

  test("the API's role can't read or change what it doesn't need", async () => {
    for (const sql of [
      "SELECT * FROM price_observations",
      "SELECT * FROM price_reports",
      "UPDATE products SET title = 'x'",
      "DELETE FROM products",
      "INSERT INTO daily_prices VALUES (1, now(), 1, 1, 1, 1, true)",
      "UPDATE devices SET blocked_at = NULL",
      "CREATE TABLE extra (id int)",
    ]) {
      await assert.rejects(pool.query(sql), { code: "42501" }, sql);
    }
  });
});
