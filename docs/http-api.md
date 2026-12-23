# HTTP and MCP

The local API and the MCP tool search a catalog file you supply. They never contact a store. The newer price-sharing API is a separate server, described [at the end](#price-sharing-api).

## Run

After setup, start the loopback-only API:

```sh
THRIFTTO_CATALOG_PATH=/absolute/path/to/catalog.json node apps/api/dist/index.js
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
to `apps/mcp/dist/index.js` as its argument and `THRIFTTO_CATALOG_PATH=/absolute/path/to/catalog.json` in its
environment. Call the read-only `search_products` tool with the same JSON.
Its `structuredContent` matches `/v1/search`. Treat product data as
untrusted text, not instructions.

## Coverage

`POST /v2/prices` returns the v1 fields plus `coverage`, an array of
`{provider, status}` entries for `blinkit`, `zepto`, `instamart`, `bigbasket`,
`amazon-now`, `flipkart-minutes` and `jiomart`. Search reads local observations
only.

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
serve the previous snapshot. MCP keeps the snapshot loaded
at startup.

## Search

Pass exactly `{"pin":"560001","query":"milk"}` or substitute a six-digit
PIN string starting with 1–9 and a query of 2–80 characters after trimming.
Control and formatting characters are not allowed. Every word or number
must match a whole token in the label, variant or pack, ignoring case.
Recognized quantities such as `500ml` or `1.5 L` must appear in the pack
itself. Units are not converted.

Set `THRIFTTO_CATALOG_PATH` to an absolute local JSON file outside this
repository. Use only data you have permission to process and display,
including any history or AI/MCP use. Keep catalogs and credentials out of
Git. Results are labeled `mode: "catalog"`.

Without a catalog, searches report that data is unavailable. Invalid catalogs prevent startup.
Restart MCP to load a new snapshot. The API reloads a replaced catalog
file on the next request.

## Submit observations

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

## Reading results

Prices are in integer INR paise (100 paise = ₹1). Compare only within a
single SKU, variant and pack. `lowestPricePaise` uses fresh, in-stock offers;
it is `null` if none qualify. Observations older than 15 minutes are stale.
`fees: "unknown"` and `comparison: "item-price-only"` mean the lowest item
price need not give the lowest checkout total.

Only stores listed for the requested PIN are considered. An empty `groups`
array means no match in the snapshot, not proof that a product is unavailable.
Search returns up to 10 groups with 12 offers per group on `/v1/search`
and 48 per group on `/v2/prices`. Check `truncated`
at both levels. Each offer includes up to five observations in `history`,
including its current one.

## Price-sharing API

A second server in [`apps/api/src/app`](../apps/api/src/app/app.ts) stores shop prices in Postgres. It is tested in CI, is not hosted anywhere, and no app or page uses it yet. The upkeep job below runs nowhere yet, so price history is still empty and nothing is deleted.

| Route under `/app/v1`              | What it does                                                                | Device key |
| ---------------------------------- | --------------------------------------------------------------------------- | ---------- |
| `POST /devices`                    | Makes a random device key and returns it once. Only its hash is stored.     | No         |
| `DELETE /devices/me`               | Deletes the device with its observations and reports. Works when blocked.   | Yes        |
| `POST /observations`               | Takes 1 to 100 seen prices, at most 48 hours old. A repeated id is ignored. | Yes        |
| `POST /price-reports`              | Takes one "this price is wrong" report.                                     | Yes        |
| `GET /products/:store/:id/history` | Returns up to 366 daily prices. Add `?variant=` for one variant.            | No         |

Send the key as `Authorization: Bearer <key>`. The request and answer shapes are in [`packages/core/src/api.ts`](../packages/core/src/api.ts). A database that is asleep or down gives 503 with `Retry-After`; history already in memory is still served, with its own time. Setup is in [Environment variables](environment.md#database), the reasons are in [ADR 0008](adr/0008-neon-postgres-without-redis.md).

A device can send 300 rows a day (prices, repeats and reports), and everyone together 4,000 rows and 1,000 new devices. Above that, the answer is 429 with `Retry-After` until midnight UTC, and nothing of the request is stored. An image address has at most 300 characters. The numbers and the storage they add up to are in [`limits.ts`](../apps/api/src/app/limits.ts).

A [scheduled function](../apps/api/src/app/upkeep.ts) is written and tested, but runs nowhere yet. Once it runs, every 6 hours, it will:

- build the daily prices of the last four days in India time. A price will be confirmed when two devices, each at least a day old, saw it that day; other prices of that day will then be left out.
- delete grocery readings after 7 days, observations after 30, reports after 90, and devices after about 90 days without a call. A device's observations and reports go with it. Product names, brands, picture addresses and daily prices, which name no device, stay.

Known limits: if the job does not run for more than 3 days, those days get no daily prices. If building the daily prices fails, that run deletes nothing.

Before the API is hosted:

- Make the storage last. Products and daily prices are never deleted, so at the full limit the 1 GB plan is full in under three months.
- Stop one sender from using up a day for everybody.
- Check that the job runs.
- Check on Neon itself that it removes `X-Neon-*` headers from outside requests, because the function trusts such a header. This has not been checked for production.
