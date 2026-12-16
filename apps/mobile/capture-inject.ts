import type { PageRead } from "@thriftto/capture";
import { interruption, minutesListing } from "./address-search";
import { needsNowLocation, nowSearch } from "./amazon-search";
import { NOW_HOME, searchDestinations } from "./bridge";
import { applyListing, type ListingMap, listingOnly } from "./listing";
import { pageState } from "./page-state";
import { capturePath } from "./paths";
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
const destinations = searchDestinations(href);
const nowStore = href === NOW_HOME;
const minutes =
  /^https:\/\/www\.flipkart\.com\/(?:search|hyperlocal\/pr)\/?\?/.test(href);
const submit =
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
  const url = new URL(href);
  if (nowStore) {
    const elapsed = Date.now() - started;
    const gate = interruption() ?? (needsNowLocation() ? "location" : "ok");
    if (gate !== "ok" || !submit || (!steady && elapsed >= wait)) {
      post(
        JSON.stringify({
          type: "thriftto-capture",
          page: gate,
          candidates: [],
          diagnostic: {
            cards: 0,
            reason: gate === "ok" ? "notProduct" : "none",
          },
        }),
      );
      return;
    }
    if (elapsed < 1000 || !submit()) {
      setTimeout(poll, 250);
      return;
    }
    if (!current() || needsNowLocation()) return;
  }
  const read = readerFor(url);
  if (!read) return;
  let report: PageRead | undefined;
  const gate = interruption();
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
  if (!rows.length) steady = undefined;
  if (!rows.length && pending && elapsed < wait) {
    setTimeout(poll, 500);
    return;
  }
  const reason = !report
    ? "parserError"
    : (report.flags.find((flag) => flag.code !== "needsSkuMapping")?.code ??
      "none");
  const message = JSON.stringify({
    type: "thriftto-capture",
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

if (submit || capturePath(href)) poll();
