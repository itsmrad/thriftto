import { capturePath } from "./paths";

export type Page = "ok" | "login" | "location" | "captcha" | "blocked";

export function pageState(found: number, settled = false): Page {
  if (
    /^\/(?:login|signin|sign-in|ap\/signin|account\/login)\/?$/i.test(
      location.pathname,
    )
  )
    return "login";
  if (!capturePath(location.href)) return "blocked";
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
    /access denied|request blocked|403 forbidden|you have been blocked/.test(
      text,
    )
  )
    return "blocked";
  if (
    document.querySelector(
      'iframe[src*="captcha"], iframe[src*="challenge"], [id*="captcha" i], [class*="captcha" i]',
    ) ||
    /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic/.test(
      text,
    )
  )
    return "captcha";
  if (
    !found &&
    (document.querySelector(
      'input[type="password"], input[autocomplete="one-time-code"]',
    ) ||
      (settled &&
        location.pathname === "/instamart/search" &&
        /\blog in\b[\s\S]*\blog in\b/.test(text)))
  )
    return "login";
  if (
    !found &&
    /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/.test(
      text,
    )
  )
    return "location";
  return "ok";
}
