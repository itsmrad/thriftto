import { mediaUrl, searchIdentity } from "@thriftto/capture";
import { safeDelivery } from "./delivery-trace.ts";
import { allowedTransport } from "./transport.ts";

export { mediaUrl };
export const PROVIDERS = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "amazon-now",
  "flipkart-minutes",
  "jiomart",
] as const;

export type Provider = (typeof PROVIDERS)[number];
/**
 * THE SWITCH: stores that only open outside thriftto, in the browser or their own app. Nothing of ours loads, counts
 * or names them in a search, a list or the cart. Instamart refuses our page (403). Out of this list, it is back.
 */
export const OUTSIDE: readonly Provider[] = ["instamart"];
/** The stores the app sets up, searches and counts. */
export const COMPARED = PROVIDERS.filter(
  (provider) => !OUTSIDE.includes(provider),
);
export const AMAZON_NOW_ENTRY =
  "https://www.amazon.in/tez/browse?qcbrand=qqfsWw9RkO";
export function amazonNowEntry(override?: string) {
  return override &&
    /^https:\/\/www\.amazon\.in\/tez\/browse\?qcbrand=[a-zA-Z0-9_-]{1,48}$/.test(
      override,
    )
    ? override
    : AMAZON_NOW_ENTRY;
}

export const STORES: Record<
  Provider,
  { name: string; start: string; host: string }
> = {
  blinkit: {
    name: "Blinkit",
    start: "https://blinkit.com/",
    host: "blinkit.com",
  },
  zepto: {
    name: "Zepto",
    start: "https://www.zepto.com/",
    host: "www.zepto.com",
  },
  instamart: {
    name: "Instamart",
    start: "https://www.swiggy.com/instamart",
    host: "www.swiggy.com",
  },
  bigbasket: {
    name: "BigBasket",
    start: "https://www.bigbasket.com/",
    host: "www.bigbasket.com",
  },
  "amazon-now": {
    name: "Amazon Now",
    start: amazonNowEntry(
      typeof process === "undefined"
        ? undefined
        : process.env.EXPO_PUBLIC_AMAZON_NOW_URL,
    ),
    host: "www.amazon.in",
  },
  "flipkart-minutes": {
    name: "Flipkart Minutes",
    start: "https://www.flipkart.com/",
    host: "www.flipkart.com",
  },
  jiomart: {
    name: "JioMart",
    start: "https://www.jiomart.com/",
    host: "www.jiomart.com",
  },
};

const QUICK_DROP = new Set<Provider>([
  "flipkart-minutes",
  "amazon-now",
  "bigbasket",
  "jiomart",
]);
const QUICK_CONFIRM = new Set<Provider>(["bigbasket", "jiomart"]);
const CANDIDATE_KEYS = new Set([
  "productUrl",
  "searchOnly",
  "productId",
  "storeId",
  "label",
  "variant",
  "pack",
  "priceInr",
  "available",
  "quickService",
  "imageUrl",
  "mrpInr",
  "brand",
  "etaMinutes",
]);
const PAGES = new Set(["ok", "login", "location", "captcha", "blocked"]);
const REASONS = [
  "none",
  "missingProductId",
  "parserError",
  "searchIncomplete",
  "notProduct",
  "hostMismatch",
  "priceUnitUnknown",
  "priceAmbiguous",
  "availabilityUnknown",
  "quickServiceUnknown",
  "laterOnly",
  "notHere",
  "packUnknown",
] as const;
/** BigBasket's cards say how many hours they take, from the shortest to the longest. */
export type HoursOnly = `hoursOnly:${number}-${number}`;
export function isHoursOnly(value: unknown): value is HoursOnly {
  return (
    typeof value === "string" && /^hoursOnly:[1-9]\d?-[1-9]\d?$/.test(value)
  );
}
type ParserDiagnostic = {
  cards: number;
  reason: (typeof REASONS)[number] | HoursOnly;
  /** No card was read, though the page shows prices. */
  unread?: true;
  /** The store itself says that it has nothing. */
  empty?: true;
  /** The sign-in rule that spoke and what stood on the page, in fixed words. */
  facts?: string;
  /** Development only: what BigBasket's cards say of their delivery. */
  delivery?: string;
};

function parserDiagnostic(value: unknown): ParserDiagnostic | undefined {
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  const reason = isHoursOnly(record.reason)
    ? record.reason
    : REASONS.find((key) => key === record.reason);
  const cards = record.cards;
  const facts =
    typeof record.facts === "string" &&
    /^(?:none|path|field|sheet|words|offers|covered)(?: sheet)?(?: field)?(?: marked)?(?: unread| rupee)?(?: address)?(?: blank)?(?: broken)?(?: window-(?:question|place|advert|other))?(?: advert-(?:closed(?: line-(?:text|link|button))? page-(?:same|changed)|left(?: button\d)?(?: link\d)?(?: box\d)?(?: field\d)?))?(?: links-\d{1,4} ads-\d{1,4} high-\d{1,5})?(?: ready-\d{1,7} (?:complete|loading) (?:visible|hidden) (?:un)?drawn \d{1,5}x\d{1,5} (?:cards-\d{1,4} skipped-\d{1,4} asked-(?:\d{1,3}|none) came-(?:\d{1,3}|none) rows-(?:\d{1,3}|none) basket-\d{1,4} other-\d{1,4}|now-(?:home|search) fields-\d{1,2} shown-\d{1,2} free-\d{1,2} presses-\d{1,2} (?:un)?typed (?:un)?sent))?$/.test(
      record.facts,
    )
      ? record.facts
      : undefined;
  const delivery = safeDelivery(record.delivery) ? record.delivery : undefined;
  if (
    reason &&
    typeof cards === "number" &&
    Number.isInteger(cards) &&
    cards >= 0 &&
    cards <= 400 &&
    Object.keys(record).length ===
      2 +
        Number(record.unread === true) +
        Number(record.empty === true) +
        Number(!!facts) +
        Number(!!delivery)
  )
    return {
      cards,
      reason,
      ...(record.unread === true && { unread: true }),
      ...(record.empty === true && { empty: true }),
      ...(facts && { facts }),
      ...(delivery && { delivery }),
    };
}
const PRICE = /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/;
const PIN = /^[1-9][0-9]{5}$/;
const CONTROL = /[\p{Cc}\p{Bidi_Control}]/u;
const MAX_CHARS = 100_000;
const MAX_CANDIDATES = 100;

export const TOKEN_KEY = "thriftto.ingestToken";
export const DEFAULT_INGEST = "http://127.0.0.1:3000/v2/observations";

export type ReviewItem = {
  pin?: string;
  id: string;
  needsSkuMapping: true;
  searchOnly?: true;
  provider: Provider;
  productUrl: string;
  productId: string;
  storeId: string;
  sku: string;
  label: string;
  variant: string;
  pack: string;
  priceInr: string;
  available: boolean;
  observedAt: string;
  imageUrl?: string;
  mrpInr?: string;
  brand?: string;
  etaMinutes?: number;
};

export type Page = "ok" | "login" | "location" | "captcha" | "blocked";

export type Dropped = { id: string; label: string; reason: string };

export type ItemPatch = {
  label?: string;
  variant?: string;
  pack?: string;
  priceInr?: string;
  available?: boolean;
};

type Observation = {
  provider: Provider;
  productUrl: string;
  pin: string;
  storeId: string;
  sku: string;
  label: string;
  variant: string;
  pack: string;
  priceInr: string;
  available: boolean;
  observedAt: string;
  quickDeliveryConfirmed?: true;
};

export type NavDecision = "load" | "external" | "block";

export function notQuickReason(label: string) {
  return `${label} was not saved: not a quick-delivery offer.`;
}

export function unconfirmedQuickReason(label: string) {
  return `${label} was not saved: quick delivery was not confirmed.`;
}

export function confirmPin(input: string) {
  const pin = input.trim();
  return PIN.test(pin) ? pin : undefined;
}

export function parseToken(input: string) {
  const token = input.trim();
  return /^[\x21-\x7E]{1,512}$/.test(token) ? token : undefined;
}

export function storeHost(hostname: string) {
  const host = hostname.toLowerCase();
  if (host === "instamart.in" || host === "swiggy.com") return "instamart";
  return PROVIDERS.find((provider) => STORES[provider].host === host);
}

export function instamartPage(url: URL) {
  if (url.hostname === "instamart.in") return productPage(url.href);
  return (
    (url.hostname === "www.swiggy.com" || url.hostname === "swiggy.com") &&
    /^\/instamart(?:\/|$)/.test(url.pathname)
  );
}

export function navigationDecision(
  url: string,
  isTopFrame: boolean | undefined,
): NavDecision {
  if (isTopFrame === false) return "load";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "block";
  }
  if (parsed.username || parsed.password) return "block";
  if (parsed.protocol === "about:" && parsed.pathname === "blank")
    return "load";
  if (parsed.protocol !== "https:") {
    return parsed.protocol === "http:" ||
      parsed.protocol === "mailto:" ||
      parsed.protocol === "tel:"
      ? "external"
      : "block";
  }
  if (parsed.port) return "external";
  const provider = storeHost(parsed.hostname);
  if (!provider) return "external";
  if (provider === "instamart" && !instamartPage(parsed)) {
    return "external";
  }
  return "load";
}

export function pageProvider(url: string) {
  if (navigationDecision(url, true) !== "load") return undefined;
  try {
    return storeHost(new URL(url).hostname);
  } catch {
    return undefined;
  }
}

function blockedIngestHost(hostname: string) {
  const host = hostname.toLowerCase();
  const roots = [
    "blinkit.com",
    "zepto.com",
    "zeptonow.com",
    "swiggy.com",
    "instamart.in",
    "flipkart.com",
    "amazon.in",
    "bigbasket.com",
    "jiomart.com",
  ];
  return roots.some((root) => host === root || host.endsWith(`.${root}`));
}

export function ingestEndpoint(env?: { EXPO_PUBLIC_INGEST_ENDPOINT?: string }) {
  const raw =
    env?.EXPO_PUBLIC_INGEST_ENDPOINT ??
    process.env.EXPO_PUBLIC_INGEST_ENDPOINT ??
    DEFAULT_INGEST;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (!allowedTransport(raw, url)) return undefined;
  if (blockedIngestHost(url.hostname.replace(/\.$/, ""))) return undefined;
  return raw;
}

function validText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 128 &&
    value === value.trim() &&
    !CONTROL.test(value)
  );
}

function validPrice(value: string) {
  if (!PRICE.test(value)) return false;
  const [whole, fraction = ""] = value.split(".");
  const paise = Number(`${whole}${fraction.padEnd(2, "0")}`);
  return Number.isSafeInteger(paise) && paise > 0;
}

function isProductId(provider: Provider, id: string) {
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

function productIdentity(productUrl: string) {
  if (/[\s\\]|\p{Cc}|%(?![\da-fA-F]{2})/u.test(productUrl)) return undefined;
  const rawPath = /^https:\/\/[a-z0-9.]+(\/[^?#]*)/i.exec(productUrl)?.[1];
  let url: URL;
  try {
    url = new URL(productUrl);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== "https:" ||
    url.pathname !== rawPath ||
    url.username ||
    url.password ||
    url.port
  ) {
    return undefined;
  }
  const { hostname, pathname, searchParams } = url;
  let provider: Provider | undefined;
  let id: string | undefined;
  if (hostname === "blinkit.com" || hostname === "www.blinkit.com") {
    provider = "blinkit";
    id = /^\/prn\/[\w-]*\/prid\/(\d{1,12})\/?$/.exec(pathname)?.[1];
    if (id) id = String(Number(id));
  } else if (hostname === "zepto.com" || hostname === "www.zepto.com") {
    provider = "zepto";
    id = /^\/pn\/[\w-]+\/pvid\/([\w-]+)\/?$/.exec(pathname)?.[1]?.toLowerCase();
  } else if (hostname === "instamart.in") {
    provider = "instamart";
    id = /^\/(?:item\/|p\/[\w-]+-)(\w+)\/?$/.exec(pathname)?.[1];
  } else if (hostname === "swiggy.com" || hostname === "www.swiggy.com") {
    provider = "instamart";
    id = /^\/instamart\/item\/(\w+)\/?$/.exec(pathname)?.[1];
  } else if (hostname === "www.bigbasket.com") {
    provider = "bigbasket";
    id = /^\/pd\/(\d+)\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.exec(pathname)?.[1];
  } else if (hostname === "www.jiomart.com") {
    provider = "jiomart";
    id = /^\/product\/[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6}-(\d+)\/?$/.exec(
      pathname,
    )?.[1];
  } else if (
    (hostname === "amazon.in" || hostname === "www.amazon.in") &&
    !/^\/(?:fresh|amazon-fresh|prime-now|whole-foods)\//i.test(pathname)
  ) {
    provider = "amazon-now";
    id = /^\/(?:(?:[\w-]+\/)?dp|gp\/product)\/(\w+)\/?$/.exec(pathname)?.[1];
  } else if (
    hostname === "www.flipkart.com" &&
    /^\/[\w-]+\/p\/itm[0-9a-f]{13}$/.test(pathname) &&
    searchParams.getAll("marketplace").length === 1 &&
    searchParams.get("marketplace") === "HYPERLOCAL"
  ) {
    provider = "flipkart-minutes";
    const pids = searchParams.getAll("pid");
    if (pids.length === 1) id = pids[0];
  }
  if (!provider || !id || !isProductId(provider, id)) return undefined;
  const product =
    provider === "flipkart-minutes"
      ? `${url.origin}${pathname}?marketplace=HYPERLOCAL&pid=${id}`
      : `${url.origin}${pathname}`;
  return { provider, productId: id, productUrl: product };
}

export function productPage(url: string) {
  return productIdentity(url) !== undefined;
}

export function parseCandidate(value: unknown, expected: Provider) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((key) => !CANDIDATE_KEYS.has(key))) return;
  if (
    !validText(row.label) ||
    !validText(row.variant) ||
    !validText(row.pack) ||
    typeof row.available !== "boolean" ||
    typeof row.priceInr !== "string" ||
    !validPrice(row.priceInr) ||
    typeof row.productUrl !== "string" ||
    typeof row.productId !== "string"
  ) {
    return;
  }
  if ("searchOnly" in row && row.searchOnly !== true) return;
  const fallback = row.searchOnly
    ? searchIdentity(expected, row.label, row.pack)
    : undefined;
  if (row.searchOnly && (!fallback || fallback.productUrl !== row.productUrl))
    return;
  const identity = fallback
    ? { ...fallback, provider: expected }
    : productIdentity(row.productUrl);
  if (
    !identity ||
    identity.provider !== expected ||
    row.productId !== identity.productId
  ) {
    return;
  }
  let storeId = "web";
  if ("storeId" in row) {
    if (!validText(row.storeId)) return;
    storeId = row.storeId;
  }
  if ("quickService" in row && typeof row.quickService !== "boolean") return;
  const display: Pick<
    ReviewItem,
    "imageUrl" | "mrpInr" | "brand" | "etaMinutes"
  > = {};
  if ("brand" in row) {
    if (!validText(row.brand)) return;
    display.brand = row.brand;
  }
  if ("etaMinutes" in row) {
    const eta = row.etaMinutes;
    if (
      typeof eta !== "number" ||
      !Number.isInteger(eta) ||
      eta < 1 ||
      eta > 999
    )
      return;
    display.etaMinutes = eta;
  }
  if ("imageUrl" in row) {
    const image = mediaUrl(expected, row.imageUrl);
    if (!image) return;
    display.imageUrl = image;
  }
  if ("mrpInr" in row) {
    if (
      typeof row.mrpInr !== "string" ||
      !validPrice(row.mrpInr) ||
      Number(row.mrpInr) < Number(row.priceInr)
    )
      return;
    display.mrpInr = row.mrpInr;
  }
  const quick = row.quickService;
  const label = row.label;
  if (QUICK_DROP.has(expected) && quick === false) {
    return { drop: notQuickReason(label), label };
  }
  if (QUICK_CONFIRM.has(expected) && quick !== true) {
    return { drop: unconfirmedQuickReason(label), label };
  }
  return {
    item: {
      provider: expected,
      productUrl: identity.productUrl,
      productId: identity.productId,
      ...(fallback ? { searchOnly: true as const } : {}),
      storeId,
      sku: `${expected}:${identity.productId}`,
      label: row.label,
      variant: row.variant,
      pack: row.pack,
      priceInr: row.priceInr,
      available: row.available,
      ...display,
    },
  };
}

export function acceptCapture(raw: unknown, expected: Provider, now: Date) {
  if (typeof raw === "string") {
    if (raw.length > MAX_CHARS)
      return { error: "This page sent too much to read." };
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return { error: "Couldn't read prices on this page." };
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "Couldn't read prices on this page." };
  }
  const message = raw as Record<string, unknown>;
  const diagnostic = parserDiagnostic(message.diagnostic);
  const session: import("./session.ts").Session | undefined =
    message.session === "signed-in" ||
    message.session === "guest" ||
    message.session === "unclear"
      ? message.session
      : undefined;
  if (
    message.type !== "thriftto-capture" ||
    !Array.isArray(message.candidates) ||
    message.candidates.length > MAX_CANDIDATES ||
    Object.keys(message).some(
      (key) =>
        key !== "type" &&
        key !== "candidates" &&
        key !== "page" &&
        !(key === "session" && session) &&
        !(key === "sheet" && message.sheet === true) &&
        !(key === "diagnostic" && diagnostic),
    ) ||
    ("page" in message &&
      (typeof message.page !== "string" || !PAGES.has(message.page)))
  ) {
    return { error: "Couldn't read prices on this page." };
  }
  const page = (message.page ?? "ok") as Page;
  const observedAt = now.toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(observedAt)) {
    return { error: "Couldn't read prices on this page." };
  }
  const items: ReviewItem[] = [];
  const dropped: Dropped[] = [];
  const seen = new Set<string>();
  for (const candidate of message.candidates) {
    const parsed = parseCandidate(candidate, expected);
    if (!parsed) continue;
    if ("drop" in parsed && parsed.label) {
      dropped.push({
        id: `${parsed.label}:${dropped.length}`,
        label: parsed.label,
        reason: parsed.drop,
      });
      continue;
    }
    if (!("item" in parsed)) continue;
    const key = `${parsed.item.provider}:${parsed.item.productId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      ...parsed.item,
      id: `${key}:${observedAt}:${items.length}`,
      needsSkuMapping: true,
      observedAt,
    });
  }
  return {
    items,
    dropped,
    page,
    ...(session ? ({ session } as const) : {}),
    ...(diagnostic ? { diagnostic } : {}),
  };
}

export function applyEdit(items: ReviewItem[], id: string, patch: ItemPatch) {
  const index = items.findIndex((item) => item.id === id);
  const current = items[index];
  if (!current) return;
  const next = { ...current };
  if (patch.label !== undefined) {
    if (!validText(patch.label)) return;
    next.label = patch.label;
  }
  if (patch.variant !== undefined) {
    if (!validText(patch.variant)) return;
    next.variant = patch.variant;
  }
  if (patch.pack !== undefined) {
    if (!validText(patch.pack)) return;
    next.pack = patch.pack;
  }
  if (patch.priceInr !== undefined) {
    if (!validPrice(patch.priceInr)) return;
    next.priceInr = patch.priceInr;
  }
  if (patch.available !== undefined) next.available = patch.available;
  return items.map((item, itemIndex) => (itemIndex === index ? next : item));
}

export function removeItem(items: ReviewItem[], id: string) {
  return items.filter((item) => item.id !== id);
}

function observation(item: ReviewItem, pin: string): Observation {
  const row: Observation = {
    provider: item.provider,
    productUrl: item.productUrl,
    pin,
    storeId: item.storeId,
    sku: item.sku,
    label: item.label,
    variant: item.variant,
    pack: item.pack,
    priceInr: item.priceInr,
    available: item.available,
    observedAt: item.observedAt,
  };
  if (item.provider === "bigbasket" || item.provider === "jiomart") {
    return { ...row, quickDeliveryConfirmed: true };
  }
  return row;
}

export function toJsonl(items: ReviewItem[], pin: string) {
  if (
    confirmPin(pin) !== pin ||
    !items.length ||
    items.some((item) => item.pin !== undefined && item.pin !== pin)
  )
    return;
  const verified = items.filter((item) => !item.searchOnly);
  if (!verified.length) return;
  return verified
    .map((item) => JSON.stringify(observation(item, pin)))
    .join("\n");
}

export type UploadResult = { accepted: number; rejected: number[] };

export function unsentObservations(
  items: readonly ReviewItem[],
  result: UploadResult,
) {
  const rejected = new Set(result.rejected);
  let line = 0;
  return items.filter((item) => item.searchOnly || rejected.has(++line));
}

async function uploadResult(
  response: Response,
  count: number,
): Promise<UploadResult> {
  const invalid = new Error("thriftto did not accept the prices.");
  if (!response.ok) throw invalid;
  if (response.status === 204) {
    return {
      accepted: 0,
      rejected: Array.from({ length: count }, (_, index) => index + 1),
    };
  }
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("accepted" in result) ||
    !("rejected" in result) ||
    !Array.isArray(result.rejected) ||
    result.accepted !== count - result.rejected.length ||
    result.accepted < 0
  )
    throw invalid;
  const rejected = new Set<number>();
  for (const entry of result.rejected as unknown[]) {
    if (!entry || typeof entry !== "object" || !("line" in entry))
      throw invalid;
    const { line } = entry;
    if (
      typeof line !== "number" ||
      !Number.isInteger(line) ||
      line < 1 ||
      line > count ||
      rejected.has(line)
    )
      throw invalid;
    rejected.add(line);
  }
  return { accepted: result.accepted, rejected: [...rejected] };
}

export async function sendObservations(
  endpoint: string,
  token: string,
  body: string,
  fetchImpl: typeof fetch,
): Promise<UploadResult> {
  if (ingestEndpoint({ EXPO_PUBLIC_INGEST_ENDPOINT: endpoint }) !== endpoint) {
    throw new Error("Couldn't send prices.");
  }
  if (!parseToken(token) || parseToken(token) !== token || !body) {
    throw new Error("Couldn't send prices.");
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Sending prices timed out."));
    }, 15_000);
  });
  try {
    const upload = fetchImpl(endpoint, {
      signal: controller.signal,
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-ndjson; charset=utf-8",
        Accept: "application/json",
      },
      body,
    }).then((response) =>
      uploadResult(response, body.replace(/\n$/, "").split("\n").length),
    );
    return await Promise.race([upload, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
