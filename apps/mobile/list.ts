import { basket, type Intent, request } from "@thriftto/comparison/assist";
import { FEE_CONFIG, feesFor, optimizeBasket } from "./basket/index.ts";
import type { Provider, ReviewItem } from "./capture.ts";
import { type CartItem, paise } from "./cart.ts";
import {
  addError,
  addSelection,
  availableQuantity,
  currentPrice,
} from "./shopping.ts";

const names = new Map(
  Object.entries({
    doodh: "milk",
    dudh: "milk",
    दूध: "milk",
    anda: "eggs",
    ande: "eggs",
    अंडे: "eggs",
    अंडा: "eggs",
    aata: "atta",
    आटा: "atta",
    pyaaz: "onion",
    pyaz: "onion",
    प्याज: "onion",
    प्याज़: "onion",
    aloo: "potato",
    aaloo: "potato",
    आलू: "potato",
    chawal: "rice",
    चीनी: "sugar",
    cheeni: "sugar",
  }),
);
const amount =
  /\b(\d+(?:\.\d+)?)\s*(kg|g|l|ml|pcs?|pieces?|dozen|litres?|liters?|ltr|grams?|gm)?\b/i;
export function parseLine(raw: string): Intent | undefined {
  if (!request.safeParse({ task: "basket", query: raw }).success) return;
  const line = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const match = amount.exec(line);
  const rest = line.replace(amount, " ").trim().replace(/\s+/g, " ");
  if (
    !/^[\p{L}\p{M}][\p{L}\p{M} '-]*$/u.test(rest) ||
    rest.length > 60 ||
    rest.split(" ").length > 5 ||
    /\b(for|under|people|budget|days?|week|chahiye|please|with|make|breakfast|dinner|dozen|rs)\b/.test(
      rest,
    )
  )
    return;
  const query = rest
    .split(" ")
    .map((word) => names.get(word) ?? word)
    .join(" ");
  const n = Number(match?.[1] ?? 1);
  if (!(n > 0 && n <= 10000)) return;
  const unit = match?.[2];
  if (!unit)
    return Number.isInteger(n) && n <= 10
      ? { query, qty: n, packHint: null }
      : undefined;
  const pcs = /^(p|dozen)/.test(unit);
  const count = unit === "dozen" ? n * 12 : n;
  if (pcs && !Number.isInteger(count)) return;
  const suffix = pcs
    ? "pcs"
    : unit.startsWith("l")
      ? "l"
      : unit.startsWith("g")
        ? "g"
        : unit;
  return { query, qty: 1, packHint: `${count} ${suffix}` };
}

export type Line = {
  id: string;
  source: string;
  intent?: Intent;
  items?: ReviewItem[];
  chosen?: ReviewItem;
};
export function parseList(value: string): Line[] {
  return value
    .split(
      /[\n;]|\s*,\s*(?![^,\n]*\b(?:for|under|budget)\b)|\s+(?:and|aur|और)\s+(?!.*\b(?:for|under|budget)\b)/iu,
    )
    .map((s) => s.trim())
    .filter(Boolean)
    .map((source, index) => {
      const intent = parseLine(source);
      const id = String(index);
      return intent ? { id, source, intent } : { id, source };
    });
}
export function resolveLine({ source, id }: Line, answer: unknown): Line[] {
  const intents = basket.safeParse(answer).data?.intents;
  return intents?.length
    ? intents.map((intent, index) => ({
        id: `${id}.${index}`,
        source: intent.query,
        intent,
      }))
    : [{ id, source }];
}

export function selection(
  lines: Line[],
  initial: readonly CartItem[],
  pin: string | undefined,
  now: Date,
) {
  let cart = [...initial];
  for (const { chosen, intent } of lines) {
    if (
      !chosen ||
      !intent ||
      addError(cart, chosen, pin, now) ||
      availableQuantity(cart, chosen) < intent.qty
    )
      return;
    cart = addSelection(cart, chosen, intent.qty);
    if (!cart.some((i) => i.key === `${chosen.provider}:${chosen.productId}`))
      return;
  }
  return cart;
}

const normalized = (s: string) => s.toLowerCase().trim().replace(/\s+/g, " ");
export function compareList(
  lines: Line[],
  connected: readonly Provider[],
  now: Date,
  pin: string | undefined,
) {
  const rows = lines.map(
    ({ chosen, items }) =>
      items?.filter(
        (item) =>
          chosen &&
          item.available &&
          normalized(item.label) === normalized(chosen.label) &&
          normalized(item.variant) === normalized(chosen.variant) &&
          normalized(item.pack).replace(/(\d) (kg|g|ml|l)\b/g, "$1$2") ===
            normalized(chosen.pack).replace(/(\d) (kg|g|ml|l)\b/g, "$1$2") &&
          currentPrice(item, pin, now),
      ) ?? [],
  );
  const stores = connected.map((provider) => {
    const missing: string[] = [];
    let subtotal = 0;
    lines.forEach(({ source, intent }, index) => {
      const matches = rows[index]?.filter((item) => item.provider === provider);
      if (!matches?.length || !intent) missing.push(source);
      else
        subtotal +=
          Math.min(...matches.map((i) => paise(i.priceInr))) * intent.qty;
    });
    const fees = feesFor(FEE_CONFIG.stores[provider], subtotal);
    return {
      provider,
      missing,
      total: missing.length || fees === null ? null : subtotal + fees,
    };
  });
  const cart = selection(lines, [], pin, now);
  const plan =
    cart?.length && rows.every((row) => row.length)
      ? optimizeBasket({ cart, offers: rows.flat(), connected, now })
      : undefined;
  return { stores, plan };
}
