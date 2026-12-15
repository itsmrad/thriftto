import {
  readAmazonNow,
  readBigbasket,
  readBlinkit,
  readFlipkartMinutes,
  readInstamart,
  readJiomart,
  readZepto,
} from "@thriftto/capture";
import { instamartPage } from "./capture.ts";

export function readerFor(url: URL) {
  const host = url.hostname;
  return host === "blinkit.com" || host === "www.blinkit.com"
    ? readBlinkit
    : host === "www.zepto.com"
      ? readZepto
      : instamartPage(url)
        ? readInstamart
        : host === "www.bigbasket.com"
          ? readBigbasket
          : host === "www.amazon.in"
            ? readAmazonNow
            : host === "www.flipkart.com"
              ? readFlipkartMinutes
              : host === "www.jiomart.com"
                ? readJiomart
                : undefined;
}

export function parserFor(url: URL) {
  const read = readerFor(url);
  return read && ((doc: Document, page: URL) => read(doc, page).candidates);
}
