# Environment variables

Shared variables live in the Infisical project `thriftto` (`dev`, `staging`,
`prod`). `.infisical.json` links this repository to it and defaults to `dev`.
Run `infisical login` once, then run commands from the repository root. Add
`--env=staging` or `--env=prod` for another environment.

Variables used only by the API belong in the `/api` folder, so the other apps
never receive them. Everything else belongs in `/`.

## Run each app

Complete [Setup](getting-started.md#setup) first.

```sh
infisical run --path=/ --path=/api -- corepack pnpm --filter @thriftto/api dev
infisical run -- corepack pnpm --filter @thriftto/web dev
infisical run -- corepack pnpm --filter @thriftto/mobile dev
infisical run -- corepack pnpm --filter @thriftto/mcp dev
```

A stored value replaces one already set in your shell. To override it for one
run, put `env` after `--`. Web and the API both read `THRIFTTO_API_PORT`, so
start the API with the same override:

```sh
infisical run --path=/ --path=/api -- env THRIFTTO_API_PORT=3001 corepack pnpm --filter @thriftto/api dev
infisical run -- env THRIFTTO_API_PORT=3001 corepack pnpm --filter @thriftto/web dev
```

The mobile app still uses port 3000: after moving the API, set
`EXPO_PUBLIC_INGEST_ENDPOINT` (and `EXPO_PUBLIC_PRICES_ENDPOINT` if used) to
the new port, and use the same port in `adb reverse`.

Machine-specific paths are not stored; set them in your shell:

```sh
THRIFTTO_CATALOG_PATH=/absolute/path/to/catalog.json infisical run --path=/ --path=/api -- corepack pnpm --filter @thriftto/api dev
```

`EXPO_PUBLIC_*` values are compiled into the mobile app, so never put a secret
in one. After changing one, add `--clear` to the mobile command. The `dev` API
address is loopback, which works in the iOS Simulator; on an Android emulator
run `adb reverse tcp:3000 tcp:3000` first (not tried). It does not work on a
physical device.
EAS builds do not use `infisical run`; they read `apps/mobile/eas.json` and the
EAS environment.

## Database

Shared shop prices live in Neon Postgres. `neon.ts` names the Neon services we
use. The `main` branch is production; develop and test on `dev`. Only
`apps/api` talks to the database.

```sh
neon link --branch dev   # asks for the project; writes .neon and .env.local, both git-ignored
neon deploy --branch dev # applies neon.ts, and starts its schedule on a new branch
```

The schedule runs the upkeep function every 6 hours. Each run wakes the
database for minutes, so switch it off on `dev` after a test:
`neon triggers list --branch dev`, then `neon triggers disable <id> --branch dev`.

`.env.local` then holds the owner's `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
Use them only to change tables and to set up the API's own login, which can
read and write just the rows it needs:

```sh
cd apps/api
umask 077   # the files below hold passwords
node --env-file=../../.env.local node_modules/node-pg-migrate/bin/node-pg-migrate.js up --database-url-var DATABASE_URL_UNPOOLED
node --env-file=../../.env.local scripts/api-login.mjs > ../../.env.api
infisical secrets set --env=dev --path=/api --file=../../.env.api && rm ../../.env.api
```

Undoing the first migration (`down`) deletes all shared prices, devices and
reports, and leaves the `thriftto_api` login behind. Never run it where real
prices are kept.

A new Neon branch copies its parent's passwords, so reset the owner's password
on it and run `api-login.mjs` before use. Then start the price-sharing API:

```sh
infisical run --path=/ --path=/api -- corepack pnpm --filter @thriftto/api dev:app
```

Its database tests make and drop their own database. They run in CI, and
locally when `THRIFTTO_TEST_DATABASE_URL` is an owner's direct address.

## Variables

Defaults are defined in the code. No variable is required to start an app; a
feature stays off until the variables it requires are set.

| Name                          | Read by  | Secret | Required                                              |
| ----------------------------- | -------- | ------ | ----------------------------------------------------- |
| `THRIFTTO_API_PORT`           | API, web | No     | No, has a default                                     |
| `THRIFTTO_PREVIEW`            | Web      | No     | No, `1` allows `?theme=<id>`                          |
| `THRIFTTO_CATALOG_PATH`       | API, MCP | No     | For search and ingest                                 |
| `THRIFTTO_AUTHORIZATION_REF`  | API      | No     | For ingest                                            |
| `THRIFTTO_INGEST_TOKEN`       | API      | Yes    | For ingest ([rules](http-api.md#submit-observations)) |
| `ANTHROPIC_API_KEY`           | API      | Yes    | For the [assistant](../apps/api/ASSIST.md)            |
| `THRIFTTO_AI_MODEL`           | API      | No     | No, has a default                                     |
| `THRIFTTO_AI_DAILY_REQUESTS`  | API      | No     | No, has a default                                     |
| `THRIFTTO_AI_BUDGET_USD`      | API      | No     | No, has a default                                     |
| `THRIFTTO_DATA_DIR`           | API      | No     | No, has a default                                     |
| `THRIFTTO_DATABASE_URL`       | API      | Yes    | For shared prices (`dev:app`)                         |
| `THRIFTTO_APP_PORT`           | API      | No     | No, has a default                                     |
| `EXPO_PUBLIC_PRICES_ENDPOINT` | Mobile   | No     | For API prices and the assistant                      |
| `EXPO_PUBLIC_INGEST_ENDPOINT` | Mobile   | No     | No, has a default                                     |
| `EXPO_PUBLIC_AMAZON_NOW_URL`  | Mobile   | No     | No, has a default                                     |
| `EXPO_PUBLIC_BUILD_PROFILE`   | Mobile   | No     | No, set by EAS builds                                 |

`catalog:import` reads none of these. `NODE_ENV`,
`NODE_TEST_CONTEXT` and `EAS_BUILD_PROFILE` are set by the tools themselves.
