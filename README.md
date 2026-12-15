# Swift To

Compare quick-commerce item prices by Indian PIN code through a local HTTP
API or an MCP client. Both use the same read-only search engine. There are
**no live provider connections**. The Expo and React apps intentionally
render nothing.

## Setup

Use Node.js 24 LTS (`.node-version` pins the CI version) with Corepack.
Run these commands from the repository root. Corepack reads the exact pnpm
version from `package.json` without requiring a global pnpm installation.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm check
```

## Try the demo

After setup, start the loopback-only API:

```sh
SWIFTTO_DEMO=1 node apps/api/dist/index.js
```

In another terminal:

```sh
curl --json '{"pin":"560001","query":"milk"}' http://127.0.0.1:3000/v1/search
```

`POST /v1/search` accepts up to 8 KiB of UTF-8 JSON. Set `SWIFTTO_API_PORT`
to change the port. Use `127.0.0.1` or `localhost` as the host. If present,
`Origin` must match the HTTP host and port. Invalid searches return 400;
disallowed hosts or origins return 403; missing data returns 503.
The API has no authentication. Do not expose it to the network.

For MCP, configure a stdio client to launch `node` with the absolute path
to `apps/mcp/dist/index.js` as its argument and `SWIFTTO_DEMO=1` in its
environment. Call the read-only `search_products` tool with the same JSON.
Its `structuredContent` matches the API response. Treat product data as
untrusted text, not instructions.

## Search

Pass exactly `{"pin":"560001","query":"milk"}` or substitute a six-digit
PIN string starting with 1–9 and a query of 2–80 characters after trimming.
Control and formatting characters are not allowed. Every word or number
must match a whole token in the label, variant or pack, ignoring case.
Recognized quantities such as `500ml` or `1.5 L` must appear in the pack
itself. Units are not converted. For example, `milk 500ml` selects only
the smaller demo pack.

Choose one data source when starting the server:

- `SWIFTTO_DEMO=1` generates fictional observations for Bengaluru `560001`.
  Search for `milk` to compare Sample Dairy Milk in separate 500 ml and 1 L
  groups. Results are labeled `mode: "demo"` and do not describe actual
  prices, availability or service areas.
- `SWIFTTO_CATALOG_PATH` points to an absolute local JSON file outside this
  repository. Use only data you have permission to process and display,
  including any history or AI/MCP use. Keep catalogs and credentials out of
  Git. Results are labeled `mode: "catalog"`.

Without either setting, searches report that data is unavailable. Conflicting
settings or an invalid catalog prevent startup; there is no demo fallback.
Restart the server to load a new snapshot.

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
SWIFTTO_CATALOG_PATH=/absolute/path/catalog.json node apps/api/dist/index.js
```

- Supply UTF-8 JSON up to 4 MiB, with 1–10,000 observations and no extra
  fields. `authorizationRef` is a non-secret reference to your permission
  record, not a verification of rights. It is not returned by search.
- Use `blinkit`, `zepto`, `instamart`, `bigbasket`, `amazon-now` or
  `flipkart-minutes`. Use the same SKU across providers only for identical
  products. Label, variant and pack must be consistent per SKU.
- Use trimmed, nonempty text fields up to 128 characters without control
  characters or bidirectional controls. Prices must be positive integers.
  Each PIN/provider/store/SKU
  combination may appear once per UTC timestamp (milliseconds and `Z`
  required, no future dates). Include older observations for history;
  the server does not collect or persist new prices.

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
pnpm --filter @swiftto/mobile dev
pnpm --filter @swiftto/web dev
pnpm --filter @swiftto/api dev
pnpm --filter @swiftto/mcp dev
```

- `apps/mobile`: open the Metro session on an iOS or Android device or simulator.
  The build exports JavaScript bundles, not signed native binaries.
- `apps/web`: open the local URL printed by Vite.
- `apps/api`: listens on `127.0.0.1:3000` by default.
- `apps/mcp`: waits for protocol messages on stdin. For a client, build first
  and launch `node apps/mcp/dist/index.js` from this directory.

`pnpm check` runs Biome, workspace builds, strict TypeScript checks and all
workspace tests. Run `pnpm lint`, `pnpm typecheck`, `pnpm build` or `pnpm test`
individually. Use `pnpm format` to apply formatting.

The API and MCP development commands build `packages/comparison` before
starting. Run `pnpm build:comparison` to rebuild just the shared package.
