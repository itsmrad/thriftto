import { z } from "zod";
import {
  type BasketPage,
  type DishesPrice,
  type FinalTotal,
  FOOD_SERVICES,
  type Meal,
  type MenuPage,
  mealSchema,
  type NoTotal,
  totalOf,
  type WebFoodService,
} from "./food.js";
import { type IsoTime, isoTimeSchema, type Paise, text } from "./shop.js";

// What Food may price, call lowest, add and take out. Every page here has
// already been parsed by its schema in food.ts, never raw page data.

const MINUTE = 60_000;
const age = (at: IsoTime, now: IsoTime) => Date.parse(now) - Date.parse(at);

/** The dish prices alone: no fee is in it, so it is never a total. */
export function dishesPrice(
  menu: MenuPage,
  meal: Meal,
  at: IsoTime,
): DishesPrice | null {
  const { service, id } = menu.restaurant;
  if (service !== meal.service || id !== meal.restaurantId) return null;
  let paise = 0;
  for (const line of meal.lines) {
    const dish = menu.dishes.find((d) => d.id === line.dishId);
    if (!dish || dish.available === false || dish.pricePaise === null) {
      return null;
    }
    paise += dish.pricePaise * line.quantity;
  }
  return { includes: "dishes", paise, at };
}

/** "all": the basket is exactly this meal. "part": nothing but this meal, with
 *  a dish missing or fewer of one. Undefined: anything else is in it. */
function holds(basket: BasketPage, meal: Meal): "all" | "part" | undefined {
  if (
    basket.service !== meal.service ||
    basket.restaurantId !== meal.restaurantId
  ) {
    return;
  }
  const wanted = new Map(meal.lines.map((l) => [l.dishId, l.quantity]));
  let short = false;
  for (const line of basket.lines) {
    const quantity = wanted.get(line.dishId);
    // An option is a choice we didn't make, so the line isn't ours.
    if (quantity === undefined || line.quantity > quantity) return;
    if (line.options === null || line.options.length > 0) return;
    if (line.quantity < quantity) short = true;
    wanted.delete(line.dishId); // a second line of one dish finds nothing
  }
  return short || wanted.size > 0 ? "part" : "all";
}

/** Whether every line of the basket was read. "no": the page showed another
 *  number of them, or they don't add up to its items. */
function readWhole(basket: BasketPage): "yes" | "no" | "unknown" {
  const { cardsSeen, lines } = basket;
  if (cardsSeen !== null && cardsSeen !== lines.length) return "no";
  const items = basket.bill?.itemsPaise ?? null;
  if (items === null || lines.some((line) => line.paise === null)) {
    return "unknown";
  }
  const sum = lines.reduce((n, line) => n + (line.paise ?? 0), 0);
  if (Math.abs(sum - items) > 100) return "no";
  return cardsSeen === null ? "unknown" : "yes";
}

/** The page's own total for this meal at the confirmed address, or why not. */
export function mealTotal(
  meal: Meal,
  basket: BasketPage,
  confirmedPlace: string | null,
  at: IsoTime,
): FinalTotal | NoTotal | "other-basket" | "other-place" | "cannot-order" {
  if (holds(basket, meal) !== "all") return "other-basket";
  if (basket.place === null || basket.place !== confirmedPlace) {
    return "other-place";
  }
  if (basket.stopText !== null) return "cannot-order";
  if (readWhole(basket) === "no") return "does-not-add-up";
  // Neither a count nor every price: nothing shows that we read every line.
  if (basket.cardsSeen === null && basket.lines.some((l) => l.paise === null)) {
    return "fees-not-read";
  }
  return totalOf(meal.service, basket.bill, at);
}

/** `same` is about the WHOLE meal (from the meal match or the user's yes, never
 *  from a single dish), and every row's total comes from `mealTotal` for that
 *  meal with the same quantities, at the confirmed address. */
export type TotalRow = {
  service: WebFoodService;
  same: "rules" | "user" | null;
  total: FinalTotal | null;
};

/** The only place Food says "Lowest", and never alone: of the five services
 *  Toing and Swish show no price and Bistro never has the same meal, so some
 *  are always unchecked. */
export function lowestTotal(
  rows: readonly TotalRow[],
  now: IsoTime,
):
  | {
      services: WebFoodService[];
      paise: Paise;
      checked: number;
      byUser: boolean;
      label: string;
    }
  | undefined {
  if (new Set(rows.map((row) => row.service)).size !== rows.length) return;
  const counted = rows.flatMap(({ service, same, total }) => {
    if (same === null || total === null || total.service !== service) return [];
    if (FOOD_SERVICES[service].sells === "own-kitchen") return [];
    // The other service's total has no tip or donation in it.
    const tipped = total.bill.charges.some(
      (c) => c.covers.includes("optional") && c.paise !== 0,
    );
    const old = age(total.at, now);
    return !tipped && old >= 0 && old <= 10 * MINUTE
      ? [{ service, same, total }]
      : [];
  });
  const account = counted[0]?.total.bill.account;
  // A guest's total and a signed-in one differ by the user's own offers.
  if (counted.length < 2 || !account) return;
  if (counted.some((row) => row.total.bill.account !== account)) return;
  const paise = Math.min(...counted.map((row) => row.total.paise));
  return {
    services: counted.flatMap((row) =>
      row.total.paise === paise ? [row.service] : [],
    ),
    paise,
    checked: counted.length,
    byUser: counted.some((row) => row.same === "user"),
    label: `Lowest of the ${counted.length} services checked`,
  };
}

/** What we put in a user's basket, kept until it is out. "uncertain" from before
 *  the first press; "left": we couldn't take it out. */
export const ourBasketSchema = z.strictObject({
  v: z.literal(1),
  meal: mealSchema,
  /** The names, for the notice. */
  restaurant: text(200),
  dishes: z.array(text(200)),
  state: z.enum(["added", "uncertain", "removing", "left"]),
  /** Our last press, or the read that confirmed it. A later read never moves
   *  it. */
  at: isoTimeSchema,
});
export type OurBasket = z.infer<typeof ourBasketSchema>;

/** A press of ours may still land, so an empty basket proves nothing yet. */
const mayStillLand = (ours: OurBasket, now: IsoTime) =>
  (ours.state === "uncertain" || ours.state === "removing") &&
  age(ours.at, now) < 2 * MINUTE;

/** Only "fill" allows a press. An "empty" given here or to `mayRemove` must be
 *  a read of the record's own service, signed in to the same account as when we
 *  added. */
export function mayFill(
  meal: Meal,
  basket: BasketPage | "empty",
  ours: OurBasket | null,
  now: IsoTime,
): "fill" | "already-there" | "ours-other-meal" | "not-ours" | "ask-user" {
  if (basket === "empty") {
    return ours && mayStillLand(ours, now) ? "ask-user" : "fill";
  }
  if (holds(basket, meal) === "all") return "already-there";
  const have = ours && holds(basket, ours.meal);
  if (have === "all") return "ours-other-meal";
  return have === "part" ? "ask-user" : "not-ours";
}

/** `basket` is the fresh read after the last press; null: we got none. Only for
 *  the read straight after our own press: never for a stored record, never
 *  after `already-there`. */
export function afterAdd(
  meal: Meal,
  basket: BasketPage | "empty" | null,
): "added" | "uncertain" {
  if (basket === null || basket === "empty") return "uncertain";
  return holds(basket, meal) === "all" && readWhole(basket) !== "no"
    ? "added"
    : "uncertain";
}

/** Only "remove" allows a press: minus, on the basket lines of this read, at
 *  most the quantity read. Never a clear-basket button or a menu card, as a
 *  line we missed may be the user's own. One "remove" covers all the presses of
 *  that removal; if it is cut off, read again and ask here again.
 *  `agreed`: the lines the button named when the user tapped, null without a
 *  tap. Only for the removal that tap started: never stored or used again. */
export function mayRemove(
  basket: BasketPage | "empty",
  ours: OurBasket,
  now: IsoTime,
  agreed: Meal | null,
): "remove" | "gone" | "changed" | "ask-user" {
  if (basket === "empty") return mayStillLand(ours, now) ? "ask-user" : "gone";
  const have = holds(basket, ours.meal);
  if (!have) return "changed";
  // A yes covers what it named, or fewer: we may be half-way through.
  if (agreed) return holds(basket, agreed) ? "remove" : "ask-user";
  const old = age(ours.at, now);
  const fresh = old >= 0 && old <= 10 * MINUTE;
  // Unasked, a line we missed could be the user's own.
  const sure = have === "all" && readWhole(basket) === "yes";
  return sure && ours.state === "added" && fresh ? "remove" : "ask-user";
}
