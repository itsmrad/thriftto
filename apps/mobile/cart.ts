import { searchIdentity } from "@thriftto/capture";
import { asAddress, NOW_HOME, nowListing } from "./bridge.ts";
import {
  confirmPin,
  LATER,
  mediaUrl,
  navigationDecision,
  PROVIDERS,
  type Provider,
  pageProvider,
  productPage,
  type ReviewItem,
} from "./capture.ts";
import { sensitivePath } from "./paths.ts";
import { refuses } from "./press.ts";
import {
  type Attention,
  type Job,
  type JobEvent,
  listingFor,
  runJobs,
  searchUrl,
} from "./search.ts";

export const CART_KEY = "thriftto.cart";
export const PIN_KEY = "thriftto.confirmedPin";
/** What the marks of deleted lines are saved under. */
export const MARKS_KEY = "thriftto.cartMarks";
/** Saved carts that couldn't be read whole, as they were, one per line. */
export const UNREADABLE_CART_KEY = "thriftto.cartUnreadable";

export function restoredPin(cart: readonly CartItem[], saved: string | null) {
  return cart.length ? cart[0]?.pin : saved ? confirmPin(saved) : undefined;
}
export const MAX_QUANTITY = 10;
export const ITEM_TIMEOUT_MS = 30_000;

/**
 * Pages opened visibly for payment. None has been opened by thriftto yet, so all are unverified.
 * Drawer stores open the visible storefront first. No script runs on a checkout page.
 */
export const CHECKOUT_PAGES: Record<
  Provider,
  { url: string; verified: false }
> = {
  blinkit: { url: "https://blinkit.com/", verified: false },
  zepto: { url: "https://www.zepto.com/cart", verified: false },
  instamart: {
    url: "https://www.swiggy.com/instamart/cart",
    verified: false,
  },
  bigbasket: { url: "https://www.bigbasket.com/basket/", verified: false },
  "amazon-now": {
    url: NOW_HOME,
    verified: false,
  },
  "flipkart-minutes": {
    url: "https://www.flipkart.com/viewcart?marketplace=HYPERLOCAL",
    verified: false,
  },
  jiomart: { url: "https://www.jiomart.com/cart", verified: false },
};

export function openCartDrawer(
  provider: Provider,
  href: string,
  /** `coverScript`: what lies over the page. */
  cover: string,
) {
  if (href !== CHECKOUT_PAGES[provider].url) return;
  const selector =
    provider === "blinkit"
      ? '[class*="CartButton"],[data-testid="cart-button"],button,[role="button"],[aria-label="View cart" i],[aria-label="My cart" i]'
      : provider === "amazon-now"
        ? 'button[aria-label="Go to cart" i],[role="button"][aria-label="Go to cart" i],button[aria-label^="Click to open bottomsheet" i],[role="button"][aria-label^="Click to open bottomsheet" i]'
        : undefined;
  if (!selector) return;
  return `(()=>{${cover}const page=document;let remaining=20;
    function open(){
      if(window!==top||document!==page||location.href!==${JSON.stringify(href)})return;
      // Amazon Now's button is pressed beside an open dialog, as long as nothing lies over it and it asks for nothing.
      if([...document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]')].some(el=>${provider !== "amazon-now"}||el.querySelector("form,input,iframe")||/human|robot|denied|blocked|forbidden|too many requests|sign ?in|log ?in|continue shopping/i.test(el.textContent))){
        if(--remaining>0)setTimeout(open,250);
        return;
      }
      const buttons=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(el=>{
        if(el.closest('a,form,[hidden],[disabled],[inert],[aria-hidden="true"],[aria-disabled="true"]'))return false;
        const label=(el.getAttribute("aria-label")||el.textContent||"").trim().replace(/\\s+/g," ");
        if(/\\b(?:pay|payment|checkout|order|buy|add|remove|accept|agree|terms|app)\\b/i.test(label+" "+el.textContent)||${refuses}.test(label+" "+el.textContent))return false;
        if(el.matches('[class*="CartButton"]') && el.children.length && !el.matches('[class*="CartButton__Button-"]'))return false;
        if(${provider === "amazon-now"}){
          if(!/^(?:go to cart|click to open bottomsheet to view shopping cart with [1-9]\\d? items? and total payable ₹\\d[\\d,]*(?:\\.\\d{1,2})?)$/i.test(label))return false;
        }else if(!el.matches('[class*="CartButton__Button-"],[data-testid="cart-button"]')&&!/^(?:(?:my|view|open|go to) )?cart(?:[ ·,:-]+\\d{1,2} items?)?$/i.test(label))return false;
        const box=el.getBoundingClientRect();
        return box.width>0&&box.height>0&&getComputedStyle(el).visibility==="visible"&&
          el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
      });
      if(buttons.length===1&&thrifttoCover.pressable(buttons[0]))buttons[0].click();
      else if(buttons.length<2&&--remaining>0)setTimeout(open,250);
    }
    open();
  })();true;`;
}

export type CartItem = {
  storeId?: string;
  variant?: string;
  pin?: string;
  observedAt?: string;
  key: string;
  searchOnly?: true;
  provider: Provider;
  productUrl: string;
  productId: string;
  label: string;
  pack: string;
  priceInr: string;
  quantity: number;
  /** How many of this item thriftto already added to the store's cart. */
  added: number;
  uncertain?: true;
  /** How many the store's checkout was opened with: they may be in the cart there, or paid. */
  opened?: number;
  imageUrl?: string;
  /** Fixed to this store. Unpinned lines (and carts saved before pinning existed) are auto-adjusted, only when the user applies a plan. */
  pinned?: true;
  /** Its store's newest word: it comes later, in the store's own time. Such a line has no `observedAt`, as its price was the quick one. */
  later?: string;
  /** When the store said so. Not `observedAt`, or the old quick price would count again. */
  laterAt?: string;
};

const PRICE = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/;
export const paise = (inr: string) => Math.round(Number(inr) * 100);

/** A mark that can't be read counts as the most there can be: rather bought again by hand than paid twice. */
const mark = (opened: unknown) =>
  Number.isInteger(opened) &&
  (opened as number) >= 1 &&
  (opened as number) <= MAX_QUANTITY
    ? (opened as number)
    : MAX_QUANTITY;

function readMark(value: unknown): unknown {
  const row = value as (Partial<CartItem> & { released?: unknown }) | null;
  if (row?.opened === undefined) return value;
  const { released, uncertain, ...line } = row;
  return {
    ...line,
    ...(uncertain !== undefined && released !== true ? { uncertain } : {}),
    opened: mark(row.opened),
  };
}

/** A build that doesn't know `opened` would add such a line again, so it is saved as locked, and as released for this one. */
export function savedCart(items: readonly CartItem[]) {
  return JSON.stringify(
    items.map((item) =>
      item.opened && !needsReview(item)
        ? { ...item, uncertain: true, released: true }
        : item,
    ),
  );
}

/** What was deleted but may still be in a store's cart, or paid: how many, by the line's key. */
export type Marks = Readonly<Record<string, number>>;

export function parseMarks(raw: string | null): Marks {
  try {
    return Object.fromEntries(
      Object.entries(JSON.parse(raw ?? "{}")).map(([key, n]) => [key, mark(n)]),
    );
  } catch {
    return {};
  }
}

/** A mark outlives its line until the user has `answered` for the store. A line added again gets it back. */
export function keepMarks(
  before: readonly CartItem[],
  after: readonly CartItem[],
  marks: Marks,
  answered: readonly Provider[],
) {
  const deleted = before.flatMap(({ key, opened }) =>
    opened && !after.some((line) => line.key === key)
      ? [[key, opened] as const]
      : [],
  );
  const kept: Marks = Object.fromEntries(
    [...Object.entries(marks), ...deleted].filter(
      ([key]) => !answered.some((store) => key.startsWith(`${store}:`)),
    ),
  );
  const cart = after.map((line) => {
    const opened = kept[line.key];
    return line.opened || !opened ? line : { ...line, opened };
  });
  return { cart, marks: kept };
}

function validItem(value: unknown): value is CartItem {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const text = (field: unknown) =>
    typeof field === "string" && field.length > 0 && field.length <= 2048;
  const count = (field: unknown, min: number) =>
    Number.isInteger(field) &&
    (field as number) >= min &&
    (field as number) <= MAX_QUANTITY;
  return (
    (row.pin === undefined ||
      (typeof row.pin === "string" && confirmPin(row.pin) === row.pin)) &&
    (row.observedAt === undefined ||
      (typeof row.observedAt === "string" &&
        Number.isFinite(Date.parse(row.observedAt)))) &&
    (PROVIDERS as readonly unknown[]).includes(row.provider) &&
    text(row.key) &&
    row.key === `${row.provider}:${row.productId}` &&
    text(row.productUrl) &&
    pageProvider(row.productUrl as string) === row.provider &&
    (row.searchOnly === true
      ? validSearchItem(row)
      : row.searchOnly === undefined &&
        productPage(row.productUrl as string) &&
        !String(row.productId).startsWith("search-")) &&
    text(row.productId) &&
    text(row.label) &&
    (row.storeId === undefined || text(row.storeId)) &&
    (row.variant === undefined || typeof row.variant === "string") &&
    text(row.pack) &&
    typeof row.priceInr === "string" &&
    PRICE.test(row.priceInr) &&
    count(row.quantity, 1) &&
    count(row.added, 0) &&
    (row.uncertain === undefined || row.uncertain === true) &&
    (row.opened === undefined || count(row.opened, 1)) &&
    (row.pinned === undefined || row.pinned === true) &&
    (row.later === undefined ||
      (typeof row.later === "string" && LATER.test(row.later))) &&
    (row.laterAt === undefined ||
      (typeof row.laterAt === "string" &&
        Number.isFinite(Date.parse(row.laterAt)))) &&
    (row.imageUrl === undefined ||
      (text(row.imageUrl) && /^https:\/\//i.test(row.imageUrl as string)))
  );
}

function validSearchItem(row: Record<string, unknown>) {
  if (
    typeof row.label !== "string" ||
    typeof row.pack !== "string" ||
    row.label.length > 128 ||
    row.pack.length > 128
  )
    return false;
  const identity = searchIdentity(
    row.provider as Provider,
    row.label,
    row.pack,
  );
  return (
    !!identity &&
    identity.productId === row.productId &&
    identity.productUrl === row.productUrl
  );
}

export function cleanCartImage(item: CartItem): CartItem {
  if (item.imageUrl === undefined) return item;
  const { imageUrl, ...line } = item;
  const image = mediaUrl(item.provider, imageUrl);
  if (image === imageUrl) return item;
  return image ? { ...line, imageUrl: image } : line;
}

export function parseCart(
  raw: string | null,
  migrateImages?: (items: CartItem[]) => void,
): CartItem[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    const items = value.map(readMark).filter(validItem);
    if (!items.every((item) => item.pin === items[0]?.pin)) return [];
    const clean = items.map(cleanCartImage);
    if (
      items.length === value.length &&
      clean.some((item, i) => item !== items[i])
    )
      migrateImages?.(clean);
    return clean;
  } catch {
    return [];
  }
}

/** False when parseCart had to leave out something that is saved. */
export function readWhole(raw: string | null, items: readonly CartItem[]) {
  try {
    return raw === null || JSON.parse(raw).length === items.length;
  } catch {
    return false;
  }
}

export function addToCart(cart: readonly CartItem[], item: ReviewItem) {
  if (cart.some((entry) => entry.pin !== item.pin)) return [...cart];
  const key = `${item.provider}:${item.productId}`;
  if (cart.some((entry) => entry.key === key && needsReview(entry)))
    return [...cart];
  if (cart.some((entry) => entry.key === key))
    return setQuantity(
      item.pin
        ? cart.map((entry) => {
            if (entry.key !== key) return entry;
            const { later: _, laterAt: __, ...line } = entry;
            return {
              ...line,
              storeId: item.storeId,
              variant: item.variant,
              priceInr: item.priceInr,
              observedAt: item.observedAt,
            };
          })
        : cart,
      key,
      (cart.find((entry) => entry.key === key)?.quantity ?? 0) + 1,
    );
  const next: CartItem = {
    ...(item.pin ? { pin: item.pin, observedAt: item.observedAt } : {}),
    key,
    provider: item.provider,
    productUrl: item.productUrl,
    productId: item.productId,
    ...(item.searchOnly ? { searchOnly: true as const } : {}),
    label: item.label,
    storeId: item.storeId,
    variant: item.variant,
    pack: item.pack,
    priceInr: item.priceInr,
    quantity: 1,
    added: 0,
    ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
  };
  return validItem(next) ? [...cart, cleanCartImage(next)] : [...cart];
}

/** Keeps the lines but not the standing of their prices: the store's area changed, so only a refresh confirms them again. */
export function unconfirmPrices(
  cart: readonly CartItem[],
  change: { provider?: Provider; pin?: string },
): CartItem[] {
  return cart.map((entry) => {
    if (change.provider && entry.provider !== change.provider) return entry;
    const {
      observedAt: _,
      storeId: __,
      later: ___,
      laterAt: ____,
      ...line
    } = entry;
    return change.pin ? { ...line, pin: change.pin } : line;
  });
}

/** What a search says of the lines: later now, or quick again. Either way the old price no longer counts until a refresh. */
export function noteLater(
  cart: CartItem[],
  items: readonly ReviewItem[],
): CartItem[] {
  const next = cart.map((line): CartItem => {
    const offer = items.find(
      (item) =>
        `${item.provider}:${item.productId}` === line.key &&
        item.pin === line.pin &&
        (!line.storeId || item.storeId === line.storeId),
    );
    if (
      !offer ||
      (offer.later === line.later &&
        (!offer.later || offer.observedAt <= (line.laterAt ?? "")))
    )
      return line;
    const { observedAt: _, later: __, laterAt: ___, ...rest } = line;
    return offer.later
      ? { ...rest, later: offer.later, laterAt: offer.observedAt }
      : rest;
  });
  return next.some((line, i) => line !== cart[i]) ? next : cart;
}

export function setQuantity(
  cart: readonly CartItem[],
  key: string,
  quantity: number,
) {
  if (cart.some((entry) => entry.key === key && needsReview(entry)))
    return [...cart];
  if (quantity < 1) return cart.filter((entry) => entry.key !== key);
  return cart.map((entry) =>
    entry.key === key
      ? { ...entry, quantity: Math.min(MAX_QUANTITY, Math.floor(quantity)) }
      : entry,
  );
}

export function setPinned(
  cart: readonly CartItem[],
  key: string,
  pinned: boolean,
): CartItem[] {
  return cart.map((entry) => {
    if (entry.key !== key) return entry;
    const { pinned: _, ...rest } = entry;
    return pinned ? { ...rest, pinned: true as const } : rest;
  });
}

/** When each store's prices were last dropped. Lists and sheets may still hold some from before. */
export type Drops = Partial<Record<Provider, string>>;
export const dropped = (
  item: { provider: Provider; observedAt: string },
  drops: Drops,
) => item.observedAt <= (drops[item.provider] ?? "");

export function updatePrice(
  cart: readonly CartItem[],
  key: string,
  priceInr: string,
) {
  return PRICE.test(priceInr)
    ? cart.map((entry) => (entry.key === key ? { ...entry, priceInr } : entry))
    : [...cart];
}

export function needsReview(item: CartItem) {
  return !!item.uncertain || item.added > 0;
}

/** Whether only the user knows if this line was ordered. */
export function maybeOrdered(item: CartItem) {
  return needsReview(item) || !!item.opened;
}

export function openStore(cart: readonly CartItem[], provider: Provider) {
  // Never fewer than before: "Check cart" opens it without asking whether those were paid.
  return cart.map((entry) =>
    entry.provider === provider
      ? { ...entry, opened: Math.max(entry.quantity, entry.opened ?? 0) }
      : entry,
  );
}

export function clearStore(cart: readonly CartItem[], provider: Provider) {
  if (cart.some((entry) => entry.provider === provider && needsReview(entry)))
    return [...cart];
  return cart.filter((entry) => entry.provider !== provider);
}

/** `unsure`: not ordered, but perhaps in the store's cart. */
export type Decision = "empty" | "unsure" | "finished";

export function reconcileStore(
  cart: readonly CartItem[],
  provider: Provider,
  decision: Decision,
) {
  // The lock goes, the mark stays: thriftto asks before the next checkout and never adds these again.
  if (decision === "unsure")
    return cart.map((entry) => {
      if (entry.provider !== provider || !needsReview(entry)) return entry;
      const { uncertain: _, opened = 0, ...rest } = entry;
      return {
        ...rest,
        added: 0,
        opened: Math.max(entry.quantity, entry.added, opened),
      };
    });
  if (decision === "empty")
    return cart.map((entry) => {
      if (entry.provider !== provider) return entry;
      const { uncertain: _, opened: __, ...rest } = entry;
      return { ...rest, added: 0 };
    });
  // What was added to the list after checkout was opened isn't part of that order.
  return cart.flatMap((entry) => {
    if (entry.provider !== provider || !maybeOrdered(entry)) return [entry];
    const { opened = 0, ...rest } = entry;
    const quantity = entry.quantity - opened;
    return needsReview(entry) || quantity < 1 ? [] : [{ ...rest, quantity }];
  });
}

export function sections(cart: readonly CartItem[]) {
  return PROVIDERS.flatMap((provider) => {
    const items = cart.filter((entry) => entry.provider === provider);
    return items.length
      ? [
          {
            provider,
            items,
            subtotalPaise: items.reduce(
              (sum, entry) => sum + paise(entry.priceInr) * entry.quantity,
              0,
            ),
          },
        ]
      : [];
  });
}

export type AddResult =
  | { status: "progress"; added: number }
  | { status: "added"; added: number; readback?: true }
  | {
      status: "price_changed";
      added: number;
      priceInr: string;
      /** Our script proved that it said so before any tap. */
      untapped?: true;
    }
  | {
      status: "failed";
      observed?: number;
      added: number;
      reason:
        | "no_button"
        | "not_confirmed"
        | "price_unreadable"
        /** The store no longer marks it for quick delivery. */
        | "not_quick"
        /** Several cards show this name, size and price. */
        | "two_alike"
        /** The store asks which size first. */
        | "pick_size"
        | "timed_out"
        | "too_slow"
        | "not_deliverable"
        | "another_place"
        | "quantity_limit";
    }
  | { status: "attention"; reason: Attention; url: string };

const REASONS = [
  "no_button",
  "not_confirmed",
  "price_unreadable",
  "not_quick",
  "two_alike",
  "pick_size",
  "too_slow",
  "not_deliverable",
  "another_place",
  "quantity_limit",
] as const;
const PAGES = new Set(["login", "location", "captcha", "blocked"]);
const KEYS = new Set([
  "type",
  "status",
  "added",
  "priceInr",
  "reason",
  "page",
  "observed",
]);

export function settleAdd(job: Job, event: JobEvent): AddResult | undefined {
  if (job.kind !== "cart" || event.type === "loading") return undefined;
  if (event.type === "error")
    return {
      status: "attention",
      reason:
        event.reason === "blocked" || event.reason === "captcha"
          ? event.reason
          : "error",
      url: job.url,
    };
  if (pageProvider(event.url) !== job.provider || sensitivePath(event.url))
    return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(event.data);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const m = raw as Record<string, unknown>;
  if (
    m.type !== "thriftto-cart" ||
    Object.keys(m).some((key) => !KEYS.has(key))
  )
    return undefined;
  if (event.url !== job.url) {
    if (m.status === "attention" && new URL(event.url).pathname === "/login")
      return { status: "attention", reason: "login", url: job.url };
    return;
  }
  const added =
    Number.isInteger(m.added) &&
    (m.added as number) >= 0 &&
    (m.added as number) <= job.quantity
      ? (m.added as number)
      : undefined;
  if (added === undefined) return undefined;
  const seen =
    typeof m.priceInr === "string" && PRICE.test(m.priceInr)
      ? m.priceInr
      : undefined;
  if (
    m.status === "progress" &&
    added > 0 &&
    added < job.quantity &&
    seen &&
    paise(seen) === paise(job.priceInr)
  )
    return { status: "progress", added };
  if (m.status === "attention" && PAGES.has(String(m.page)))
    return { status: "attention", reason: m.page as Attention, url: event.url };
  const reason = REASONS.find((known) => known === m.reason);
  if (m.status === "failed" && reason)
    return {
      status: "failed",
      added,
      reason,
      ...(typeof m.observed === "number" &&
      Number.isInteger(m.observed) &&
      m.observed >= 0 &&
      m.observed < 100
        ? { observed: m.observed }
        : {}),
    };
  if ((m.status === "price_changed" || m.status === "added") && seen) {
    if (paise(seen) !== paise(job.priceInr))
      return {
        status: "price_changed",
        added,
        priceInr: seen,
        ...(m.status === "price_changed" && !added && event.untapped
          ? { untapped: true }
          : {}),
      };
    if (m.status === "added" && added === job.quantity)
      return event.readback
        ? { status: "added", added, readback: true }
        : { status: "added", added };
    return { status: "failed", added, reason: "not_confirmed" };
  }
  return undefined;
}

/** Hidden cart pages load their product page once; later product pages are blocked so a script never runs twice. */
export function cartNavigation(url: string, loaded: boolean) {
  if (sensitivePath(url) || navigationDecision(url, true) !== "load")
    return false;
  return !loaded || !productPage(url);
}

/** Amazon Now's search adds one of a product, and thriftto can't add more there: the user does. */
export const byHand = (item: CartItem) =>
  item.provider === "amazon-now" && item.quantity !== 1;

export type Outcome = { item: CartItem; result: AddResult | undefined };

export function startCheckout(options: {
  provider: Provider;
  offers?: readonly ReviewItem[];
  cart: readonly CartItem[];
  connected: readonly Provider[];
  mount: (active: readonly Job[]) => void;
  update: (item: CartItem, result: AddResult) => void;
  done: (outcomes: Outcome[]) => void;
  timers?: Parameters<typeof runJobs>[0]["timers"];
}) {
  const items = options.cart.filter(
    (entry) =>
      entry.provider === options.provider &&
      !entry.uncertain &&
      entry.quantity > entry.added,
  );
  if (
    !options.connected.includes(options.provider) ||
    (items.length > 0 && items.every(byHand))
  ) {
    options.done(items.map((item) => ({ item, result: undefined })));
    return undefined;
  }
  const jobs = items.map((item) => {
    const offer = options.offers?.find(
      (row) =>
        row.provider === item.provider &&
        row.productId === item.productId &&
        row.pack === item.pack &&
        row.pin === item.pin,
    );
    // After a restart the offer is gone. Amazon's own product page is not Amazon Now's, and Zepto's has no card to press, so their search is asked again.
    const listing =
      item.quantity !== 1
        ? undefined
        : ((offer && listingFor(offer)) ??
          (item.provider === "amazon-now"
            ? nowListing(`${item.label} ${item.pack}`)
            : item.provider === "zepto"
              ? searchUrl("zepto", item.label)
              : undefined));
    return {
      id: item.key,
      kind: "cart" as const,
      provider: item.provider,
      // A saved search-only item keeps the address it was saved under: the page writes it its own way.
      url:
        listing ??
        (item.searchOnly ? asAddress(item.productUrl) : item.productUrl),
      productId: item.productId,
      pack: item.pack,
      ...(listing ? { label: item.label } : {}),
      ...(item.searchOnly ? { searchOnly: true as const } : {}),
      quantity: item.quantity - item.added,
      priceInr: item.priceInr,
    };
  });
  const byKey = new Map(items.map((item) => [item.key, item]));
  let active: Job | undefined;
  let confirmed = 0;
  /** The page has the script, so a tap is possible. */
  let started = false;
  const run = runJobs<AddResult>({
    jobs,
    parallel: 1,
    // Their products may come long after the page: the script waits for them and says when it gives up.
    patient: ["instamart", "bigbasket", "jiomart"].includes(options.provider),
    timeoutMs: jobs.reduce(
      (ms, job) => Math.max(ms, 24_000 + 6000 * job.quantity),
      ITEM_TIMEOUT_MS,
    ),
    mount: (jobs) => {
      active = jobs[0];
      confirmed = 0;
      started = false;
      options.mount(jobs);
    },
    settle: (job, event) => {
      if (event.type !== "error") started = true;
      const result = settleAdd(job, event);
      if (result?.status === "progress") {
        const item = byKey.get(job.id);
        if (item && result.added === confirmed + 1) {
          confirmed = result.added;
          options.update(item, result);
        }
        return;
      }
      if (
        result &&
        confirmed &&
        result.status !== "added" &&
        result.status !== "attention"
      )
        return {
          status: "failed",
          reason: "not_confirmed",
          added: confirmed,
          ...(result.status === "failed" && result.observed !== undefined
            ? { observed: result.observed }
            : {}),
        };
      return result;
    },
    timeout: () => ({
      status: "failed",
      added: confirmed,
      reason: started ? "timed_out" : "too_slow",
    }),
    abort: (result) => result.status === "attention",
    update: (job, result) => {
      const item = byKey.get(job.id);
      if (item) options.update(item, result);
    },
    done: (results) =>
      options.done(
        items.map((item) => ({ item, result: results.get(item.key) })),
      ),
    ...(options.timers ? { timers: options.timers } : {}),
  });
  return {
    event: run.event,
    cancel() {
      const item = active && byKey.get(active.id);
      if (item)
        options.update(item, {
          status: "failed",
          reason: "not_confirmed",
          added: confirmed,
        });
      run.cancel();
    },
  };
}

/** The page gave up before any tap, so the line stays free to try again. */
export function untouched(result: AddResult | undefined) {
  // The word of the page alone isn't enough here: it could say so after a tap.
  if (result?.status === "price_changed") return !!result.untapped;
  return (
    result?.status === "failed" &&
    result.added === 0 &&
    [
      "too_slow",
      "price_unreadable",
      "not_quick",
      "two_alike",
      "pick_size",
      "another_place",
    ].includes(result.reason)
  );
}
