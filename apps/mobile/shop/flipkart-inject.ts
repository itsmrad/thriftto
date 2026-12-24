/** Set by the app just before this script: the one-time code and the kind of page it asked for. */
declare const thriftto: { id: string; page: "search" | "product" };

// Look kit only. It reads nothing: it waits until the page has drawn itself, so that the record holds the goods.
const TICK_MS = 500;
let ticks = 15_000 / TICK_MS;
let last = "";

function look() {
  const now = `${document.querySelectorAll('a[href*="/p/itm"]').length} ${document.querySelectorAll("*").length}`;
  const drawn = now === last && document.querySelectorAll("img").length > 3;
  last = now;
  if (!drawn && ticks-- > 0) {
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
      answer: { state: "changed", code: "lookOnly" },
    }),
  );
}

look();
