import type { Provider } from "./capture";

const tags = [
  "A",
  "BUTTON",
  "SPAN",
  "DIV",
  "P",
  "IMG",
  "HEADER",
  "NAV",
  "LABEL",
];
const roles = ["button", "banner", "menu", "menuitem", "link", "navigation"];
const labels =
  /^(?:(?:my |your )?(?:account|orders|profile)|account & lists|sign ?(?:in|up|out)|log ?(?:in|out)|login to see saved addresses|login or signup|guest|user|profile icon|profile button|account menu|location|select location|delivery address|change address|search|cart)$/i;

function masked(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  const text = value.trim().replace(/\s+/g, " ").toLowerCase();
  if (labels.test(text)) return text.slice(0, 32);
  if (/^(hi|hello|welcome)[, !]/.test(text)) return "hello …";
  if (/^(?:deliver(?:y|ing)? to|delivery in)\b/.test(text)) return "delivery …";
  return "…";
}

export function sessionRegion(doc: Document) {
  const nodes = doc.querySelectorAll<HTMLElement>(
    'header,nav,button,a,[aria-label],[role=button],[data-testid],[class*="profile" i],[class*="account" i],[class*="login" i],[class*="user" i],[class*="location" i],[class*="address" i],span,p',
  );
  const rows = [];
  for (const el of Array.from(nodes).slice(0, 400)) {
    const r = el.getBoundingClientRect?.();
    if (!r?.width || !r.height || r.top < 0 || r.top > 230 || r.height > 170)
      continue;
    const tag = el.tagName;
    const role = el.getAttribute("role") ?? "";
    const aria = masked(el.getAttribute("aria-label"));
    const button = masked(el.textContent);
    const hint =
      /account|profile|user|login|location|address|greeting|avatar/i
        .exec(
          ["class", "id", "data-testid", "href", "alt"]
            .map((k) => el.getAttribute(k))
            .join(" "),
        )?.[0]
        ?.toLowerCase() ?? "";
    if (!hint && !aria && (!button || button === "…") && tag !== "BUTTON")
      continue;
    rows.push([
      tags.includes(tag) ? tag : "",
      roles.includes(role) ? role : "",
      aria,
      button,
      hint,
    ]);
    if (rows.length >= 24) break;
  }
  return rows;
}

export function logSessionTrace(provider: Provider, raw: string) {
  if (typeof __DEV__ === "undefined" || !__DEV__ || raw.length > 4096) return;
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return;
    const header = rows
      .slice(0, 24)
      .filter(Array.isArray)
      .map(([tag, role, aria, button, hint]) => ({
        tag: tags.includes(tag) ? tag : "",
        role: roles.includes(role) ? role : "",
        aria: masked(aria),
        button: masked(button),
        hint:
          typeof hint === "string" &&
          /^(account|profile|user|login|location|address|greeting|avatar)$/.test(
            hint,
          )
            ? hint
            : "",
      }));
    console.log(`[thriftto-session] ${JSON.stringify({ provider, header })}`);
  } catch {}
}
