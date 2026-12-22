-- Up Migration
CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_on date NOT NULL DEFAULT current_date,
  blocked_at timestamptz
);

CREATE TABLE products (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store text NOT NULL,
  store_product_id text NOT NULL,
  variant_key text NOT NULL,
  title text NOT NULL,
  brand text,
  image_url text,
  first_seen_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  UNIQUE (store, store_product_id, variant_key)
);

-- The phone makes the id, so a repeated send is ignored. Kept 30 days.
CREATE TABLE price_observations (
  id uuid PRIMARY KEY,
  product_id bigint NOT NULL REFERENCES products ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
  price_paise integer NOT NULL CHECK (price_paise > 0),
  mrp_paise integer CHECK (mrp_paise > 0),
  in_stock boolean,
  seen_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON price_observations (product_id, seen_at);
CREATE INDEX ON price_observations (device_id);
CREATE INDEX ON price_observations (received_at);

-- Kept. Nothing here points to a device.
CREATE TABLE daily_prices (
  product_id bigint NOT NULL REFERENCES products ON DELETE CASCADE,
  day date NOT NULL,
  low_paise integer NOT NULL CHECK (low_paise > 0),
  high_paise integer NOT NULL CHECK (high_paise >= low_paise),
  last_paise integer NOT NULL CHECK (last_paise BETWEEN low_paise AND high_paise),
  reports integer NOT NULL CHECK (reports > 0),
  confirmed boolean NOT NULL,
  PRIMARY KEY (product_id, day)
);

CREATE TABLE price_reports (
  id uuid PRIMARY KEY,
  product_id bigint NOT NULL REFERENCES products ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
  shown_paise integer NOT NULL CHECK (shown_paise > 0),
  actual_paise integer CHECK (actual_paise > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON price_reports (device_id);
CREATE INDEX ON price_reports (product_id);

-- The API signs in as this role. It gets a password outside this file.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'thriftto_api') THEN
    CREATE ROLE thriftto_api NOLOGIN;
  END IF;
END $$;
ALTER ROLE thriftto_api SET statement_timeout = '4s';
GRANT SELECT, DELETE ON devices TO thriftto_api;
GRANT INSERT (key_hash), UPDATE (last_active_on) ON devices TO thriftto_api;
GRANT SELECT, INSERT, UPDATE (last_seen_at) ON products TO thriftto_api;
GRANT INSERT ON price_observations TO thriftto_api;
GRANT SELECT ON daily_prices TO thriftto_api;
GRANT INSERT ON price_reports TO thriftto_api;

-- Down Migration
DROP TABLE price_reports, daily_prices, price_observations, products, devices;
