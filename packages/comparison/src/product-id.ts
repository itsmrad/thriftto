import type { Provider } from "./types.js";

export function parseUrl(raw: string | URL, base?: URL | string) {
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
}

export function isProductId(provider: Provider, id: string): boolean {
  if (typeof id !== "string") return false;
  switch (provider) {
    case "blinkit":
      return /^(?:0|[1-9]\d{0,11})$/.test(id);
    case "bigbasket":
    case "jiomart":
      return /^[1-9]\d{0,11}$/.test(id);
    case "zepto":
      return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id);
    case "instamart":
    case "amazon-now":
      return /^[A-Z0-9]{10}$/.test(id);
    case "flipkart-minutes":
      return /^[A-Z0-9]{8,32}$/.test(id);
    default:
      return false;
  }
}

export function productId(provider: Provider, productUrl: string): string {
  const invalid = "Invalid product URL";
  if (
    typeof productUrl !== "string" ||
    /[\s\\]|\p{Cc}|%(?![\da-fA-F]{2})/u.test(productUrl)
  ) {
    throw new Error(invalid);
  }
  const rawPath = /^https:\/\/[a-z0-9.]+(\/[^?#]*)/i.exec(productUrl)?.[1];
  const url = parseUrl(productUrl);
  if (!url || url.pathname !== rawPath) {
    throw new Error(invalid);
  }
  const { hostname, pathname, searchParams } = url;
  let id: string | undefined;
  switch (provider) {
    case "blinkit":
      if (hostname === "blinkit.com" || hostname === "www.blinkit.com") {
        id = /^\/prn\/[\w-]*\/prid\/(\d{1,12})\/?$/.exec(pathname)?.[1];
        if (id) id = String(Number(id));
      }
      break;
    case "zepto":
      if (hostname === "zepto.com" || hostname === "www.zepto.com") {
        id = /^\/pn\/[\w-]+\/pvid\/([\w-]+)\/?$/
          .exec(pathname)?.[1]
          ?.toLowerCase();
      }
      break;
    case "instamart":
      if (hostname === "instamart.in") {
        id = /^\/(?:item\/|p\/[\w-]+-)(\w+)\/?$/.exec(pathname)?.[1];
      } else if (hostname === "swiggy.com" || hostname === "www.swiggy.com") {
        id = /^\/instamart\/item\/(\w+)\/?$/.exec(pathname)?.[1];
      }
      break;
    case "bigbasket":
      if (hostname === "www.bigbasket.com") {
        id = /^\/pd\/(\d+)\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.exec(pathname)?.[1];
      }
      break;
    case "jiomart":
      if (hostname === "www.jiomart.com") {
        id = /^\/product\/[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6}-(\d+)\/?$/.exec(
          pathname,
        )?.[1];
      }
      break;
    case "amazon-now":
      if (
        (hostname === "amazon.in" || hostname === "www.amazon.in") &&
        !/^\/(?:fresh|amazon-fresh|prime-now|whole-foods)\//i.test(pathname)
      ) {
        id = /^\/(?:(?:[\w-]+\/)?dp|gp\/product)\/(\w+)\/?$/.exec(
          pathname,
        )?.[1];
      }
      break;
    case "flipkart-minutes":
      if (
        hostname === "www.flipkart.com" &&
        /^\/[\w-]+\/p\/itm[0-9a-f]{13}$/.test(pathname) &&
        searchParams.getAll("marketplace").length === 1 &&
        searchParams.get("marketplace") === "HYPERLOCAL"
      ) {
        const pids = searchParams.getAll("pid");
        if (pids.length === 1) id = pids[0];
      }
      break;
  }
  if (!id || !isProductId(provider, id)) throw new Error(invalid);
  return id;
}
