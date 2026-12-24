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
    if (line.options.length > 0) return;
    if (line.quantity < quantity) short = true;
    wanted.delete(line.dishId); // a second line of one dish finds nothing
  }
  return short || wanted.size > 0 ? "part" : "all";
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
  const items = basket.bill?.itemsPaise ?? null;
  if (items !== null && basket.lines.every((line) => line.paise !== null)) {
    const sum = basket.lines.reduce((n, line) => n + (line.paise ?? 0), 0);
    if (Math.abs(sum - items) > 100) return "does-not-add-up";
  }
  return totalOf(meal.service, basket.bill, at);
}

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
    if (same === null || total === null) return [];
    if (FOOD_SERVICES[service].sells === "own-kitchen") return [];
    const old = age(total.at, now);
    return old >= 0 && old <= 10 * MINUTE ? [{ service, same, total }] : [];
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
  /** When we last saw or pressed the basket. */
  at: isoTimeSchema,
});
export type OurBasket = z.infer<typeof ourBasketSchema>;

/** A press of ours may still land, so an empty basket proves nothing yet. */
const mayStillLand = (ours: OurBasket, now: IsoTime) =>
  (ours.state === "uncertain" || ours.state === "removing") &&
  age(ours.at, now) < 2 * MINUTE;

/** Only "fill" allows a press. */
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

/** `basket` is the fresh read after the last press; null: we got none. */
export function afterAdd(
  meal: Meal,
  basket: BasketPage | "empty" | null,
): "added" | "uncertain" {
  return basket !== null && basket !== "empty" && holds(basket, meal) === "all"
    ? "added"
    : "uncertain";
}

/** Only "remove" allows a press. `userSaidYes`: a tap on a button that names
 *  this basket. */
export function mayRemove(
  basket: BasketPage | "empty",
  ours: OurBasket,
  now: IsoTime,
  userSaidYes: boolean,
): "remove" | "gone" | "changed" | "ask-user" {
  if (basket === "empty") return mayStillLand(ours, now) ? "ask-user" : "gone";
  const have = holds(basket, ours.meal);
  if (!have) return "changed";
  if (userSaidYes) return "remove";
  const old = age(ours.at, now);
  const fresh = old >= 0 && old <= 10 * MINUTE;
  return have === "all" && ours.state === "added" && fresh
    ? "remove"
    : "ask-user";
}
