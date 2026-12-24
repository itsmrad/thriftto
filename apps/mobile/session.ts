import type { Provider } from "./capture.ts";

/** Signed in needs proof and a sign-in control always wins. "unclear" is an
 * account control that proves neither: it takes the old label away. */
export type Session = "signed-in" | "guest" | "unclear";

export const accountPages: Partial<Record<Provider, string>> = {
  blinkit: "https://blinkit.com/account",
  zepto: "https://www.zepto.com/account",
  jiomart: "https://www.jiomart.com/profile",
  bigbasket: "https://www.bigbasket.com/member/myaccount-menu/",
  "flipkart-minutes": "https://www.flipkart.com/my-account",
  "amazon-now": "https://www.amazon.in/",
};

const minutesChip =
  '[data-testid="account-chip"],a[href="/account/"],a[href^="/account/?"]';

/** Each store's account control, for a guest and for a user. */
export const controls: Record<Provider, string> = {
  blinkit: '[class*="ProfileButton__Text"]',
  zepto: '[data-testid="login-btn"],[data-testid="account-btn"]',
  instamart:
    '[data-testid="profile"],[data-testid="login"],[data-testid="profile-button"]',
  bigbasket:
    '[data-testid="loginButton"],[data-testid="userMenu"],[class*="LoginButton"]',
  jiomart:
    '[class*="Header__user"],[class*="Header__login"],[data-testid="user-profile"]',
  "amazon-now":
    "#nav-link-accountList,#nav-button-avatar,#nav-greeting,#nav-link-accountList-nav-line-1,#nav-logobar-greeting",
  "flipkart-minutes": `${minutesChip},a[href^="/account/login"]`,
};

/**
 * Amazon's phone page shows a user as "<name> ›" on its own account control. The arrow, and nothing but a name before
 * it, tell it from a button; a sign-in in words we don't read still leads to the sign-in page.
 */
function namedLine(el: Element, text: string) {
  const path = el.closest("a[href]")?.getAttribute("href")?.split(/[?#]/)[0];
  return (
    /^\p{L}[\p{L}\p{M}\s.'’-]{0,60}[›»>→]$/u.test(text) &&
    !/\b(?:account|profile|orders?|lists?|sign|log|login|signin|register|join|guest|user|customer|hello|hi|hey|welcome|menu|cart|start|here|new|more|all|see|view|open|app|help|prime)\b/i.test(
      text,
    ) &&
    !/sign-?in|log-?in|register|\/claim/i.test(path ?? "")
  );
}

export function observeSession(
  doc: Document,
  provider: Provider,
  accountPage = false,
  /** Ask only the account control, where a sign-in beside a name proves neither. */
  controlOnly = false,
  /** An element whose own mark as hidden says nothing: a store's whole page behind its open window. */
  behind?: Element | null,
): Session | undefined {
  let signed = false;
  let guest = false;
  let account = false;
  // Words on the account control beyond the plain ones, perhaps a name.
  let named = false;
  let edit = false;
  let addresses = false;
  const candidates = new Set(
    doc.querySelectorAll<HTMLElement>(
      controlOnly
        ? controls[provider]
        : `${controls[provider]},header a,nav [aria-label],button,[role="button"]`,
    ),
  );
  if (accountPage) {
    for (const el of doc.querySelectorAll<HTMLElement>("a,div,span,p,li"))
      if (
        !el.closest("form") &&
        (!el.children.length ||
          /^(?:log ?out|sign ?out)$/i.test(el.textContent?.trim() ?? ""))
      )
        candidates.add(el);
  }
  if (provider === "flipkart-minutes") {
    for (const profile of doc.querySelectorAll('ul > a[href^="/account/?"]')) {
      const chip = profile.parentElement?.previousElementSibling;
      if (chip?.tagName === "DIV") candidates.add(chip as HTMLElement);
    }
  }
  for (const el of candidates) {
    const hidden = el.closest('[aria-hidden="true"]');
    if (
      el.closest("footer,[hidden],[inert]") ||
      (hidden && hidden !== behind) ||
      !el.getBoundingClientRect
    )
      continue;
    const rect = el.getBoundingClientRect();
    if (
      !rect.width ||
      !rect.height ||
      el.checkVisibility?.({
        opacityProperty: true,
        visibilityProperty: true,
      }) === false
    )
      continue;
    // biome-ignore lint/performance/useDomNodeTextContent: only what the page shows.
    const text = (el.getAttribute("aria-label") || el.innerText || "")
      .replace(/\s+/g, " ")
      .trim();
    const label = text
      // "Sign in ›" is a sign-in link too.
      .replace(/[\s›»>→]+$/, "")
      .trim();
    if (accountPage && provider === "flipkart-minutes") {
      if (/^edit profile$/i.test(label)) edit = true;
      if (/^saved addresses$/i.test(label)) addresses = true;
    }
    // Flipkart's account button can be a bare DIV above its menu.
    const accountChip =
      provider === "flipkart-minutes" &&
      el.nextElementSibling?.matches("ul") &&
      el.nextElementSibling.querySelector('a[href^="/account/?"]');
    if (
      /^(?:hello,?\s*)?(?:log ?in|sign ?in)(?:\s*(?:\/|or)\s*(?:sign ?up|register))?(?: account & lists)?$|^login to see saved addresses$/i.test(
        label,
      )
    )
      guest = true;
    else if (/^(?:log ?out|sign ?out)$/i.test(label)) signed = true;
    else if (
      provider === "amazon-now" &&
      el.matches(controls[provider]) &&
      ((/^hello,\s*\S/i.test(label) &&
        !/sign[ -]?in|log ?in|guest/i.test(label)) ||
        namedLine(el, text))
    )
      signed = true;
    // A guest may see any other account button or link too.
    else if (
      accountChip ||
      el.matches(controls[provider]) ||
      /^(?:(?:my|your) )?(?:account|profile|orders)$/i.test(label)
    ) {
      account = true;
      named ||=
        !!label &&
        !/^(?:(?:my|your) )?(?:account|profile|orders)(?: & lists)?$/i.test(
          label,
        );
    }
  }
  signed ||= edit && addresses;
  if (guest) return controlOnly && (signed || named) ? "unclear" : "guest";
  if (signed) return "signed-in";
  return account ? "unclear" : undefined;
}
