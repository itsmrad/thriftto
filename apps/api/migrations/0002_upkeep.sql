-- Up Migration
-- To be deleted after 7 days by the upkeep job. Never add a device, address or anything finer than the PIN.
CREATE TABLE grocery_readings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store text NOT NULL,
  store_product_id text NOT NULL,
  name text NOT NULL,
  pack text,
  price_paise integer NOT NULL CHECK (price_paise > 0),
  in_stock boolean,
  pin text NOT NULL CHECK (pin ~ '^[1-9][0-9]{5}$'),
  seen_at timestamptz NOT NULL
);
CREATE INDEX ON grocery_readings (pin, seen_at);
CREATE INDEX ON grocery_readings (seen_at);

-- What a device, and everyone together, sent on a day (UTC).
ALTER TABLE devices ADD COLUMN sent_on date,
  ADD COLUMN sent_rows integer NOT NULL DEFAULT 0;
CREATE TABLE daily_use (
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('rows', 'devices')),
  used integer NOT NULL,
  PRIMARY KEY (day, kind)
);

GRANT UPDATE (sent_on, sent_rows) ON devices TO thriftto_api;
GRANT SELECT, INSERT, UPDATE (used) ON daily_use TO thriftto_api;

-- Down Migration
DROP TABLE daily_use, grocery_readings;
ALTER TABLE devices DROP COLUMN sent_on, DROP COLUMN sent_rows;
