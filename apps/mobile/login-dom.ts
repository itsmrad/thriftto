// What the login check's page scripts know about Ola's page.

// Filled in when the scripts are built (scripts/bundle-capture.mjs).
declare const __BOOK_ORIGIN__: string;
declare const __SIGN_IN_ORIGIN__: string;
export const BOOK_ORIGIN = __BOOK_ORIGIN__;
export const SIGN_IN_ORIGIN = __SIGN_IN_ORIGIN__;

// All the sign-in frame may load or call, by host and path, from the saved
// sign-in page and its scripts. What isn't listed fails, even if the sign-in
// then fails with it.
export const RULE = [
  "default-src 'none'",
  `connect-src ${SIGN_IN_ORIGIN}/api/ https://www.google.com/recaptcha/`,
  "worker-src 'none'",
  "form-action 'none'",
  "frame-src https://www.google.com/recaptcha/",
  `img-src data: https://olawebcdn.com ${SIGN_IN_ORIGIN}/en-in/images/`,
  "style-src 'unsafe-inline'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${SIGN_IN_ORIGIN}/en-in/ https://olawebcdn.com/assets/ https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`,
].join("; ");

// Every element, shadow roots included (Ola's page is built from them).
export function deep(root: Document | ShadowRoot = document) {
  const all: Element[] = [];
  for (const el of root.querySelectorAll("*")) {
    all.push(el);
    if (el.shadowRoot) all.push(...deep(el.shadowRoot));
  }
  return all;
}

export function deepAt(x: number, y: number) {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

export function shown(el: Element) {
  return (
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden"
  );
}

function ownText(el: Element) {
  let text = "";
  for (const node of el.childNodes)
    if (node.nodeType === 3) text += node.textContent;
  return text.replace(/\s+/g, " ").trim();
}

export function riskWords(el: Element) {
  if (el.tagName === "STYLE" || el.tagName === "SCRIPT") return false;
  return /^(auto|bike|mini|prime|sedan|suv)\b|^(book|confirm|request)\b|\bride now\b/i.test(
    ownText(el),
  );
}

export function isLogIn(el: unknown) {
  const control = el as Element | undefined;
  return control?.id === "login" && /^log in$/i.test(ownText(control));
}

// In the sign-in frame: a field to type in, and nothing that offers a ride.
export function formShown() {
  const all = deep();
  const field = all.some(
    (el) =>
      el.tagName === "INPUT" &&
      /^(tel|text|number|password|email)$/.test(
        (el as HTMLInputElement).type,
      ) &&
      shown(el),
  );
  return (
    field &&
    !all.some(
      (el) =>
        /^(BUTTON|A|INPUT)$|BUTTON/.test(el.tagName) &&
        shown(el) &&
        /\bbook\b|\bride now\b|\brequest (ride|cab|auto|bike)\b/i.test(
          el.textContent ?? "",
        ),
    )
  );
}
