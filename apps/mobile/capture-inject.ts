import type { PageRead } from "@thriftto/capture";
import { searchDestinations } from "./bridge";
import { pageState } from "./page-state";
import { capturePath } from "./paths";
import { readerFor } from "./store-parser";

type CaptureWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoSettle?: unknown;
};

const view = window as CaptureWindow;
const settle = view.__thrifttoSettle;
const wait = typeof settle === "number" && settle > 0 ? settle : 0;
const started = Date.now();
const href = location.href;
const initialDocument = document;
const destinations = searchDestinations(href);

function current() {
  return destinations.includes(location.href) && document === initialDocument;
}

function poll() {
  if (!current()) return;
  const url = new URL(href);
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
