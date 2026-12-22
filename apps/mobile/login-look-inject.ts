type Company = "uber" | "ola" | "rapido";
type SignedIn = "yes" | "no" | "unknown";
type FaresSeen = "yes" | "no";

declare const window: Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __thrifttoLoginCompany?: Company;
  __thrifttoLoginLook?: boolean;
};

const MARK = "thriftto-login-look";

function companyOf(): Company | undefined {
  const named = window.__thrifttoLoginCompany;
  if (named === "uber" || named === "ola" || named === "rapido") return named;
  const host = location.hostname.toLowerCase();
  if (host === "uber.com" || host.endsWith(".uber.com")) return "uber";
  if (host === "olacabs.com" || host.endsWith(".olacabs.com")) return "ola";
  if (host === "rapido.bike" || host.endsWith(".rapido.bike")) return "rapido";
}

function shown(el: Element | null) {
  if (!el) return false;
  if (el.closest("[hidden],[aria-hidden='true'],[inert]")) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle?.(el);
  if (style && (style.display === "none" || style.visibility === "hidden"))
    return false;
  return true;
}

function collectPageText(root: Document | ShadowRoot | Node) {
  const parts: string[] = [];
  const walk = (node: Node | null) => {
    if (!node) return;
    if (node.nodeType === 3) {
      const parent = node.parentElement;
      if (parent && !shown(parent)) return;
      const text = node.textContent?.trim();
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11)
      return;
    if (node.nodeType === 1) {
      const el = node as Element;
      const tag = el.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!shown(el) && tag !== "HTML" && tag !== "BODY") return;
      if (el.shadowRoot) walk(el.shadowRoot);
      if (tag === "IFRAME") {
        try {
          const frame = el as HTMLIFrameElement;
          if (frame.contentDocument) walk(frame.contentDocument);
        } catch {
          /* cross-origin frames stay unread */
        }
      }
    }
    for (const child of node.childNodes) walk(child);
  };
  walk(root as Node);
  return parts.join("\n");
}

function detectPage(text: string, company: Company) {
  const login =
    /\b(?:please\s+log\s*in|log\s*in(?:\s+to(?:\s+\w+)?)?|login|sign\s*in)\b/i.test(
      text,
    );
  let signedIn: SignedIn = "unknown";
  const clearYes =
    company === "rapido"
      ? false
      : /\b(?:sign out|log out)\b/i.test(text) ||
        (company === "ola" && /\byour rides\b/i.test(text));
  if (clearYes && !login) signedIn = "yes";
  else if (login && !clearYes) signedIn = "no";

  const vehicle =
    /\b(?:hatchback|sedan|auto|bike(?:\s+direct)?|mini|prime(?:\s+sedan|\s+suv)?|cab(?:\s+xl|\s+non\s+ac|\s+premium)?|uber\s*go|uberxl|premier|scooty|moto)\b/i;
  const rupee = /(?:₹|rs\.?|inr)\s*\d/i;
  const promo = /save\s+up\s+to\s*(?:₹|rs\.?|inr)\s*\d[\d,]*/gi;
  const lines = text
    .split(/\n+/)
    .map((line) => line.replace(promo, " ").trim())
    .filter(Boolean);
  let faresSeen: FaresSeen = "no";
  for (let i = 0; i < lines.length; i++) {
    const slice = lines.slice(i, i + 3).join(" ");
    if (vehicle.test(slice) && rupee.test(slice)) {
      faresSeen = "yes";
      break;
    }
  }
  return { signedIn, faresSeen };
}

function send() {
  try {
    const company = companyOf();
    const post = window.ReactNativeWebView?.postMessage;
    if (!company || !post || !MARK) return;
    const result = detectPage(collectPageText(document), company);
    post(
      JSON.stringify({
        signedIn: result.signedIn,
        faresSeen: result.faresSeen,
      }),
    );
  } catch {
    /* keep the page address out of a native inject warning */
  }
}

send();
if (!window.__thrifttoLoginLook) {
  window.__thrifttoLoginLook = true;
  setInterval(send, 2000);
}
