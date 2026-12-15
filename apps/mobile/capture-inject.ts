import { pageState } from "./page-state";
import { sensitivePath } from "./paths";
import { parserFor } from "./store-parser";

type CaptureWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoSettle?: unknown;
};

const view = window as CaptureWindow;
const url = new URL(location.href);
const parse = parserFor(url);

function read() {
  try {
    return parse
      ? parse(document, url).map(
          ({ provider: _, sku: __, confidence: ___, ...candidate }) =>
            candidate,
        )
      : [];
  } catch {
    return [];
  }
}

function post(candidates: unknown[]) {
  view.ReactNativeWebView?.postMessage(
    JSON.stringify({
      type: "thriftto-capture",
      candidates,
      page: pageState(candidates.length),
    }),
  );
}

const settle = view.__thrifttoSettle;
if (sensitivePath(location.href)) {
  // Capture stays off on cart, checkout, payment and address pages.
} else if (typeof settle === "number" && settle > 0) {
  const started = Date.now();
  const poll = () => {
    const candidates = read();
    if (
      candidates.length ||
      pageState(0) !== "ok" ||
      Date.now() - started >= settle
    )
      post(candidates);
    else setTimeout(poll, 500);
  };
  if (document.readyState === "complete") poll();
  else addEventListener("load", poll, { once: true });
} else {
  post(read());
}
