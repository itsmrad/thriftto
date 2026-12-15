import { blinkitSearchCard, instamartSearchCard } from "@thriftto/capture";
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
  | { productId: string; quantity: number; priceInr: string; searchOnly?: true }
  | undefined;
const paise = (inr: string) => Math.round(Number(inr) * 100);
let added = 0;
const url = new URL(location.href);

function post(message: Record<string, unknown>) {
  view.ReactNativeWebView?.postMessage(
    JSON.stringify({ type: "thriftto-cart", ...message }),
  );
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until<T>(check: () => T | undefined, ms: number) {
  const started = Date.now();
  for (;;) {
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

function forThisProduct(el: Element, id: string) {
  const link = el.closest("a[href]");
  return !link || (link.getAttribute("href") ?? "").toLowerCase().includes(id);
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

function control(match: RegExp, id: string) {
  if (sensitivePath(location.href)) return;
  if (params?.searchOnly) {
    const found = searchCard(id);
    if (!found) return;
    const buttons = [
      ...found.element.querySelectorAll<HTMLElement>('button,[role="button"]'),
    ].filter((el) => match.test(label(el)) && visible(el));
    return buttons.length === 1 ? buttons[0] : undefined;
  }
  return [...document.querySelectorAll('button, [role="button"]')].find(
    (el) => match.test(label(el)) && visible(el) && forThisProduct(el, id),
  ) as HTMLElement | undefined;
}

function count(id: string) {
  const plus = control(PLUS, id);
  const box = plus?.parentElement;
  if (!box) return control(ADD, id) ? 0 : undefined;
  for (const el of box.querySelectorAll("*")) {
    const text = (el.childElementCount ? "" : (el.textContent ?? "")).trim();
    if (/^\d{1,2}$/.test(text)) return Number(text);
  }
  return undefined;
}

function price(id: string) {
  try {
    if (params?.searchOnly) return searchCard(id)?.priceInr;
    return parserFor(url)?.(document, url).find(
      (row) => row.productId.toLowerCase() === id,
    )?.priceInr;
  } catch {
    return undefined;
  }
}

async function clickOnce(id: string, before: number) {
  const button = before === 0 ? control(ADD, id) : control(PLUS, id);
  if (
    !button ||
    (params?.searchOnly && paise(price(id) ?? "0") !== paise(params.priceInr))
  )
    return false;
  button.click();
  return (
    (await until(() => {
      const now = count(id);
      return now !== undefined && now > before ? true : undefined;
    }, CONFIRM_MS)) ?? false
  );
}

async function run(id: string, quantity: number, expected: string) {
  const ready = await until(() => {
    if (pageState(0) !== "ok") return "blocked";
    return control(ADD, id) || control(PLUS, id) ? "ready" : undefined;
  }, SETTLE_MS);
  const page = pageState(0);
  if (page !== "ok") return post({ status: "attention", page, added: 0 });
  const seen = price(id);
  if (!seen)
    return post({ status: "failed", reason: "price_unreadable", added: 0 });
  if (paise(seen) !== paise(expected))
    return post({ status: "price_changed", added: 0, priceInr: seen });
  if (!ready)
    return post({
      status: "failed",
      reason: "no_button",
      added: 0,
      priceInr: seen,
    });
  let retried = false;
  while (added < quantity) {
    const before = count(id) ?? 0;
    if (before > 0 && added === 0 && !control(PLUS, id))
      return post({
        status: "failed",
        reason: "no_button",
        added,
        priceInr: seen,
      });
    if (!(await clickOnce(id, before))) {
      if (params?.searchOnly || retried || (count(id) ?? 0) !== before)
        return post({
          status: "failed",
          reason: "not_confirmed",
          added,
          priceInr: seen,
        });
      retried = true;
      continue;
    }
    added += 1;
  }
  post({ status: "added", added, priceInr: price(id) ?? seen });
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
    void run(
      params.productId.toLowerCase(),
      params.quantity,
      params.priceInr,
    ).catch(() => post({ status: "failed", reason: "not_confirmed", added }));
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
}
