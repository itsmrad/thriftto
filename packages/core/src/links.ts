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
const FLIPKART_OWN_PATH = /^(dl\/)?product\/p\/itme?$/i;
const AMAZON_SESSION = /^\d{3}-\d{7}-\d{7}$/;
const AMAZON_GROCERY = new Set([
  "alm",
  "fresh",
  "amazon-fresh",
  "prime-now",
  "whole-foods",
  "tez",
]);
const OTHER_SCHEME =
  /(?:^|[^a-z0-9+.-])(?:javascript|data|file|blob|intent|vbscript|http):/i;
const PASTE_SPACE = /[\u00a0\u202f\u3000\ufeff]/g;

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

/** Query values of `name` in any letter case, after an HTML `&amp;` too. */
function params(url: URL, name: string): string[] {
  return [...url.searchParams]
    .filter(([key]) => key.toLowerCase().replace(/^(amp;)+/, "") === name)
    .map(([, value]) => value);
}

/** Probably a grocery page, which has its own stock and price. */
function amazonGroceryQuery(url: URL): boolean {
  return (
    params(url, "almbrandid").length > 0 ||
    params(url, "fpw").some((value) => value.toLowerCase() === "alm") ||
    params(url, "i").some((value) => /^(nowstore|amazonfresh)$/i.test(value))
  );
}

function asinAt(parts: string[], index: number): string | undefined {
  const id = parts[index]?.toUpperCase();
  return id && ASIN.test(id) ? id : undefined;
}

function amazonTailOk(parts: string[], afterId: number): boolean {
  const [ref, session, extra] = parts.slice(afterId);
  if (ref === undefined) return true;
  if (!ref.toLowerCase().startsWith("ref=") || extra !== undefined) {
    return false;
  }
  return session === undefined || AMAZON_SESSION.test(session);
}

function amazonId(path: string[]): string | undefined {
  // Decoded for this check only, so `/%66resh/` is seen as `/fresh/`.
  const plain = path
    .join("/")
    .replace(/%([0-9a-f]{2})/gi, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  const names = plain.toLowerCase().split("/");
  if (names.some((name) => AMAZON_GROCERY.has(name))) return;
  const language = path[0] === "-" && /^(hi|en)$/i.test(path[1] ?? "");
  const parts = language ? path.slice(2) : path;
  const head = parts[0]?.toLowerCase();
  if (head === "dp") {
    const id = asinAt(parts, 1);
    return id && amazonTailOk(parts, 2) ? id : undefined;
  }
  if (parts[1]?.toLowerCase() === "dp") {
    const id = asinAt(parts, 2);
    return id && amazonTailOk(parts, 3) ? id : undefined;
  }
  if (head === "gp" && parts[1]?.toLowerCase() === "product") {
    const id = asinAt(parts, 2);
    return id && amazonTailOk(parts, 3) ? id : undefined;
  }
  if (
    head === "gp" &&
    parts[1]?.toLowerCase() === "aw" &&
    parts[2]?.toLowerCase() === "d"
  ) {
    const id = asinAt(parts, 3);
    return id && amazonTailOk(parts, 4) ? id : undefined;
  }
}

function flipkartId(url: URL, parts: string[]): string | undefined {
  if (parts.length < 3) return;
  const markets = params(url, "marketplace");
  if (markets.length > 1) return;
  if (markets.length === 1 && markets[0]?.toUpperCase() !== "FLIPKART") return;
  const itm = parts[parts.length - 1]?.toLowerCase();
  const marker = parts[parts.length - 2]?.toLowerCase();
  const listed = marker === "p" && !!itm && ITM.test(itm);
  // Or the address this reader returns, and its dl.flipkart.com form.
  if (!listed && !FLIPKART_OWN_PATH.test(parts.join("/"))) return;
  if (params(url, "pid").length > 1) return;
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
    if (
      parts[0] === "dl" &&
      parts.length >= 4 &&
      parts.length <= 8 &&
      parts[parts.length - 2]?.toLowerCase() === "p" &&
      ITM.test(parts[parts.length - 1]?.toLowerCase() ?? "") &&
      parts.every((part) => /^[A-Za-z0-9._-]+$/.test(part))
    ) {
      return `https://dl.flipkart.com/${parts.join("/")}`;
    }
  }
}

function rawPathHasDots(raw: string): boolean {
  const path = raw.split(/[?#]/, 1)[0] ?? raw;
  const lower = path.toLowerCase();
  return (
    lower.includes("..") ||
    lower.includes("%2e%2e") ||
    lower.includes("%2e.") ||
    lower.includes(".%2e")
  );
}

function parseHttps(raw: string): URL | undefined {
  if (raw.length > URL_MAX || rawPathHasDots(raw)) return;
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
  const shortStore = SHORT_HOSTS[host];
  if ((store ?? shortStore) === "amazon" && amazonGroceryQuery(url)) return;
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
  if (!shortStore) return;
  // The query is dropped below: never drop one that names a product or store.
  if (
    shortStore === "flipkart" &&
    (params(url, "pid").length || params(url, "marketplace").length)
  ) {
    return;
  }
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
  // Only what is glued to the address can be its scheme.
  let glued = start;
  while (glued > 0 && text.charCodeAt(glued - 1) > 32) glued--;
  if (OTHER_SCHEME.test(text.slice(glued, start))) return false;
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
  // ASCII only: `toLowerCase` can lengthen text (İ) and shift every index.
  const lower = text.replace(/[A-Z]+/g, (run) => run.toLowerCase());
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
        code === 62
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
    const text = input.replace(PASTE_SPACE, " ");
    const products = new Map<string, Extract<Hit, { kind: "product" }>>();
    const shorts = new Map<string, Extract<Hit, { kind: "short" }>>();
    for (const raw of httpsUrls(text)) {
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
