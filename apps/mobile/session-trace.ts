import type { Provider } from "./capture";
import { logTrace, traceLine } from "./location-trace.ts";

/** What a control near the top of the page is for. Only how many there are leaves the page. */
const kinds = {
  signIn:
    /^(?:sign ?(?:in|up)|log ?in|login to see saved addresses|login or signup|guest)$/i,
  signOut: /^(?:sign|log) ?out$/i,
  account:
    /^(?:(?:my |your )?(?:account|orders|profile)|account & lists|user|profile icon|profile button|account menu)$/i,
  hello: /^(?:hi|hello|welcome)[, !]/i,
  delivery:
    /^(?:(?:deliver(?:y|ing)? to|delivery in)\b|(?:(?:select )?location|delivery address|change address)$)/i,
};
const accountShape = {
  controls: "count",
  signIn: "count",
  signOut: "count",
  account: "count",
  hello: "count",
  delivery: "count",
} as const;

export function sessionTrace(doc: Document) {
  const nodes = doc.querySelectorAll<HTMLElement>(
    'header,nav,button,a,[aria-label],[role=button],[data-testid],[class*="profile" i],[class*="account" i],[class*="login" i],[class*="user" i],[class*="location" i],[class*="address" i],span,p',
  );
  const found: Record<string, number> = { controls: 0 };
  for (const el of Array.from(nodes).slice(0, 400)) {
    const r = el.getBoundingClientRect?.();
    if (!r?.width || !r.height || r.top < 0 || r.top > 230 || r.height > 170)
      continue;
    found.controls = (found.controls ?? 0) + 1;
    const names = [el.getAttribute("aria-label"), el.textContent].map((name) =>
      (name ?? "").trim().replace(/\s+/g, " "),
    );
    for (const [kind, words] of Object.entries(kinds))
      found[kind] =
        (found[kind] ?? 0) + (names.some((name) => words.test(name)) ? 1 : 0);
  }
  return traceLine(accountShape, found);
}

export const logSessionTrace = (provider: Provider, raw: string) =>
  logTrace("thriftto-session", provider, accountShape, raw);
