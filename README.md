# Swift To

Foundation for comparing quick commerce in India. The Expo and React apps
intentionally render nothing. The MCP server supports a stdio handshake but
exposes no tools. No credentials or external services are required.

## Setup

Use Node.js 24 LTS (`.node-version` pins the CI version) with Corepack.
Run these commands from the repository root. Corepack reads the exact pnpm
version from `package.json` without requiring a global pnpm installation.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm check
```

## Development

Run each app separately. Below, use `corepack pnpm` in place of `pnpm`
if you don't have the pnpm shim enabled.

```sh
pnpm --filter @swiftto/mobile dev
pnpm --filter @swiftto/web dev
pnpm --filter @swiftto/mcp dev
```

- `apps/mobile`: open the Metro session on an iOS or Android device or simulator.
  The build exports JavaScript bundles, not signed native binaries.
- `apps/web`: open the local URL printed by Vite.
- `apps/mcp`: waits for protocol messages on stdin. For a client, build first
  and launch `node apps/mcp/dist/index.js` from this directory.

`pnpm check` runs Biome, strict TypeScript checks, app builds and the MCP
handshake test. Run `pnpm lint`, `pnpm typecheck`, `pnpm build` or `pnpm test`
individually. Use `pnpm format` to apply formatting.

Keep app-specific code under `apps/*`. Add reusable `@swiftto/*` modules
under `packages/*` when needed.
