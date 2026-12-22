# Getting started

How to install the workspace and run each app on your own machine. Store pages, the HTTP API and the catalog format have their own pages: [HTTP and MCP](http-api.md), [catalog files](catalog.md).

## Setup

Use Node.js 24 LTS (`.node-version` pins the CI version) with Corepack.
Run these commands from the repository root. Corepack reads the exact pnpm
version from `package.json` without requiring a global pnpm installation.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm check
```

No environment variable is needed to install, check or start an app. The API answers searches only once it has a [catalog](catalog.md). Names and purposes of all variables are in [Environment variables](environment.md).

## Try the website

```sh
corepack pnpm --filter @thriftto/web dev
```

Open [the web app](http://127.0.0.1:5173). `/`, `/app`, `/help` and `/privacy` are the new website. Today's grocery search is at
`/search`: enter a six-digit Indian PIN and a grocery name. It sends only
PIN and query to the local API (default `127.0.0.1:3000`; set
`THRIFTTO_API_PORT` for both processes to change it). Search URLs include
these fields and may appear in browser history. Live store sessions stay
in the mobile app.

With `THRIFTTO_PREVIEW=1`, the new pages accept `?theme=<id>` (a theme file in
`apps/web/public/themes`) and remember it in a cookie.

Use **Paste a list** (`/list`) for up to 12 lines, e.g. `2 × Milk 500 ml`.
Parsing stays in the browser. Only an explicit check sends the PIN and
distinct item queries to the local API. Choose exact packs for ambiguous
matches. A store gets an item total only if one branch has fresh, available
offers for every line. Delivery and other fees are unknown. Unit prices
compare only the same label and variant within weight, volume or piece count.

The web app never requests location access.

`/search` and `/list` need the [local API](http-api.md) with a catalog to show prices. The website isn't online.

## Try the app

Run `corepack pnpm --filter @thriftto/mobile dev` and open the Expo session on a compatible iOS or Android device or simulator. The iOS suite runs in the simulator (see [Testing](TESTING.md)). Android has not been tried on a device.

On iOS and Android, open **Deliver to** to drag the map, search an Indian
area, or **Use current location** for a one-time foreground lookup. Android
requests approximate location; iOS defaults to reduced accuracy. You can
search or enter an address manually without granting permission. Check the
editable PIN before **Confirm location**. The app stores the chosen point,
area, PIN and optional label in device-only secure storage and starts store
sync. If you change the area with items in the cart, the items stay and their
prices need a refresh.

The map uses bundled Leaflet and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
tiles. Photon receives search text and settled points. Nominatim is a fallback
for reverse lookups and explicitly submitted searches only, not autocomplete.
Manual lookups may use the device geocoder. Stores can receive the selected
area, PIN and point; thriftto’s prices API receives only PIN and grocery query.
Public tile and geocoding services are for low-volume use; provision suitable
capacity before broad rollout.

## Development

Run each app separately. Below, use `corepack pnpm` in place of `pnpm`
if you don't have the pnpm shim enabled. To load shared variables from
Infisical, see [Environment variables](environment.md).

```sh
pnpm --filter @thriftto/mobile dev
pnpm --filter @thriftto/web dev
pnpm --filter @thriftto/api dev
pnpm --filter @thriftto/mcp dev
```

- `apps/mobile`: open the Metro session on an iOS or Android device or simulator.
  The build exports JavaScript bundles, not signed native binaries.
- `apps/web`: Next.js serves the website at `http://127.0.0.1:5173`.
- `apps/api`: listens on `127.0.0.1:3000` by default.
- `apps/mcp`: waits for protocol messages on stdin. For a client, build first
  and launch `node apps/mcp/dist/index.js` from this directory.

`pnpm check` runs Biome, workspace builds, strict TypeScript checks (including
the test files) and all workspace tests. Run `pnpm lint`, `pnpm typecheck`,
`pnpm build` or `pnpm test`
individually. Use `pnpm format` to apply formatting.

All development commands build `packages/comparison` before
starting. Run `pnpm build:comparison` to rebuild just the shared package.
