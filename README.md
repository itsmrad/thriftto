<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.svg">
    <img src="docs/images/banner-light.svg" alt="thriftto" width="720">
  </picture>
</h1>

<p align="center">
  <strong>Compare one grocery list across Indian quick-delivery stores, on your phone.</strong>
  <br />
  <br />
  <a href="docs/getting-started.md">Getting started</a>
  &middot;
  <a href="docs/adr/README.md">Design decisions</a>
  &middot;
  <a href="#roadmap">Roadmap</a>
  &middot;
  <a href="https://github.com/itsmrad/thriftto/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/itsmrad/thriftto/actions/workflows/ci.yml"><img src="https://github.com/itsmrad/thriftto/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white" alt="TypeScript 6">
</p>

## Table of contents

- [About](#about)
- [Built with](#built-with)
- [Architecture](#architecture)
- [System design decisions](#system-design-decisions)
- [Engineering facts](#engineering-facts)
- [Privacy and security](#privacy-and-security)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Testing](#testing)
- [Repository structure](#repository-structure)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Licence](#licence)

## About

The same milk has a different price in every quick-delivery app, and each app shows only its own. thriftto opens the stores on your phone, reads their prices for your delivery area, and puts equal packs side by side. You order and pay at the store.

**Groceries are in the app and still being tested.** Nothing here is a finished feature yet. The app isn't in the App Store or Google Play, and it works as a guest, without signing in, except where a store asks. It has been run on an iPhone simulator, not on a real iPhone or on Android.

### What is in the app today

- **Compares stores:** Blinkit, Zepto, BigBasket, Amazon Now, Flipkart Minutes and JioMart. Instamart shows no prices yet: the app says "Sign in required", and the real reason isn't known. Prices appear as each store answers, and one store that fails doesn't take the others with it. [`search.ts`](apps/mobile/search.ts)
- **Compares equal packs only,** with unit prices, sorting and a brand filter. It says plain "Lowest" only when all seven stores answered for a confirmed area; otherwise it says how many it compared, or nothing. A closed store can still show "In stock". Sponsored results are left out. [`shopping.ts`](apps/mobile/shopping.ts), [`grid.ts`](apps/mobile/grid.ts)
- **Sets your delivery area in the stores** from one place on a map. Some stores still need a hand or a sign-in, and Instamart isn't working yet. A store whose area can't be confirmed is marked, and its prices never count as the lowest or as a saving, unless you confirm yourself that the place it shows is your area. It is then marked "You confirmed this area". After you open a store's own page, it is marked "Location not confirmed" until the app has read your place there again. Blinkit's area can't be confirmed yet, and Zepto's not always. If you changed the address on one of their pages, change it back there by hand, because "Sync to stores" may not do it. Until then the prices can be for the other area, and they still count in the cart total, with a warning. [`MapPicker.tsx`](apps/mobile/MapPicker.tsx), [`Stores.tsx`](apps/mobile/Stores.tsx)
- **Reads a pasted list,** with common Hindi words such as "doodh", and says when a store has only some of the items. [`list.ts`](apps/mobile/list.ts)
- **Suggests how to split a basket:** the best single store against up to three orders, on items and estimated fees. Each store's fees are marked as estimated or unknown. Other charges are not known, and Blinkit's fees aren't either, so a basket with Blinkit gets no saving. [`basket/`](apps/mobile/basket/index.ts)
- **Fills the store's cart,** one item at a time, and says "Quantity not confirmed" when the store doesn't show it. You pay on the store's page. [`cart.ts`](apps/mobile/cart.ts)

**Also in this repository:** a website, an [HTTP API and an MCP tool](docs/http-api.md) that search a price file you supply. None of them contacts a store. The website also has a start page, a page about the app, and help and privacy pages. It isn't online.

### What is being built

None of this can be used yet, even where a part of it is already in the code.

- One engine for all store pages. Its [limiter](apps/mobile/engine/limiter.ts) is tested; no screen uses it.
- Amazon search in a second tab. A [reader](packages/capture/src/parsers/shop-amazon.ts) exists; no screen uses it.
- Ride fares, Rapido first, then Ola and Uber, with booking inside thriftto after that.
- Shared price history. The [API](docs/http-api.md#price-sharing-api) is tested; it isn't hosted and nothing sends prices to it.
- The rest of the new website. Its first [four pages](docs/getting-started.md#try-the-website) are here.

Planned, not started: optional sign-in, and anonymous usage data with an off switch.

## Built with

| Part              | Choice                                                                                     | Why                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| App               | [Expo](https://expo.dev) 58, [React Native](https://reactnative.dev) 0.88                  | One app for iOS and Android, with real web views for store pages         |
| Website           | [Next.js](https://nextjs.org) 16, [React](https://react.dev) 19                            | Pages are made on the server, so they open fast and need little script   |
| Local API         | Node.js 24 `http`                                                                          | Four routes on one machine need no framework                             |
| Price-sharing API | [Fastify](https://fastify.dev) 5                                                           | Request limits and size limits are ready-made                            |
| Database          | [Neon](https://neon.com) Postgres 18, Singapore                                            | Plain Postgres that somebody else runs, and that can be moved            |
| Data checks       | [Zod](https://zod.dev) 4                                                                   | One description gives both the type and the check                        |
| AI tool access    | [Model Context Protocol](https://modelcontextprotocol.io)                                  | One read-only search tool works in any MCP client                        |
| Map               | [Leaflet](https://leafletjs.com), [OpenStreetMap](https://www.openstreetmap.org/copyright) | Bundled with the app, no map key                                         |
| Workspace         | TypeScript 6, [pnpm](https://pnpm.io) 12, [Biome](https://biomejs.dev)                     | One language, one lockfile, one tool for style and lint                  |
| Tests             | Node's test runner, [Playwright](https://playwright.dev), [Maestro](https://maestro.dev)   | Fast unit tests, real browser engines for page scripts, real taps on iOS |

## Architecture

### The whole system

Dotted lines are built or planned but not in use. The app works without any server of ours.

```mermaid
flowchart TB
  subgraph phone["Your phone"]
    app["App<br/>Expo, React Native"] <--> views["Web views<br/>store pages + readers"]
  end
  app --> maps["Map and address search<br/>OpenStreetMap, Photon, Nominatim"]
  views <--> stores["Seven store websites"]
  app -. "optional, off" .-> api
  app -. "planned" .-> share

  subgraph local["Runs on a developer's machine"]
    web["Website<br/>Next.js"] --> api["Local API"]
    api --> file[("Catalog file")]
    mcp["MCP tool"] --> file
  end
  web -. "planned" .-> share["Price-sharing API<br/>Fastify"]
  share -. "tested, not in production" .-> neon[("Neon Postgres<br/>Singapore")]
```

### One search, from typing to compared prices

```mermaid
sequenceDiagram
  autonumber
  actor U as You
  participant A as App
  participant Q as Queue
  participant P as Store page (web view)
  participant R as Page reader
  U->>A: Type "milk"
  A->>Q: One job per connected store
  loop Two pages at a time, plus one slow page for up to two minutes
    Q->>P: Open the store's own search page
    P->>R: Page text, at four stores also the store's search answer
    alt Prices are clear
      R-->>A: Offers with name, pack, price, stock
      A-->>U: Rows of equal packs, updated
    else Something is unclear or the store refuses
      R-->>A: The reason, no price
      A-->>U: This store's state, others go on
    end
  end
  Note over Q,P: Each store has 15 or 20 seconds, then the next one starts
```

### Setting the location in all stores

```mermaid
flowchart TD
  pick["You confirm a place on the map"] --> queue["Stores wait in a queue, two run at most"]
  queue --> set["Open the store's page in the background and use its own area picker"]
  set -- "area set" --> check["Search for milk to see that prices load"]
  set -- "sign-in, or area not served" --> you["Shown as needing you"]
  check -- "prices" --> ready["Store is ready"]
  check -- "no answer, first try" --> queue
  check -- "no answer again" --> you
```

BigBasket, Flipkart Minutes and Instamart have area pickers that are kept apart, and JioMart runs alone. Instamart isn't working yet. You can search during the first setup, but wait until "Syncing locations" is gone before relying on every store: in two test runs with an early search, Amazon Now's setup failed.

### Asking several ride companies (planned)

None of this is built. It shows the rules the design has to keep ([ADR 0007](docs/adr/0007-rides-inside-the-app.md)).

```mermaid
sequenceDiagram
  autonumber
  actor U as You
  participant A as thriftto
  participant X as Company A's page
  participant Y as Company B's page
  U->>A: Choose companies, first tap
  A->>U: What will be asked, and possible cancellation fees
  U->>A: Confirm, second tap
  par One request per company
    A->>A: Save "sending"
    A->>X: Request
  and
    A->>A: Save "sending"
    A->>Y: Request
  end
  X-->>A: Driver found
  A->>U: Driver found. Keep this ride?
  U->>A: One tap, keep it and stop the others
  A->>Y: Cancel
  A->>Y: Read the page again
  alt The page shows it is cancelled
    A-->>U: One ride, with driver
  else Not certain
    A-->>U: Open Company B's page and check
  end
```

### What leaves the phone

```mermaid
flowchart LR
  subgraph phone["Your phone"]
    area["Delivery area<br/>point, place, PIN"]
    flat["House or flat number<br/>stays here"]
    words["Search words"]
    items["Cart"]
    secret["Password, code, card<br/>typed on a store's page"]
  end
  area -- "PIN and area" --> all["All seven stores,<br/>connected or not"]
  area -- "exact point" --> some["BigBasket, JioMart, Flipkart Minutes,<br/>Instamart (not working yet)"]
  area -- "typed place, exact point,<br/>map area" --> geo["Map and address services"]
  words --> connected["Stores you connected"]
  items -- "items you add" --> store["That store"]
  secret --> store
  words -. "PIN and words, only if a build<br/>sets a price API" .-> own["thriftto API"]
```

The normal production build has no address of a thriftto API, so nothing goes to a server of ours.

## System design decisions

Each has a longer [record](docs/adr/README.md).

**[Stores are read on your phone](docs/adr/0001-read-stores-on-the-phone.md).** Prices depend on your area and sometimes your sign-in. The app opens the store's own page and reads it there. We turned down reading stores from our server: it would hold your store sessions, and one block would stop everybody. The price is a slower search and readers that break when a store changes its page. We would switch a store to an official price feed if it offered one.

**[One engine and one limiter for all pages](docs/adr/0002-one-engine-and-a-limiter.md)** (being built). Web pages are the heaviest thing the app does. One limiter will count all of them, whatever they are for, and pause a site that refuses. We turned down one engine per kind of search, and opening every store at once. Stores wait for their turn. Measurements on real phones can change the limits.

**["Not confirmed" instead of a guess](docs/adr/0003-not-confirmed-instead-of-a-guess.md).** A wrong price looks like a right one. An unclear price, pack or cart gives a reason, not a number, and a price from an unconfirmed area never counts as the lowest. We turned down showing a best guess with a warning. It means fewer prices. A guess can become a rule once saved pages show how often it is right.

**[Exact packs only](docs/adr/0004-exact-pack-matching.md).** Mixing sizes or similar names invents savings. Offers share a row only with the same name, variant and pack. We turned down matching similar names, and letting an AI decide. The same product can take two rows. Barcodes on store pages would change this.

**[Readers are tested on saved pages](docs/adr/0005-readers-tested-on-saved-pages.md).** Tests against real stores fail for reasons that aren't ours and send stores traffic. CI replays saved and made-up pages in two browser engines. The tests stay green when a store changes, until somebody saves the new page. Reports from users would tell us sooner.

**[You pay only on the store's page](docs/adr/0006-pay-on-the-stores-page.md).** The app fills the cart and stops. We turned down one payment for all stores and pressing "Pay" for you. Three stores mean three checkouts. An official way to order, with its own confirmation, would change this.

**[Rides stay inside our app](docs/adr/0007-rides-inside-the-app.md)** (planned). You will sign in on the company's page, inside thriftto. We turned down sending you to each company's app, which loses the comparison, and booking from our server. Two taps come before any request, and thriftto never cancels by itself: one tap keeps a ride and stops the others. If cancelling can't be relied on, the app stops at comparing fares.

**[Neon in Singapore, no Redis](docs/adr/0008-neon-postgres-without-redis.md)** (tested, not in production). Price history needs a database, and Neon had no region in India. We turned down running Postgres ourselves, a job queue that keeps it awake, and Redis for limits that one process can count in memory. The first call after a pause is slow. Several API processes would bring Redis back into question.

**[Anonymous usage data with an off switch](docs/adr/0009-anonymous-usage-data.md)** (planned). We need to know which stores fail, and nothing about you. A fixed list of events will go through our own API. We turned down an analytics kit in the app and screen recordings. We will be able to answer fewer questions. If one needs personal data, we drop the question.

**[React Native and Next.js share packages](docs/adr/0010-shared-packages.md).** Rules for products and packs are written once, screens twice. We turned down one interface for both, because store pages in web views can't work on a website. If the two became nearly the same, shared components would pay off.

## Engineering facts

| Measured                                 | Result                                                                             | How                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------- |
| Setting the area in six stores           | 13.9 s before, 11.1 s after letting more stores run in pairs                       | Replay, median of 3                    |
| "milk" in seven stores                   | First price 1.9 s, last 7.3 s, 7 page loads                                        | Replay, median of 3                    |
| Pages behind a full-screen sheet on iOS  | A newly opened page never starts; with `overFullScreen` it does                    | iOS 27 simulator                       |
| Lines covered by tests, lowest CI allows | Basket 98.56 %, location script 96.98 %, page readers 91.39 %, cart script 50.91 % | [`coverage.mjs`](scripts/coverage.mjs) |

Replay means the app's own code against saved or made-up store pages, in Chromium on a Linux server with Node 24, on 22 December 2026 (`sh scripts/qc-perf.sh`). It leaves out the network and the stores' own speed, so a real search takes longer. Instamart wasn't part of the first row. The command measures today's code only; the "before" figure comes from an earlier commit.

**Not tested:** any Android device, speed on a real phone, and the app over a longer time with live stores.

## Privacy and security

- **Your delivery area is sent out.** Stores can't show prices without it. Setting it opens the pages of all seven stores, also those you never connected, and gives them your area and PIN. On the first run Instamart waits until you open it. Some of them also get the map point: BigBasket, JioMart and Flipkart Minutes, and the app tries to give it to Instamart too, which isn't working yet. A store's page that asks for your position gets that map point or a refusal, never your phone's own. Looking up a place sends the words or the exact point to Photon, or to Nominatim if Photon has no answer; your phone's own address lookup may be used too. OpenStreetMap's server sees which part of the map you look at.
- **Store icons** come from Apple's picture server, also for stores you never connected, and are kept on the phone. The server sees your phone's internet address, as with any picture. Nothing about you, your location or your searches is sent with the request.
- **On the phone,** the area is saved in secure storage and the cart, saved items, recent searches and recent items in ordinary app storage. A copy of a saved cart that couldn’t be read in full stays there too, until the cart is emptied. A house or flat number, if you type one, is saved with the area and only shown to you. Disconnecting a store in thriftto doesn't sign you out of it, and forgetting the saved location doesn't sign you out of the stores. On an iPhone the saved delivery location can stay in the keychain after you delete the app; if you install thriftto again, it deletes that location when it first starts.
- **Permissions:** Android asks for approximate location only; iOS starts with reduced accuracy. You can type an address without giving either.
- **You sign in on the store's page.** A build check refuses page scripts that touch cookies or page storage, or make their own network calls. On Blinkit, Zepto, BigBasket and JioMart one script also reads the store's own answer to the search, inside the page.
- **AI helpers are off** unless a build sets an API address and that API has a key. They ask before the first use in a session. They then send the list line, the product names or the basket plan you ask about, with a random id for the app, to that API. The API passes on to Anthropic what the answer needs; for a basket plan that is stores, counts and amounts, not item names.
- **Servers:** both APIs and the website listen on `127.0.0.1` only. The local API has no sign-in, so don't put it on a network.

Found a security problem? Please don't put the details in a public issue. Open one that asks for a private contact.

## Getting started

You need Node.js 24 with Corepack.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm check
corepack pnpm --filter @thriftto/mobile dev   # app, opens an Expo session
corepack pnpm --filter @thriftto/web dev      # website, http://127.0.0.1:5173
corepack pnpm --filter @thriftto/api dev      # local API, http://127.0.0.1:3000
```

The website and the API need a [catalog file](docs/catalog.md) before they show prices. The app doesn't. More in [Getting started](docs/getting-started.md).

## Environment variables

None is needed to start the app, the website, the local API or the MCP tool. The price-sharing API needs `THRIFTTO_DATABASE_URL`. A catalog uses `THRIFTTO_CATALOG_PATH`, submitting prices `THRIFTTO_INGEST_TOKEN` and `THRIFTTO_AUTHORIZATION_REF`, the AI helpers `ANTHROPIC_API_KEY`. `EXPO_PUBLIC_` values are built into the app, so they are never secret. [The full list](docs/environment.md#variables) says who reads each one.

## Scripts

Run them from the repository root with `corepack pnpm <name>`.

| Script                               | Does                                                            |
| ------------------------------------ | --------------------------------------------------------------- |
| `check`                              | Style, build, types and all unit tests                          |
| `lint`, `typecheck`, `build`, `test` | One part of `check`                                             |
| `format`                             | Applies the code style                                          |
| `test:coverage`                      | Fails when tested lines drop below the limits                   |
| `test:replay`                        | Page readers against saved pages, in Chromium and WebKit        |
| `test:integration`                   | Made-up stores in WebKit and one website check; replay first    |
| `e2e:ios`                            | Whole flows in the iOS simulator, macOS only                    |
| `catalog:import`                     | Turns an [authorized feed](docs/catalog.md) into a catalog file |

## Testing

Every pull request runs three CI jobs: `check` (style, build, types, unit tests, coverage), `browser` (replay and integration in Playwright's image) and `database` (the price-sharing API against a throwaway Postgres). CI never opens a real store. The iOS simulator suite runs by hand on a Mac; there is no Android suite. Details are in [Testing](docs/TESTING.md).

## Repository structure

```text
apps/
  mobile/        the app: search, stores, cart, basket, map
    basket/      fees and best split
    engine/      page limiter
  web/           website
  api/           local API, and the price-sharing API in src/app
    migrations/  database tables
  mcp/           MCP tool
packages/
  capture/       one page reader per store, with saved pages as tests
  comparison/    catalog, exact-pack comparison, importer
  core/          shared types, colours and sizes
scripts/         coverage, made-up stores, simulator and speed runs
.maestro/        iOS flows
docs/            guides, and decision records in adr/
neon.ts          names the Neon services
```

## Documentation

| Page                                         | About                                         |
| -------------------------------------------- | --------------------------------------------- |
| [Getting started](docs/getting-started.md)   | Setup and running each app                    |
| [HTTP and MCP](docs/http-api.md)             | Routes, limits, reading results               |
| [Catalog files](docs/catalog.md)             | Format and import                             |
| [Environment variables](docs/environment.md) | Names, database setup                         |
| [Testing](docs/TESTING.md)                   | Test levels, simulator run, release checklist |
| [AI helpers](apps/api/ASSIST.md)             | Requests, limits, budget                      |
| [Decision records](docs/adr/README.md)       | Why it is built this way                      |

## Roadmap

The order can change. A step counts as done when it works on a phone, not when its code exists.

1. **Groceries you can trust:** a store set to the wrong area never counts as lowest
2. **Amazon** in a second tab
3. **Ride fares** from Rapido, then Ola and Uber, booked on the company's page inside thriftto
4. **Rides without leaving thriftto:** ask several companies, follow, cancel
5. **A steadier app,** and the same product on Amazon and Flipkart
6. **Price history,** and baskets with the stores' real fees
7. **Alerts, coupons** and a check whether a deal is real
8. **Food delivery,** starting with Swiggy and Zomato
9. **Speak, snap or share** a list instead of typing it
10. **The website online**
11. **Shared prices,** alerts while the app is closed, optional sign-in
12. **AI helpers:** a sentence becomes a basket; the AI never makes up a price
13. **Research first:** flights, gift cards, more companies

App Store and Google Play releases come later. Not planned: live store prices on the website, and an AI that orders by itself.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to propose a change, the checks to run and the terms for contributions.

## Licence

thriftto is source-available: the [GNU Affero General Public License v3.0](https://www.gnu.org/licenses/agpl-3.0.html) with the [Commons Clause](https://commonsclause.com/) condition. In short:

- **You may** use, read, study, change and share the code.
- **You may not** sell it. That includes charging for a hosted, consulting or support service whose value comes entirely or substantially from what thriftto does.
- **Sharing the source:** if you give a copy to others, or let others use your changed version over a network, you must offer them its source under the same terms.

This is only a summary. [LICENSE](LICENSE) is what counts. Parts made by others, such as the libraries and the website's [Figtree font](apps/web/src/app/%28site%29/_font/OFL.txt), keep their own licences.
