import {
  parseAmazonNow,
  parseBigbasket,
  parseBlinkit,
  parseFlipkartMinutes,
  parseInstamart,
  parseJiomart,
  parseZepto,
} from "@thriftto/capture";

const url = new URL(location.href);
const host = url.hostname;
const path = url.pathname;
const parse =
  host === "blinkit.com"
    ? parseBlinkit
    : host === "www.zepto.com"
      ? parseZepto
      : host === "www.swiggy.com" &&
          (path === "/instamart" || path.startsWith("/instamart/"))
        ? parseInstamart
        : host === "www.bigbasket.com"
          ? parseBigbasket
          : host === "www.amazon.in"
            ? parseAmazonNow
            : host === "www.flipkart.com"
              ? parseFlipkartMinutes
              : host === "www.jiomart.com"
                ? parseJiomart
                : undefined;

let candidates: unknown[] = [];
try {
  if (parse) {
    candidates = parse(document, url).map(
      ({ provider: _, sku: __, confidence: ___, ...candidate }) => candidate,
    );
  }
} catch {
  candidates = [];
}

(
  window as Window & {
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
).ReactNativeWebView?.postMessage(
  JSON.stringify({ type: "thriftto-capture", candidates }),
);
