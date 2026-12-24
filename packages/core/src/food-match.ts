/** Whether two services show one restaurant, one dish and one meal. A wrong
 *  "same" gives a wrong "Lowest": when in doubt, the answer is not "same". */
import { FOOD_SERVICES, type Restaurant } from "./food.js";

/** Raise it whenever a change here can give an old pair another answer. */
export const FOOD_RULES = 1;

export type Outlet =
  | { verdict: "same" }
  | { verdict: "different"; why: "kitchen" | "restaurant" | "outlet" }
  | { verdict: "unsure"; missing: "name" | "area" | "licence" | "street" };

/** Lower-case words of letters or of digits. "&" reads as "and"; an apostrophe
 *  splits nothing. */
function words(text: string): string[] {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/['‘’ʼ`]/g, "")
      .match(/\p{L}[\p{L}\p{M}]*|\p{N}+(?:\.\p{N}+)?|\.\p{N}+/gu) ?? []
  );
}

const within = (part: string[], whole: Set<string>) =>
  part.every((word) => whole.has(word));

const ownKitchen = (restaurant: Restaurant) =>
  FOOD_SERVICES[restaurant.service].sells === "own-kitchen";

/** The name's words without the parts that only say where the outlet is: after
 *  " - ", "|" or ",", or in brackets, with every word in one area or
 *  address. */
function brand(name: string, places: Set<string>[]): string[] {
  const outlet = (part: string) =>
    places.some((place) => within(words(part), place));
  const [first = "", ...rest] = name
    .normalize("NFKC")
    .replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (whole, round, square) =>
      outlet(round ?? square) ? " " : whole,
    )
    .split(/ - |\||,/);
  return words([first, ...rest.filter((part) => !outlet(part))].join(" "));
}

/** Six digits, not starting with 0; a space after three is allowed. */
const PIN = /(?<!\d)[1-9]\d{2} ?\d{3}(?!\d)/g;

/** An address's PIN (the last such number) and its other words. */
function parts(address: string | null) {
  const text = (address ?? "").normalize("NFKC");
  const found = [...text.matchAll(PIN)].at(-1);
  const rest = found
    ? `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`
    : text;
  return { pin: found?.[0].replace(" ", ""), words: new Set(words(rest)) };
}

/** The area's words stand in the address, in order and side by side. */
const stands = (area: string[], address: string | null) =>
  area.length > 0 &&
  ` ${words(address ?? "").join(" ")} `.includes(` ${area.join(" ")} `);

/** Are two services' restaurants one outlet? The first rule that applies
 *  answers. A licence proves the kitchen, not the restaurant: one kitchen can
 *  sell under many brands. */
export function sameRestaurant(a: Restaurant, b: Restaurant): Outlet {
  if (ownKitchen(a) || ownKitchen(b)) {
    return { verdict: "different", why: "kitchen" };
  }
  const places = [a.area, a.address, b.area, b.address].map(
    (place) => new Set(words(place ?? "")),
  );
  const one = brand(a.name, places);
  const two = brand(b.name, places);
  const [short, long] = one.length <= two.length ? [one, two] : [two, one];
  if (short.length === 0) return { verdict: "unsure", missing: "name" };
  if (short.join("") !== long.join("")) {
    return short.length < long.length && within(short, new Set(long))
      ? { verdict: "unsure", missing: "name" }
      : { verdict: "different", why: "restaurant" };
  }

  const x = parts(a.address);
  const y = parts(b.address);
  if (x.pin && y.pin && x.pin !== y.pin) {
    return { verdict: "different", why: "outlet" };
  }
  const areaA = words(a.area ?? "");
  const areaB = words(b.area ?? "");
  const agrees =
    (x.pin !== undefined && x.pin === y.pin) ||
    (areaA.length > 0 && areaA.join(" ") === areaB.join(" ")) ||
    stands(areaA, b.address) ||
    stands(areaB, a.address);
  if (!agrees) return { verdict: "unsure", missing: "area" };

  const numbered = (list: Set<string>) =>
    [...list].filter((word) => /\p{N}/u.test(word));
  const shared = numbered(x.words).some((word) => y.words.has(word));
  if (a.licence !== null && b.licence !== null) {
    if (a.licence !== b.licence) {
      return { verdict: "unsure", missing: "licence" };
    }
    // An address that isn't shown can't back up "same".
    const clash =
      numbered(x.words).length > 0 && numbered(y.words).length > 0 && !shared;
    return a.address === null || b.address === null || clash
      ? { verdict: "unsure", missing: "street" }
      : { verdict: "same" };
  }
  const [few, many] =
    x.words.size <= y.words.size ? [x.words, y.words] : [y.words, x.words];
  const common = [...few].filter((word) => many.has(word)).length;
  return shared && common * 5 >= few.size * 3
    ? { verdict: "same" }
    : { verdict: "unsure", missing: "street" };
}
