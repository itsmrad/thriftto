import type { Pool } from "pg";
import { KEPT_DAYS } from "./limits.js";

/** Rebuilds today and the three days before, because a phone may send a price
 *  48 hours late. A price counts as confirmed when two devices, each a day
 *  old, saw it. On a day with a confirmed price, the others are left out. A
 *  day whose devices were all blocked or deleted loses its price again. */
const ROLL_UP = `
WITH first AS (
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date - 3 AS day
), seen AS (
  SELECT o.id, product_id, device_id, price_paise, seen_at,
    (seen_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
    received_at - d.created_at >= interval '24 hours' AS aged
  FROM price_observations o JOIN devices d ON d.id = device_id
  WHERE blocked_at IS NULL
    AND seen_at >= (SELECT day::timestamp AT TIME ZONE 'Asia/Kolkata' FROM first)
), agreed AS (
  SELECT product_id, day, price_paise,
    count(DISTINCT device_id) FILTER (WHERE aged) >= 2 AS ok
  FROM seen GROUP BY product_id, day, price_paise
), marked AS (
  SELECT *, bool_or(ok) OVER (PARTITION BY product_id, day) AS any_ok
  FROM seen JOIN agreed USING (product_id, day, price_paise)
), built AS (
  SELECT product_id, day, min(price_paise) AS low, max(price_paise) AS high,
    (array_agg(price_paise ORDER BY seen_at DESC, id))[1] AS last,
    count(DISTINCT device_id)::integer AS reports, bool_or(ok) AS confirmed
  FROM marked WHERE ok OR NOT any_ok GROUP BY product_id, day
), removed AS (
  DELETE FROM daily_prices old
  WHERE day >= (SELECT day FROM first) AND NOT EXISTS (
    SELECT FROM built WHERE (built.product_id, built.day) = (old.product_id, old.day))
  RETURNING 1
), saved AS (
  INSERT INTO daily_prices AS old
  SELECT * FROM built
  ON CONFLICT (product_id, day) DO UPDATE SET
    low_paise = excluded.low_paise, high_paise = excluded.high_paise,
    last_paise = excluded.last_paise, reports = excluded.reports,
    confirmed = excluded.confirmed
  WHERE old IS DISTINCT FROM excluded
  RETURNING 1
)
SELECT ((SELECT count(*) FROM removed) + (SELECT count(*) FROM saved))::integer AS changed`;

/** Everything here can run twice without harm. */
export async function runUpkeep(pool: Pool) {
  const older = async (table: string, column: string, days: number) =>
    (
      await pool.query(
        `DELETE FROM ${table} WHERE ${column} < now() - make_interval(days => $1)`,
        [days],
      )
    ).rowCount;
  const { rows } = await pool.query<{ changed: number }>(ROLL_UP);
  return {
    dailyPrices: rows[0]?.changed,
    groceryReadings: await older(
      "grocery_readings",
      "seen_at",
      KEPT_DAYS.groceryReadings,
    ),
    observations: await older(
      "price_observations",
      "received_at",
      KEPT_DAYS.observations,
    ),
    priceReports: await older(
      "price_reports",
      "created_at",
      KEPT_DAYS.priceReports,
    ),
    devices: await older("devices", "last_active_on", KEPT_DAYS.devices),
  };
}
