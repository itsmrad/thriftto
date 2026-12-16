import {
  blinkitSearchCard,
  instamartSearchCard,
  packText,
  parseInr,
  productIdFromUrl,
} from "@thriftto/capture";
import { pageState } from "./page-state";
import { sensitivePath } from "./paths";
import { parserFor } from "./store-parser";

type CartWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoCart?: unknown;
};

/** shortcut: ADD and + controls are found by visible label text; unverified on every store until a phone test. */
const ADD =
  /^(?:add|add to cart|add to basket|add to bag|add item|add item to cart)$/i;
const PLUS =
  /^(?:\+|increase(?: quantity)?|increment|add one(?: more)?|plus)$/i;
const SETTLE_MS = 8000;
const CONFIRM_MS = 3000;

const view = window as CartWindow;
const params = view.__thrifttoCart as
  | {
      productId: string;
      pack: string;
      quantity: number;
      priceInr: string;
      searchOnly?: true;
    }
  | undefined;
const paise = (inr: string) => Math.round(Number(inr) * 100);
let added = 0;
const url = new URL(location.href);
const originalDocument = document;
function active() {
  return (
    document === originalDocument &&
    location.href === url.href &&
    !sensitivePath(location.href)
  );
}

function post(message: Record<string, unknown>) {
  view.ReactNativeWebView?.postMessage(
    JSON.stringify({ type: "thriftto-cart", ...message }),
  );
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until<T>(check: () => T | undefined, ms: number) {
  const started = Date.now();
  for (;;) {
    if (!active()) return;
    const value = check();
    if (value !== undefined || Date.now() - started >= ms) return value;
    await sleep(250);
  }
}

function label(el: Element) {
  return (el.getAttribute("aria-label") || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
}

function visible(el: Element) {
  const box = el.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  const style = getComputedStyle(el);
  return (
    style.visibility !== "hidden" &&
    style.display !== "none" &&
    !(el as HTMLButtonElement).disabled &&
    el.getAttribute("aria-disabled") !== "true"
  );
}

function searchCard(id: string) {
  if (
    url.origin === "https://www.swiggy.com" &&
    url.pathname === "/instamart/search" &&
    location.href === url.href
  )
    return instamartSearchCard(document, id);
  if (
    url.origin !== "https://blinkit.com" ||
    !/^\/s\/?$/.test(url.pathname) ||
    location.href !== url.href
  )
    return;
  return blinkitSearchCard(document, url, id);
}

const IDS = ["data-product-id", "data-variant-id", "data-pvid"];
const PRODUCT = IDS.map((attr) => `[${attr}]`).join(",");

function productCard(id: string) {
  const rows = parserFor(url)?.(document, url).filter(
    (row) => row.productId === id,
  );
  const row = rows?.[0];
  if (
    !row ||
    rows?.length !== 1 ||
    !row.available ||
    productIdFromUrl(row.provider, url.href) !== id
  )
    return;
  const cards = [...document.querySelectorAll(PRODUCT)].filter((el) =>
    IDS.some((attr) => el.getAttribute(attr) === id),
  );
  const element = cards[0];
  if (
    !element ||
    cards.length !== 1 ||
    element.querySelector(`${PRODUCT},a[href],article,section,form`) ||
    element.parentElement?.closest(PRODUCT) ||
    IDS.some(
      (attr) => element.hasAttribute(attr) && element.getAttribute(attr) !== id,
    )
  )
    return;
  const fields = [...element.querySelectorAll("*")].filter(
    (el) => !el.childElementCount,
  );
  const prices = fields.filter((el) => el.textContent?.includes("₹"));
  const packs = fields.filter((el) => packText(el.textContent));
  const price = prices[0];
  const pack = packs[0];
  if (
    prices.length !== 1 ||
    !price ||
    !visible(price) ||
    paise(parseInr(price.textContent) ?? "") !== paise(row.priceInr) ||
    packs.length !== 1 ||
    !pack ||
    !visible(pack) ||
    pack.textContent?.trim() !== row.pack ||
    row.pack !== params?.pack
  )
    return;
  return { element, priceInr: row.priceInr };
}

function target(id: string) {
  if (!active()) return;
  const card = params?.searchOnly ? searchCard(id) : productCard(id);
  if (!card) return;
  const { element, priceInr } = card;
  if (
    /out of stock|sold out|unavailable|not available|notify me|sponsored|\bmrp\b/i.test(
      element.textContent ?? "",
    )
  )
    return;
  const buttons = [
    ...element.querySelectorAll<HTMLElement>('button,[role="button"]'),
  ].filter((el) => ADD.test(label(el)) || PLUS.test(label(el)));
  const button = buttons[0];
  if (
    buttons.length !== 1 ||
    !button ||
    !visible(button) ||
    button.closest(
      "a[href], [hidden], [aria-hidden=true], [inert], [aria-disabled=true]",
    )
  )
    return;
  const box = button.parentElement;
  if (
    !box ||
    (!params?.searchOnly && box !== element && box.parentElement !== element)
  )
    return;
  const counts = [...box.querySelectorAll("*")].filter(
    (el) => !el.childElementCount && /^\d+$/.test(el.textContent?.trim() ?? ""),
  );
  const quantity = counts[0];
  const count = Number(quantity?.textContent);
  if (ADD.test(label(button))) {
    if (!counts.length) return { button, count: 0, priceInr };
  } else if (
    counts.length === 1 &&
    quantity &&
    visible(quantity) &&
    quantity.parentElement === box &&
    count > 0 &&
    count < 100
  )
    return { button, count, priceInr };
}

async function run(id: string, quantity: number, expected: string) {
  const ready = await until(() => {
    if (pageState(0) !== "ok") return "blocked";
    return target(id);
  }, SETTLE_MS);
  if (!active()) return;
  const page = pageState(0);
  if (page !== "ok") return post({ status: "attention", page, added: 0 });
  if (!ready || ready === "blocked")
    return post({ status: "failed", reason: "price_unreadable", added: 0 });
  const seen = ready.priceInr;
  if (ready.count !== 0)
    return post({ status: "failed", reason: "not_confirmed", added: 0 });
  if (paise(seen) !== paise(expected))
    return post({ status: "price_changed", added: 0, priceInr: seen });
  let before = ready.count;
  while (added < quantity) {
    const current = target(id);
    if (
      !current ||
      current.count !== before ||
      paise(current.priceInr) !== paise(expected)
    )
      return post({ status: "failed", reason: "not_confirmed", added });
    if (!active()) return;
    current.button.click();
    const after = await until(() => {
      const next = target(id);
      return next && next.count !== before ? next : undefined;
    }, CONFIRM_MS);
    if (
      !after ||
      after.count !== before + 1 ||
      paise(after.priceInr) !== paise(expected)
    )
      return post({ status: "failed", reason: "not_confirmed", added });
    before = after.count;
    added += 1;
    if (added < quantity) post({ status: "progress", added, priceInr: seen });
  }
  post({ status: "added", added, priceInr: seen });
}

if (
  !sensitivePath(location.href) &&
  params &&
  /^[\w-]{1,64}$/.test(params.productId) &&
  (params.searchOnly === true) === params.productId.startsWith("search-") &&
  Number.isInteger(params.quantity) &&
  params.quantity > 0 &&
  params.quantity <= 10 &&
  /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(params.priceInr)
) {
  const start = () =>
    void run(params.productId, params.quantity, params.priceInr).catch(() =>
      post({ status: "failed", reason: "not_confirmed", added }),
    );
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
}
