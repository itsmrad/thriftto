import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Bill,
  basketPageSchema,
  billSchema,
  type Charge,
  chargeSchema,
  type DishesPrice,
  dishKeySchema,
  dishSchema,
  etaSchema,
  type FinalTotal,
  FOOD_SERVICES,
  foodMatchSchema,
  mealSchema,
  menuPageSchema,
  restaurantSchema,
  restaurantsPageSchema,
  totalOf,
  webFoodServiceSchema,
} from "../dist/food.js";
import { pageAnswerSchema } from "../dist/source.js";
import {
  MADE_UP_AT,
  MADE_UP_BASKET_LINE,
  MADE_UP_BASKET_PAGE,
  MADE_UP_BILL,
  MADE_UP_CHARGE,
  MADE_UP_CHARGES,
  MADE_UP_DISH,
  MADE_UP_DISH_KEY,
  MADE_UP_DISH_SAME,
  MADE_UP_DISH_SIMILAR,
  MADE_UP_ETA,
  MADE_UP_MEAL,
  MADE_UP_MEAL_LINE,
  MADE_UP_MENU_PAGE,
  MADE_UP_OTHER_DISH_KEY,
  MADE_UP_RESTAURANT,
  MADE_UP_RESTAURANTS_PAGE,
} from "./food-samples.ts";

const refused = (
  schema: { safeParse(value: unknown): { success: boolean } },
  value: unknown,
) => !schema.safeParse(value).success;

// [name, schema, sample, the fields that may be null]
const cases = [
  ["eta", etaSchema, MADE_UP_ETA, []],
  [
    "restaurant",
    restaurantSchema,
    MADE_UP_RESTAURANT,
    ["address", "area", "licence", "open", "delivers", "eta", "offerText"],
  ],
  [
    "dish",
    dishSchema,
    MADE_UP_DISH,
    [
      "id",
      "description",
      "portion",
      "diet",
      "options",
      "pricePaise",
      "available",
    ],
  ],
  [
    "restaurantsPage",
    restaurantsPageSchema,
    MADE_UP_RESTAURANTS_PAGE,
    ["place", "cardsSeen"],
  ],
  ["menuPage", menuPageSchema, MADE_UP_MENU_PAGE, ["place", "cardsSeen"]],
  ["charge", chargeSchema, MADE_UP_CHARGE, ["paise"]],
  [
    "bill",
    billSchema,
    MADE_UP_BILL,
    [
      "itemsPaise",
      "discountPaise",
      "ownMoneyPaise",
      "account",
      "offerText",
      "totalPaise",
    ],
  ],
  [
    "basketPage",
    basketPageSchema,
    MADE_UP_BASKET_PAGE,
    ["restaurantId", "cardsSeen", "bill", "eta", "place", "stopText"],
  ],
  [
    "basketLine",
    basketPageSchema.shape.lines.element,
    MADE_UP_BASKET_LINE,
    ["options", "paise"],
  ],
  ["meal", mealSchema, MADE_UP_MEAL, []],
  ["mealLine", mealSchema.shape.lines.element, MADE_UP_MEAL_LINE, []],
  ["dishKey", dishKeySchema, MADE_UP_DISH_KEY, []],
  ["same", foodMatchSchema, MADE_UP_DISH_SAME, []],
  ["similar", foodMatchSchema, MADE_UP_DISH_SIMILAR, []],
] as const;

test("each sample parses; only the nullable fields may be null", () => {
  for (const [name, schema, sample, nullable] of cases) {
    assert.equal(refused(schema, sample), false, name);
    for (const key of Object.keys(sample)) {
      assert.equal(
        refused(schema, { ...sample, [key]: null }),
        !(nullable as readonly string[]).includes(key),
        `${name}.${key}`,
      );
    }
  }
});

test("a removed field and an extra field are refused", () => {
  for (const [name, schema, sample] of cases) {
    for (const key of Object.keys(sample)) {
      const copy = { ...sample } as Record<string, unknown>;
      delete copy[key];
      assert.equal(refused(schema, copy), true, `${name}.${key}`);
    }
    assert.equal(refused(schema, { ...sample, extra: 1 }), true, name);
  }
});

test("a word the types don't know is refused", () => {
  assert.ok(refused(dishSchema, { ...MADE_UP_DISH, diet: "vegan" }));
  assert.ok(refused(dishSchema, { ...MADE_UP_DISH, options: "some" }));
  assert.ok(refused(chargeSchema, { ...MADE_UP_CHARGE, covers: ["rain"] }));
  assert.ok(refused(chargeSchema, { ...MADE_UP_CHARGE, covers: [] }));
  assert.ok(refused(billSchema, { ...MADE_UP_BILL, account: "member" }));
  assert.ok(refused(mealSchema, { ...MADE_UP_MEAL, service: "example" }));
  assert.ok(
    refused(restaurantSchema, { ...MADE_UP_RESTAURANT, licence: "123" }),
  );
});

test("Toing and Swish are not web services", () => {
  assert.deepEqual(
    webFoodServiceSchema.options,
    Object.entries(FOOD_SERVICES)
      .filter(([, service]) => service.on === "web")
      .map(([key]) => key),
  );
  for (const app of ["toing", "swish"] as const) {
    assert.equal(webFoodServiceSchema.safeParse(app).success, false, app);
    assert.deepEqual(FOOD_SERVICES[app].hosts, []);
  }
});

test("a price of 0 is refused; a fee shown as free is 0", () => {
  assert.ok(refused(dishSchema, { ...MADE_UP_DISH, pricePaise: 0 }));
  assert.ok(
    refused(basketPageSchema, {
      ...MADE_UP_BASKET_PAGE,
      lines: [{ ...MADE_UP_BASKET_LINE, paise: 0 }],
    }),
  );
  assert.ok(refused(billSchema, { ...MADE_UP_BILL, totalPaise: 0 }));
  assert.ok(refused(chargeSchema, { ...MADE_UP_CHARGE, paise: -1 }));
  assert.equal(refused(chargeSchema, { ...MADE_UP_CHARGE, paise: 0 }), false);
});

test("an eta can't end before it starts", () => {
  assert.ok(refused(etaSchema, { from: 30, to: 29 }));
  assert.equal(refused(etaSchema, { from: 30, to: 30 }), false);
});

test("a restaurant's url is https on its own service's host", () => {
  const at = (url: string, service = "swiggy") =>
    refused(restaurantSchema, { ...MADE_UP_RESTAURANT, service, url });
  for (const url of [
    "http://www.swiggy.com/r/1",
    "https://www.example.com/r/1",
    "https://swiggy.com/r/1",
    "https://www.swiggy.com:8443/r/1",
    "https://user@www.swiggy.com/r/1",
    "https://:secret@www.swiggy.com/r/1",
    "https://bistro.blinkit.com/r/1",
    "not a url",
    // Each parses to a good address, but isn't written as that address.
    "https://www.swiggy.com:443/r/1",
    "  https://www.swiggy.com/r/1",
    "https://www.swiggy.com",
  ]) {
    assert.equal(at(url), true, url);
  }
  assert.equal(at("https://www.swiggy.com/"), false);
  assert.equal(at("https://www.zomato.com/r/1", "zomato"), false);
  assert.equal(at("https://bistro.blinkit.com/r/1", "bistro"), false);
});

test("a list is never empty and never holds an id twice", () => {
  const dishes = (list: unknown[]) =>
    refused(menuPageSchema, { ...MADE_UP_MENU_PAGE, dishes: list });
  const restaurants = (list: unknown[]) =>
    refused(restaurantsPageSchema, {
      ...MADE_UP_RESTAURANTS_PAGE,
      restaurants: list,
    });
  const noId = { ...MADE_UP_DISH, id: null };
  assert.equal(dishes([]), true);
  assert.equal(restaurants([]), true);
  assert.equal(dishes([noId, noId]), false);
  assert.equal(dishes([MADE_UP_DISH, MADE_UP_DISH]), true);
  assert.equal(restaurants([MADE_UP_RESTAURANT, MADE_UP_RESTAURANT]), true);
  assert.ok(refused(basketPageSchema, { ...MADE_UP_BASKET_PAGE, lines: [] }));
});

test("a meal is 1 to 10 dishes, 1 to 10 of each, at most 20 in all", () => {
  const meal = (...quantities: number[]) =>
    !refused(mealSchema, {
      ...MADE_UP_MEAL,
      lines: quantities.map((quantity, i) => ({ dishId: `d${i}`, quantity })),
    });
  assert.equal(meal(10, 10), true);
  assert.equal(meal(10, 10, 1), false);
  assert.equal(meal(...Array(10).fill(2)), true);
  assert.equal(meal(...Array(11).fill(1)), false);
  assert.equal(meal(11), false);
  assert.equal(meal(0), false);
  assert.equal(meal(), false);
  assert.ok(
    refused(mealSchema, {
      ...MADE_UP_MEAL,
      lines: [MADE_UP_MEAL_LINE, MADE_UP_MEAL_LINE],
    }),
  );
});

test("a basket with the page's own reason for not ordering still parses", () => {
  const parsed = basketPageSchema.parse(MADE_UP_BASKET_PAGE);
  assert.equal(parsed.stopText, MADE_UP_BASKET_PAGE.stopText);
});

const total = (
  change: Partial<Bill> = {},
  service: "swiggy" | "zomato" | "bistro" = "swiggy",
) => totalOf(service, { ...MADE_UP_BILL, ...change }, MADE_UP_AT);
const paise = (result: FinalTotal | string) =>
  typeof result === "string" ? result : result.paise;

test("a good bill gives the page's own total, when it was read, and what it includes", () => {
  for (const service of ["swiggy", "zomato"] as const) {
    assert.deepEqual(total({}, service), {
      includes: "everything",
      service,
      paise: 33500,
      at: MADE_UP_AT,
      bill: MADE_UP_BILL,
    });
  }
});

test("without a line for each fee the service must show, there is no total", () => {
  const all: readonly Charge[] = MADE_UP_CHARGES;
  // Written out here: read from the types, an emptied list would fail nothing.
  const fees = {
    swiggy: ["delivery", "tax", "platform"],
    zomato: ["delivery", "tax", "platform"],
    bistro: ["delivery"],
  } as const;
  for (const service of webFoodServiceSchema.options) {
    assert.equal(paise(total({}, service)), 33500, service);
    for (const kind of fees[service]) {
      const charges = all.filter((c) => !c.covers.includes(kind));
      const totalPaise = charges.reduce((n, c) => n + (c.paise ?? 0), 28000);
      assert.equal(
        total({ charges, totalPaise }, service),
        "fees-not-read",
        `${service} ${kind}`,
      );
    }
  }
  assert.equal(total({ charges: [] }), "fees-not-read");
});

test("a merged line covers only what its words name", () => {
  const merged = {
    covers: ["tax" as const, "other" as const],
    text: "Taxes and charges",
    paise: 1500,
  };
  const [delivery, platform] = MADE_UP_CHARGES as [Charge, Charge, Charge];
  assert.equal(paise(total({ charges: [delivery, platform, merged] })), 33500);
  assert.equal(
    total({ charges: [merged], totalPaise: 29500 }),
    "fees-not-read",
  );
});

test("free delivery is a line of 0; no line is not free", () => {
  const [delivery, ...rest] = MADE_UP_CHARGES as [Charge, Charge, Charge];
  const free = { ...delivery, paise: 0 };
  assert.equal(
    paise(total({ charges: [free, ...rest], totalPaise: 30500 })),
    30500,
  );
  assert.equal(total({ charges: rest, totalPaise: 30500 }), "fees-not-read");
});

test("Bistro needs only its delivery line", () => {
  const change = {
    charges: [MADE_UP_CHARGE],
    discountPaise: 0,
    totalPaise: 33000,
  };
  assert.equal(paise(total(change, "bistro")), 33000);
  assert.equal(total(change, "swiggy"), "fees-not-read");
});

test("any part of the bill not read means no total", () => {
  for (const key of ["itemsPaise", "discountPaise", "ownMoneyPaise"] as const) {
    assert.equal(total({ [key]: null }), "fees-not-read", key);
  }
  for (const line of MADE_UP_CHARGES) {
    const charges = MADE_UP_CHARGES.map((c) =>
      c === line ? { ...c, paise: null } : c,
    );
    assert.equal(total({ charges }), "fees-not-read", line.text);
  }
  // An unread line counts even when the service needs no line of its kind.
  const extra = { covers: ["packing" as const], text: "Packing", paise: null };
  assert.equal(
    total({ charges: [...MADE_UP_CHARGES, extra] }),
    "fees-not-read",
  );
  // These two are not money.
  assert.equal(paise(total({ account: null, offerText: null })), 33500);
});

test("no bill, or no total on the page, is said first", () => {
  assert.equal(totalOf("swiggy", null, MADE_UP_AT), "total-not-shown");
  assert.equal(total({ totalPaise: null }), "total-not-shown");
  assert.equal(
    total({ totalPaise: null, itemsPaise: null }),
    "total-not-shown",
  );
});

test("the user's own money used on the bill means no total", () => {
  assert.equal(total({ ownMoneyPaise: null }), "fees-not-read");
  assert.equal(paise(total({ ownMoneyPaise: 0 })), 33500);
  assert.equal(total({ ownMoneyPaise: 1 }), "own-money-used");
  assert.equal(total({ ownMoneyPaise: 1, totalPaise: 1 }), "own-money-used");
  assert.equal(total({ ownMoneyPaise: 1, itemsPaise: null }), "fees-not-read");
  const charges = [{ ...MADE_UP_CHARGE, paise: null }, ...MADE_UP_CHARGES];
  assert.equal(total({ ownMoneyPaise: 1, charges }), "fees-not-read");
});

test("the lines may be 100 paise from the total, not 101", () => {
  for (const off of [-100, 100]) {
    assert.equal(paise(total({ totalPaise: 33500 + off })), 33500 + off);
  }
  for (const off of [-101, 101]) {
    assert.equal(total({ totalPaise: 33500 + off }), "does-not-add-up");
  }
});

test("a donation is counted", () => {
  const donation = {
    covers: ["optional" as const],
    text: "Donation",
    paise: 500,
  };
  const charges = [...MADE_UP_CHARGES, donation];
  assert.equal(paise(total({ charges, totalPaise: 34000 })), 34000);
  assert.equal(total({ charges }), "does-not-add-up");
});

test("only totalOf makes a FinalTotal, and each price says what and when", () => {
  // @ts-expect-error a FinalTotal can't be written by hand
  const byHand: FinalTotal = {
    includes: "everything",
    service: "swiggy",
    paise: 33500,
    at: MADE_UP_AT,
    bill: MADE_UP_BILL,
  };
  const dishes: DishesPrice = {
    includes: "dishes",
    paise: 30000,
    at: MADE_UP_AT,
  };
  // @ts-expect-error dish prices are not a total
  const asTotal: FinalTotal = dishes;
  // @ts-expect-error a price without the time it was seen
  const noTime: DishesPrice = { includes: "dishes", paise: 30000 };
  assert.ok(byHand && asTotal && noTime);
});

test("an own kitchen's dish is never the same as another's", () => {
  const bistro = { ...MADE_UP_DISH_KEY, service: "bistro" as const };
  const other = MADE_UP_OTHER_DISH_KEY;
  for (const [a, b] of [
    [bistro, other],
    [other, bistro],
  ]) {
    assert.ok(refused(foodMatchSchema, { ...MADE_UP_DISH_SAME, a, b }));
    assert.equal(
      refused(foodMatchSchema, { ...MADE_UP_DISH_SIMILAR, a, b }),
      false,
    );
  }
});

test("a match is between two services, and similar says how", () => {
  for (const sample of [MADE_UP_DISH_SAME, MADE_UP_DISH_SIMILAR]) {
    assert.ok(refused(foodMatchSchema, { ...sample, b: MADE_UP_DISH_KEY }));
  }
  const similar = (differs: string[], missing: string[]) =>
    !refused(foodMatchSchema, { ...MADE_UP_DISH_SIMILAR, differs, missing });
  assert.equal(similar([], []), false);
  assert.equal(similar(["diet"], []), true);
  assert.equal(similar([], ["outlet"]), true);
  assert.equal(similar(["colour"], []), false);
  assert.ok(
    refused(foodMatchSchema, { ...MADE_UP_DISH_SAME, verdict: "unsure" }),
  );
});

test("a page script answers with a menu, never with a time", () => {
  const answer = pageAnswerSchema(menuPageSchema);
  const ok = { state: "ok", data: MADE_UP_MENU_PAGE };
  assert.equal(answer.safeParse(ok).success, true);
  assert.equal(answer.safeParse({ ...ok, at: MADE_UP_AT }).success, false);
  assert.equal(
    answer.safeParse({
      state: "ok",
      data: { ...MADE_UP_MENU_PAGE, at: MADE_UP_AT },
    }).success,
    false,
  );
});
