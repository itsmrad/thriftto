export type Company = "uber" | "ola" | "rapido";
export type SignedIn = "yes" | "no" | "unknown";
export type FaresSeen = "yes" | "no";
export type PageAnswers = { signedIn: SignedIn; faresSeen: FaresSeen };

export const COMPANIES: readonly Company[] = ["uber", "ola", "rapido"];

export const COMPANY_LABEL: Record<Company, string> = {
  uber: "Uber",
  ola: "Ola",
  rapido: "Rapido",
};

// Trip: MG Road Metro Station to Indiranagar Metro Station, Bengaluru.
export const START_URL: Record<Company, string> = {
  uber: "https://m.uber.com/go/home",
  ola: "https://book.olacabs.com/?lat=12.9756&lng=77.6067&drop_lat=12.9784&drop_lng=77.6408&pickup_name=MG%20Road%20Metro%20Station&drop_name=Indiranagar%20Metro%20Station",
  rapido:
    "https://m.rapido.bike/unup-home/seo/MG%20Road%20Metro%20Station%2Cbengaluru/Indiranagar%20Metro%20Station%2Cbengaluru?version=v3",
};

const LOGIN_HOSTS = [
  "uber.com",
  "olacabs.com",
  "rapido.bike",
  "google.com",
  "gstatic.com",
  "recaptcha.net",
  "googleapis.com",
  "googleusercontent.com",
  "cloudflare.com",
];

export function hostOf(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.hostname || parsed.protocol.replace(":", "");
  } catch {
    return "";
  }
}

function hostAllowed(hostname: string) {
  const host = hostname.toLowerCase();
  return LOGIN_HOSTS.some(
    (root) => host === root || host.endsWith(`.${root}`),
  );
}

export function allowInWebView(url: string, top?: boolean) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === "about:" && parsed.pathname === "blank") return true;
  if (parsed.protocol !== "https:") return false;
  // Store pages let third-party frames such as bot checks load.
  if (top === false) return true;
  return hostAllowed(parsed.hostname);
}

export function detectPage(text: string, company: Company): PageAnswers {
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
    const window = lines.slice(i, i + 3).join(" ");
    if (vehicle.test(window) && rupee.test(window)) {
      faresSeen = "yes";
      break;
    }
  }
  return { signedIn, faresSeen };
}

export function sampleVisibleText(sample: Record<string, unknown>) {
  const parts: string[] = [];
  for (const key of [
    "body",
    "bodyPlain",
    "visibleFromScreenshot",
    "loginWall",
    "loginLine",
    "fares",
  ]) {
    if (typeof sample[key] === "string") parts.push(sample[key]);
  }
  if (Array.isArray(sample.visibleProductsNoPrice))
    parts.push(
      sample.visibleProductsNoPrice.filter((item) => typeof item === "string").join(
        "\n",
      ),
    );
  if (Array.isArray(sample.markers)) {
    for (const marker of sample.markers) {
      if (
        marker &&
        typeof marker === "object" &&
        "text" in marker &&
        typeof marker.text === "string"
      )
        parts.push(marker.text);
    }
  }
  return parts.join("\n");
}

export function readAnswers(data: string): PageAnswers | undefined {
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== "object") return;
    const signedIn = "signedIn" in value ? value.signedIn : undefined;
    const faresSeen = "faresSeen" in value ? value.faresSeen : undefined;
    if (
      signedIn !== "yes" &&
      signedIn !== "no" &&
      signedIn !== "unknown"
    )
      return;
    if (faresSeen !== "yes" && faresSeen !== "no") return;
    if (Object.keys(value).length !== 2) return;
    return { signedIn, faresSeen };
  } catch {
    return;
  }
}

function collectPageText(root: Document | ShadowRoot | Node) {
  const parts: string[] = [];
  const walk = (node: Node | null) => {
    if (!node) return;
    if (node.nodeType === 3) {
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
      // Skip fields so typed values never leave the page.
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (el.shadowRoot) walk(el.shadowRoot);
      if (tag === "IFRAME") {
        try {
          const frame = el as HTMLIFrameElement;
          if (frame.contentDocument) walk(frame.contentDocument);
        } catch {
          /* cross-origin login frames stay unread */
        }
      }
    }
    for (const child of node.childNodes) walk(child);
  };
  walk(root as Node);
  return parts.join("\n");
}

export function lookScript(company: Company) {
  return `(()=>{
    const company=${JSON.stringify(company)};
    const detectPage=${detectPage.toString()};
    const collectPageText=${collectPageText.toString()};
    const send=()=>{
      try{
        const result=detectPage(collectPageText(document),company);
        window.ReactNativeWebView.postMessage(JSON.stringify({signedIn:result.signedIn,faresSeen:result.faresSeen}));
      }catch{}
    };
    send();
    if(!window.__loginLook){
      window.__loginLook=true;
      new MutationObserver(send).observe(document.documentElement,{subtree:true,childList:true,characterData:true});
      setInterval(send,2000);
    }
  })();true;`;
}
