import type { Provider } from "./capture";

const vocabulary = new Set(
  "add address area back button cancel change choose city close combobox confirm continue current deliver delivery detect dialog div edit enter find form gps h1 h2 header here home img input label landmark li list listbox listitem local locality location log login main map menu nav option p pin pincode radio region retry save saved search searchbox select set sign span svg textbox this to ul update use using your in near for code postal dropdown icon".split(
    " ",
  ),
);

export function redact(text: unknown, pin: string) {
  if (typeof text !== "string") return "";
  return (text.toLowerCase().match(/[\p{L}\p{M}]+|\d+|#+|…/gu) ?? [])
    .map((word) =>
      vocabulary.has(word) || word === pin
        ? word
        : /^[\d#]+$/.test(word)
          ? word.replace(/\d/g, "#")
          : "…",
    )
    .join(" ")
    .slice(0, 40);
}

export function logLocationTrace(provider: Provider, raw: string, pin: string) {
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
      ].includes(data.step)
    )
      return;
    const region = (nodes: unknown) =>
      Array.isArray(nodes)
        ? nodes.slice(0, 20).map((node) => ({
            tag: redact(node.tag, pin),
            role: redact(node.role, pin),
            aria: redact(node.aria, pin),
            button: redact(node.button, pin),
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
        header: region(data.header),
        pickerNodes: region(data.pickerNodes),
      })}`,
    );
  } catch {
    return;
  }
}
