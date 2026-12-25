import type { ReviewItem } from "./capture.ts";
import { CONTAINERS, SPELLINGS } from "./product-words.ts";
import { packKey, packSize } from "./quotes.ts";

/**
 * The one place that says whether two stores sell the same thing. Fixed words only, never a guess: a wrong match would
 * show another product as the cheaper price, a missed one is only a second card.
 */
export type Named = Pick<
  ReviewItem,
  "label" | "pack" | "provider" | "productId"
> &
  Partial<Pick<ReviewItem, "variant" | "brand" | "pin">>;

type Name = {
  /** The store's own text, without capitals and doubled spaces. */
  text: string;
  /** What has to be equal at two stores. */
  words: string;
  /** The container it names, or "". */
  container: string;
  size: string;
};

const SIZE =
  /(?<![\p{L}\p{N}.])(?:pack of \d+|(?:\d+\s*[x×]\s*)?\d+(?:\.\d+)?\s*(?:kg|gms?|grams?|g|ml|litres?|ltr|l|pcs?|pieces?|units?)(?:\s*[x×]\s*\d+)?)(?![\p{L}\p{N}])/gu;
const plain = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
// "3.5%" and "Calci+" are words of their own; an apostrophe parts none.
const split = (text: string): string[] =>
  (
    text.replace(/['’`]/g, "").match(/[\p{L}\p{M}\p{N}]+(?:\.\d+)?[+%]*/gu) ??
    []
  ).map(
    (word) =>
      (Object.hasOwn(SPELLINGS, word) ? SPELLINGS[word] : word) as string,
  );
const isContainer = (word: string) => Object.hasOwn(CONTAINERS, word);

/** A container stands at the end or in brackets. "Bottle gourd" isn't one, nor is anything sold by the piece. */
function takeContainers(text: string, found: Set<string>) {
  const take = (words: string[]) => {
    for (const word of words) if (CONTAINERS[word]) found.add(CONTAINERS[word]);
  };
  const words = split(
    text.replace(/[([]([^()[\]]*)[)\]]/g, (all, inside: string) => {
      const words = split(inside);
      if (!words.length || !words.every(isContainer)) return all;
      take(words);
      return " ";
    }),
  );
  let end = words.length;
  while (end && isContainer(words[end - 1] ?? "")) end--;
  take(words.slice(end));
  return words.slice(0, end);
}

const names = new WeakMap<object, Name>();

function nameOf(item: Named): Name {
  const known = names.get(item);
  if (known) return known;
  const size = packKey(item.pack);
  const read = packSize(item.pack);
  const text = JSON.stringify([
    plain(item.label),
    plain(item.variant ?? item.label),
  ]);
  const containers = new Set<string>();
  const [label, variant] = [item.label, item.variant ?? ""].map((part) => {
    const rest = part
      .normalize("NFKC")
      .toLowerCase()
      .replace(SIZE, (found) =>
        packSize(found) && packKey(found) === size ? " " : found,
      );
    const words =
      !read || read.basis === "piece"
        ? split(rest)
        : takeContainers(rest, containers);
    return words.filter((word, i) => /\d/.test(word) || word !== words[i - 1]);
  }) as [string[], string[]];
  const words = [...label];
  if (!` ${label.join(" ")} `.includes(` ${variant.join(" ")} `))
    words.push(...variant);
  const brand = split((item.brand ?? "").normalize("NFKC").toLowerCase());
  if (words.length)
    words.unshift(...brand.filter((word) => !words.includes(word)));
  const name = {
    text,
    // Without a size that can be read, only the very same text will do. "1 ltr" as a name says nothing at all.
    words: !words.length
      ? `${text} ${item.provider}:${item.productId}`
      : read
        ? words.join(" ")
        : `${text} ${brand.join(" ")}`,
    container: [...containers].sort().join(" "),
    size,
  };
  names.set(item, name);
  return name;
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

type Group<T> = { items: T[]; container: string; alone: boolean };

/** Offers with equal words, size and PIN, in the groups that are surely one product each. */
function sure<T extends Named>(offers: readonly T[]): Group<T>[] {
  const container = (item: T) => nameOf(item).container;
  const named = new Set(offers.map(container).filter(Boolean));
  // One that names no container joins the only container named, unless a store lists it both ways.
  const unsure =
    named.size > 1 ||
    offers.some(
      (item) =>
        !container(item) &&
        offers.some((o) => o.provider === item.provider && container(o)),
    );
  return (unsure ? groupBy(offers, container) : [[...offers]]).flatMap(
    (group) => {
      const text = (item: T) => nameOf(item).text;
      const out = new Set<string>();
      let split = false;
      for (const own of groupBy(group, (item) => item.provider)) {
        const texts = [...new Set(own.map(text))];
        if (texts.length < 2) continue;
        // A store with two names for it: only the one written just as at another store stays.
        const exact = texts.filter((t) =>
          group.some((o) => o.provider !== own[0]?.provider && text(o) === t),
        );
        if (exact.length > 1) split = true;
        for (const t of texts)
          if (exact.length !== 1 || t !== exact[0]) out.add(t);
      }
      const alone = (item: T) => split || out.has(text(item));
      const kind = group.map(container).find(Boolean) ?? "";
      const together = group.filter((item) => !alone(item));
      return [
        ...(together.length
          ? [{ items: together, container: kind, alone: false }]
          : []),
        ...groupBy(group.filter(alone), text).map((items) => ({
          items,
          container: kind,
          alone: true,
        })),
      ];
    },
  );
}

/** Each product with all its sizes. The order of the offers changes nothing but the order of the products. */
export function byProduct<T extends Named>(offers: readonly T[]) {
  return groupBy(offers, (o) =>
    JSON.stringify([o.pin, nameOf(o).words]),
  ).flatMap((family) => {
    const groups = groupBy(family, (o) => nameOf(o).size).flatMap(sure);
    const cards = new Map<string, { key: string; items: T[] }>();
    const first = family[0] as T;
    const put = (kind: string, items: T[]) => {
      const key = JSON.stringify([first.pin, nameOf(first).words, kind]);
      const card = cards.get(key);
      if (card) card.items.push(...items);
      else cards.set(key, { key, items: [...items] });
    };
    const sized = groups.filter((g) => !g.alone && g.container);
    for (const { items, container } of sized) put(container, items);
    for (const { items, container, alone } of groups) {
      const [item] = items;
      if (!item || (!alone && container)) continue;
      if (alone) {
        put(`${container} ${nameOf(item).text}`, items);
        continue;
      }
      // A size that no store names a container for stays with the store's other sizes, if there is no doubt.
      const own = sized.filter((g) =>
        g.items.some(
          (o) =>
            !nameOf(o).container &&
            items.some((i) => i.provider === o.provider),
        ),
      );
      const kinds = [
        ...new Set((own.length ? own : sized).map((g) => g.container)),
      ];
      const [kind = ""] = kinds;
      const taken = sized.some(
        (g) =>
          g.container === kind &&
          g.items.some((o) => nameOf(o).size === nameOf(item).size),
      );
      put(kinds.length === 1 && !taken ? kind : "", items);
    }
    return [...cards.values()];
  });
}

/** Whether both could be the same thing in the same size: enough to keep an offer, not to compare it. */
export const maybeSame = (a: Named, b: Named) =>
  nameOf(a).size === nameOf(b).size && nameOf(a).words === nameOf(b).words;

/** The same thing in any size, of two offers on one card: there no two containers are named. */
export const sameProduct = (a: Named, b: Named) =>
  nameOf(a).words === nameOf(b).words;

/** The offers that are surely the same product and size as this one. Give it all offers known: another one can be a doubt. */
export function sameAs<T extends Named>(item: Named, offers: readonly T[]) {
  const others = offers.filter((o) => o.pin === item.pin && maybeSame(o, item));
  const group = sure<Named>([item, ...others]).find((g) =>
    g.items.includes(item),
  );
  return others.filter((o) => group?.items.includes(o));
}

/** Whether two names say the same without the other offers: a container counts only if both name it or none does. */
export function sameName(a: Named, b: Named) {
  const [x, y] = [nameOf(a), nameOf(b)];
  return (
    x.container === y.container &&
    x.words === y.words &&
    (a.provider !== b.provider || x.text === y.text)
  );
}

/** A cart line keeps no brand, and an old one no variant. The brand is only ever its store's own offer's. */
export const asOffer = <T extends Named>(
  line: T,
  offer: Named | undefined,
): T => {
  const own =
    line.provider === offer?.provider && line.productId === offer.productId;
  const variant = line.variant ?? offer?.variant;
  const brand = line.brand ?? (own ? offer.brand : undefined);
  return variant === line.variant && brand === line.brand
    ? line
    : {
        ...line,
        ...(variant === undefined ? {} : { variant }),
        ...(brand === undefined ? {} : { brand }),
      };
};
