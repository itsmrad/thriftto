import { readFlipkartProduct, readFlipkartSearch } from "@thriftto/capture";

/** Set by the app just before this script: the one-time code and the kind of page it asked for. */
declare const thriftto: { id: string; page: "search" | "product" };

// The page draws itself after it loads. The app's own limit is 30 s.
const TICK_MS = 500;
let ticks = 15_000 / TICK_MS;
const at = new Date().toISOString();
let last = "";

function read() {
  try {
    const url = new URL(location.href);
    if (thriftto.page === "product")
      return readFlipkartProduct(document, url, at);
    // The page's own data, taken as a value: a getter is not run.
    const state = Object.getOwnPropertyDescriptor(window, "__INITIAL_STATE__");
    return readFlipkartSearch(document, url, at, state?.value);
  } catch {
    return { state: "changed" as const, code: "readerFailed" };
  }
}

/** Waits for a result that stands still, then answers once. It never scrolls. */
function look() {
  // The app adds the time itself.
  const answer = { ...read(), at: undefined };
  const now = JSON.stringify(answer);
  const done =
    answer.state === "ok"
      ? now === last
      : answer.state === "needs-user" || answer.state === "blocked";
  if (!done && ticks-- > 0) {
    last = now;
    setTimeout(look, TICK_MS);
    return;
  }
  (
    window as unknown as {
      ReactNativeWebView: { postMessage: (message: string) => void };
    }
  ).ReactNativeWebView.postMessage(
    JSON.stringify({
      type: "thriftto-page",
      id: thriftto.id,
      href: location.href,
      answer,
    }),
  );
}

look();
