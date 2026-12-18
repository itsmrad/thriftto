import type { PageRead } from "@thriftto/capture";
import { interruption, minutesListing } from "./address-search";
import { needsNowLocation, nowSearch } from "./amazon-search";
import {
  NOW_HOME,
  NOW_SEARCH,
  nowDestinations,
  searchDestinations,
} from "./bridge";
import { storeHost } from "./capture";
import { applyListing, type ListingMap, listingOnly } from "./listing";
import { minutesBanner } from "./minutes-hours";
import { pageState } from "./page-state";
import { capturePath } from "./paths";
import { observeSession } from "./session";
import { readerFor } from "./store-parser";

type CaptureWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoSettle?: unknown;
  __thrifttoQuery?: unknown;
};

const view = window as CaptureWindow;
const settle = view.__thrifttoSettle;
const wait = typeof settle === "number" && settle > 0 ? settle : 0;
const started = Date.now();
const href = location.href;
const initialDocument = document;
const nowUrls =
  typeof view.__thrifttoQuery === "string"
    ? nowDestinations(view.__thrifttoQuery)
    : [];
const nowStore = nowUrls.includes(href);
const destinations = nowStore ? nowUrls : searchDestinations(href);
const minutes =
  /^https:\/\/www\.flipkart\.com\/(?:search|hyperlocal\/pr)\/?\?/.test(href);
let submit =
  nowStore && typeof view.__thrifttoQuery === "string" && wait
    ? nowSearch(view.__thrifttoQuery)
    : undefined;

const STABLE_MS = 1_200;
let steady: { cards: string; since: number; message: string } | undefined;
let observer: MutationObserver | undefined;
let dirty = true;
let previousListing: ListingMap | undefined;

function current() {
  return destinations.includes(location.href) && document === initialDocument;
}

function post(message: string) {
  observer?.disconnect();
  view.ReactNativeWebView?.postMessage(message);
}

function hold(cards: typeof steady & object) {
  const now = Date.now();
  if (now - cards.since >= STABLE_MS || now - started >= wait)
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
  setTimeout(poll, 250);
}

function poll() {
  if (!current()) return observer?.disconnect();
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
    const elapsed = Date.now() - started;
    const gate = interruption() ?? (needsNowLocation() ? "location" : "ok");
    const results = url.searchParams.has("searchKeyword");
    if (gate !== "ok" || !submit || (!results && !steady && elapsed >= wait)) {
      post(
        JSON.stringify({
          type: "thriftto-capture",
          page: gate,
          candidates: [],
          diagnostic: {
            cards: 0,
            reason: gate === "ok" ? "searchIncomplete" : "none",
          },
        }),
      );
      return;
    }
    if (elapsed < 1000 || (!results && !submit())) {
      setTimeout(poll, 250);
      return;
    }
    if (!current() || needsNowLocation()) return;
  }
  const read = readerFor(url);
  if (!read) return;
  let report: PageRead | undefined;
  const gate = interruption();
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
  const elapsed = Date.now() - started;
  const page =
    state ??
    pageState(Math.max(rows.length, report?.cardsSeen ?? 0), elapsed >= wait);
  if (!current()) return;
  const blinkit =
    url.hostname === "blinkit.com" || url.hostname === "www.blinkit.com";
  const rendered = () =>
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered listing, not inline script payloads.
    initialDocument.body?.innerText ?? "";
  const bigbasketEmpty =
    url.hostname === "www.bigbasket.com" &&
    /(?:^|\n)0 items?(?:\n|$)/i.test(rendered());
  if (
    page === "ok" &&
    listing?.size &&
    report &&
    !report.cardsSeen &&
    !rows.length &&
    elapsed >= wait &&
    report.flags.every((flag) => flag.code === "notProduct") &&
    !/₹|no results|nothing found|out of stock/i.test(rendered())
  ) {
    report.candidates = listingOnly(listing, url);
    if (report.candidates.length) {
      report.flags = [];
      report.cardsSeen = report.candidates.length;
      applyListing(report, listing);
      rows = report.candidates;
    }
  }
  const pending =
    (page === "ok" && !bigbasketEmpty) ||
    (!gate && blinkit && page === "location" && elapsed < 1500);
  const waitingForCards =
    !rows.length ||
    (url.hostname === "www.bigbasket.com" &&
      !rows.some((row) => row.quickService === true));
  if (waitingForCards) steady = undefined;
  if (waitingForCards && pending && elapsed < wait) {
    setTimeout(poll, 500);
    return;
  }
  const reason = !report
    ? "parserError"
    : (report.flags.find((flag) => flag.code !== "needsSkuMapping")?.code ??
      "none");
  const provider = blinkit ? "blinkit" : storeHost(url.hostname);
  const message = JSON.stringify({
    type: "thriftto-capture",
    session: provider && observeSession(initialDocument, provider),
    candidates:
      page === "ok"
        ? rows.map(
            ({ provider: _, sku: __, confidence: ___, ...candidate }) =>
              candidate,
          )
        : [],
    page,
    ...(wait
      ? { diagnostic: { cards: report?.cardsSeen ?? rows.length, reason } }
      : {}),
  });
  if (!rows.length || !wait) return post(message);
  const cards = `${rows.length}/${report?.cardsSeen ?? 0}`;
  if (steady?.cards === cards) steady.message = message;
  else steady = { cards, since: Date.now(), message };
  hold(steady);
}

let enteredSearch = false;
if (submit || capturePath(href)) poll();
