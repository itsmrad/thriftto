import { basket, type Intent, request } from "@thriftto/comparison/assist";
import {
  isNamed,
  latestQuotes,
  optimizeBasket,
  quoteKey,
} from "./basket/index.ts";
import { PROVIDERS, type Provider, type ReviewItem } from "./capture.ts";
import {
  type CartItem,
  type Drops,
  dropped,
  MAX_QUANTITY,
  paise,
  setPinned,
} from "./cart.ts";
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
const units = "kg|g|l|ml|pcs?|pieces?|dozen|litres?|liters?|ltr|grams?|gm";
const amount = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*(${units})?\\b`, "i");
// "2 x 500 ml" or "500 ml x 2": the whole number beside the sign is the count, unless it has a unit.
const times = new RegExp(
  `(?<![\\p{L}\\d.])(\\d+)\\s*(?:x(?!\\p{L})|[×*])|(?:(?<!\\p{L})x|[×*])\\s*(\\d+)(?![\\p{L}\\d.])(?!\\s*(?:${units})\\b)`,
  "u",
);
const sizeBefore = new RegExp(`\\d\\s*(?:${units})$`);
const sizeAfter = new RegExp(`^\\d+(?:\\.\\d+)?\\s*(?:${units})\\b`);
// Names that start with a digit, so the digit is never a count.
const numbered =
  /(?<![\p{L}\d.])(?:7 ?up|5 ?star(?! (?:anise|fruit)))(?![\p{L}\d])/u;
export function parseLine(raw: string): Intent | undefined {
  if (!request.safeParse({ task: "basket", query: raw }).success) return;
  let line = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const name = numbered.exec(line)?.[0];
  // "ǂ" is a letter nobody types in a grocery list: it holds the name's place.
  if (name) line = line.replace(name, "ǂ");
  // A second such name would have its digit read as a count.
  if (numbered.test(line)) return;
  const sign = times.exec(line);
  const count = sign ? Number(sign[1] ?? sign[2]) : undefined;
  if (count !== undefined && !(count >= 1 && count <= 10)) return;
  if (sign) {
    const before = line.slice(0, sign.index).trim();
    const after = line.slice(sign.index + sign[0].length).trim();
    // "buldak 2x spicy": words on both sides and no size beside it, so the sign may be part of the name.
    if (before && after && !sizeBefore.test(before) && !sizeAfter.test(after))
      return;
    line = `${before} ${after}`;
  }
  const match = amount.exec(line);
  // A bare number beside a count is a second count: ask, don't pick one.
  if (sign && match && !match[2]) return;
  const rest = line.replace(amount, " ").trim().replace(/\s+/g, " ");
  if (
    !/^[\p{L}\p{M}][\p{L}\p{M} '-]*$/u.test(rest) ||
    /(?:^| )x(?: |$)/.test(rest) ||
    rest.length > 60 ||
    rest.split(" ").length > 5 ||
    /\b(for|under|people|budget|days?|week|chahiye|please|with|make|breakfast|dinner|dozen|rs)\b/.test(
      rest,
    )
  )
    return;
  const query = rest
    .split(" ")
    .map((word) => (name && word === "ǂ" ? name : (names.get(word) ?? word)))
    .join(" ");
  const n = Number(match?.[1] ?? 1);
  if (!(n > 0 && n <= 10000)) return;
  const unit = match?.[2];
  if (!unit)
    return Number.isInteger(n) && n <= 10
      ? { query, qty: count ?? n, packHint: null }
      : undefined;
  const pcs = /^(p|dozen)/.test(unit);
  const size = unit === "dozen" ? n * 12 : n;
  if (pcs && !Number.isInteger(size)) return;
  const suffix = pcs
    ? "pcs"
    : unit.startsWith("l")
      ? "l"
      : unit.startsWith("g")
        ? "g"
        : unit;
  return { query, qty: count ?? 1, packHint: `${size} ${suffix}` };
}

export type Line = {
  id: string;
  source: string;
  intent?: Intent;
  items?: ReviewItem[];
  /** The stores that answered this line's search, with products or without. */
  answered?: Provider[];
  chosen?: ReviewItem;
  store?: Provider;
};

const storeName =
  /\b(?:blinkit|zepto|(?:swiggy\s+)?instamart|big\s?basket|amazon[ -]now|flipkart[ -]minutes|jio\s?mart)\b/gi;
function parseStore(source: string) {
  if (source.includes("@")) return;
  const names = source.match(storeName);
  if (!names) return { query: source };
  if (
    names.length !== 1 ||
    /\b(?:not|except|avoid|without|skip|nahi)\b/i.test(source)
  )
    return;
  const key = names[0]
    ?.toLowerCase()
    .replace(/^swiggy\s+/, "")
    .replace(/[\s-]/g, "");
  const store = PROVIDERS.find((p) => p.replace("-", "") === key);
  if (!store) return;
  const query = source
    .replace(storeName, "@")
    .replace(/(?:\b(?:from|on|at|via)\s+)?@\s*(?:[:-]|\bse\b)?/i, " ")
    .trim();
  return { query, store };
}

export function unresolvedQuery(line: Line) {
  return line.intent ? undefined : parseStore(line.source)?.query;
}

export function parseList(value: string): Line[] {
  return value
    .split(
      /[\n;]|\s*,\s*(?![^,\n]*\b(?:for|under|budget)\b)|\s+(?:and|aur|और)\s+(?!.*\b(?:for|under|budget)\b)/iu,
    )
    .map((s) => s.trim())
    .filter(Boolean)
    .map((source, index) => {
      const parsed = parseStore(source);
      const intent = parsed && parseLine(parsed.query);
      const id = String(index);
      return {
        id,
        source,
        ...(intent ? { intent } : {}),
        ...(parsed?.store ? { store: parsed.store } : {}),
      };
    });
}
export function resolveLine(line: Line, answer: unknown): Line[] {
  const { source, id } = line;
  if (!parseStore(source)) return [line];
  const intents = basket.safeParse(answer).data?.intents;
  return intents?.length
    ? intents.map((intent, index) => ({
        id: `${id}.${index}`,
        source: intent.query,
        intent,
        ...(line.store ? { store: line.store } : {}),
      }))
    : [line];
}

const normalized = (s: string) => s.toLowerCase().trim().replace(/\s+/g, " ");
const pack = (s: string) =>
  normalized(s).replace(/(\d) (kg|g|ml|l)\b/g, "$1$2");
function identical(item: ReviewItem, chosen: ReviewItem) {
  return (
    normalized(item.label) === normalized(chosen.label) &&
    normalized(item.variant) === normalized(chosen.variant) &&
    pack(item.pack) === pack(chosen.pack)
  );
}

/** A store's dropped prices leave the lines, and it counts as not asked there. */
export function withoutDropped(lines: Line[], drops: Drops): Line[] {
  return lines.map((line) => {
    const gone = new Set(
      line.items?.filter((i) => dropped(i, drops)).map((i) => i.provider),
    );
    if (!gone.size) return line;
    const { items, chosen, answered, ...rest } = line;
    const left = items?.filter((item) => !dropped(item, drops));
    if (!left?.length) return rest;
    return {
      ...rest,
      items: left,
      ...(chosen && !dropped(chosen, drops) && { chosen }),
      ...(answered && { answered: answered.filter((p) => !gone.has(p)) }),
    };
  });
}

export function latestLines(lines: Line[]) {
  const quotes = latestQuotes(lines.flatMap((line) => line.items ?? []));
  return lines.map((line): Line => {
    const { id, source, intent, chosen, items, answered, store } = line;
    if (!items || !intent) return line;
    const latest = chosen && quotes.get(quoteKey(chosen));
    const current = [
      ...new Set(items.map((item) => quotes.get(quoteKey(item)) ?? item)),
    ];
    return {
      id,
      source,
      intent,
      items: current,
      ...(answered ? { answered } : {}),
      ...(store ? { store } : {}),
      ...(latest?.available && chosen && identical(latest, chosen)
        ? { chosen: latest }
        : {}),
    };
  });
}

export function selection(
  lines: Line[],
  initial: readonly CartItem[],
  pin: string | undefined,
  now: Date,
) {
  let cart = [...initial];
  const grouped = new Map<
    string,
    { chosen: ReviewItem; count: number; pinned: boolean }
  >();
  for (const { chosen, intent, store } of latestLines(lines)) {
    if (!chosen || !intent || (store && store !== chosen.provider)) return;
    const key = quoteKey(chosen);
    grouped.set(key, {
      chosen,
      count: (grouped.get(key)?.count ?? 0) + intent.qty,
      pinned: !!store || !!grouped.get(key)?.pinned,
    });
  }
  for (const { chosen, count, pinned } of grouped.values()) {
    if (
      addError(cart, chosen, pin, now) ||
      availableQuantity(cart, chosen) < count
    )
      return;
    cart = addSelection(cart, chosen, count);
    if (pinned)
      cart = setPinned(cart, `${chosen.provider}:${chosen.productId}`, true);
    if (!cart.some((i) => i.key === `${chosen.provider}:${chosen.productId}`))
      return;
  }
  return cart;
}

export function compareList(
  lines: Line[],
  connected: readonly Provider[],
  unconfirmed: readonly Provider[],
  now: Date,
  pin: string | undefined,
) {
  const current = latestLines(lines);
  const rows = current.map(
    ({ chosen, items }) =>
      items?.filter(
        (item) =>
          chosen &&
          item.available &&
          identical(item, chosen) &&
          currentPrice(item, pin, now),
      ) ?? [],
  );
  const eligible: ReviewItem[] = [];
  const stores = connected.map((provider) => {
    const branches = new Set(
      rows
        .flat()
        .filter((o) => o.provider === provider)
        .map((o) => o.storeId),
    );
    const branch = [...branches]
      .sort()
      .sort((a, b) => coverage(b) - coverage(a))[0];
    function coverage(id: string) {
      return rows.filter((row) =>
        row.some((item) => item.provider === provider && item.storeId === id),
      ).length;
    }
    const missing: string[] = [];
    const quantities = new Map<string, number>();
    let subtotal = 0;
    lines.forEach(({ source, intent }, index) => {
      const matches = rows[index]?.filter(
        (item) => item.provider === provider && item.storeId === branch,
      );
      const cheapest = matches?.sort(
        (a, b) =>
          paise(a.priceInr) - paise(b.priceInr) ||
          a.productId.localeCompare(b.productId),
      )[0];
      if (!cheapest || !matches || !intent) missing.push(source);
      else {
        eligible.push(...matches);
        const count = (quantities.get(cheapest.productId) ?? 0) + intent.qty;
        quantities.set(cheapest.productId, count);
        if (count > MAX_QUANTITY) missing.push(source);
        else subtotal += paise(cheapest.priceInr) * intent.qty;
      }
    });
    return {
      provider,
      missing,
      /** Item prices alone. None where the place isn't confirmed: those prices are in no total. */
      itemsPaise:
        missing.length || unconfirmed.includes(provider) ? null : subtotal,
    };
  });
  const cart = selection(lines, [], pin, now);
  const plan =
    cart?.length && rows.every((row) => row.length)
      ? optimizeBasket({ cart, offers: eligible, connected, unconfirmed, now })
      : undefined;
  // Complete baskets first, a confirmed area before an unconfirmed one, then fewest missing,
  // then by the sum of item prices.
  stores.sort(
    (a, b) =>
      Number(!!a.missing.length) - Number(!!b.missing.length) ||
      Number(unconfirmed.includes(a.provider)) -
        Number(unconfirmed.includes(b.provider)) ||
      a.missing.length - b.missing.length ||
      (a.itemsPaise ?? Number.MAX_SAFE_INTEGER) -
        (b.itemsPaise ?? Number.MAX_SAFE_INTEGER),
  );
  // Asked about a line and not answered. No card stands for such a store.
  const unread = connected.filter((provider) =>
    current.some(
      ({ store, answered }) =>
        answered &&
        (!store || store === provider) &&
        !answered.includes(provider),
    ),
  );
  // A failed search tells us nothing about missing items. Keep any offers for the plan.
  return {
    stores: stores.filter(({ provider }) =>
      current.every((line) => line.answered?.includes(provider) !== false),
    ),
    unread,
    plan: cart && plan && isNamed(cart, plan) ? plan : undefined,
  };
}
