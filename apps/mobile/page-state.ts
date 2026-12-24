import { interruption, wording } from "./address-search";
import { covers, dialogs, measurable, shown, visible } from "./cover";
import { capturePath } from "./paths";
import { stopWords } from "./stop-words";

/** "covered" stays inside the page: the app hears that the store couldn't be checked. */
export type Page =
  "ok" | "login" | "location" | "captcha" | "blocked" | "covered";

const shoppingWall =
  /\b(?:log|sign)[- ]?in (?:or (?:sign|log)[- ]?(?:up|in) )?to continue shopping\b/i;
/**
 * The words that Instamart's search shows a guest in place of products (seen 23 Dec 2026). Elsewhere, and in a
 * header, a cart or a bar, the same words are only an offer. Ask only where no product was found by the last look.
 */
export function instamartWall() {
  if (location.pathname !== "/instamart/search") return false;
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden words.
  const text = (el: HTMLElement) => el.innerText ?? el.textContent ?? "";
  if (/no results|nothing found/i.test(text(document.body))) return false;
  const holds = shown("body *").filter((el) => shoppingWall.test(text(el)));
  return holds.some((el) => {
    // The innermost box with all of the words.
    if (holds.some((other) => other !== el && el.contains(other))) return false;
    if (
      el.closest(`header,nav,footer,aside,[data-testid*="cart" i],${dialogs}`)
    )
      return false;
    if (el.checkVisibility?.({ opacityProperty: true }) === false) return false;
    for (let up: Element | null = el; up; up = up.parentElement)
      if (
        typeof getComputedStyle === "function" &&
        /fixed|sticky/.test(getComputedStyle(up).position) &&
        !covers(up)
      )
        return false;
    return true;
  });
}

export const addressPrompt =
  /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/i;

/**
 * JioMart's own question for a place (its words were seen 23 Dec 2026). Behind it stand products of a place that
 * JioMart chose by itself, so they say nothing about the user's. A closed one may wait beside the screen.
 */
function jiomartAsks() {
  if (!/(^|\.)jiomart\.com$/.test(location.hostname)) return false;
  // biome-ignore lint/performance/useDomNodeTextContent: Ignore hidden words.
  const text = document.body?.innerText ?? "";
  if (!/select your location/i.test(text) || !/select manually/i.test(text))
    return false;
  return [...document.querySelectorAll<HTMLElement>("body *")].some((el) => {
    if (!/^\s*select manually\s*$/i.test(el.textContent ?? "") || !visible(el))
      return false;
    if (el.checkVisibility?.({ opacityProperty: true }) === false) return false;
    if (!measurable()) return true;
    const box = el.getBoundingClientRect();
    return (
      box.bottom > 0 &&
      box.top < innerHeight &&
      box.right > 0 &&
      box.left < innerWidth
    );
  });
}

/** What lies over JioMart's page and speaks of a place, in our own words, for the development log. Only its own question is sure to wait for the user. */
export function jiomartWindow() {
  if (jiomartAsks()) return "question";
  const text = shown(dialogs).map(wording).join(" ");
  if (/\b(?:get|open|download|install|use)\b[^.!?]{0,20}\bapp\b/i.test(text))
    return "advert";
  return addressPrompt.test(text) ||
    /\b(?:use|enable|allow|share)\b[^.!?]{0,20}\blocation\b/i.test(text)
    ? "place"
    : "other";
}

/** `ended`: this is the last look. */
export function pageState(found: number, ended = false): Page {
  if (
    /^\/(?:login|signin|sign-in|ap\/signin|account\/login)\/?$/i.test(
      location.pathname,
    )
  )
    return stopWords() ?? "login";
  if (!capturePath(location.href)) return "blocked";
  const gate = interruption();
  if (gate) return gate;
  // biome-ignore lint/performance/useDomNodeTextContent: hidden templates and inline scripts contain location prompts.
  const text = (document.body?.innerText ?? "")
    .slice(0, 50_000)
    .toLowerCase()
    // BigBasket shows this hint above its results even with a location set; it does not block the page.
    .replaceAll(
      "select location to view product availability in your area",
      "",
    );
  if (
    !found &&
    location.pathname === "/instamart/search" &&
    /we['’]ll be back shortly/.test(text)
  )
    return "blocked";
  const stop = stopWords(!!found);
  if (stop) return stop;
  // Instamart wants its address looked at again before it shows products.
  if (
    !found &&
    ended &&
    location.pathname === "/instamart/search" &&
    /\bre-?check your (?:delivery )?address\b[^.]{0,30}\bdeliver/.test(text)
  )
    return "location";
  if (!found && addressPrompt.test(text)) return "location";
  if (found && jiomartAsks()) return "location";
  return "ok";
}
