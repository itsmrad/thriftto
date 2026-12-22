import type { ShopStore } from "./shop.js";

/** Pasted or shared text longer than this is refused without scanning. */
export const SHOP_LINK_TEXT_MAX = 4096;
const URL_MAX = 2048;

const PRODUCT_HOSTS: Record<string, ShopStore> = {
  "amazon.in": "amazon",
  "www.amazon.in": "amazon",
  "m.amazon.in": "amazon",
  "flipkart.com": "flipkart",
  "www.flipkart.com": "flipkart",
  "m.flipkart.com": "flipkart",
  "dl.flipkart.com": "flipkart",
  "meesho.com": "meesho",
  "www.meesho.com": "meesho",
  "myntra.com": "myntra",
  "www.myntra.com": "myntra",
};

const SHORT_HOSTS: Record<string, ShopStore> = {
  "amzn.in": "amazon",
  "amzn.to": "amazon",
  "fkrt.it": "flipkart",
  "dl.flipkart.com": "flipkart",
};

const UNSUPPORTED = { status: "unsupported" } as const;
const MULTIPLE = { status: "multiple" } as const;

export type ShopLinkRead =
  | {
      status: "product";
      store: ShopStore;
      productId: string;
      url: string;
      size: string | null;
      colour: string | null;
    }
  | { status: "needs-opening"; store: ShopStore; url: string }
  | { status: "multiple" }
  | { status: "unsupported" };

type Hit =
  | {
      kind: "product";
      store: ShopStore;
      productId: string;
      url: string;
    }
  | { kind: "short"; store: ShopStore; url: string };

const MARKS = /[\p{Cc}\p{Bidi_Control}]/u;
const HOST_OK = /^[a-z0-9.-]+$/;
const ASIN = /^[A-Z0-9]{10}$/;
const PID = /^[A-Z0-9]{16}$/;
const ITM = /^itm[0-9a-f]{13}$/;
const MEESHO_ID = /^[a-z0-9]{4,20}$/;
const MYNTRA_ID = /^[1-9][0-9]{4,9}$/;
const SHORT_TOKEN = /^[A-Za-z0-9_-]{2,64}$/;

function productUrl(store: ShopStore, productId: string): string {
  if (store === "amazon") return `https://www.amazon.in/dp/${productId}`;
  if (store === "flipkart") {
    return `https://www.flipkart.com/product/p/itm?pid=${productId}`;
  }
  if (store === "meesho") return `https://www.meesho.com/s/p/${productId}`;
  return `https://www.myntra.com/${productId}`;
}

function segments(pathname: string): string[] | undefined {
  if (!pathname.startsWith("/") || pathname.includes("//")) return;
  const raw = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (raw === "") return [];
  const parts = raw.slice(1).split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return;
  }
  return parts;
}

function oneParam(url: URL, name: string): string | undefined {
  const values = url.searchParams.getAll(name);
  return values.length === 1 ? values[0] : undefined;
}

function amazonId(parts: string[]): string | undefined {
  for (let i = 0; i < parts.length; i++) {
    const here = parts[i]?.toLowerCase();
    const next = parts[i + 1];
    const after = parts[i + 2]?.toLowerCase();
    let raw: string | undefined;
    if (here === "dp") raw = next;
    else if (here === "gp" && next?.toLowerCase() === "product") raw = after;
    else if (here === "gp" && next?.toLowerCase() === "aw" && after === "d") {
      raw = parts[i + 3];
    }
    if (!raw) continue;
    const id = raw.toUpperCase();
    if (ASIN.test(id)) return id;
  }
}

function flipkartId(url: URL, parts: string[]): string | undefined {
  if (parts.length < 3) return;
  const itm = parts[parts.length - 1]?.toLowerCase();
  const marker = parts[parts.length - 2]?.toLowerCase();
  if (marker !== "p" || !itm || !ITM.test(itm)) return;
  const pid = oneParam(url, "pid")?.toUpperCase();
  if (!pid || !PID.test(pid)) return;
  return pid;
}

function meeshoId(parts: string[]): string | undefined {
  if (parts.length === 3 && parts[1] === "p") {
    const id = parts[2]?.toLowerCase();
    if (id && MEESHO_ID.test(id)) return id;
  }
  if (parts.length === 3 && parts[0] === "s" && parts[1] === "p") {
    const id = parts[2]?.toLowerCase();
    if (id && MEESHO_ID.test(id)) return id;
  }
}

function myntraId(parts: string[]): string | undefined {
  const last = parts[parts.length - 1];
  const before = parts[parts.length - 2];
  const id = last?.toLowerCase() === "buy" ? before : last;
  if (!id || !MYNTRA_ID.test(id)) return;
  if (last?.toLowerCase() === "buy") {
    if (parts.length < 2 || parts.length > 5) return;
  } else if (parts.length !== 1 && (parts.length < 3 || parts.length > 4)) {
    return;
  }
  return id;
}

function shortUrl(host: string, parts: string[]): string | undefined {
  if (host === "amzn.in") {
    if (
      parts.length === 2 &&
      parts[0] === "d" &&
      SHORT_TOKEN.test(parts[1] ?? "")
    ) {
      return `https://amzn.in/d/${parts[1]}`;
    }
    return;
  }
  if (host === "amzn.to" || host === "fkrt.it") {
    if (parts.length === 1 && SHORT_TOKEN.test(parts[0] ?? "")) {
      return `https://${host}/${parts[0]}`;
    }
    return;
  }
  if (host === "dl.flipkart.com") {
    if (
      parts.length === 2 &&
      parts[0] === "s" &&
      SHORT_TOKEN.test(parts[1] ?? "")
    ) {
      return `https://dl.flipkart.com/s/${parts[1]}`;
    }
    if (parts[0] === "dl" && parts.length >= 2 && parts.length <= 8) {
      if (
        parts.every(
          (part) => SHORT_TOKEN.test(part) || /^[A-Za-z0-9._-]+$/.test(part),
        )
      ) {
        return `https://dl.flipkart.com/${parts.join("/")}`;
      }
    }
  }
}

function parseHttps(raw: string): URL | undefined {
  if (raw.length > URL_MAX) return;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return;
    if (url.username || url.password || url.port) return;
    if (!HOST_OK.test(url.hostname)) return;
    if (url.hostname.startsWith(".") || url.hostname.endsWith(".")) return;
    if (url.hostname.includes("..") || url.hostname.includes("xn--")) return;
    return url;
  } catch {
    return;
  }
}

function classify(raw: string): Hit | undefined {
  const url = parseHttps(raw);
  if (!url) return;
  const host = url.hostname;
  const parts = segments(url.pathname);
  if (!parts) return;
  const store = PRODUCT_HOSTS[host];
  if (store === "amazon") {
    const productId = amazonId(parts);
    if (productId) {
      return {
        kind: "product",
        store,
        productId,
        url: productUrl(store, productId),
      };
    }
  } else if (store === "flipkart") {
    const productId = flipkartId(url, parts);
    if (productId) {
      return {
        kind: "product",
        store,
        productId,
        url: productUrl(store, productId),
      };
    }
  } else if (store === "meesho") {
    const productId = meeshoId(parts);
    if (productId) {
      return {
        kind: "product",
        store,
        productId,
        url: productUrl(store, productId),
      };
    }
  } else if (store === "myntra") {
    const productId = myntraId(parts);
    if (productId) {
      return {
        kind: "product",
        store,
        productId,
        url: productUrl(store, productId),
      };
    }
  }
  const shortStore = SHORT_HOSTS[host];
  if (!shortStore) return;
  const rebuilt = shortUrl(host, parts);
  if (!rebuilt) return;
  return { kind: "short", store: shortStore, url: rebuilt };
}

function trimUrl(raw: string): string {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (
      ch === "." ||
      ch === "," ||
      ch === ";" ||
      ch === ":" ||
      ch === "!" ||
      ch === "?" ||
      ch === ")" ||
      ch === "]" ||
      ch === "}"
    ) {
      end--;
      continue;
    }
    break;
  }
  return raw.slice(0, end);
}

function atUrlStart(text: string, start: number): boolean {
  if (start === 0) return true;
  const code = text.charCodeAt(start - 1);
  return (
    code <= 32 ||
    code === 34 ||
    code === 39 ||
    code === 40 ||
    code === 60 ||
    code === 91 ||
    code === 123
  );
}

function httpsUrls(text: string): string[] {
  const found: string[] = [];
  const lower = text.toLowerCase();
  let from = 0;
  while (from < text.length) {
    const start = lower.indexOf("https://", from);
    if (start < 0) break;
    let end = start + 8;
    while (end < text.length) {
      const code = text.charCodeAt(end);
      if (
        code <= 32 ||
        code === 34 ||
        code === 39 ||
        code === 60 ||
        code === 62 ||
        code === 92 ||
        code === 124
      ) {
        break;
      }
      end++;
    }
    if (atUrlStart(text, start)) {
      const raw = trimUrl(text.slice(start, end));
      if (raw.length > 8) found.push(raw);
    }
    from = end;
  }
  return found;
}

function asProduct(hit: Extract<Hit, { kind: "product" }>): ShopLinkRead {
  return {
    status: "product",
    store: hit.store,
    productId: hit.productId,
    url: hit.url,
    size: null,
    colour: null,
  };
}

/** Read a pasted or shared shop link. Never fetches, never throws. */
export function readShopLink(input: unknown): ShopLinkRead {
  try {
    if (typeof input !== "string") return UNSUPPORTED;
    if (input.length === 0 || input.length > SHOP_LINK_TEXT_MAX) {
      return UNSUPPORTED;
    }
    // App share text uses newlines; other control and direction marks are refused.
    if (MARKS.test(input.replace(/[\t\n\r]/g, ""))) return UNSUPPORTED;
    const products = new Map<string, Extract<Hit, { kind: "product" }>>();
    const shorts = new Map<string, Extract<Hit, { kind: "short" }>>();
    for (const raw of httpsUrls(input)) {
      const hit = classify(raw);
      if (!hit) continue;
      if (hit.kind === "product") {
        products.set(`${hit.store}:${hit.productId}`, hit);
      } else {
        shorts.set(`${hit.store}:${hit.url}`, hit);
      }
    }
    if (products.size > 1) return MULTIPLE;
    if (products.size === 1) {
      const only = products.values().next().value;
      return only ? asProduct(only) : UNSUPPORTED;
    }
    if (shorts.size > 1) return MULTIPLE;
    if (shorts.size === 1) {
      const only = shorts.values().next().value;
      return only
        ? { status: "needs-opening", store: only.store, url: only.url }
        : UNSUPPORTED;
    }
    return UNSUPPORTED;
  } catch {
    return UNSUPPORTED;
  }
}
