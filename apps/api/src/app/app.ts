import { createHash, randomBytes } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import {
  apiListingKeySchema,
  type HistoryResponse,
  type ObservationsRequest,
  observationsRequestSchema,
  type PriceReport,
  priceReportSchema,
} from "@thriftto/core/api";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import type { Pool } from "pg";
import { ZodError } from "zod";
import { DAILY } from "./limits.js";

const HOUR = 3_600_000;
const HISTORY_FRESH_MS = 10 * 60_000;
const HISTORY_ENTRIES = 1_000;

const hash = (key: string) => createHash("sha256").update(key).digest();
const failure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

/** Every daily count starts again at midnight UTC. */
function dayIsFull(reply: FastifyReply, message: string) {
  const day = 24 * HOUR;
  reply.header(
    "Retry-After",
    String(Math.ceil((day - (Date.now() % day)) / 1000)),
  );
  return failure(429, message);
}

declare module "fastify" {
  interface FastifyRequest {
    deviceId: string;
  }
}

export function createApp(pool: Pool): FastifyInstance {
  // No request log: addresses and product ids together say who looked at what.
  const app = Fastify({
    logger: false,
    bodyLimit: 256 * 1024,
    requestTimeout: 10_000,
  });

  type Failure = Error & { statusCode?: number; code?: string };
  app.setErrorHandler((error: Failure, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: "Invalid request" });
    }
    const status = error.statusCode ?? 503;
    if (status >= 500) {
      // The code only: a database message can quote the row.
      console.error("App API unavailable:", error.code ?? error.name);
      return reply
        .code(503)
        .header("Retry-After", "60")
        .send({ error: "Unavailable" });
    }
    return reply.code(status).send({ error: error.message });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: "Not found" }),
  );
  app.addHook("onSend", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    if (!reply.hasHeader("Cache-Control")) {
      reply.header("Cache-Control", "no-store");
    }
  });

  // Loose per address, because many Indian phones share one.
  app.register(rateLimit, { max: 600, timeWindow: HOUR / 60 });
  app.register(async (routes) => addRoutes(routes, pool), {
    prefix: "/app/v1",
  });
  return app;
}

function addRoutes(app: FastifyInstance, pool: Pool) {
  const deviceLimit = app.createRateLimit({
    max: 60,
    timeWindow: HOUR / 60,
    keyGenerator: (req) =>
      hash(req.headers.authorization ?? "").toString("hex"),
  });

  app.decorateRequest("deviceId", "");
  // Used as preParsing: after the limit per address, which the plugin adds
  // behind a route's own onRequest, and before the body is read.
  async function signedIn(req: FastifyRequest, reply: FastifyReply) {
    const [, key] =
      /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? "") ?? [];
    if (!key) throw failure(401, "Unknown device");
    const limit = await deviceLimit(req);
    if (!limit.isAllowed && limit.isExceeded) {
      reply.header("Retry-After", String(limit.ttlInSeconds));
      throw failure(429, "Too many requests");
    }
    const { rows } = await pool.query<{ id: string; blocked: boolean }>(
      `UPDATE devices SET last_active_on = current_date
       WHERE key_hash = $1 RETURNING id, blocked_at IS NOT NULL AS blocked`,
      [hash(key)],
    );
    // A blocked device may still delete its data.
    if (!rows[0] || (rows[0].blocked && req.method !== "DELETE")) {
      throw failure(401, "Unknown device");
    }
    req.deviceId = rows[0].id;
  }

  /** Counts first, so nothing over a limit is ever stored. Repeats count. */
  async function countRows(
    req: FastifyRequest,
    reply: FastifyReply,
    n: number,
  ) {
    const mine = await pool.query(
      `UPDATE devices SET sent_on = current_date, sent_rows = $2 +
         CASE WHEN sent_on = current_date THEN sent_rows ELSE 0 END
       WHERE id = $1 AND $2 +
         CASE WHEN sent_on = current_date THEN sent_rows ELSE 0 END <= $3`,
      [req.deviceId, n, DAILY.deviceRows],
    );
    if (!mine.rowCount) {
      throw dayIsFull(reply, "Daily limit of this device reached");
    }
    if (!(await countForAll("rows", n, DAILY.rows))) {
      throw dayIsFull(reply, "Daily limit of the service reached");
    }
  }
  const countForAll = async (kind: string, n: number, max: number) =>
    (
      await pool.query(
        `INSERT INTO daily_use AS old (day, kind, used)
         VALUES (current_date, $1, $2)
         ON CONFLICT (day, kind) DO UPDATE SET used = old.used + excluded.used
         WHERE old.used + excluded.used <= $3`,
        [kind, n, max],
      )
    ).rowCount === 1;

  app.post(
    "/devices",
    { config: { rateLimit: { max: 100, timeWindow: HOUR } } },
    async (_req, reply) => {
      if (!(await countForAll("devices", 1, DAILY.devices))) {
        throw dayIsFull(reply, "Daily limit of new devices reached");
      }
      const key = randomBytes(32).toString("base64url");
      await pool.query("INSERT INTO devices (key_hash) VALUES ($1)", [
        hash(key),
      ]);
      return reply.code(201).send({ key });
    },
  );

  app.delete("/devices/me", { preParsing: signedIn }, async (req, reply) => {
    // Its observations and reports go with it. Daily prices name no device.
    await pool.query("DELETE FROM devices WHERE id = $1", [req.deviceId]);
    return reply.code(204).send();
  });

  app.post("/observations", { preParsing: signedIn }, async (req, reply) => {
    const { observations } = observationsRequestSchema.parse(req.body);
    const now = Date.now();
    for (const { seen } of observations) {
      const age = now - Date.parse(seen.at);
      if (age < -5 * 60_000 || age > 48 * HOUR) {
        throw failure(400, "Seen time out of range");
      }
    }
    await countRows(req, reply, observations.length);
    return {
      accepted: await saveObservations(pool, req.deviceId, observations),
    };
  });

  app.post("/price-reports", { preParsing: signedIn }, async (req, reply) => {
    const report: PriceReport = priceReportSchema.parse(req.body);
    await countRows(req, reply, 1);
    const { rowCount } = await pool.query(
      `INSERT INTO price_reports (id, product_id, device_id, shown_paise, actual_paise)
       SELECT $1, id, $2, $3, $4 FROM products
       WHERE store = $5 AND store_product_id = $6 AND variant_key = $7
       ON CONFLICT DO NOTHING`,
      [
        report.id,
        req.deviceId,
        report.shownPaise,
        report.actualPaise,
        report.key.store,
        report.key.storeProductId,
        report.key.variantKey,
      ],
    );
    return { accepted: rowCount ?? 0 };
  });

  // Holds public answers only: nothing in them depends on who asked.
  const cache = new Map<string, HistoryResponse>();
  app.get<{
    Params: { store: string; id: string };
    Querystring: { variant?: string };
  }>("/products/:store/:id/history", async (req, reply) => {
    const key = apiListingKeySchema.parse({
      store: req.params.store,
      storeProductId: req.params.id,
      variantKey: req.query.variant ?? "",
    });
    const cacheKey = JSON.stringify(Object.values(key));
    let history = cache.get(cacheKey);
    if (!history || Date.now() - Date.parse(history.asOf) > HISTORY_FRESH_MS) {
      try {
        history = await readHistory(pool, key);
        cache.delete(cacheKey);
        cache.set(cacheKey, history);
        const oldest = cache.keys().next().value;
        if (cache.size > HISTORY_ENTRIES && oldest) cache.delete(oldest);
      } catch (error) {
        // An older answer carries its own time, so it stays true.
        if (!history) throw error;
      }
    }
    return reply.header("Cache-Control", "public, max-age=300").send(history);
  });
}

async function saveObservations(
  pool: Pool,
  deviceId: string,
  observations: ObservationsRequest["observations"],
) {
  const { rowCount } = await pool.query(
    `WITH sent AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS row(
         id uuid, store text, store_product_id text, variant_key text,
         title text, brand text, image_url text, price_paise integer,
         mrp_paise integer, in_stock boolean, seen_at timestamptz)
     ), known AS (
       INSERT INTO products AS p (store, store_product_id, variant_key, title,
         brand, image_url, first_seen_at, last_seen_at)
       SELECT DISTINCT ON (store, store_product_id, variant_key)
         store, store_product_id, variant_key, title, brand, image_url,
         seen_at, seen_at
       FROM sent ORDER BY store, store_product_id, variant_key, seen_at DESC
       ON CONFLICT (store, store_product_id, variant_key) DO UPDATE
         SET last_seen_at = greatest(p.last_seen_at, excluded.last_seen_at)
       RETURNING id, store, store_product_id, variant_key
     )
     INSERT INTO price_observations (id, product_id, device_id, price_paise,
       mrp_paise, in_stock, seen_at)
     SELECT sent.id, known.id, $1, price_paise, mrp_paise, in_stock, seen_at
     FROM sent JOIN known USING (store, store_product_id, variant_key)
     ON CONFLICT DO NOTHING`,
    [
      deviceId,
      JSON.stringify(
        observations.map((row) => ({
          id: row.id,
          store: row.key.store,
          store_product_id: row.key.storeProductId,
          variant_key: row.key.variantKey,
          title: row.title,
          brand: row.brand,
          image_url: row.image,
          price_paise: row.pricePaise,
          mrp_paise: row.mrpPaise,
          in_stock: row.inStock,
          seen_at: row.seen.at,
        })),
      ),
    ],
  );
  return rowCount ?? 0;
}

async function readHistory(
  pool: Pool,
  key: { store: string; storeProductId: string; variantKey: string },
): Promise<HistoryResponse> {
  const { rows } = await pool.query<HistoryResponse["days"][number]>(
    `SELECT day::text, low_paise AS "lowPaise", high_paise AS "highPaise",
       last_paise AS "lastPaise", reports, confirmed
     FROM daily_prices JOIN products ON products.id = product_id
     WHERE store = $1 AND store_product_id = $2 AND variant_key = $3
     ORDER BY daily_prices.day DESC LIMIT 366`,
    [key.store, key.storeProductId, key.variantKey],
  );
  return { asOf: new Date().toISOString(), days: rows.reverse() };
}
