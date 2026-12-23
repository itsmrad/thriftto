import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
import { DAILY } from "../dist/app/limits.js";
import { runUpkeep } from "../dist/app/upkeep.js";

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
  let apiUrl: string;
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
    apiUrl = url.href;
    pool = createPool(apiUrl);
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
    // It can still take its data back.
    const gone = await app.inject({
      method: "DELETE",
      url: "/app/v1/devices/me",
      headers,
    });
    assert.equal(gone.statusCode, 204);
    assert.equal(await count("devices"), 0);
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
      { image: `https://m.media-amazon.com/${"a".repeat(273)}.jpg` },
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
      "SELECT * FROM grocery_readings",
      "DELETE FROM daily_use",
      "UPDATE products SET title = 'x'",
      "DELETE FROM products",
      "INSERT INTO daily_prices VALUES (1, now(), 1, 1, 1, 1, true)",
      "UPDATE devices SET blocked_at = NULL",
      "CREATE TABLE extra (id int)",
    ]) {
      await assert.rejects(pool.query(sql), { code: "42501" }, sql);
    }
  });

  test("takes 100 rows with the longest texts", async () => {
    const long = "अ".repeat(128);
    const rows = Array.from({ length: 100 }, (_, i) =>
      observation({
        key: { ...KEY, variantKey: long.slice(3) + String(i).padStart(3, "0") },
        title: "अ".repeat(300),
        brand: long,
        image: `https://m.media-amazon.com/${"a".repeat(269)}.jpg`,
      }),
    );
    assert.equal(String(rows[0]?.image).length, 300);
    const sent = await post("/observations", await device(), {
      observations: rows,
    });
    assert.deepEqual(sent.json(), { accepted: 100 });
  });

  const send = (headers: Record<string, string>, rows: number) =>
    post("/observations", headers, {
      observations: Array.from({ length: rows }, () => observation()),
    });

  test("a device over its daily limit is refused, and others go on", async () => {
    const headers = await device();
    for (let sent = 0; sent < DAILY.deviceRows; sent += 100) {
      assert.equal((await send(headers, 100)).statusCode, 200);
    }
    const refused = await send(headers, 1);
    assert.equal(refused.statusCode, 429);
    assert.deepEqual(refused.json(), {
      error: "Daily limit of this device reached",
    });
    const wait = Number(refused.headers["retry-after"]);
    assert.ok(wait > 0 && wait <= 86_400);
    const report = { id: randomUUID(), key: KEY, shownPaise: 1 };
    const reported = await post("/price-reports", headers, {
      ...report,
      actualPaise: null,
    });
    assert.equal(reported.statusCode, 429);

    assert.equal((await send(await device(), 1)).statusCode, 200);
    await owner.query("UPDATE devices SET sent_on = sent_on - 1");
    assert.equal((await send(headers, 1)).statusCode, 200);
  });

  test("the service stops exactly at its daily limits, until the next day", async () => {
    const use = (kind: string, used: number) =>
      owner.query("UPDATE daily_use SET used = $2 WHERE kind = $1", [
        kind,
        used,
      ]);
    const headers = await device();
    const before = await count("price_observations");
    await use("rows", DAILY.rows - 5);
    const codes = await Promise.all(
      Array.from(
        { length: 10 },
        async () => (await send(headers, 1)).statusCode,
      ),
    );
    assert.deepEqual(codes.sort(), [
      ...Array(5).fill(200),
      ...Array(5).fill(429),
    ]);
    assert.equal(await count("price_observations"), before + 5);
    assert.match((await send(headers, 1)).body, /limit of the service/);

    await use("devices", DAILY.devices);
    const refused = await app.inject({
      method: "POST",
      url: "/app/v1/devices",
    });
    assert.equal(refused.statusCode, 429);
    await owner.query("UPDATE daily_use SET day = day - 1");
    assert.equal((await send(headers, 1)).statusCode, 200);
    await device();
  });

  /** Yesterday at noon in India, so one test never spans two days. */
  const NOON = `((now() AT TIME ZONE 'Asia/Kolkata')::date - 1 + time '12:00')
    AT TIME ZONE 'Asia/Kolkata'`;
  const insert = async (sql: string, values: unknown[] = []) =>
    (await owner.query(`INSERT INTO ${sql} RETURNING id`, values)).rows[0].id;
  const phone = (age = "2 days") =>
    insert(
      "devices (key_hash, created_at) VALUES (sha256($1::text::bytea), now() - $2::interval)",
      [randomUUID(), age],
    );
  let products = 10_000;
  const product = () =>
    insert(
      `products (store, store_product_id, variant_key, title, first_seen_at, last_seen_at)
       VALUES ('myntra', $1, '', 'Example shirt', now(), now())`,
      [String(products++)],
    );
  const saw = (
    deviceId: string,
    productId: string,
    paise: number,
    later = "0",
  ) =>
    insert(
      `price_observations (id, device_id, product_id, price_paise, seen_at)
       VALUES (gen_random_uuid(), $1, $2, $3, ${NOON} + $4::interval)`,
      [deviceId, productId, paise, later],
    );
  const days = async (productId: string) =>
    (
      await owner.query(
        `SELECT low_paise, high_paise, last_paise, reports, confirmed
         FROM daily_prices WHERE product_id = $1 ORDER BY day`,
        [productId],
      )
    ).rows.map((row) => Object.values(row));

  test("daily prices need two devices, each a day old", async () => {
    const [a, b, liar, young, blocked] = await Promise.all([
      phone(),
      phone(),
      phone(),
      phone("23 hours"),
      phone(),
    ]);
    await owner.query("UPDATE devices SET blocked_at = now() WHERE id = $1", [
      blocked,
    ]);
    const alone = await product();
    await saw(a, alone, 120);
    await saw(a, alone, 100, "1 hour");
    await saw(a, alone, 110, "2 hours");
    const agreed = await product();
    await saw(a, agreed, 200);
    await saw(b, agreed, 200, "1 hour");
    const faked = await product();
    await saw(a, faked, 50_000);
    await saw(b, faked, 50_000);
    await saw(liar, faked, 5, "1 hour");
    const withYoung = await product();
    await saw(a, withYoung, 300);
    await saw(young, withYoung, 300);
    const withBlocked = await product();
    await saw(a, withBlocked, 400);
    await saw(blocked, withBlocked, 400);
    const edges = await product();
    await saw(a, edges, 500, "-2 days");
    await saw(a, edges, 600, "-3 days");
    await owner.query(
      "INSERT INTO daily_prices VALUES ($1, current_date - 40, 7, 7, 7, 2, true)",
      [edges],
    );

    const all = async () =>
      Promise.all(
        [alone, agreed, faked, withYoung, withBlocked, edges].map(days),
      );
    const expected = [
      [[100, 120, 110, 1, false]],
      [[200, 200, 200, 2, true]],
      [[50_000, 50_000, 50_000, 2, true]],
      [[300, 300, 300, 2, false]],
      [[400, 400, 400, 1, false]],
      [
        [7, 7, 7, 2, true],
        [500, 500, 500, 1, false],
      ],
    ];
    await runUpkeep(owner);
    assert.deepEqual(await all(), expected);
    const again = await runUpkeep(owner);
    assert.equal(again.dailyPrices, 0);
    assert.deepEqual(await all(), expected);

    // A later price of the same day is added, and a blocked device's is taken out.
    await saw(b, alone, 90, "3 hours");
    await owner.query("UPDATE devices SET blocked_at = now() WHERE id = $1", [
      a,
    ]);
    await runUpkeep(owner);
    assert.deepEqual(await all(), [
      [[90, 90, 90, 1, false]],
      [[200, 200, 200, 1, false]],
      [[5, 50_000, 5, 2, false]],
      [[300, 300, 300, 1, false]],
      [],
      [[7, 7, 7, 2, true]],
    ]);
  });

  test("deletes each kind of row at its age, and a second run nothing", async () => {
    await runUpkeep(owner);
    const old = (days: number) => {
      const age = [`${days} days 1 hour`, `${days} days -1 hour`];
      return { over: age[0], under: age[1] };
    };
    const names = async (sql: string) =>
      (await owner.query(sql)).rows.map((row) => row.name).sort();
    const keeper = await phone();
    const item = await product();

    const week = old(7);
    for (const [name, age] of Object.entries(week)) {
      await owner.query(
        `INSERT INTO grocery_readings (store, store_product_id, name, price_paise, pin, seen_at)
         VALUES ('blinkit', '1', $1, 100, '560001', now() - $2::interval)`,
        [name, age],
      );
    }
    const kept: Record<string, string> = {};
    for (const [name, age] of Object.entries(old(30))) {
      kept[name] = await insert(
        `price_observations (id, device_id, product_id, price_paise, seen_at, received_at)
         VALUES (gen_random_uuid(), $1, $2, 100, now() - $3::interval, now() - $3::interval)`,
        [keeper, item, age],
      );
    }
    const reports: Record<string, string> = {};
    for (const [name, age] of Object.entries(old(90))) {
      reports[name] = await insert(
        `price_reports (id, device_id, product_id, shown_paise, created_at)
         VALUES (gen_random_uuid(), $1, $2, 100, now() - $3::interval)`,
        [keeper, item, age],
      );
    }
    const quiet = await phone("200 days");
    const active = await phone("200 days");
    await owner.query(
      "UPDATE devices SET last_active_on = current_date - CASE WHEN id = $1 THEN 91 ELSE 89 END WHERE id IN ($1, $2)",
      [quiet, active],
    );
    for (const id of [quiet, active]) {
      await saw(id, item, 100);
      await insert(
        `price_reports (id, device_id, product_id, shown_paise)
         VALUES (gen_random_uuid(), $1, $2, 100)`,
        [id, item],
      );
    }

    const { dailyPrices: _, ...done } = await runUpkeep(owner);
    assert.deepEqual(done, {
      groceryReadings: 1,
      observations: 1,
      priceReports: 1,
      devices: 1,
    });
    assert.deepEqual(await names("SELECT name FROM grocery_readings"), [
      "under",
    ]);
    const has = async (table: string, column: string, value: string) =>
      Number(
        (
          await owner.query(
            `SELECT count(*) FROM ${table} WHERE ${column} = $1`,
            [value],
          )
        ).rows[0].count,
      );
    assert.equal(await has("price_observations", "id", kept.over ?? ""), 0);
    assert.equal(await has("price_observations", "id", kept.under ?? ""), 1);
    assert.equal(await has("price_reports", "id", reports.over ?? ""), 0);
    assert.equal(await has("price_reports", "id", reports.under ?? ""), 1);
    for (const table of ["price_observations", "price_reports"]) {
      assert.equal(await has(table, "device_id", quiet), 0, table);
      assert.equal(await has(table, "device_id", active), 1, table);
    }
    assert.equal(await has("devices", "id", quiet), 0);
    assert.equal(await has("devices", "id", active), 1);

    // The quiet device's price of yesterday leaves the daily prices with it.
    await runUpkeep(owner);
    assert.deepEqual(await runUpkeep(owner), {
      dailyPrices: 0,
      groceryReadings: 0,
      observations: 0,
      priceReports: 0,
      devices: 0,
    });
  });

  test("the server stops within seconds of being told to", async () => {
    const server = spawn(
      process.execPath,
      [fileURLToPath(new URL("../dist/app/index.js", import.meta.url))],
      {
        env: { THRIFTTO_DATABASE_URL: apiUrl, THRIFTTO_APP_PORT: "39127" },
        stdio: "inherit",
      },
    );
    const url = `http://127.0.0.1:39127${HISTORY}`;
    let status = 0;
    for (let i = 0; i < 50 && !status; i++) {
      await new Promise((done) => setTimeout(done, 100));
      status = await fetch(url).then(
        (response) => response.status,
        () => 0,
      );
    }
    assert.equal(status, 200);
    const started = Date.now();
    server.kill("SIGTERM");
    await once(server, "exit");
    assert.ok(Date.now() - started < 5_000);
  });
});
