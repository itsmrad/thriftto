import { loginLookScript } from "./capture.bundle.ts";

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
  "accounts.google.com",
];

function hostAllowed(hostname: string) {
  const host = hostname.toLowerCase();
  return LOGIN_HOSTS.some(
    (root) => host === root || host.endsWith(`.${root}`),
  );
}

function uberHost(hostname: string) {
  const host = hostname.toLowerCase();
  return host === "uber.com" || host.endsWith(".uber.com");
}

function appClaimed(parsed: URL) {
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  if (
    host === "book.olacabs.com" &&
    (path === "/app" || path.startsWith("/app/"))
  )
    return true;
  if (
    uberHost(host) &&
    (/^\/(?:ul|looking|reserve)(?:\/|$)/.test(path) ||
      /^\/go\/reserve(?:\/|$)/.test(path))
  )
    return true;
  return false;
}

export function blockedLabel(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:")
      return parsed.protocol.replace(":", "") || "unknown link";
    return parsed.hostname || "unknown link";
  } catch {
    return "unknown link";
  }
}

export function allowInWebView(url: string, top?: boolean) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // Store pages let every frame load, including blob: and about: bot-check frames.
  if (top === false) return true;
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === "about:" && parsed.pathname === "blank") return true;
  if (parsed.protocol !== "https:") return false;
  if (appClaimed(parsed)) return false;
  return hostAllowed(parsed.hostname);
}

export function readAnswers(data: string): PageAnswers | undefined {
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== "object") return;
    const signedIn = "signedIn" in value ? value.signedIn : undefined;
    const faresSeen = "faresSeen" in value ? value.faresSeen : undefined;
    if (signedIn !== "yes" && signedIn !== "no" && signedIn !== "unknown")
      return;
    if (faresSeen !== "yes" && faresSeen !== "no") return;
    if (Object.keys(value).length !== 2) return;
    return { signedIn, faresSeen };
  } catch {
    return;
  }
}

export function lookScript(company: Company) {
  return `window.__thrifttoLoginCompany=${JSON.stringify(company)};${loginLookScript}`;
}
