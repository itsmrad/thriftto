import type { PageRead } from "@thriftto/capture";
import { pageState } from "./page-state";
import { sensitivePath } from "./paths";
import { readerFor } from "./store-parser";

type CaptureWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoSettle?: unknown;
};

const view = window as CaptureWindow;
const settle = view.__thrifttoSettle;
const wait = typeof settle === "number" && settle > 0 ? settle : 0;
const started = Date.now();

function poll() {
  if (sensitivePath(location.href)) return;
  const url = new URL(location.href);
  const read = readerFor(url);
  let report: PageRead | undefined;
  try {
    report = read?.(document, url);
  } catch {
    report = undefined;
  }
  const rows = report?.candidates ?? [];
  const page = pageState(rows.length);
  const elapsed = Date.now() - started;
  const blinkit =
    url.hostname === "blinkit.com" || url.hostname === "www.blinkit.com";
  const pending =
    page === "ok" || (blinkit && page === "location" && elapsed < 1500);
  if (!rows.length && pending && elapsed < wait) {
    setTimeout(poll, 500);
    return;
  }
  const reason = !read
    ? "hostMismatch"
    : !report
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

poll();
