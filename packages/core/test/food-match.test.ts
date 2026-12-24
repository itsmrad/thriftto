/** MADE UP: every restaurant, dish, id, price, address and licence number below
 *  is invented. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Restaurant } from "../dist/food.js";
import { type Outlet, sameRestaurant } from "../dist/food-match.js";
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
  const pair = JSON.stringify([a, b]);
  assert.deepEqual(sameRestaurant(at(a), onZomato(b)), expected, pair);
  assert.deepEqual(sameRestaurant(onZomato(b), at(a)), expected, pair);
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
