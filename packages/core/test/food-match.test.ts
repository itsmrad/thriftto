/** MADE UP: every restaurant, dish, id, price, address and licence number below
 *  is invented. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Aspect,
  type Dish,
  foodMatchSchema,
  type MenuPage,
  mealSchema,
  type Restaurant,
} from "../dist/food.js";
import {
  matchDish,
  matchMeal,
  type Outlet,
  sameRestaurant,
} from "../dist/food-match.js";
import { MADE_UP_RESTAURANT } from "./food-samples.ts";

const at = (change: Partial<Restaurant> = {}): Restaurant => ({
  ...MADE_UP_RESTAURANT,
  name: "Nila Tiffin House",
  ...change,
});

const onZomato = (change: Partial<Restaurant> = {}) =>
  at({
    service: "zomato",
    id: "z-2002",
    url: "https://www.zomato.com/restaurants/nila-tiffin-house-2002",
    ...change,
  });

const SAME: Outlet = { verdict: "same" };
const different = (
  why: Extract<Outlet, { verdict: "different" }>["why"],
): Outlet => ({ verdict: "different", why });
const unsure = (
  missing: Extract<Outlet, { verdict: "unsure" }>["missing"],
): Outlet => ({ verdict: "unsure", missing });

/** The same answer whichever service is asked about first. */
function outlet(
  a: Partial<Restaurant>,
  b: Partial<Restaurant>,
  expected: Outlet,
) {
  const asked = JSON.stringify([a, b]);
  assert.deepEqual(sameRestaurant(at(a), onZomato(b)), expected, asked);
  assert.deepEqual(sameRestaurant(onZomato(b), at(a)), expected, asked);
}

test("one outlet is the same restaurant", () => {
  outlet({}, {}, SAME);
  outlet({ name: "Nila Tiffin House - Example Nagar" }, {}, SAME);
  outlet(
    { licence: null, address: "12, Second Cross, Example Nagar 560001" },
    { licence: null, address: "12 Second Cross Example Nagar, 560 001" },
    SAME,
  );
});

test("another brand, outlet or own kitchen is different", () => {
  outlet({}, { name: "Kadal Biryani Point" }, different("restaurant"));
  outlet(
    {},
    { address: "40, Test Street, Sample Layout 560099", area: "Sample Layout" },
    different("outlet"),
  );
  outlet(
    {},
    { service: "bistro", url: "https://bistro.blinkit.com/" },
    different("kitchen"),
  );
});

test("a restaurant that may or may not be that outlet is unsure", () => {
  outlet(
    { address: "Made Up Road, Example Nagar" },
    { address: "Test Street, Sample Layout", area: "Sample Layout" },
    unsure("area"),
  );
  outlet(
    { address: "Shop 4, Block A, Example Nagar 560001" },
    { address: "Shop 9, Block C, Example Nagar 560001" },
    unsure("street"),
  );
  outlet({}, { licence: "00000000000002" }, unsure("licence"));
  outlet({}, { address: null }, unsure("street"));
  outlet({}, { address: null, licence: null }, unsure("street"));
  outlet({ name: "Nila" }, { name: "Nila Express" }, unsure("name"));
});

const dish = (name: string, change: Partial<Dish> = {}): Dish => ({
  id: "d1",
  name,
  description: null,
  portion: null,
  diet: "veg",
  options: "none",
  pricePaise: 15000,
  available: true,
  ...change,
});

const page = (restaurant: Restaurant, dishes: Dish[]): MenuPage => ({
  restaurant,
  dishes,
  place: null,
  cardsSeen: null,
});
const swiggy = (...dishes: Dish[]) => page(at(), dishes);
const zomato = (...dishes: Dish[]) => page(onZomato(), dishes);
const bistro = at({ service: "bistro", url: "https://bistro.blinkit.com/" });
const elsewhere = onZomato({
  address: "Test Street, Sample Layout",
  area: "Sample Layout",
});

type Expected = "same" | null | [differs: Aspect[], missing: Aspect[]];

/** What dish "d1" of each menu is to the other, asked both ways. */
function menus(menuA: MenuPage, menuB: MenuPage, expected: Expected) {
  for (const [from, to] of [
    [menuA, menuB],
    [menuB, menuA],
  ] as const) {
    const match = matchDish(from, "d1", to, "d1");
    if (match) foodMatchSchema.parse(match);
    assert.deepEqual(
      match?.verdict === "similar"
        ? [match.differs, match.missing]
        : (match?.verdict ?? null),
      expected,
      JSON.stringify([from.dishes, to.dishes]),
    );
  }
}
const pair = (a: Dish, b: Dish, expected: Expected) =>
  menus(swiggy(a), zomato(b), expected);

test("the same dish at the same outlet is the same", () => {
  pair(dish("Masala Dosa"), dish("Masala Dosa"), "same");
  pair(
    dish("Paneer Tikka (6 pcs)"),
    dish("Paneer Tikka", { portion: "6 pieces" }),
    "same",
  );
  pair(dish("Dal & Rice"), dish("Rice and Dal"), "same");
});

test("another or an unstated portion is only similar", () => {
  const biryani = (portion: string) => dish("Chicken Biryani", { portion });
  pair(biryani("Half"), biryani("Full"), [["portion"], []]);
  const tikka = (count: number) => dish(`Paneer Tikka (${count} pcs)`);
  pair(tikka(6), tikka(8), [["portion"], []]);
  const full = (count: number) =>
    dish("Paneer Tikka", {
      portion: "Full",
      description: `${count} pieces`,
    });
  pair(full(6), full(8), [["portion"], []]);
  const momos = (change: Partial<Dish>) => dish("Momos", change);
  // A range is an amount of its own, not its last number.
  pair(
    momos({ description: "6-8 pieces" }),
    momos({ description: "8 pieces" }),
    [["portion"], []],
  );
  pair(momos({ portion: "6 pieces" }), momos({}), [[], ["portion"]]);
  pair(momos({ portion: "1 plate" }), momos({ portion: "2 plates" }), [
    [],
    ["portion"],
  ]);
});

test("a dish that differs or may differ is only similar", () => {
  const dosa = (change: Partial<Dish> = {}) => dish("Masala Dosa", change);
  pair(dosa(), dosa({ diet: "egg" }), [["diet"], []]);
  pair(dosa(), dosa({ diet: null }), [[], ["diet"]]);
  pair(dish("Dosa Combo"), dish("Dosa"), [["name", "combo"], []]);
  const thali = (description: string) => dish("Veg Thali", { description });
  pair(thali("Rice, dal and two rotis"), thali("Rice, curd and three rotis"), [
    [],
    ["combo"],
  ]);
  const required = dosa({ options: "required" });
  pair(required, required, [[], ["options"]]);
  pair(dosa(), dosa({ options: "optional" }), [[], ["options"]]);
  menus(swiggy(dosa()), zomato(dosa(), dosa({ id: "d2" })), [[], ["choice"]]);
  pair(dosa({ pricePaise: 12000 }), dosa({ pricePaise: 26000 }), [
    ["price"],
    [],
  ]);
});

test("Bistro's dish, or one at an unsure outlet, is only similar", () => {
  menus(
    page(bistro, [dish("Masala Dosa")]),
    zomato(dish("Masala Dosa", { portion: "Half" })),
    [["kitchen"], []],
  );
  menus(swiggy(dish("Masala Dosa")), page(elsewhere, [dish("Masala Dosa")]), [
    [],
    ["outlet"],
  ]);
});

test("nothing alike, or a dish without an id, is no match", () => {
  pair(dish("Masala Dosa"), dish("Chicken Biryani"), null);
  pair(dish("Masala Dosa"), dish("Masala Dosa", { id: null }), null);
});

/** The meal of the dishes `ids` at a menu, the nth of them n times. */
const mealAt = ({ restaurant }: MenuPage, ids: string[]) =>
  mealSchema.parse({
    service: restaurant.service,
    restaurantId: restaurant.id,
    lines: ids.map((dishId, i) => ({ dishId, quantity: i + 1 })),
  });

function order(menuA: MenuPage, ids: string[], menuB: MenuPage) {
  const found = matchMeal(menuA, mealAt(menuA, ids), menuB);
  for (const meal of [found.meal, found.askUser]) {
    if (meal) mealSchema.parse(meal);
  }
  for (const { best } of found.lines) {
    if (best) foodMatchSchema.parse(best);
  }
  return found;
}

/** Which of the two is set, asked both ways. Each dish is expected to go to the
 *  dish of the same id. */
function meals(
  menuA: MenuPage,
  menuB: MenuPage,
  ids: string[],
  set: "meal" | "askUser" | null,
) {
  for (const [from, to] of [
    [menuA, menuB],
    [menuB, menuA],
  ] as const) {
    const { meal, askUser } = order(from, ids, to);
    assert.deepEqual(
      { meal, askUser },
      {
        meal: set === "meal" ? mealAt(to, ids) : null,
        askUser: set === "askUser" ? mealAt(to, ids) : null,
      },
      JSON.stringify([from.dishes, to.dishes]),
    );
  }
}

const dosa = dish("Masala Dosa");
const tikka = (change: Partial<Dish> = {}) =>
  dish("Paneer Tikka", { id: "d2", ...change });

test("meal is set when every line is the same, quantities kept", () => {
  meals(swiggy(dosa, tikka()), zomato(dosa, tikka()), ["d1", "d2"], "meal");
});

test("askUser is set when something unstated is all that is in the way", () => {
  const sized = tikka({ portion: "6 pieces" });
  meals(swiggy(sized), zomato(tikka()), ["d2"], "askUser");
  meals(swiggy(dosa, sized), zomato(dosa, tikka()), ["d1", "d2"], "askUser");
  meals(swiggy(dosa), page(elsewhere, [dosa]), ["d1"], "askUser");
});

test("askUser is never set over a difference or a choice", () => {
  const not = (a: Dish, b: Dish) => meals(swiggy(a), zomato(b), ["d1"], null);
  const biryani = (portion: string) => dish("Chicken Biryani", { portion });
  not(biryani("Half"), biryani("Full"));
  const thali = (description: string) => dish("Veg Thali", { description });
  not(thali("Rice and dal"), thali("Rice and curd"));
  not(dosa, dish("Masala Dosa", { options: "required" }));
  not(dosa, dish("Masala Dosa", { options: null }));
  const twin = dish("Masala Dosa", { id: "d2" });
  meals(swiggy(dosa), zomato(dosa, twin), ["d1"], null);
  meals(page(bistro, [dosa]), zomato(dosa), ["d1"], null);
});

test("two lines never go to one dish, nor one line to two", () => {
  const short = dish("Paneer Tikka (6 pcs)");
  const two = swiggy(short, tikka({ portion: "6 pieces" }));
  const one = zomato(short);
  const found = order(two, ["d1", "d2"], one);
  assert.deepEqual(
    found.lines.map((line) => line.best?.b.dishId),
    ["d1", "d1"],
  );
  assert.deepEqual([found.meal, found.askUser], [null, null]);
  // The other way round, both dishes are "same" as the one ordered.
  const back = order(one, ["d1"], two);
  assert.deepEqual(back.lines, [{ dishId: "d1", best: null }]);
  assert.deepEqual([back.meal, back.askUser], [null, null]);
});

test("of the similar dishes, the one sharing most words is best", () => {
  const found = order(
    swiggy(dish("Paneer Butter Masala")),
    ["d1"],
    zomato(
      dish("Paneer Tikka Masala"),
      dish("Paneer Butter Masala", { id: "d2", diet: null }),
    ),
  );
  assert.equal(found.lines[0]?.best?.b.dishId, "d2");
});

test("another restaurant's meal, or an unknown id, gives no match", () => {
  const meal = { ...mealAt(swiggy(dosa), ["d1"]), restaurantId: "another" };
  assert.deepEqual(matchMeal(swiggy(dosa), meal, zomato(dosa)), {
    meal: null,
    askUser: null,
    lines: [{ dishId: "d1", best: null }],
  });
  assert.equal(matchDish(swiggy(dosa), "d9", zomato(dosa), "d1"), null);
  assert.equal(matchDish(swiggy(dosa), "d1", zomato(dosa), "d9"), null);
});

/** Two addresses under one name and PIN, with equal licences and without. */
function streets(one: string, two: string, licensed: Outlet, bare: Outlet) {
  const a = { address: `${one}, Example Nagar 560001` };
  const b = { address: `${two}, Example Nagar 560001` };
  outlet(a, b, licensed);
  outlet({ ...a, licence: null }, { ...b, licence: null }, bare);
}

test("door numbers and block letters are compared whole", () => {
  const street = unsure("street");
  streets("12, 2nd Cross", "40, 2nd Cross", street, street);
  streets("1, 12th Main", "12, 1st Main", street, street);
  streets("Shop 4A, Test Street", "Shop 4B, Test Street", street, street);
  streets("Shop 4-A, Test Street", "Shop 4-B, Test Street", street, street);
  streets("Shop 4, Block A", "Shop 4, Block C", street, street);
  streets("Shop 4, Block A", "Shop 4, Block A", SAME, SAME);
  streets("Block A, Test Street", "Block A, Test Street", SAME, street);
  streets("2nd Cross", "12, 2nd Cross", SAME, street);
  streets("12, 2nd Cross", "12 2ND CROSS", SAME, SAME);
});
