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
  "pin-window",
  "pin-link-1",
  "pin-link-2",
  "pin-link-3",
  "pin-field",
  "other",
];
const allSteps = () => [
  ...steps,
  ...shareRules.map((rule) => `no share, ${rule}`),
];
/** Words of Amazon's own page that a line may hold, one by one. Any other is "other", or holds the line back. */
const pageWords = {
  // The ids of its own location window and header, without a digit: the ones it numbers are addresses.
  ids: "(?:GLUX|glow-|nav-)[A-Za-z-]{1,40}|none|other",
  path: "gp|ap|ax|css|homepage\\.html|signin|claim|account|your-account|address|address-selection|location|navigation|glow|ajax|portal-migration|tez|browse|home|script|root|none|other",
  type: "text|tel|number|search|password|email|none|other",
  attrs:
    "type|name|value|placeholder|aria-label|aria-labelledby|autocomplete|inputmode|maxlength|pattern|required|readonly|none|other",
};
type Words = keyof typeof pageWords;
type Kind = "step" | "yes" | "count" | Words;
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
  fieldTel: "yes",
  fieldNamed: "yes",
  ids: "ids",
  linkPath: "path",
  fieldType: "type",
  fieldAttrs: "attrs",
} as const;

/** A development line made of our own words, yes or no, counts and `pageWords`. Nothing else of the page, not masked either. */
export function traceLine(shape: Shape, values: Record<string, unknown>) {
  const line: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(shape)) {
    const value = values[key];
    if (kind === "step") {
      const step = String(value).split(":")[0] ?? "";
      line[key] = allSteps().includes(step) ? step : "other";
    } else if (kind === "yes") {
      if (typeof value === "boolean") line[key] = value;
    } else if (kind === "count") {
      if (Number.isInteger(value))
        line[key] = Math.min(99, Math.max(0, Number(value)));
    } else if (typeof value === "string") {
      const known = new RegExp(`^(?:${pageWords[kind]})$`);
      line[key] = value
        .split(" ")
        .slice(0, 12)
        .map((word) => (known.test(word) ? word : "other"))
        .join(" ");
    }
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
    step: `"(?:${allSteps().join("|")})"`,
    yes: "(?:true|false)",
    count: "\\d{1,2}",
    ...(Object.fromEntries(
      Object.entries(pageWords).map(([kind, words]) => [
        kind,
        `"(?:${words})(?: (?:${words})){0,11}"`,
      ]),
    ) as Record<Words, string>),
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
