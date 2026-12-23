import { interruption } from "./address-search";
import { capturePath } from "./paths";

/** "covered" stays inside the page: the app hears that the store couldn't be checked. */
export type Page =
  "ok" | "login" | "location" | "captcha" | "blocked" | "covered";

/** The page's own words that it shows nothing without a sign-in. An offer, as for saved addresses, is none. */
export const signInWall =
  /\b(?:log|sign)[- ]?in (?:or (?:sign|log)[- ]?(?:up|in) )?to (?:continue|proceed|(?:see|view|check) (?:the |our |all )?(?:prices?|products?|items?|results))\b/i;

export const addressPrompt =
  /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/i;

/** `ended`: this is the last look. */
export function pageState(found: number, ended = false): Page {
  if (
    /^\/(?:login|signin|sign-in|ap\/signin|account\/login)\/?$/i.test(
      location.pathname,
    )
  )
    return "login";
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
  if (
    !found &&
    /access denied|request blocked|403 forbidden|you have been blocked/.test(
      text,
    )
  )
    return "blocked";
  if (
    /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic/.test(
      text,
    )
  )
    return "captcha";
  // Instamart wants its address looked at again before it shows products.
  if (
    !found &&
    ended &&
    location.pathname === "/instamart/search" &&
    /\bre-?check your (?:delivery )?address\b[^.]{0,30}\bdeliver/.test(text)
  )
    return "location";
  if (!found && addressPrompt.test(text)) return "location";
  return "ok";
}
