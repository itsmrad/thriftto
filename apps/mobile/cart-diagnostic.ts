import type { Provider } from "./capture.ts";

const tags =
  /^(?:button|div|span|a|input|output|label|section|article|aside|header|nav|svg|p|li|strong|small|i|other)$/;
const roles =
  /^(?:button|spinbutton|status|group|link|region|toolbar|none|presentation|img|alert|menuitem|slider)$/;
const controls =
  /^(?:(?:add|remove|decrease|increase|increment|decrement|plus|minus|quantity|qty|in|from|my|view|go|to|cart|basket|bag|items?|unit|one|more|count|value|current|of|total|[+−–-]|\d{1,2})(?:[ ,:.·-]+|$)){1,9}$/i;

function allowed(value: unknown, pattern: RegExp) {
  if (typeof value !== "string") return "";
  const text = value.trim().replace(/\s+/g, " ");
  return text.length <= 80 &&
    pattern.test(text) &&
    text.replace(/\D/g, "").length <= 2
    ? text.slice(0, 40)
    : "";
}

export function safeNodes(nodes: unknown) {
  if (!Array.isArray(nodes)) return [];
  return nodes.slice(0, 8).map((node) => {
    const [tag, role, aria, text] = Array.isArray(node) ? node : [];
    return [
      allowed(tag, tags) || "other",
      allowed(role, roles),
      allowed(aria, controls),
      allowed(text, controls),
    ];
  });
}

/** What a look after the press can find on our card and on the page around it. The log takes no other word. */
const LOOKS = [
  // The card
  "counted",
  "same",
  "unread",
  "no_card",
  "two_cards",
  "card_hidden",
  "card_in_sheet",
  "card_words",
  "listing_differs",
  "pack_differs",
  "no_price",
  "two_prices",
  "price_differs",
  "add_there",
  "no_number",
  "other_number",
  "two_numbers",
  "no_controls",
  "controls_off",
  // Our card, its "Add" gone, a lone 1 between two buttons: they have no name at all, or one we don't know.
  "controls_unnamed",
  "controls_other",
  // The page
  "ok",
  // BigBasket's advert for its app lies there, and we read behind it.
  "advert",
  "covered",
  "overlaid",
  "loading",
  "message",
  "sheet",
  "away",
  "login",
  "location",
  "captcha",
  "blocked",
  "time",
] as const;
export type Look = (typeof LOOKS)[number];
export const MAX_STEPS = 12;

function safeSteps(steps: unknown) {
  if (!Array.isArray(steps)) return [];
  const word = (value: unknown) =>
    LOOKS.find((known) => known === value) ?? "other";
  return steps.slice(0, MAX_STEPS).map((step) => {
    const [ms, card, page] = Array.isArray(step) ? step : [];
    return [
      Number.isInteger(ms) && ms >= 0 && ms < 1_000_000 ? ms : -1,
      word(card),
      word(page),
    ];
  });
}

function snapshot(data: object) {
  return {
    card: safeNodes("card" in data ? data.card : null),
    bar: safeNodes("bar" in data ? data.bar : null),
    ...("steps" in data ? { steps: safeSteps(data.steps) } : {}),
  };
}

export function cartDiagnostic(
  provider: Provider,
  log: (line: string) => void,
) {
  const started = Date.now();
  let finished = false;
  let before: ReturnType<typeof snapshot> | undefined;
  let after: ReturnType<typeof snapshot> | undefined;
  return {
    trace(data: unknown) {
      if (!data || typeof data !== "object" || !("phase" in data)) return;
      if (data.phase === "before") {
        before = snapshot(data);
        after = undefined;
      }
      if (data.phase === "after") after = snapshot(data);
    },
    finish(result: "added" | "not_confirmed" | "uncertain", code?: unknown) {
      if (finished) return;
      finished = true;
      const reason = [
        "price_unreadable",
        "not_quick",
        "two_alike",
        "pick_size",
        "too_slow",
        "not_deliverable",
        "quantity_limit",
        "navigation",
        "http_error",
        "load_error",
      ].find((value) => value === code);
      log(
        `[thriftto-cart] ${JSON.stringify({ provider, result, reason, elapsedMs: Date.now() - started, before: before ?? null, after: after ?? null })}`,
      );
    },
  };
}
