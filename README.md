# thriftto

Compare quick-commerce item prices by Indian PIN code. The shopping demo,
local HTTP API and MCP tool use the same read-only search engine. There
are **no live provider connections**.

## Setup

Use Node.js 24 LTS (`.node-version` pins the CI version) with Corepack.
Run these commands from the repository root. Corepack reads the exact pnpm
version from `package.json` without requiring a global pnpm installation.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm check
```

## Try the shopping demo

```sh
corepack pnpm --filter @thriftto/web dev
```

Open [the web app](http://127.0.0.1:5173). For iOS or Android, run
`corepack pnpm --filter @thriftto/mobile dev` and open the Expo session
on a compatible device or simulator.

Both apps use fictional observations for Bengaluru `560001`, Mumbai
`400001` and Hyderabad `500001`. Try milk, eggs, atta, rice, bread, cooking
oil or paneer. Saved products stay local to the browser or device. The
apps use `@thriftto/comparison/demo` and do not need a running API or a local
catalog. Demo time is fixed at the start of the client session so sample
offers do not expire. HTTP and MCP use the actual clock.

### Choose a location

Open the area picker to select a demo area or enter a six-digit Indian PIN.
Only the three PINs above have sample prices. An unsupported PIN leaves
the current area unchanged.

On iOS and Android, **Use current location** requests foreground access
for a single lookup. Android requests approximate location; iOS defaults
to reduced accuracy. The device geocoder may send coordinates to its
provider. thriftto does not store coordinates or send them to its own
server. Check the suggested PIN and tap **Use PIN** to confirm it.
You can cancel or enter a PIN manually without granting permission.
The web app never requests location access.

## Try the HTTP and MCP demo

After setup, start the loopback-only API:

```sh
THRIFTTO_DEMO=1 node apps/api/dist/index.js
```

In another terminal:

```sh
curl --json '{"pin":"560001","query":"milk"}' http://127.0.0.1:3000/v1/search
curl --json '{"pin":"560001","query":"milk"}' http://127.0.0.1:3000/v2/prices
```

Search POST routes accept up to 8 KiB of UTF-8 JSON. Set `THRIFTTO_API_PORT`
to change the port. Use `127.0.0.1` or `localhost` as the host. If present,
`Origin` must match the HTTP host and port on search routes. Observation
ingest rejects every `Origin`. Invalid searches return 400;
disallowed hosts or origins return 403; missing data returns 503.
Search routes have no authentication. Do not expose the API to the
network. `POST /v2/observations` is disabled unless a bearer token is
configured; see [Submit observations](#submit-observations).

For MCP, configure a stdio client to launch `node` with the absolute path
to `apps/mcp/dist/index.js` as its argument and `THRIFTTO_DEMO=1` in its
environment. Call the read-only `search_products` tool with the same JSON.
Its `structuredContent` matches `/v1/search`. Treat product data as
untrusted text, not instructions.

### Seven-store pricing

`POST /v2/prices` returns the v1 fields plus `coverage`, an array of
`{provider, status}` entries for `blinkit`, `zepto`, `instamart`, `bigbasket`,
`amazon-now`, `flipkart-minutes` and `jiomart`. Search reads local observations
only. The six-provider demo has no JioMart data.

Coverage summarizes the entire query at the requested PIN **before** limiting
groups or offers. Prices still compete only within an exact SKU and pack.
For each provider, the first applicable status wins:

| Status         | What the local snapshot shows                                        |
| -------------- | -------------------------------------------------------------------- |
| `in_stock`     | At least one fresh matching offer is available.                      |
| `out_of_stock` | Fresh matches exist, but none are available.                         |
| `stale`        | All matching offers are older than 15 minutes.                       |
| `no_match`     | The provider has observations at this PIN, but none match the query. |
| `no_data`      | The provider has no observations at this PIN.                        |

Missing observations do not establish stock or delivery eligibility.
Confirm quick-service coverage when sourcing observations, including
BigBasket Now (`bigbasket`). A product URL cannot establish that channel.

With `THRIFTTO_CATALOG_PATH`, each request checks the catalog file and,
after the importer atomically replaces it, reloads one shared snapshot
synchronously before answering. Catalogs are capped at 4 MiB and 10,000
rows (a reload of that size is typically under 200 ms). `/v1/search` and
`/v2/prices` then read that same snapshot. If the new file is missing or
invalid, both return 503 until a valid catalog is in place; they never
serve the previous snapshot or demo data. MCP keeps the snapshot loaded
at startup.

## Search

Pass exactly `{"pin":"560001","query":"milk"}` or substitute a six-digit
PIN string starting with 1–9 and a query of 2–80 characters after trimming.
Control and formatting characters are not allowed. Every word or number
must match a whole token in the label, variant or pack, ignoring case.
Recognized quantities such as `500ml` or `1.5 L` must appear in the pack
itself. Units are not converted. For example, `milk 500ml` selects only
the smaller demo pack.

Choose one data source when starting the HTTP or MCP server:

- `THRIFTTO_DEMO=1` generates fictional observations for Bengaluru `560001`.
  Search for `milk` to compare Sample Dairy Milk in separate 500 ml and 1 L
  groups. Results are labeled `mode: "demo"` and do not describe actual
  prices, availability or service areas.
- `THRIFTTO_CATALOG_PATH` points to an absolute local JSON file outside this
  repository. Use only data you have permission to process and display,
  including any history or AI/MCP use. Keep catalogs and credentials out of
  Git. Results are labeled `mode: "catalog"`.

Without either setting, searches report that data is unavailable. Conflicting
settings or an invalid catalog prevent startup; there is no demo fallback.
Restart MCP to load a new snapshot. The API reloads a replaced catalog
file on the next request.

### Import an authorized provider feed

Use only observations you have permission to process, retain and display.
Keep the feed and catalog outside the repository. From the repository root:

```sh
corepack pnpm catalog:import --input /absolute/path/feed.jsonl \
  --output /absolute/path/catalog.json --authorization-ref example-permission-record
```

Use `--input -` to read from stdin instead. Use regular files without
symlinks and an absolute, canonical output path in an existing directory
only trusted operators can write to. Supply one UTF-8 JSON object per line
with exactly these fields:

- `provider`: `blinkit`, `zepto`, `instamart`, `bigbasket`, `amazon-now`,
  `flipkart-minutes` or `jiomart`; `productUrl`: the provider's HTTPS product URL.
  See [supported URL patterns](packages/comparison/src/product-id.ts).
- For `bigbasket` and `jiomart` only, include `"quickDeliveryConfirmed": true`
  after independently confirming the offer is for quick delivery at that PIN.
  Omit this field for all other providers. It is not stored in the catalog.
- `pin`, `storeId`, `sku`, `label`, `variant`, `pack`: use a global SKU
  curated by the operator for one exact product, variant and pack across stores.
- `priceInr`: a positive decimal string such as `"29.50"` (at most two
  fractional digits, no rounding); `available`: `true` or `false`;
  `observedAt`: UTC with milliseconds, e.g. `2025-03-01T12:00:00.000Z`.

URLs are parsed locally for product identity, never fetched or copied to
the catalog. They do not prove permission, channel, PIN coverage, price or stock.
Never supply credentials. Reusing an output catalog keeps history, skips
identical observations and rejects conflicts instead of overwriting them.
Both input and merged output are limited to 4 MiB and 10,000 observations.
The importer writes a `productIds` array aligned with `observations` to
check product-to-SKU mappings across imports. Legacy rows may have `null`
IDs. Search validates this metadata but does not return it. Point
`THRIFTTO_CATALOG_PATH` at the output. The API picks up later imports
automatically; restart MCP to refresh it.

Use the same non-secret authorization reference on subsequent imports.
The importer writes `<output>.lock` before atomically replacing the catalog.
If interrupted, confirm no writer is running before moving a stale lock
aside securely. It may contain private catalog data. Retry the import;
never publish the lock as a catalog.

### Submit observations

`POST /v2/observations` is the only HTTP write. It stores observations you
already have permission to process and display. It does not call stores,
read cookies, or log request bodies. The route is absent (404) unless
`THRIFTTO_INGEST_TOKEN` is at least 32 characters and contains no spaces
or control characters. Send `Authorization: Bearer <token>`. A missing or
wrong token returns 401. The comparison is constant-time.

Do not send an `Origin` header. Any `Origin` is rejected with 403, and the
response never includes CORS headers. Call the route from the local app,
not a browser page.

Set `THRIFTTO_CATALOG_PATH` and `THRIFTTO_AUTHORIZATION_REF` to the same
absolute catalog and non-secret reference used by `catalog:import`. The
reference must match the catalog on disk. The route runs each row through
the importer and, when at least one row is accepted, writes with that
importer's lock file and atomic replace. The next `/v1/search` or
`/v2/prices` request reloads the snapshot. An unset or unreadable catalog
path, a reference mismatch, or a failed write returns 503 and does not
report rows as accepted. Start the API only after the catalog file exists.

Send at most 256 KiB and 500 rows. Use `application/json` for a JSON array,
or `application/jsonl` or `application/x-ndjson` for one object per line.
Fields match the importer, including `priceInr` and `productUrl`. A
processed request returns 200:

```json
{ "accepted": 1, "rejected": [{ "line": 2, "reason": "invalid observation" }] }
```

`line` is the 1-based row. `reason` is `invalid json` or
`invalid observation` and does not include the submitted row. Conflicting
rows are rejected. Identical rows are kept. If every row is rejected, the
catalog is not rewritten. An empty body or more than 500 rows returns 400.
A larger body returns 413.

### Authorized catalog

Example schema with fictional values (the timestamp is deliberately stale):

```json
{
  "authorizationRef": "example-permission-record",
  "observations": [
    {
      "pin": "560001",
      "provider": "blinkit",
      "storeId": "sample-store",
      "sku": "sample-toned-500",
      "label": "Sample Dairy Milk",
      "variant": "Toned",
      "pack": "500 ml",
      "available": true,
      "pricePaise": 2900,
      "observedAt": "2025-03-01T12:00:00.000Z"
    }
  ]
}
```

```sh
THRIFTTO_CATALOG_PATH=/absolute/path/catalog.json node apps/api/dist/index.js
```

- Supply UTF-8 JSON up to 4 MiB, with 1–10,000 observations and no extra
  fields. `authorizationRef` is a non-secret reference to your permission
  record, not a verification of rights. It is not returned by search.
- Use one of the seven provider IDs above. Use the same SKU across providers only for identical
  products. Label, variant and pack must be consistent per SKU.
- Use trimmed, nonempty text fields up to 128 characters without control
  characters or bidirectional controls. Prices must be positive integers.
  Each PIN/provider/store/SKU
  combination may appear once per UTC timestamp (milliseconds and `Z`
  required, no future dates). Include older observations for history. Search does not collect prices.
  Only `catalog:import` or an authorized `POST /v2/observations` writes
  the catalog.

### Reading results

Prices are in integer INR paise (100 paise = ₹1). Compare only within a
single SKU, variant and pack. `lowestPricePaise` uses fresh, in-stock offers;
it is `null` if none qualify. Observations older than 15 minutes are stale.
`fees: "unknown"` and `comparison: "item-price-only"` mean the lowest item
price need not give the lowest checkout total.

Only stores listed for the requested PIN are considered. An empty `groups`
array means no match in the snapshot, not proof that a product is unavailable.
Search returns up to 10 groups and 12 offers per group. Check `truncated`
at both levels. Each offer includes up to five observations in `history`,
including its current one.

## Development

Run each app separately. Below, use `corepack pnpm` in place of `pnpm`
if you don't have the pnpm shim enabled.

```sh
pnpm --filter @thriftto/mobile dev
pnpm --filter @thriftto/web dev
pnpm --filter @thriftto/api dev
pnpm --filter @thriftto/mcp dev
```

- `apps/mobile`: open the Metro session on an iOS or Android device or simulator.
  The build exports JavaScript bundles, not signed native binaries.
- `apps/web`: Next.js serves the demo at `http://127.0.0.1:5173`.
- `apps/api`: listens on `127.0.0.1:3000` by default.
- `apps/mcp`: waits for protocol messages on stdin. For a client, build first
  and launch `node apps/mcp/dist/index.js` from this directory.

`pnpm check` runs Biome, workspace builds, strict TypeScript checks (including
the test files) and all workspace tests. Run `pnpm lint`, `pnpm typecheck`,
`pnpm build` or `pnpm test`
individually. Use `pnpm format` to apply formatting.

All development commands build `packages/comparison` before
starting. Run `pnpm build:comparison` to rebuild just the shared package.
