import type { Provider } from "./capture";

/** Why a store left the setup, without its address or a word of its page. */
export function logLeftSync(provider: Provider, reason: string) {
  if (typeof __DEV__ !== "undefined" && __DEV__)
    console.log(`[thriftto-location] ${provider} left the sync: ${reason}`);
}

/** The user's own word for a store's place. It is no proof, so it has its own words here. */
export function logByYou(provider: Provider, stands: boolean) {
  if (typeof __DEV__ !== "undefined" && __DEV__)
    console.log(
      `[thriftto-location] ${provider} ${stands ? "area confirmed by the user, not by its page" : "area no longer confirmed by the user"}`,
    );
}

export function logLocationTrace(provider: Provider, raw: string) {
  if (typeof __DEV__ === "undefined" || !__DEV__ || raw.length > 16000) return;
  try {
    const data = JSON.parse(raw);
    if (
      ![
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
        "no-control",
        "signed-in",
        "unclear",
      ].includes(data.step)
    )
      return;
    const count = (value: unknown) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value < 1000
        ? value
        : null;
    console.log(
      `[thriftto-location] ${JSON.stringify({
        provider,
        step: data.step,
        picker: data.picker === true,
        input: data.input === true,
        suggestions: count(data.suggestions),
        chosen: count(data.chosen),
        headerMatch: data.headerMatch === true,
        headerRead: data.headerRead === true,
        pinShown: data.pinShown === true,
        pinOurs: data.pinOurs === true,
        cityShown: data.cityShown === true,
        cityOurs: data.cityOurs === true,
        areaPart: data.areaPart === true,
      })}`,
    );
  } catch {
    return;
  }
}
