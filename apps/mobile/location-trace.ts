import type { Provider } from "./capture";

/** The rules that leave Instamart's "Share location" to the user. The first one that holds is named. */
const shareRules = [
  "check or refusal",
  "pressed before",
  "done or look",
  "no point",
  "not just set",
  "phone position",
  "several buttons",
  "other button",
  "no window",
  "tick box",
  "frame",
  "in a row or link",
  "terms",
  "notifications",
  "order or pay",
  "saved addresses",
  "other text",
  "covered",
  "other rule",
] as const;
export type ShareRule = (typeof shareRules)[number];

/** Every step a trace may name. Another one, such as a store's hours, is "other" or its first word. */
const steps = [
  "inspect",
  "open",
  "type",
  "suggestions",
  "choose",
  "confirm",
  "manual",
  "login",
  "synced",
  "unknown",
  "apply",
  "detect",
  "tap-share",
  "away",
  "captcha",
  "blocked",
  "closed",
  "no-control",
  "signed-in",
  "unclear",
  "other",
];
const allSteps = () => [
  ...steps,
  ...shareRules.map((rule) => `no share, ${rule}`),
];
/** What became of JioMart's advert for its app: closed, or left with so many things on it that we don't know. */
export const ADVERT =
  "advert-(?:closed(?: line-(?:text|link|button))?|left(?: button\\d)?(?: link\\d)?(?: box\\d)?(?: field\\d)?)";
const advertStep = new RegExp(`^${ADVERT}$`);
type Kind = "step" | "yes" | "count";
type Shape = Readonly<Record<string, Kind>>;
/** All a place trace may hold, in this order. */
export const placeShape = {
  step: "step",
  picker: "yes",
  input: "yes",
  suggestions: "count",
  chosen: "count",
  headerMatch: "yes",
  headerRead: "yes",
  pinShown: "yes",
  pinOurs: "yes",
  cityShown: "yes",
  cityOurs: "yes",
  areaPart: "yes",
  layerOpened: "yes",
  pressedInner: "yes",
} as const;

/** A development line made of our own words, yes or no, and counts. Nothing of the page, not masked either. */
export function traceLine(shape: Shape, values: Record<string, unknown>) {
  const line: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(shape)) {
    const value = values[key];
    if (kind === "step") {
      const step = String(value).split(":")[0] ?? "";
      line[key] =
        allSteps().includes(step) || advertStep.test(step) ? step : "other";
    } else if (kind === "yes") {
      if (typeof value === "boolean") line[key] = value;
    } else if (Number.isInteger(value))
      line[key] = Math.min(99, Math.max(0, Number(value)));
  }
  return JSON.stringify(line);
}

/**
 * Prints a line only when all of it has this shape, as the page could have written it. Each key comes
 * once and a count has two digits at most, so no number of the user's fits.
 */
export function logTrace(
  tag: string,
  provider: Provider,
  shape: Shape,
  raw: string,
) {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  const value = {
    step: `"(?:${allSteps().join("|")}|${ADVERT})"`,
    yes: "(?:true|false)",
    count: "\\d{1,2}",
  };
  const [first, ...rest] = Object.entries(shape).map(
    ([key, kind]) => `"${key}":${value[kind]}`,
  );
  const whole = new RegExp(
    `^\\{${first}${rest.map((part) => `(?:,${part})?`).join("")}\\}$`,
  );
  console.log(
    whole.test(raw)
      ? `[${tag}] {"provider":"${provider}",${raw.slice(1)}`
      : `[${tag}] ${provider}: a line was held back`,
  );
}

/** Why a store left the setup, without its address or a word of its page. */
export function logLeftSync(provider: Provider, reason: string) {
  if (typeof __DEV__ !== "undefined" && __DEV__)
    console.log(`[thriftto-location] ${provider} left the sync: ${reason}`);
}

/** Why Instamart is "busy": its answer to the main page, or our own pause after an earlier one. */
export function logInstamartBusy(provider: Provider, status?: number) {
  if (provider !== "instamart") return;
  if (typeof __DEV__ !== "undefined" && __DEV__)
    console.log(
      `[thriftto-location] instamart ${status === undefined ? "pause remembered" : `main page refused status=${status}`}`,
    );
}

/** The user's own word for a store's place. It is no proof, so it has its own words here. */
export function logByYou(provider: Provider, stands: boolean) {
  if (typeof __DEV__ !== "undefined" && __DEV__)
    console.log(
      `[thriftto-location] ${provider} ${stands ? "area confirmed by the user, not by its page" : "area no longer confirmed by the user"}`,
    );
}

export const logLocationTrace = (provider: Provider, raw: string) =>
  logTrace("thriftto-location", provider, placeShape, raw);
