# 0010 React Native and Next.js share packages

**State:** in use.

**Problem.** The app has to run web pages, which needs a phone's web view. The website has to open fast and be found by search engines. Both need the same rules for products, packs and prices.

**Choice.** Two user interfaces, one set of rules, in one pnpm workspace.

| Package                                            | Holds                                                    | Used by                                       |
| -------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------- |
| [`packages/capture`](../../packages/capture)       | Page readers for each store                              | App                                           |
| [`packages/comparison`](../../packages/comparison) | Catalog, exact-pack comparison, importer, request shapes | API, MCP, app, website                        |
| [`packages/core`](../../packages/core)             | Shop types, colours and sizes                            | API, page readers; themes for app and website |

[One script](../../packages/core/scripts/themes.ts) writes the theme files for the app and the website from the same source, and a test fails when they are out of date.

**Turned down**

- _One interface for both, through React Native for web._ The app's main part, store pages in web views, can't work on a website, and the website would carry the app's code.
- _Separate repositories._ A change to the price rules would need several pull requests in the right order.

**Cost.** Screens are written twice. The app and the website can sit on different React versions. Packages have to be built before the apps start; the scripts do that.

**We would change it if** the two interfaces became nearly the same. Then shared components would pay off.
