import type { Provider } from "./capture";

export function redact(
  text: unknown,
  pin: string,
  privateText: string,
  structural = false,
) {
  if (typeof text !== "string") return "";
  const tokens = new Set(privateText.toLowerCase().match(/[\p{L}\p{M}]+/gu));
  const safe = text.replace(/\s+/g, " ").trim();
  if (/@|https?:|[\r\n].*\d{6}/i.test(text)) return "…";
  if (structural && !/^[\w\s:.[\]#…-]+$/.test(safe)) return "";
  if (
    !structural &&
    /\b(?:sector|block \d|street|road|avenue|apartment|tower|building|flat|lane|district|colony)\b/i.test(
      safe,
    )
  ) {
    return safe.includes(pin) ? `… ${pin}` : "…";
  }
  const source = structural
    ? safe
    : safe
        .replace(
          /\b(deliver(?:y|ing)? to|home|work|office|hi|hello|welcome)\b(.+)/i,
          (_, prefix, tail) =>
            `${prefix} …${tail.includes(pin) ? ` ${pin}` : ""}`,
        )
        .replace(
          /\b(location|address) (?!search\b|picker\b|selector\b|icon\b|button\b|details\b|dropdown\b)([\p{L}\p{M}]+)/iu,
          "$1 …",
        );
  return source
    .replace(/[\p{L}\p{M}]+|\d+/gu, (word) =>
      /^\d/.test(word)
        ? word === pin
          ? word
          : "#".repeat(word.length)
        : tokens.has(word.toLowerCase())
          ? "…"
          : word,
    )
    .slice(0, 40);
}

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

export function logLocationTrace(
  provider: Provider,
  raw: string,
  pin: string,
  privateText: string,
) {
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
      ].includes(data.step)
    )
      return;
    const region = (nodes: unknown) =>
      Array.isArray(nodes)
        ? nodes.slice(0, 20).map((node) => ({
            tag: redact(node.tag, pin, privateText, true),
            role: redact(node.role, pin, privateText, true),
            aria: redact(node.aria, pin, privateText),
            button: redact(node.button, pin, privateText),
            testId: redact(node.testId, pin, privateText, true),
            className: redact(node.className, pin, privateText, true),
            placeholder: redact(node.placeholder, pin, privateText),
          }))
        : [];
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
        layerOpened: data.layerOpened === true,
        pressedInner: data.pressedInner === true,
        header: region(data.header),
        pickerNodes: region(data.pickerNodes),
      })}`,
    );
  } catch {
    return;
  }
}
