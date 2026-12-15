import {
  parseAmazonNow,
  parseBigbasket,
  parseBlinkit,
  parseFlipkartMinutes,
  parseInstamart,
  parseJiomart,
  parseZepto,
} from "@thriftto/capture";
import { instamartPage } from "./capture.ts";

export function parserFor(url: URL) {
  const host = url.hostname;
  return host === "blinkit.com"
    ? parseBlinkit
    : host === "www.zepto.com"
      ? parseZepto
      : instamartPage(url)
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
