/** Whether two services show one restaurant, one dish and one meal. A wrong
 *  "same" gives a wrong "Lowest": when in doubt, the answer is not "same". */
import {
  type Aspect,
  type Dish,
  FOOD_SERVICES,
  type FoodMatch,
  type Meal,
  type MenuPage,
  type Restaurant,
} from "./food.js";

/** Raise it whenever a change here can give an old pair another answer. */
export const FOOD_RULES = 1;

export type Outlet =
  | { verdict: "same" }
  | { verdict: "different"; why: "kitchen" | "restaurant" | "outlet" }
  | { verdict: "unsure"; missing: "name" | "area" | "licence" | "street" };

const APOSTROPHE = /['‘’ʼ`]/g;

/** Lower-case words of letters or of digits. "&" reads as "and"; an apostrophe
 *  splits nothing. */
function words(text: string): string[] {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(APOSTROPHE, "")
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

/** An address's PIN (the last such number), its other words and its door
 *  marks: each whole run that holds a digit ("2nd", "4b") or is one letter. */
function parts(address: string | null) {
  const text = (address ?? "").normalize("NFKC");
  const found = [...text.matchAll(PIN)].at(-1);
  const rest = found
    ? `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`
    : text;
  const runs =
    rest
      .toLowerCase()
      .replace(APOSTROPHE, "")
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return {
    pin: found?.[0].replace(" ", ""),
    words: new Set(words(rest)),
    marks: new Set(runs.filter((run) => /\p{N}|^\p{L}$/u.test(run))),
  };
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

  if (a.licence !== null && b.licence !== null) {
    if (a.licence !== b.licence) {
      return { verdict: "unsure", missing: "licence" };
    }
    // An address that isn't shown can't back up "same". Nor can two where
    // each has a door mark the other lacks.
    const clash =
      !within([...x.marks], y.marks) && !within([...y.marks], x.marks);
    return a.address === null || b.address === null || clash
      ? { verdict: "unsure", missing: "street" }
      : { verdict: "same" };
  }
  // No licence to lean on: the marks must be the very same, and letters
  // alone prove nothing.
  const matching =
    x.marks.size === y.marks.size &&
    within([...x.marks], y.marks) &&
    [...x.marks].some((mark) => /\p{N}/u.test(mark));
  const [few, many] =
    x.words.size <= y.words.size ? [x.words, y.words] : [y.words, x.words];
  const common = [...few].filter((word) => many.has(word)).length;
  return matching && common * 5 >= few.size * 3
    ? { verdict: "same" }
    : { verdict: "unsure", missing: "street" };
}

const SIZE =
  /^(quarter|half|full|small|medium|large|regular|mini|jumbo|single|double)$/;
const COMBO = /^(combo|meal|thali|box|platter|bucket)(e?s)?$/;
/** Between two numbers of one amount: "6 to 8", "2 x 250". */
const LINK = /^(to|or|x|up|upto)$/;
const NUMBERS =
  "one two three four five six seven eight nine ten eleven twelve".split(" ");

/** Unit word: the kind of amount, and what one of it counts for. */
const UNITS = new Map<string, [kind: string, factor: number]>();
for (const [kind, factor, names] of [
  ["pieces", 1, "pc pcs piece pieces nos"],
  ["g", 1, "g gm gms gram grams"],
  ["g", 1000, "kg kgs"],
  ["ml", 1, "ml"],
  ["ml", 1000, "l ltr litre litres liter liters"],
  ["inches", 1, "inch inches"],
  ["serves", 1, "serving servings"],
] as const) {
  for (const name of names.split(" ")) UNITS.set(name, [kind, factor]);
}

const isNumber = (word = "") =>
  NUMBERS.includes(word) || /^\.?\p{N}/u.test(word);

function amount(word: string, factor: number) {
  const value = NUMBERS.indexOf(word) + 1 || Number(word);
  return Number.isNaN(value) ? word : String(value * factor);
}

/** The words of a text that state no amount. The amounts go into `found`, by
 *  kind; size words count only where `sizes` is set. */
function read(
  text: string | null,
  sizes: boolean,
  found: Map<string, Set<string>>,
): string[] {
  const list = words(
    (text ?? "")
      .normalize("NFKC")
      .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
      .replace(/(\d+)\s*[/⁄]\s*(\d+)/g, (_, n, d) => String(n / d))
      .replace(/(\d)\s*[-–—~]\s*(?=\d)/g, "$1 to "),
  );
  const used = new Set<number>();
  const take = (kind: string, value: string[], from: number, to: number) => {
    found.set(kind, (found.get(kind) ?? new Set()).add(value.join(" ")));
    for (let i = from; i <= to; i++) used.add(i);
  };
  for (const [i, word] of list.entries()) {
    const unit = UNITS.get(word);
    if (sizes && SIZE.test(word)) {
      take("size", [word], i, i);
    } else if (word === "serves") {
      let end = i + 1;
      while (isNumber(list[end]) || LINK.test(list[end] ?? "")) end++;
      const value = list.slice(i + 1, end);
      if (value.some((part) => isNumber(part))) {
        const amounts = value.map((part) => amount(part, 1));
        take("serves", amounts, i, end - 1);
      }
    } else if (unit && isNumber(list[i - 1])) {
      let from = i - 1;
      while (LINK.test(list[from - 1] ?? "") && isNumber(list[from - 2])) {
        from -= 2;
      }
      const [kind, factor] = unit;
      const value = list.slice(from, i).map((part) => amount(part, factor));
      take(kind, value, from, i);
    }
  }
  return list.filter((_, i) => !used.has(i));
}

/** A dish's name without its portion, what else its portion says, its amounts
 *  and whether it is a combo. */
function readDish(dish: Dish) {
  const amounts = new Map<string, Set<string>>();
  const name = read(dish.name, true, amounts).sort();
  const portion = read(dish.portion, true, amounts).sort().join(" ");
  read(dish.description, false, amounts);
  const all = [dish.name, dish.portion, dish.description].join(" ");
  const combo =
    /[+＋]/.test(all) || words(all).some((word) => COMBO.test(word));
  return { name, portion, amounts, combo };
}

/** How many different words two names share. */
const overlap = (a: string[], b: string[]) =>
  new Set(a.filter((word) => b.includes(word))).size;

const label = (dish: Dish) =>
  words(`${dish.name} ${dish.portion ?? ""}`)
    .sort()
    .join(" ");

/** The same name and portion stands twice: which one is meant isn't known. */
const twice = (menu: MenuPage, dish: Dish) =>
  menu.dishes.filter((other) => label(other) === label(dish)).length > 1;

/** One dish of one menu against one of another's. Null: nothing alike, an id
 *  that isn't in its menu, or two menus of one service. */
export function matchDish(
  menuA: MenuPage,
  idA: string,
  menuB: MenuPage,
  idB: string,
): FoodMatch | null {
  const dishA = menuA.dishes.find((dish) => dish.id === idA);
  const dishB = menuB.dishes.find((dish) => dish.id === idB);
  const here = menuA.restaurant;
  const there = menuB.restaurant;
  if (!dishA || !dishB || here.service === there.service) return null;
  const x = readDish(dishA);
  const y = readDish(dishB);
  const shorter = Math.min(new Set(x.name).size, new Set(y.name).size);
  if (shorter === 0 || overlap(x.name, y.name) * 2 < shorter) return null;

  const key = {
    a: { service: here.service, restaurantId: here.id, dishId: idA },
    b: { service: there.service, restaurantId: there.id, dishId: idB },
    rulesVersion: FOOD_RULES,
  };
  const differs: Aspect[] = [];
  const missing: Aspect[] = [];
  const outlet = sameRestaurant(here, there);
  if (outlet.verdict === "different") differs.push(outlet.why);
  if (outlet.verdict === "unsure") missing.push("outlet");
  // Another kitchen: nothing else is worth saying.
  if (differs.includes("kitchen")) {
    return { ...key, verdict: "similar", differs, missing };
  }

  if (x.name.join(" ") !== y.name.join(" ")) differs.push("name");

  const contents = (dish: Dish) => words(dish.description ?? "").join(" ");
  const untold = !dishA.description || !dishB.description;
  if (x.combo !== y.combo) differs.push("combo");
  else if (x.combo && (untold || contents(dishA) !== contents(dishB))) {
    missing.push("combo");
  }

  const kinds = [...new Set([...x.amounts.keys(), ...y.amounts.keys()])];
  const values = (kind: string) =>
    new Set([...(x.amounts.get(kind) ?? []), ...(y.amounts.get(kind) ?? [])]);
  if (kinds.some((kind) => values(kind).size > 1)) {
    differs.push("portion");
  } else if (
    x.portion !== y.portion ||
    kinds.some((kind) => !x.amounts.has(kind) || !y.amounts.has(kind))
  ) {
    missing.push("portion");
  }

  if (dishA.diet !== dishB.diet) {
    (dishA.diet && dishB.diet ? differs : missing).push("diet");
  }
  const open = (dish: Dish) =>
    dish.options === null || dish.options === "required";
  if (open(dishA) || open(dishB) || dishA.options !== dishB.options) {
    missing.push("options");
  }
  if (twice(menuA, dishA) || twice(menuB, dishB)) missing.push("choice");
  const [p, q] = [dishA.pricePaise, dishB.pricePaise];
  if (p !== null && q !== null && (p > 2 * q || q > 2 * p)) {
    differs.push("price");
  }

  return differs.length + missing.length === 0
    ? { ...key, verdict: "same" }
    : { ...key, verdict: "similar", differs, missing };
}

/** The one dish of the other menu that a dish is, or else is most like: of the
 *  similar, the one sharing most words. Two that are the same: neither. */
function bestMatch(menuA: MenuPage, idA: string, menuB: MenuPage) {
  const found = menuB.dishes.flatMap<FoodMatch>((dish) =>
    dish.id === null ? [] : (matchDish(menuA, idA, menuB, dish.id) ?? []),
  );
  const sames = found.filter((match) => match.verdict === "same");
  if (sames.length > 0) return sames.length === 1 ? (sames[0] ?? null) : null;
  const nameOf = (menu: MenuPage, id: string) => {
    const dish = menu.dishes.find((other) => other.id === id);
    return dish ? readDish(dish).name : [];
  };
  const wanted = nameOf(menuA, idA);
  const shared = (match: FoodMatch) =>
    overlap(wanted, nameOf(menuB, match.b.dishId));
  // Sorting is stable: equals keep the menu's order.
  return found.sort((p, q) => shared(q) - shared(p))[0] ?? null;
}

/** What the user may settle. Never a known difference. */
const ASKABLE: readonly Aspect[] = ["outlet", "portion", "diet", "options"];

/** Whether the user may be asked if this pair is what they meant. */
function askable(match: FoodMatch, menuA: MenuPage, menuB: MenuPage) {
  const settled = (menu: MenuPage, id: string) => {
    const options = menu.dishes.find((dish) => dish.id === id)?.options;
    return options === "none" || options === "optional";
  };
  return (
    settled(menuA, match.a.dishId) &&
    settled(menuB, match.b.dishId) &&
    (match.verdict === "same" ||
      (match.differs.length === 0 &&
        match.missing.every((aspect) => ASKABLE.includes(aspect))))
  );
}

/** A meal of menuA, looked for in another service's menu. `meal`: every line is
 *  the same there. `askUser`: the meal to ask the user "Is this the same
 *  meal?" about. */
export function matchMeal(
  menuA: MenuPage,
  meal: Meal,
  menuB: MenuPage,
): {
  meal: Meal | null;
  askUser: Meal | null;
  lines: { dishId: string; best: FoodMatch | null }[];
} {
  // Another restaurant's meal may hold the same ids.
  const ours =
    meal.service === menuA.restaurant.service &&
    meal.restaurantId === menuA.restaurant.id;
  const lines = meal.lines.map(({ dishId }) => ({
    dishId,
    best: ours ? bestMatch(menuA, dishId, menuB) : null,
  }));
  const moved = meal.lines.flatMap(({ quantity }, i) => {
    const best = lines[i]?.best;
    return best ? [{ dishId: best.b.dishId, quantity }] : [];
  });
  // Every line found, each at a dish of its own.
  const whole =
    moved.length === meal.lines.length &&
    new Set(moved.map((line) => line.dishId)).size === moved.length;
  const there: Meal | null = whole
    ? {
        service: menuB.restaurant.service,
        restaurantId: menuB.restaurant.id,
        lines: moved,
      }
    : null;
  const same = lines.every(({ best }) => best?.verdict === "same");
  const ask =
    !same && lines.every(({ best }) => best && askable(best, menuA, menuB));
  return { meal: same ? there : null, askUser: ask ? there : null, lines };
}
