import { bigbasketUntimed, type PageRead } from "@thriftto/capture";
import {
  interruption,
  markedWindow,
  minutesListing,
  signInFacts,
  signInWall,
} from "./address-search";
import { needsNowLocation, nowFacts, nowSearch } from "./amazon-search";
import {
  ELSEWHERE,
  NOW_HOME,
  NOW_SEARCH,
  nowDestinations,
  STILL_LOADING,
  searchDestinations,
  unpriced,
} from "./bridge";
import { type Provider, parseCandidate, storeHost } from "./capture";
import { bodyMarked, lookPastBody, lookTall, measurable } from "./cover";
import { deliveryTrace } from "./delivery-trace";
import { applyListing, type ListingMap, listingOnly } from "./listing";
import { closeAdvert, lookAway, SURE_MS } from "./location-inject";
import { minutesBanner } from "./minutes-hours";
import {
  addressPrompt,
  instamartWall,
  jiomartWindow,
  type Page,
  pageState,
  placeComes,
  secondList,
  setUp,
  watchLists,
} from "./page-state";
import { capturePath } from "./paths";
import { press } from "./press";
import { observeSession } from "./session";
import { stopWords } from "./stop-words";
import { readerFor } from "./store-parser";

type CaptureWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoSettle?: unknown;
  __thrifttoEnds?: unknown;
  __thrifttoQuery?: unknown;
  __thrifttoEarly?: unknown;
};

/**
 * How a store itself says that it has nothing for a search. Only these words prove "No matches":
 * a blank, broken or half loaded page has no products either. A store without a line never says it.
 */
const emptyWords: Partial<Record<Provider, RegExp>> = {
  // None for now. BigBasket's "0 Items" may be its basket's counter, so it waits for a look at the real empty page.
};
const errorWords =
  /something went wrong|service (?:is )?(?:temporarily )?unavailable/i;

const view = window as CaptureWindow;
const settle = view.__thrifttoSettle;
const full = typeof settle === "number" && settle > 0 ? settle : 0;
/**
 * Android, from the moment the page is drawn to the end of its load: this reader only looks. It says prices or nothing,
 * presses nothing and knows no limit. All else is for the usual reader, which starts anew once the page has loaded.
 */
const early = view.__thrifttoEarly === true;
const replaced = () =>
  early && !!(globalThis as { __thrifttoLoaded?: boolean }).__thrifttoLoaded;
const started = Date.now();
/** The early reader's stands still before anything runs out. */
const elapsedNow = () =>
  early ? Math.min(Date.now() - started, 7_000) : Date.now() - started;
const STABLE_MS = 1_200;
/** The early reader's cards rest longer, all that is read from them: a page may draw them in steps. */
const REST_MS = early ? 3_000 : STABLE_MS;
/** The early reader waits for a header that names a place: a default place's products may be drawn before it. */
const unplaced = () => early && !setUp.knowsHeader();
/** A window over JioMart's results that speaks of a place may go by itself: it gets this long. */
const WINDOW_MS = 5_000;
/**
 * BigBasket's first cards may say hours, or no time. Its page asks for them again by itself: the minutes came 4 to
 * 15 s after the first cards (seen 25 Dec 2026). Without that second list the first one counts after this time.
 */
const UNTIMED_MS = 25_000;
const LOOK_MS = 500;
const left =
  typeof view.__thrifttoEnds === "number"
    ? view.__thrifttoEnds - started
    : Infinity;
/** The whole wait would run past the app's limit. */
const cut = !early && full > left;
// Cards first seen later than this couldn't hold steady before the limit anyway.
const wait = full && (cut ? Math.max(1, left - STABLE_MS) : full);
const href = location.href;
const initialDocument = document;
const nowUrls =
  typeof view.__thrifttoQuery === "string"
    ? nowDestinations(view.__thrifttoQuery)
    : [];
const nowStore = nowUrls.includes(href);
const destinations = nowStore ? nowUrls : searchDestinations(href);
const blinkit = /^(?:www\.)?blinkit\.com$/.test(new URL(href).hostname);
if (blinkit) lookPastBody();
if (new URL(href).hostname === "www.bigbasket.com") watchLists();
const minutes =
  /^https:\/\/www\.flipkart\.com\/(?:search|hyperlocal\/pr)\/?\?/.test(href);
if (minutes) lookTall();
let submit =
  nowStore && typeof view.__thrifttoQuery === "string" && wait
    ? nowSearch(view.__thrifttoQuery)
    : undefined;

/** When this page first had products. */
let cardsAt: number | undefined;
let steady: { cards: string; since: number; message: string } | undefined;
let observer: MutationObserver | undefined;
let dirty = true;
let wasAway = false;
/** The header has shown another place: the store's own answer may be from there, and it isn't drawn anew. */
let everAway = false;
let previousListing: ListingMap | undefined;
/** What became of JioMart's advert over the products, for the development log. */
let advert: string | undefined;
/** JioMart's window: when it was first seen, and what it was. */
let over: { since: number; what: ReturnType<typeof jiomartWindow> } | undefined;
/** Whether the page draws at all while nobody sees it. */
let drawn = false;
if ((blinkit || nowStore) && typeof requestAnimationFrame === "function")
  requestAnimationFrame(() => {
    drawn = true;
  });
/** ms from the start of the load to this script, which runs at the document's end. */
const ready =
  typeof performance === "object" ? Math.round(performance.now()) : 0;
/** The app knows that nothing came so far. It decides how long this page stays open. */
let told = false;
/** Cards that never hold steady are sent then. */
let until = early ? Infinity : started + (left > 0 ? wait : full);

function current() {
  return (
    destinations.includes(location.href) &&
    document === initialDocument &&
    !replaced()
  );
}

/** Development only: ms from this script's start to BigBasket's first cards, and whether its cards were looked at. */
let firstCards: number | undefined;
let traced = false;

/**
 * Development only. The answer waits for two more looks at BigBasket's cards: 1.5 s later, as a time may come after
 * its card, and once more after scrolling down. What was read before that stays the answer.
 */
function trace(message: string) {
  traced = true;
  const lines: string[] = [];
  const look = (name: string) => {
    lines.push(`${name}: ${deliveryTrace(document)}`);
    return JSON.stringify({
      ...report,
      diagnostic: { ...report.diagnostic, delivery: lines.join(" ") },
    });
  };
  const then = (ms: number, next: () => void) =>
    setTimeout(() => {
      try {
        next();
      } catch {
        post(message);
      }
    }, ms);
  const report = JSON.parse(message);
  lines.push(`read-${Date.now() - started}`);
  if (firstCards !== undefined) lines.push(`first-${firstCards}`);
  const first = look("now");
  // Near the app's limit the page asks for more time; without any, this first look is the answer.
  if (Date.now() + 8_000 > started + left) tell(first);
  then(1_500, () => {
    look("waited");
    if (typeof scrollTo === "function")
      scrollTo(0, document.documentElement.scrollHeight);
    else lines.push("scrolled-off");
    then(2_500, () => post(look("scrolled")));
  });
}

function post(message: string) {
  if (early) {
    if (!current()) return observer?.disconnect();
    const provider = blinkit ? "blinkit" : storeHost(new URL(href).hostname);
    const { candidates = [] } = JSON.parse(message);
    // The app's own rule for a price that it shows.
    const prices = candidates.some((row: unknown) => {
      const parsed = provider && parseCandidate(row, provider);
      return parsed && "item" in parsed && parsed.item.available;
    });
    if (lookAway() !== undefined || unplaced() || !prices) return later(500);
  }
  if (
    __DEV__ &&
    !early &&
    !traced &&
    wait &&
    location.hostname === "www.bigbasket.com"
  )
    try {
      return trace(message);
    } catch {
      // The answer goes out without its line.
    }
  observer?.disconnect();
  const away = lookAway();
  // Without a price, and marked only if the same other place has stood there long enough to be sure.
  view.ReactNativeWebView?.postMessage(
    away === undefined
      ? message
      : (away >= SURE_MS ? ELSEWHERE : "") + unpriced(message),
  );
}

/** Amazon Now has a public listing to go to instead of a sign-in sheet. A password or
 * code page, a check and a refusal get no such second page, nor does that listing itself. */
function sheet(page: string) {
  return nowStore &&
    page === "login" &&
    !new URL(location.href).searchParams.has("searchKeyword") &&
    !signInFacts().secret &&
    !stopWords()
    ? { sheet: true }
    : undefined;
}

function tell(message: string) {
  if (told || early) return;
  told = true;
  view.ReactNativeWebView?.postMessage(STILL_LOADING + message);
}

function later(ms: number) {
  const rest = until - Date.now();
  setTimeout(run, cut && !told ? Math.max(1, Math.min(ms, rest)) : ms);
}

function hold(cards: typeof steady & object) {
  const now = Date.now();
  if (
    now >= until ||
    (now - cards.since >= REST_MS && (lookAway() ?? SURE_MS) >= SURE_MS)
  )
    return post(cards.message);
  if (!observer && typeof MutationObserver === "function") {
    observer = new MutationObserver(() => {
      dirty = true;
    });
    observer.observe(initialDocument.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }
  later(250);
}

/** Whether the page has ended, is seen, draws and has a size. */
const pageFacts = () =>
  [
    `ready-${ready}`,
    document.readyState === "complete" ? "complete" : "loading",
    document.visibilityState === "visible" ? "visible" : "hidden",
    drawn ? "drawn" : "undrawn",
    measurable()
      ? `${Math.round(innerWidth)}x${Math.round(innerHeight)}`
      : "0x0",
  ].join(" ");

/** Why Blinkit's page may show no cards: numbers and fixed words only, nothing that stands on it. */
function blinkitFacts() {
  const cards = [
    ...document.querySelectorAll('[role="button"][data-pf][id]'),
  ].filter((el) => /^\d+$/.test(el.id));
  const { __thrifttoCalls: calls, __thrifttoListing: rows } = globalThis as {
    __thrifttoCalls?: { asked: number; came: number };
    __thrifttoListing?: ListingMap;
  };
  const rupees = [...document.querySelectorAll("body *")].filter(
    (el) =>
      !el.matches("script,style") &&
      [...el.childNodes].some(
        (node) => node.nodeType === 3 && node.textContent?.includes("₹"),
      ),
  );
  const basket = rupees.filter((el) =>
    el.closest('[class*="cart" i],[id*="cart" i],a[href*="cart"]'),
  );
  return [
    `cards-${cards.length}`,
    `skipped-${cards.filter((el) => el.closest('[hidden],[aria-hidden="true"]')).length}`,
    `asked-${calls?.asked ?? "none"}`,
    `came-${calls?.came ?? "none"}`,
    `rows-${rows?.size ?? "none"}`,
    `basket-${basket.length}`,
    `other-${rupees.length - basket.length}`,
  ].join(" ");
}

/** Development only, numbers alone: why Minutes gives few prices. */
const minutesFacts = () => {
  const ads = [...document.querySelectorAll("div,span")].filter(
    (el) => !el.childElementCount && el.textContent?.trim() === "AD",
  );
  return `links-${document.querySelectorAll('a[href*="/p/itm"]').length} ads-${ads.length} high-${Math.round(innerHeight)}`;
};

/** Which sign-in rule spoke, and what stood on the page. The app writes it to the development log only. */
function facts(rule: string, gate: Page | undefined, more: string[]) {
  const { secret, sheet, field } = signInFacts();
  if (gate === "login") rule = secret ? "field" : "sheet";
  if (gate === "covered" && rule === "none") rule = gate;
  return [
    rule,
    sheet && "sheet",
    field && "field",
    bodyMarked() && "marked",
    // Behind a sheet or field the page's own text stays unread.
    gate && "unread",
    ...more,
    gate === "location" && "address",
    over && `window-${over.what}`,
    advert,
    // One that leads off the search ends it as "navigation".
    advert?.startsWith("advert-closed") &&
      `page-${location.href === href ? "same" : "changed"}`,
    __DEV__ && minutes && minutesFacts(),
    blinkit && `${pageFacts()} ${blinkitFacts()}`,
    nowStore &&
      !new URL(location.href).searchParams.has("searchKeyword") &&
      `${pageFacts()} ${nowFacts()}`,
  ]
    .filter(Boolean)
    .join(" ");
}

function poll() {
  if (!current()) return observer?.disconnect();
  // What was read under another place is read again.
  const away = lookAway() !== undefined || unplaced();
  everAway ||= away;
  if (away !== wasAway) {
    wasAway = away;
    steady = undefined;
  }
  const url = new URL(location.href);
  if (nowStore) {
    if (
      href === NOW_HOME &&
      location.href === NOW_SEARCH &&
      typeof view.__thrifttoQuery === "string" &&
      !enteredSearch
    ) {
      enteredSearch = true;
      submit = nowSearch(view.__thrifttoQuery);
    }
    const elapsed = elapsedNow();
    const results = url.searchParams.has("searchKeyword");
    // A check is read before anything is typed or pressed, on or beside a sheet, too.
    const gate =
      interruption(elapsed >= full) ??
      (results ? undefined : stopWords(true)) ??
      (needsNowLocation() ? "location" : "ok");
    const covered = gate === "covered";
    if (covered && elapsed < wait) {
      steady = undefined;
      later(250);
      return;
    }
    if (gate !== "ok" || !submit || (!results && !steady && elapsed >= wait)) {
      // A check page has no search to type into: say that, not "didn't load".
      const page = covered
        ? "ok"
        : gate === "ok"
          ? (stopWords() ?? gate)
          : gate;
      const message = JSON.stringify({
        type: "thriftto-capture",
        page,
        ...sheet(gate),
        candidates: [],
        diagnostic: {
          cards: 0,
          reason: covered || gate === "ok" ? "searchIncomplete" : "none",
          facts: facts("none", gate === "ok" ? undefined : gate, []),
        },
      });
      // Behind a sheet nothing is typed or pressed, so waiting on brings nothing.
      if (covered || page !== "ok" || !submit || elapsed >= full)
        return post(message);
      tell(message);
    }
    if (elapsed < Math.min(1000, wait) || (!results && !submit())) {
      later(250);
      return;
    }
    if (!current() || needsNowLocation()) return;
  }
  const read = readerFor(url);
  if (!read) return;
  let report: PageRead | undefined;
  const elapsed = elapsedNow();
  const gate =
    interruption(elapsed >= full) ?? (blinkit ? markedWindow() : undefined);
  // An advert that hides nothing stays, and a check is read before anything is pressed.
  if (!early && gate && gate !== "captcha" && gate !== "blocked") {
    const { became, again } = closeAdvert(press);
    advert = became ?? advert;
    if (again) {
      steady = undefined;
      return later(250);
    }
  }
  if (minutes && (!gate || gate === "location")) {
    const hours = minutesBanner();
    if (hours) return post(hours);
  }
  const listing = (globalThis as { __thrifttoListing?: ListingMap })
    .__thrifttoListing;
  if (steady && !dirty && !gate && previousListing === listing)
    return hold(steady);
  previousListing = listing;
  dirty = !observer;
  const state =
    gate ??
    (minutes || nowStore || url.pathname === "/tez/browse" ? "ok" : undefined);
  try {
    if (!state || state === "ok")
      report = minutes
        ? minutesListing(initialDocument.body, url)
        : read(initialDocument, url);
    if (report && listing?.size) applyListing(report, listing);
  } catch {
    report = undefined;
  }
  if (!current()) return;
  let rows = report?.candidates ?? [];
  const found = Math.max(rows.length, report?.cardsSeen ?? 0);
  if (__DEV__ && found) firstCards ??= elapsed;
  const rendered = () =>
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered page, not inline script payloads.
    initialDocument.body?.innerText ?? "";
  let page =
    // These stores' pages skip the reading below, so their check pages are read here.
    (!gate && state ? stopWords(found > 0) : undefined) ??
    state ??
    pageState(found, elapsed >= wait);
  if (!current()) return;
  let rule = page === "login" ? "path" : "none";
  // An address prompt beside it changes nothing: without the sign-in there are no prices.
  // Amazon Now has such words above its products, too, so there they prove nothing.
  if (
    gate
      ? // Instamart's wall can stand in a box of its own, over other words.
        gate === "covered" && elapsed >= full && instamartWall()
      : !nowStore &&
        !found &&
        (page === "ok" || page === "location") &&
        ((elapsed >= full && signInWall.test(rendered())) ||
          (elapsed >= wait && instamartWall()))
  ) {
    page = "login";
    rule = "words";
  }
  const provider = blinkit ? "blinkit" : storeHost(url.hostname);
  const empty = !!provider && !!emptyWords[provider]?.test(rendered());
  if (
    page === "ok" &&
    !everAway &&
    listing?.size &&
    report &&
    !report.cardsSeen &&
    !rows.length &&
    elapsed >= full &&
    report.flags.every((flag) => flag.code === "notProduct") &&
    !/no results|nothing found|out of stock/i.test(rendered()) &&
    // A ₹ may be a price that we failed to read, and that differs. Blinkit's basket and offers have one too: there it's
    // enough that the page shows none of the products.
    (blinkit
      ? ![...listing.values()].some(({ label }) => rendered().includes(label))
      : !rendered().includes("₹"))
  ) {
    report.candidates = listingOnly(listing, url);
    if (report.candidates.length) {
      report.flags = [];
      report.cardsSeen = report.candidates.length;
      applyListing(report, listing);
      rows = report.candidates;
    }
  }
  if (found) cardsAt ??= Date.now();
  const covered = page === "covered";
  if (provider === "jiomart" && gate === "location")
    over = { since: over?.since ?? Date.now(), what: jiomartWindow() };
  const placeless = !gate && placeComes(page);
  // The store's words don't end the wait: "0 Items" may be the basket's counter.
  const pending =
    covered ||
    page === "ok" ||
    placeless ||
    (!gate && blinkit && page === "location" && elapsed < 1500) ||
    (!!over &&
      gate === "location" &&
      over.what !== "question" &&
      Date.now() - over.since < WINDOW_MS);
  const shownFor = cardsAt === undefined ? Infinity : Date.now() - cardsAt;
  // BigBasket's second list may still come. Minutes end this at once.
  const refreshes =
    !!wait &&
    provider === "bigbasket" &&
    found > 0 &&
    (page === "ok" || covered) &&
    !rows.some((row) => row.quickService === true) &&
    (early ||
      (shownFor < UNTIMED_MS &&
        (!secondList(LOOK_MS) || bigbasketUntimed(initialDocument))));
  const waitingForCards = !rows.length || placeless || refreshes;
  if (waitingForCards) steady = undefined;
  // This wait has its own end. Only the app's limit cuts it short: just before that the app is told, below.
  const last = started + left - STABLE_MS;
  if (refreshes && (told || early || Date.now() < last)) {
    // Cards that come after the usual wait must hold still, too.
    until = Math.max(until, Math.min(Date.now() + full, last));
    return later(LOOK_MS);
  }
  // Cut short by the limit: neither "no matches" nor a prompt that may pass is proven.
  // Instamart shows placeholders for a minute and more, Minutes for longer than its wait.
  const slow = minutes || url.pathname === "/instamart/search";
  const open = elapsed < full || (!!wait && !rows.length && !empty && slow);
  if (
    !refreshes &&
    waitingForCards &&
    pending &&
    (elapsed < wait || (told && open))
  ) {
    // Reading a big page costs the phone time, so a late page is read less often.
    later(elapsed < full ? 500 : 3_000);
    return;
  }
  const seen = report?.cardsSeen ?? rows.length;
  // What lies over a slow page may be its own loading screen.
  const unfinished =
    (!!report || (covered && (slow || blinkit))) && !seen && pending && open;
  // No products beside two offers to sign in can be a wall in words we don't know.
  const unproven =
    page === "ok" &&
    !seen &&
    (signInWall.test(rendered()) ||
      /\b(?:log|sign)[- ]?in\b[\s\S]*\b(?:log|sign)[- ]?in\b/i.test(
        rendered(),
      ));
  if (unproven) rule = "offers";
  const flagged =
    report?.flags.find((flag) => flag.code !== "needsSkuMapping")?.code ??
    "none";
  // Hours on every card are an answer. Anything else says nothing about quick delivery yet.
  const undecided = refreshes && !flagged.startsWith("hoursOnly");
  const reason = covered
    ? "searchIncomplete"
    : !report
      ? "parserError"
      : unfinished || unproven
        ? "searchIncomplete"
        : undecided
          ? "quickServiceUnknown"
          : flagged;
  // They count after the whole wait, with nothing on the page against them.
  const saysNone =
    empty &&
    !!report &&
    !unfinished &&
    !unproven &&
    !rendered().includes("₹") &&
    !errorWords.test(rendered());
  const message = JSON.stringify({
    type: "thriftto-capture",
    session: provider && observeSession(initialDocument, provider),
    candidates:
      page === "ok" && !undecided
        ? rows.map(
            ({ provider: _, sku: __, confidence: ___, ...candidate }) =>
              candidate,
          )
        : [],
    page: unfinished || covered ? "ok" : page,
    ...(wait
      ? {
          diagnostic: {
            cards: seen,
            reason,
            ...(page === "ok" &&
              !seen &&
              rendered().includes("₹") && { unread: true }),
            ...(page === "ok" && !seen && saysNone && { empty: true }),
            ...((page !== "ok" ||
              !seen ||
              over ||
              advert ||
              (__DEV__ && minutes) ||
              (blinkit && bodyMarked())) && {
              facts: facts(
                rule,
                gate,
                gate
                  ? []
                  : [
                      rendered().includes("₹") ? "rupee" : "",
                      page === "location" || addressPrompt.test(rendered())
                        ? "address"
                        : "",
                      rendered().trim() ? "" : "blank",
                      errorWords.test(rendered()) ? "broken" : "",
                    ],
              ),
            }),
          },
        }
      : {}),
  });
  // The app's limit comes before the page's second list: the app is told that this is all so far, as of a page that
  // still loads. Without a place for it to stay open, this is the answer.
  if ((unfinished || refreshes) && wait) {
    tell(message);
    return later(500);
  }
  // A check seen once is the answer: cards read after it don't take it back.
  if (page === "captcha" || !rows.length || !wait) return post(message);
  // What stood there without a place must hold still again under one.
  // BigBasket's page changes its cards in place: as many cards may still be old and new ones. Its photos, the number of
  // minutes and what stands in the header may change on: they make no other hit.
  const cards = early
    ? message
    : `${page} ${rows.length}/${report?.cardsSeen ?? 0}${
        provider === "bigbasket"
          ? JSON.stringify(
              rows.map(({ imageUrl: _, etaMinutes: __, ...row }) => row),
            )
          : ""
      }`;
  if (steady?.cards === cards) steady.message = message;
  else {
    if (told && !steady) until = Date.now() + full;
    steady = { cards, since: Date.now(), message };
  }
  hold(steady);
}

function run() {
  try {
    poll();
  } catch {
    post(
      JSON.stringify({
        type: "thriftto-capture",
        page: "ok",
        candidates: [],
        diagnostic: { cards: 0, reason: "parserError" },
      }),
    );
  }
}

let enteredSearch = false;
if (submit || capturePath(href)) run();
