# Catalog files

A catalog is a local JSON file of store prices you have permission to use. The [HTTP API and the MCP tool](http-api.md) search it. The mobile app doesn't need one.

## Import an authorized provider feed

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
  See [supported URL patterns](../packages/comparison/src/product-id.ts).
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

## Catalog format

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
