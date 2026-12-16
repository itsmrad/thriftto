import type { PageRead } from "@thriftto/capture";
import { needsNowLocation, nowSearch } from "./amazon-search";
import { searchDestinations } from "./bridge";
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
const nowStore = new URL(href).pathname === "/tez/browse";
const submit =
  nowStore && typeof view.__thrifttoQuery === "string" && wait
    ? nowSearch(view.__thrifttoQuery)
    : undefined;

function current() {
  return destinations.includes(location.href) && document === initialDocument;
}

function poll() {
  if (!current()) return;
  const url = new URL(href);
  if (nowStore) {
    const elapsed = Date.now() - started;
    const gate = needsNowLocation() ? "location" : pageState(0);
    if (gate !== "ok" || !submit || elapsed >= wait) {
      view.ReactNativeWebView?.postMessage(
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
  try {
    report = read(initialDocument, url);
  } catch {
    report = undefined;
  }
  if (!current()) return;
  const rows = report?.candidates ?? [];
  const page = pageState(rows.length);
  if (!current()) return;
  const elapsed = Date.now() - started;
  const blinkit =
    url.hostname === "blinkit.com" || url.hostname === "www.blinkit.com";
  const pending =
    page === "ok" || (blinkit && page === "location" && elapsed < 1500);
  if (!rows.length && pending && elapsed < wait) {
    setTimeout(poll, 500);
    return;
  }
  const reason = !report
    ? "parserError"
    : (report.flags.find((flag) => flag.code !== "needsSkuMapping")?.code ??
      "none");
  view.ReactNativeWebView?.postMessage(
    JSON.stringify({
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
    }),
  );
}

if (capturePath(href)) poll();
