import {
  parseAmazonNow,
  parseBigbasket,
  parseBlinkit,
  parseFlipkartMinutes,
  parseInstamart,
  parseJiomart,
  parseZepto,
} from "@thriftto/capture";

export function parserFor(url: URL) {
  const host = url.hostname;
  const path = url.pathname;
  return host === "blinkit.com"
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
}
