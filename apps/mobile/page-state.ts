import { interruption } from "./address-search";
import { capturePath } from "./paths";

export type Page = "ok" | "login" | "location" | "captcha" | "blocked";

/** `settled`: the whole wait passed. `ended`: this is the last look, even if the wait was cut short. */
export function pageState(
  found: number,
  settled = false,
  ended = settled,
): Page {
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
  if (
    !found &&
    settled &&
    location.pathname === "/instamart/search" &&
    /\blog in\b[\s\S]*\blog in\b/.test(text)
  )
    return "login";
  // Instamart wants its address looked at again before it shows products.
  if (
    !found &&
    ended &&
    location.pathname === "/instamart/search" &&
    /\bre-?check your (?:delivery )?address\b[^.]{0,30}\bdeliver/.test(text)
  )
    return "location";
  if (
    !found &&
    /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/.test(
      text,
    )
  )
    return "location";
  return "ok";
}
