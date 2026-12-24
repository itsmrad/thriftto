import { matchOffers, pricesToCompare } from "@thriftto/comparison/match";
import type { AttributeName, Match, Offer, Paise } from "@thriftto/core/shop";
import { quoteAge } from "../quotes.ts";
import type { ShopRead, ShopSource } from "./run.ts";
import type { problem } from "./words.ts";

/**
 * Off until 200 real pairs, labelled by a person, show no wrong "same". While it is off nothing is
 * folded, and neither "same product" nor "lowest" is said anywhere.
 */
export const sameOn: boolean = false;

/** What stands in one place of the list. More than one offer only for the same product. */
export type Card = [Offer, ...Offer[]];
type Shop = Pick<ShopSource, "id" | "name">;
/** By shop. Nothing: it is still being asked. */
export type Said = Readonly<
  Record<
    string,
    | Extract<ShopRead, { state: "ok" }>
    | Parameters<typeof problem>[0]
    | undefined
  >
>;

export const idOf = ({ key }: Offer) => `${key.store}:${key.storeProductId}`;

type Judged = { match: Match | null; prices: ReadonlyMap<Offer, Paise> };
const judgedBefore = new WeakMap<Offer, WeakMap<Offer, Judged>>();
/** An offer never changes, a new read brings a new one. So each pair is judged once. */
function judged(one: Offer, two: Offer): Judged {
  const [a, b] = one.key.store < two.key.store ? [one, two] : [two, one];
  const known = judgedBefore.get(a) ?? new WeakMap<Offer, Judged>();
  judgedBefore.set(a, known);
  let answer = known.get(b);
  if (!answer) {
    const match = matchOffers(a, b);
    const prices = new Map<Offer, Paise>();
    const both = match?.verdict === "same" && pricesToCompare(match, a, b);
    if (both) prices.set(a, both.a).set(b, both.b);
    answer = { match, prices };
    known.set(b, answer);
  }
  return answer;
}

/** The same as every offer in it: A = B and B = C is not enough for A and C. */
const fits = (card: Card, offer: Offer) =>
  card.every((one) => judged(one, offer).match?.verdict === "same");

/** The shop's own order, but a paid place is no reason to stand first. */
function unpaidFirst(offers: readonly Offer[]) {
  const at = offers.findIndex(({ sponsored }) => !sponsored);
  const first = offers[at];
  return first ? [first, ...offers.filter((offer) => offer !== first)] : offers;
}

/**
 * One list of what all shops found: each in its own order, one after the other in turns.
 * `shown` is the list as it stands, `seen` how many of its cards the user has had on the screen.
 * Those keep their places. Nothing in `shown` goes away, whatever a shop says or fails to say later.
 */
export function oneList(
  shown: readonly Card[],
  answers: readonly (readonly Offer[])[],
  seen: number,
  folded = sameOn,
): Card[] {
  const newest = new Map(answers.flat().map((offer) => [idOf(offer), offer]));
  const kept = shown
    .slice(0, seen)
    .map((card) => card.map((offer) => newest.get(idOf(offer)) ?? offer));
  const placed = new Set(kept.flat().map(idOf));
  const queues = new Map<string, Offer[]>();
  for (const offer of [...answers.flatMap(unpaidFirst), ...shown.flat()]) {
    if (placed.has(idOf(offer))) continue;
    placed.add(idOf(offer));
    const queue = queues.get(offer.key.store) ?? [];
    queue.push(offer);
    queues.set(offer.key.store, queue);
  }
  // Last in each round: the shop that had the place before, or at the top one with only ads.
  const before = kept.at(-1)?.[0]?.key.store;
  const waits = ([store, [first]]: [string, Offer[]]) =>
    Number(before ? store === before : first?.sponsored === true);
  const turns = [...queues]
    .sort((a, b) => waits(a) - waits(b))
    .flatMap(([, queue], turn) =>
      queue.map((offer, round) => ({ offer, round, turn })),
    )
    .sort((a, b) => a.round - b.round || a.turn - b.turn)
    .map(({ offer }) => offer);
  const cards = kept.flatMap(([first]): Card[] => (first ? [[first]] : []));
  // A price read anew can end a match, so those in a card are asked again too, before all others.
  for (const offer of [...kept.flatMap(([, ...rest]) => rest), ...turns]) {
    const card = folded && cards.find((one) => fits(one, offer));
    if (card) card.push(offer);
    else cards.push([offer]);
  }
  return cards;
}

/** Only prices that may be compared: for everyone, in stock, seen in the last 30 minutes. */
function prices(card: readonly Offer[], now: Date) {
  const fresh = card.filter(({ seen }) => !quoteAge(seen.at, now).stale);
  return new Map(
    fresh.flatMap((a, i) =>
      fresh.slice(i + 1).flatMap((b) => [...judged(a, b).prices]),
    ),
  );
}

/** A card's offers, lowest first. Those whose prices can't be compared follow. */
export function byPrice(card: readonly Offer[], now: Date) {
  const known = prices(card, now);
  const at = (offer: Offer) => known.get(offer) ?? Number.MAX_SAFE_INTEGER;
  return [...card].sort((a, b) => at(a) - at(b));
}

/** What may be said of the first price of `byPrice`, or nothing. */
export function lowest(
  card: readonly Offer[],
  shops: readonly Shop[],
  said: Said,
  now: Date,
) {
  if (shops.some(({ id }) => !said[id])) return;
  const compared = [...prices(card, now).keys()];
  if (compared.length < 2) return;
  const answered = shops.filter(
    ({ id }) =>
      said[id]?.state === "ok" ||
      said[id]?.state === "empty" ||
      compared.some(({ key }) => key.store === id),
  ).length;
  const part = compared.length === answered ? "" : `${compared.length} of `;
  const costs = compared.map(({ delivery }) => delivery?.chargePaise ?? null);
  return [
    `Lowest of ${part}the ${answered} shops that answered`,
    costs.includes(null)
      ? "Delivery cost not known"
      : costs.some(Boolean) && "Delivery costs extra",
  ]
    .filter(Boolean)
    .join(". ");
}

/** The likelier ones first. An accessory of the product comes last. */
const rank = (match: Match) =>
  match.reason === "lookalike"
    ? 3
    : ["same", "unsure", "similar"].indexOf(match.verdict);

/**
 * What the other shops have beside the opened product. `same` starts with it and holds nothing else
 * while nothing is folded. `similar` has one entry for each shop left, without `found` if it has nothing.
 */
export function beside(
  opened: Offer,
  offers: readonly Offer[],
  shops: readonly Shop[],
  folded = sameOn,
) {
  const same: Card = [opened];
  if (folded)
    for (const offer of offers) if (fits(same, offer)) same.push(offer);
  const similar = shops
    .filter(({ id }) => !same.some(({ key }) => key.store === id))
    .map((shop) => ({
      shop,
      found: offers
        .flatMap((offer) => {
          if (offer.key.store !== shop.id) return [];
          const { match } = judged(opened, offer);
          return match ? [{ offer, match }] : [];
        })
        .sort((a, b) => rank(a.match) - rank(b.match))[0],
    }));
  return { same, similar };
}

const NAMES: Record<AttributeName, string> = {
  brand: "brand",
  model: "model",
  modelNumber: "model number",
  gtin: "barcode",
  ramGb: "RAM",
  storageGb: "storage",
  colour: "colour",
  size: "size",
  pack: "pack size",
  condition: "new or used",
  bundle: "what comes with it",
  kind: "kind of product",
  specs: "other details",
};

/** What differs from the opened product, or isn't known. */
export function difference({ verdict, reason, differs, missing }: Match) {
  const list = (names: AttributeName[]) =>
    names.map((name) => NAMES[name]).join(", ");
  const parts = [
    differs.length &&
      `${verdict === "similar" ? "Different" : "Not clear"}: ${list(differs)}`,
    missing.length && `Not known: ${list(missing)}`,
    reason === "price-far-apart" && "The prices are far apart",
    reason === "lookalike" && !differs.length && "May be something else",
  ].filter(Boolean);
  return parts.length ? parts.join(". ") : undefined;
}
