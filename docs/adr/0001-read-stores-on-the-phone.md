# 0001 Read stores on the user's phone

**State:** in use.

**Problem.** Grocery prices depend on the exact delivery area, and some stores show them only after the area is set or the user has signed in. We need those prices without becoming a middleman for other people's accounts.

**Choice.** The app opens each store's own web page in a web view on the phone and reads the text on it, and at four stores (Blinkit, Zepto, BigBasket, JioMart) also the page's own search data. The user signs in on the store's page. A page reader gets a page and returns offers, or a reason why it can't. Page scripts that use cookies or page storage, or call a server themselves, fail the build ([`page-scripts.mjs`](../../apps/mobile/scripts/page-scripts.mjs)), and the app takes only one reply per page, from the address it opened ([`bridge.ts`](../../apps/mobile/bridge.ts)).

**Turned down**

- _Reading stores from our server._ It would have to hold users' store sessions and send everyone's searches from one place. One block would stop every user, and an address would pass through us on every search.
- _Waiting for official price feeds._ The [catalog importer](../catalog.md) can take a feed a store has allowed, but the app can't depend on one.

**Cost.** A phone loads whole pages, so a search takes seconds. Every store layout change can break a reader. A store can refuse a page or ask for a sign-in or a captcha; we show that state and don't work around it. Instamart refuses the app's page (403), so it only opens outside thriftto and is not loaded, counted or compared (`OUTSIDE` in [`capture.ts`](../../apps/mobile/capture.ts)). The other six stores receive the area and PIN when it is set, also those the user never connected, so this isn't "nothing leaves the phone" (see [Privacy](../../README.md#privacy-and-security)).

**We would change it if** a store offered a price feed with permission to use it. That store would move to the feed.
