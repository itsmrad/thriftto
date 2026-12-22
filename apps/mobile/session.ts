import type { Provider } from "./capture.ts";

/** Signed in needs proof; a sign-in control or page always wins. "unclear" is no longer produced. */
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

const controls: Record<Provider, string> = {
  blinkit: '[class*="ProfileButton__Text"]',
  zepto: '[data-testid="login-btn"],[data-testid="account-btn"]',
  instamart:
    '[data-testid="profile"],[data-testid="login"],[data-testid="profile-button"]',
  bigbasket:
    '[data-testid="loginButton"],[data-testid="userMenu"],[class*="LoginButton"]',
  jiomart:
    '[class*="Header__user"],[class*="Header__login"],[data-testid="user-profile"]',
  "amazon-now":
    '#nav-link-accountList,#nav-button-avatar,#nav-greeting,#nav-link-accountList-nav-line-1,#nav-logobar-greeting,form[name="signIn"]',
  "flipkart-minutes": `${minutesChip},a[href^="/account/login"]`,
};

export function observeSession(
  doc: Document,
  provider: Provider,
  accountPage = false,
): Session | undefined {
  let signed = false;
  let guest = false;
  let edit = false;
  let addresses = false;
  const candidates = new Set(
    doc.querySelectorAll<HTMLElement>(
      `${controls[provider]},header a,nav [aria-label],button,[role="button"]`,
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
    if (
      el.closest('footer,[hidden],[inert],[aria-hidden="true"]') ||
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
    const label = (el.getAttribute("aria-label") || el.innerText || "")
      .replace(/\s+/g, " ")
      // "Sign in ›" is a sign-in link too.
      .replace(/[\s›»>→]+$/, "")
      .trim();
    if (accountPage && provider === "flipkart-minutes") {
      if (/^edit profile$/i.test(label)) edit = true;
      if (/^saved addresses$/i.test(label)) addresses = true;
    }
    const accountChip =
      provider === "flipkart-minutes" &&
      (el.matches(minutesChip) ||
        (el.nextElementSibling?.matches("ul") &&
          el.nextElementSibling.querySelector('a[href^="/account/?"]')));
    if (
      el.matches('form[name="signIn"]') ||
      /^(?:hello,?\s*)?(?:log ?in|sign ?in)(?:\s*(?:\/|or)\s*(?:sign ?up|register))?(?: account & lists)?$|^login to see saved addresses$/i.test(
        label,
      )
    )
      guest = true;
    else if (/^(?:log ?out|sign ?out)$/i.test(label)) signed = true;
    else if (
      accountChip &&
      label &&
      !/guest|sign ?in|log ?in|^(?:(?:my|your) )?(?:account|profile)$/i.test(
        label,
      )
    )
      signed = true;
    else if (el.matches(controls[provider])) {
      if (provider === "amazon-now") {
        // Only a greeting by name: the avatar is there for guests too.
        if (
          /^hello,\s*\S/i.test(label) &&
          !/sign ?in|log ?in|guest/i.test(label)
        )
          signed = true;
      } else if (
        (provider !== "flipkart-minutes" &&
          /^(?:my account|my profile|my orders)$/i.test(label)) ||
        (provider === "jiomart" &&
          /^hi,\s*\S/i.test(label) &&
          !/guest|log ?in|sign ?in/i.test(label)) ||
        (provider === "blinkit" && /^account$/i.test(label)) ||
        (provider === "instamart" &&
          /^profile$/i.test(label) &&
          el.matches('[data-testid="profile"]'))
      )
        signed = true;
    }
  }
  signed ||= edit && addresses;
  return guest ? "guest" : signed ? "signed-in" : undefined;
}
