/** MADE UP: every restaurant, dish, id, price, address and licence number below
 *  is invented. */

export const MADE_UP_AT = "2026-12-24T09:00:00.000Z";

export const MADE_UP_ETA = { from: 25, to: 35 };

export const MADE_UP_RESTAURANT = {
  service: "swiggy" as const,
  id: "1001",
  name: "Example Tiffin Room",
  url: "https://www.swiggy.com/restaurants/example-tiffin-room-1001",
  address: "1, Made Up Road, Example Nagar 560001",
  area: "Example Nagar",
  licence: "00000000000001",
  open: true,
  delivers: true,
  eta: MADE_UP_ETA,
  offerText: "Example offer on orders above ₹199",
};

export const MADE_UP_DISH = {
  id: "d1",
  name: "Plain Dosa",
  description: "One dosa with two chutneys",
  portion: "1 piece",
  diet: "veg" as const,
  options: "none" as const,
  pricePaise: 15000,
  available: true,
};

export const MADE_UP_RESTAURANTS_PAGE = {
  restaurants: [MADE_UP_RESTAURANT],
  place: "Flat 0, Made Up Road",
  cardsSeen: 1,
};

export const MADE_UP_MENU_PAGE = {
  restaurant: MADE_UP_RESTAURANT,
  dishes: [MADE_UP_DISH],
  place: "Flat 0, Made Up Road",
  cardsSeen: 1,
};

export const MADE_UP_CHARGE = {
  covers: ["delivery" as const],
  text: "Delivery fee",
  paise: 3000,
};

export const MADE_UP_CHARGES = [
  MADE_UP_CHARGE,
  { covers: ["platform" as const], text: "Platform fee", paise: 1000 },
  { covers: ["tax" as const], text: "GST", paise: 1500 },
];

/** 30000 + 3000 + 1000 + 1500 - 2000 = 33500. */
export const MADE_UP_BILL = {
  itemsPaise: 30000,
  charges: MADE_UP_CHARGES,
  discountPaise: 2000,
  ownMoneyPaise: 0,
  account: "signed-in" as const,
  offerText: "Example coupon applied",
  totalPaise: 33500,
};

export const MADE_UP_BASKET_LINE = {
  dishId: "d1",
  name: "Plain Dosa",
  quantity: 2,
  options: [],
  paise: 30000,
};

export const MADE_UP_BASKET_PAGE = {
  service: "swiggy" as const,
  restaurantId: "1001",
  lines: [MADE_UP_BASKET_LINE],
  cardsSeen: 1,
  bill: MADE_UP_BILL,
  eta: MADE_UP_ETA,
  place: "Flat 0, Made Up Road",
  stopText: "Add ₹50 more to order",
};

export const MADE_UP_MEAL_LINE = { dishId: "d1", quantity: 2 };

export const MADE_UP_MEAL = {
  service: "swiggy" as const,
  restaurantId: "1001",
  lines: [MADE_UP_MEAL_LINE],
};

export const MADE_UP_DISH_KEY = {
  service: "swiggy" as const,
  restaurantId: "1001",
  dishId: "d1",
};

export const MADE_UP_OTHER_DISH_KEY = {
  service: "zomato" as const,
  restaurantId: "z-2002",
  dishId: "z-d1",
};

export const MADE_UP_DISH_SAME = {
  a: MADE_UP_DISH_KEY,
  b: MADE_UP_OTHER_DISH_KEY,
  verdict: "same" as const,
  rulesVersion: 1,
};

export const MADE_UP_DISH_SIMILAR = {
  a: MADE_UP_DISH_KEY,
  b: MADE_UP_OTHER_DISH_KEY,
  verdict: "similar" as const,
  differs: ["portion" as const],
  missing: [],
  rulesVersion: 1,
};
