import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BasketPage,
  basketPageSchema,
  type Charge,
  type FinalTotal,
  type Meal,
  mealSchema,
  menuPageSchema,
  totalOf,
  type WebFoodService,
} from "../dist/food.js";
import {
  afterAdd,
  dishesPrice,
  lowestTotal,
  mayFill,
  mayRemove,
  mealTotal,
  type OurBasket,
  ourBasketSchema,
  type TotalRow,
} from "../dist/food-total.js";
import {
  MADE_UP_AT,
  MADE_UP_BASKET_LINE,
  MADE_UP_BASKET_PAGE,
  MADE_UP_BILL,
  MADE_UP_CHARGES,
  MADE_UP_DISH,
  MADE_UP_MENU_PAGE,
} from "./food-samples.ts";

/** MADE UP: two Plain Dosas and one Example Coffee, 30000 of items. */
const DOSA = { dishId: "d1", quantity: 2 };
const COFFEE = { dishId: "d2", quantity: 1 };
const MEAL: Meal = mealSchema.parse({
  service: "swiggy",
  restaurantId: "1001",
  lines: [DOSA, COFFEE],
});
const OTHER_MEAL: Meal = { ...MEAL, lines: [{ dishId: "d9", quantity: 1 }] };
const DOSA_LINE = { ...MADE_UP_BASKET_LINE, paise: 20000 };
const COFFEE_LINE = {
  ...MADE_UP_BASKET_LINE,
  dishId: "d2",
  name: "Example Coffee",
  quantity: 1,
  paise: 10000,
};
const PLACE = MADE_UP_BASKET_PAGE.place;

/** Read whole unless `change` says otherwise: as many cards seen as lines. */
const basket = (change: Record<string, unknown> = {}): BasketPage => {
  const lines = (change.lines ?? [DOSA_LINE, COFFEE_LINE]) as unknown[];
  return basketPageSchema.parse({
    ...MADE_UP_BASKET_PAGE,
    lines,
    cardsSeen: lines.length,
    stopText: null,
    ...change,
  });
};
const items = (itemsPaise: number | null) => ({ ...MADE_UP_BILL, itemsPaise });
/** 4000 more of items on the bill than the lines we read. */
const MISSED = { ...items(34000), totalPaise: 37500 };
const UNPRICED = [{ ...DOSA_LINE, paise: null }, COFFEE_LINE];
const FULL = basket();
const PART = basket({ lines: [DOSA_LINE], bill: items(20000) });
const ONE_DOSA = basket({
  lines: [{ ...DOSA_LINE, quantity: 1 }, COFFEE_LINE],
});
const THREE_DOSAS = basket({
  lines: [{ ...DOSA_LINE, quantity: 3 }, COFFEE_LINE],
});
/** Every way a basket holds something that is not this meal or part of it. */
const NOT_OURS: Record<string, BasketPage> = {
  "more of one": THREE_DOSAS,
  "an extra line": basket({
    lines: [DOSA_LINE, COFFEE_LINE, { ...COFFEE_LINE, dishId: "d3" }],
  }),
  "another dish": basket({ lines: [{ ...COFFEE_LINE, dishId: "d3" }] }),
  "a dish on two lines": basket({
    lines: [
      { ...DOSA_LINE, quantity: 1 },
      { ...DOSA_LINE, quantity: 1 },
      COFFEE_LINE,
    ],
  }),
  "an option": basket({
    lines: [{ ...DOSA_LINE, options: ["Extra chutney"] }, COFFEE_LINE],
  }),
  "options the page didn't name": basket({
    lines: [{ ...DOSA_LINE, options: null }, COFFEE_LINE],
  }),
  "another restaurant, equal dish ids": basket({ restaurantId: "2002" }),
  "no restaurant": basket({ restaurantId: null }),
  "another service": basket({ service: "zomato" }),
};

const at = (ms: number) => new Date(Date.parse(MADE_UP_AT) + ms).toISOString();
const MINUTE = 60_000;
const NOW = at(30 * MINUTE);
const ago = (ms: number) => at(30 * MINUTE - ms);

const record = (change: Partial<OurBasket> = {}): OurBasket =>
  ourBasketSchema.parse({
    v: 1,
    meal: MEAL,
    restaurant: "Example Tiffin Room",
    dishes: ["Plain Dosa", "Example Coffee"],
    state: "added",
    at: ago(MINUTE),
    ...change,
  });

test("dish prices: this menu, every dish, on sale and priced", () => {
  const coffee = { ...MADE_UP_DISH, id: "d2", pricePaise: 10000 };
  const price = (dishes: unknown[], meal = MEAL) =>
    dishesPrice(
      menuPageSchema.parse({ ...MADE_UP_MENU_PAGE, dishes }),
      meal,
      MADE_UP_AT,
    );
  const dishes = [MADE_UP_DISH, coffee];
  const good = { includes: "dishes", paise: 40000, at: MADE_UP_AT };
  assert.deepEqual(price(dishes), good);
  // Not knowing whether it is on sale isn't "sold out".
  assert.deepEqual(price([MADE_UP_DISH, { ...coffee, available: null }]), good);
  assert.equal(price(dishes, { ...MEAL, service: "zomato" }), null);
  assert.equal(price(dishes, { ...MEAL, restaurantId: "2002" }), null);
  assert.equal(price([MADE_UP_DISH]), null);
  assert.equal(price([MADE_UP_DISH, { ...coffee, id: null }]), null);
  assert.equal(price([MADE_UP_DISH, { ...coffee, available: false }]), null);
  assert.equal(price([MADE_UP_DISH, { ...coffee, pricePaise: null }]), null);
});

const total = (page: BasketPage, place: string | null = PLACE) => {
  const result = mealTotal(MEAL, page, place, MADE_UP_AT);
  return typeof result === "string" ? result : result.paise;
};

test("a total is read from exactly the meal, in any order", () => {
  assert.deepEqual(mealTotal(MEAL, FULL, PLACE, MADE_UP_AT), {
    includes: "everything",
    service: "swiggy",
    paise: 33500,
    at: MADE_UP_AT,
    bill: MADE_UP_BILL,
  });
  assert.equal(total(basket({ lines: [COFFEE_LINE, DOSA_LINE] })), 33500);
  for (const [name, page] of Object.entries(NOT_OURS)) {
    assert.equal(total(page), "other-basket", name);
  }
  assert.equal(total(PART), "other-basket");
  assert.equal(total(ONE_DOSA), "other-basket");
});

test("a bill for another address, or for none we know, is no total", () => {
  assert.equal(total(FULL, "Flat 9, Other Road"), "other-place");
  assert.equal(total(FULL, null), "other-place");
  assert.equal(total(basket({ place: null })), "other-place");
  assert.equal(total(basket({ place: null }), null), "other-place");
});

test("the page's reason for not ordering, then the lines, then the bill", () => {
  const stopText = "Add ₹50 more to order";
  assert.equal(total(basket({ stopText })), "cannot-order");
  const lines = (paise: number | null) => [
    { ...DOSA_LINE, paise },
    COFFEE_LINE,
  ];
  for (const off of [-100, 100]) {
    assert.equal(total(basket({ lines: lines(20000 + off) })), 33500);
  }
  for (const off of [-101, 101]) {
    const page = basket({ lines: lines(20000 + off) });
    assert.equal(total(page), "does-not-add-up");
  }
  // A line without a price: the lines can't be summed, the bill still counts.
  assert.equal(total(basket({ lines: lines(null) })), 33500);
  assert.equal(total(basket({ bill: null })), "total-not-shown");
  const bill = { ...MADE_UP_BILL, ownMoneyPaise: 1 };
  assert.equal(total(basket({ bill })), "own-money-used");
  const unread = { ...MADE_UP_BILL, itemsPaise: null };
  assert.equal(total(basket({ bill: unread })), "fees-not-read");
  // Which reason is said when two hold.
  assert.equal(
    total(basket({ restaurantId: "2002", place: null })),
    "other-basket",
  );
  assert.equal(total(basket({ place: null, stopText })), "other-place");
  assert.equal(
    total(basket({ stopText, lines: lines(1), bill: null })),
    "cannot-order",
  );
});

test("a line we missed is no total, nor is a basket nothing vouches for", () => {
  assert.equal(total(basket({ bill: MISSED })), "does-not-add-up");
  for (const cardsSeen of [1, 3]) {
    for (const change of [{}, { bill: null }, { lines: UNPRICED }]) {
      const page = basket({ ...change, cardsSeen });
      assert.equal(total(page), "does-not-add-up");
    }
  }
  // The count or the prices: either one is enough.
  assert.equal(total(basket({ cardsSeen: null })), 33500);
  assert.equal(total(basket({ lines: UNPRICED })), 33500);
  for (const change of [{}, { bill: MISSED }]) {
    const page = basket({ ...change, cardsSeen: null, lines: UNPRICED });
    assert.equal(total(page), "fees-not-read");
  }
});

test("fill only an empty basket, never over a press that may still land", () => {
  assert.equal(mayFill(MEAL, "empty", null, NOW), "fill");
  for (const state of ["uncertain", "removing"] as const) {
    const young = record({ state, at: ago(MINUTE) });
    assert.equal(mayFill(MEAL, "empty", young, NOW), "ask-user", state);
    const old = record({ state, at: ago(2 * MINUTE) });
    assert.equal(mayFill(MEAL, "empty", old, NOW), "fill", state);
  }
  // A clock that went back leaves the record young.
  const ahead = record({ state: "uncertain", at: at(31 * MINUTE) });
  assert.equal(mayFill(MEAL, "empty", ahead, NOW), "ask-user");
  for (const state of ["added", "left"] as const) {
    assert.equal(mayFill(MEAL, "empty", record({ state }), NOW), "fill", state);
  }
});

test("a basket with something in it is never filled", () => {
  assert.equal(mayFill(MEAL, FULL, null, NOW), "already-there");
  assert.equal(mayFill(MEAL, FULL, record(), NOW), "already-there");
  assert.equal(mayFill(OTHER_MEAL, FULL, record(), NOW), "ours-other-meal");
  assert.equal(mayFill(OTHER_MEAL, PART, record(), NOW), "ask-user");
  assert.equal(mayFill(OTHER_MEAL, ONE_DOSA, record(), NOW), "ask-user");
  assert.equal(mayFill(OTHER_MEAL, FULL, null, NOW), "not-ours");
  // Part of the wanted meal is not ours without a record that says so.
  assert.equal(mayFill(MEAL, PART, null, NOW), "not-ours");
  for (const [name, page] of Object.entries(NOT_OURS)) {
    assert.equal(mayFill(MEAL, page, record(), NOW), "not-ours", name);
  }
});

test("added only when a fresh read shows exactly the meal", () => {
  assert.equal(afterAdd(MEAL, FULL), "added");
  const others = [null, "empty" as const, PART, ONE_DOSA];
  for (const page of [...others, ...Object.values(NOT_OURS)]) {
    assert.equal(afterAdd(MEAL, page), "uncertain");
  }
  assert.equal(afterAdd(MEAL, basket({ cardsSeen: 3 })), "uncertain");
  assert.equal(afterAdd(MEAL, basket({ bill: MISSED })), "uncertain");
  // Not knowing isn't "no".
  assert.equal(afterAdd(MEAL, basket({ cardsSeen: null })), "added");
  assert.equal(afterAdd(MEAL, basket({ lines: UNPRICED })), "added");
});

test("without asking, only our confirmed add, seen at most 10 minutes ago", () => {
  const remove = (change: Partial<OurBasket> = {}, page = FULL) =>
    mayRemove(page, record(change), NOW, null);
  assert.equal(remove(), "remove");
  assert.equal(remove({ at: ago(0) }), "remove");
  assert.equal(remove({ at: ago(10 * MINUTE) }), "remove");
  assert.equal(remove({ at: ago(10 * MINUTE + 1) }), "ask-user");
  assert.equal(remove({ at: ago(11 * MINUTE) }), "ask-user");
  assert.equal(remove({ at: at(31 * MINUTE) }), "ask-user");
  // "uncertain": the meal there may be one the user added by hand.
  for (const state of ["uncertain", "removing", "left"] as const) {
    assert.equal(remove({ state }), "ask-user", state);
    assert.equal(remove({ state, at: ago(11 * MINUTE) }), "ask-user", state);
  }
  assert.equal(remove({}, PART), "ask-user");
  assert.equal(remove({}, ONE_DOSA), "ask-user");
});

test("without a tap, only a basket surely read whole is removed", () => {
  const unasked = (change: Record<string, unknown>) =>
    mayRemove(basket(change), record(), NOW, null);
  assert.equal(unasked({}), "remove");
  for (const change of [
    { bill: MISSED },
    { bill: MISSED, cardsSeen: 3 },
    { bill: MISSED, cardsSeen: null },
    { bill: MISSED, lines: UNPRICED },
    // Each doubt alone.
    { cardsSeen: 1 },
    { cardsSeen: 3 },
    { cardsSeen: null },
    { lines: UNPRICED },
    { bill: items(null) },
    { bill: null },
  ]) {
    assert.equal(unasked(change), "ask-user", JSON.stringify(change));
  }
  for (const off of [-100, 100]) {
    assert.equal(unasked({ bill: items(30000 + off) }), "remove");
  }
  for (const off of [-101, 101]) {
    assert.equal(unasked({ bill: items(30000 + off) }), "ask-user");
  }
  // With a tap we press only on our own lines.
  const missed = basket({ bill: MISSED });
  assert.equal(mayRemove(missed, record(), NOW, MEAL), "remove");
});

test("a yes covers what the button named, or fewer", () => {
  const dosas = (quantity: number): Meal => ({
    ...MEAL,
    lines: [{ ...DOSA, quantity }, COFFEE],
  });
  const tap = (
    page: BasketPage,
    agreed: Meal | null,
    change: Partial<OurBasket> = {},
  ) => mayRemove(page, record(change), NOW, agreed);
  // A young "added" record: without a tap this would be "remove".
  assert.equal(tap(FULL, null), "remove");
  assert.equal(tap(FULL, dosas(1)), "ask-user");
  assert.equal(tap(FULL, dosas(1), { state: "left" }), "ask-user");
  assert.equal(tap(ONE_DOSA, dosas(1)), "remove");
  assert.equal(tap(ONE_DOSA, dosas(2)), "remove");
  const noCoffee = { ...MEAL, lines: [DOSA] };
  assert.equal(tap(PART, noCoffee), "remove");
  assert.equal(tap(FULL, noCoffee), "ask-user");
  assert.equal(tap(FULL, OTHER_MEAL), "ask-user");
  assert.equal(tap(FULL, { ...MEAL, restaurantId: "2002" }), "ask-user");
  // A yes for more never reaches past what we added.
  assert.equal(tap(THREE_DOSAS, dosas(3)), "changed");
});

test("the user's yes removes our meal or part of it, and nothing else", () => {
  const yes = (page: BasketPage, change: Partial<OurBasket> = {}) =>
    mayRemove(page, record(change), NOW, MEAL);
  assert.equal(yes(FULL, { state: "uncertain" }), "remove");
  assert.equal(yes(FULL, { state: "removing" }), "remove");
  assert.equal(yes(FULL, { state: "left", at: ago(11 * MINUTE) }), "remove");
  assert.equal(yes(PART), "remove");
  assert.equal(yes(ONE_DOSA, { state: "removing" }), "remove");
  for (const [name, page] of Object.entries(NOT_OURS)) {
    assert.equal(yes(page), "changed", name);
    assert.equal(mayRemove(page, record(), NOW, null), "changed", name);
  }
});

test("an empty basket is gone, unless a press may still land", () => {
  for (const agreed of [null, MEAL]) {
    const gone = (change: Partial<OurBasket>) =>
      mayRemove("empty", record(change), NOW, agreed);
    assert.equal(gone({ state: "uncertain" }), "ask-user");
    assert.equal(gone({ state: "removing" }), "ask-user");
    assert.equal(gone({ state: "uncertain", at: ago(2 * MINUTE) }), "gone");
    assert.equal(gone({ state: "removing", at: ago(2 * MINUTE) }), "gone");
    assert.equal(gone({ state: "added" }), "gone");
    assert.equal(gone({ state: "left" }), "gone");
  }
});

test("a record of another version or with an extra field is refused", () => {
  const good = record();
  assert.equal(ourBasketSchema.safeParse(good).success, true);
  for (const bad of [
    { ...good, v: 2 },
    { ...good, extra: 1 },
    { ...good, state: "gone" },
    { ...good, at: "yesterday" },
  ]) {
    assert.equal(ourBasketSchema.safeParse(bad).success, false);
  }
});

function finalTotal(
  service: WebFoodService,
  paise: number,
  seen = ago(MINUTE),
  account: "guest" | "signed-in" | null = "signed-in",
): FinalTotal {
  // The discount takes up the difference, so the lines still add up.
  const bill = {
    ...MADE_UP_BILL,
    account,
    discountPaise: 35500 - paise,
    totalPaise: paise,
  };
  const result = totalOf(service, bill, seen);
  assert.ok(typeof result !== "string", String(result));
  return result;
}
const row = (
  service: WebFoodService,
  paise: number,
  change: Partial<TotalRow> = {},
): TotalRow => ({
  service,
  same: "rules",
  total: finalTotal(service, paise),
  ...change,
});

test("lowest is always said with the number checked, never alone", () => {
  const rows = [row("swiggy", 33500), row("zomato", 32000)];
  assert.deepEqual(lowestTotal(rows, NOW), {
    services: ["zomato"],
    paise: 32000,
    checked: 2,
    byUser: false,
    label: "Lowest of the 2 services checked",
  });
  const tie = [row("swiggy", 32000), row("zomato", 32000)];
  assert.deepEqual(lowestTotal(tie, NOW)?.services, ["swiggy", "zomato"]);
  const byUser = [row("swiggy", 33500), row("zomato", 32000, { same: "user" })];
  assert.equal(lowestTotal(byUser, NOW)?.byUser, true);
});

test("no claim from one service, or from a service given twice", () => {
  assert.equal(lowestTotal([], NOW), undefined);
  assert.equal(lowestTotal([row("swiggy", 33500)], NOW), undefined);
  const none = [row("swiggy", 33500), row("zomato", 32000, { total: null })];
  assert.equal(lowestTotal(none, NOW), undefined);
  const twice = [row("swiggy", 33500), row("swiggy", 32000)];
  assert.equal(lowestTotal(twice, NOW), undefined);
  const uncounted = [
    row("swiggy", 33500),
    row("zomato", 32000),
    row("zomato", 32000, { same: null }),
  ];
  assert.equal(lowestTotal(uncounted, NOW), undefined);
});

test("a similar meal or Bistro never counts, however cheap", () => {
  const similar = row("zomato", 100, { same: null });
  assert.equal(lowestTotal([row("swiggy", 33500), similar], NOW), undefined);
  for (const cheap of [
    row("bistro", 100, { same: null }),
    row("bistro", 100, { same: "user" }),
  ]) {
    const two = [row("swiggy", 33500), row("zomato", 32000), cheap];
    const low = lowestTotal(two, NOW);
    assert.deepEqual(
      [low?.paise, low?.checked, low?.byUser],
      [32000, 2, false],
    );
    assert.equal(lowestTotal([row("swiggy", 33500), cheap], NOW), undefined);
  }
});

test("only totals seen in the last 10 minutes count", () => {
  const seen = (when: string) =>
    lowestTotal(
      [
        row("swiggy", 33500),
        row("zomato", 32000, { total: finalTotal("zomato", 32000, when) }),
      ],
      NOW,
    )?.checked;
  assert.equal(seen(ago(0)), 2);
  assert.equal(seen(ago(10 * MINUTE)), 2);
  assert.equal(seen(ago(10 * MINUTE + 1)), undefined);
  assert.equal(seen(at(30 * MINUTE + 1)), undefined);
});

test("a guest's total is never set against a signed-in one", () => {
  const two = (
    a: "guest" | "signed-in" | null,
    b: "guest" | "signed-in" | null,
  ) =>
    lowestTotal(
      [
        row("swiggy", 33500, {
          total: finalTotal("swiggy", 33500, ago(MINUTE), a),
        }),
        row("zomato", 32000, {
          total: finalTotal("zomato", 32000, ago(MINUTE), b),
        }),
      ],
      NOW,
    )?.checked;
  assert.equal(two("guest", "guest"), 2);
  assert.equal(two("signed-in", "signed-in"), 2);
  assert.equal(two("guest", "signed-in"), undefined);
  assert.equal(two("signed-in", "guest"), undefined);
  assert.equal(two(null, null), undefined);
  assert.equal(two("guest", null), undefined);
  assert.equal(two(null, "guest"), undefined);
});

test("a total read on another service isn't counted", () => {
  const checked = (service: WebFoodService) => {
    const total = finalTotal(service, 32000);
    const rows = [row("swiggy", 33500), row("zomato", 32000, { total })];
    return lowestTotal(rows, NOW)?.checked;
  };
  assert.equal(checked("zomato"), 2);
  assert.equal(checked("swiggy"), undefined);
});

test("a bill with a tip or donation isn't compared", () => {
  const checked = (paise: number, covers: Charge["covers"] = ["optional"]) => {
    const tip = { covers, text: "Tip", paise };
    const bill = { ...MADE_UP_BILL, charges: [...MADE_UP_CHARGES, tip] };
    const total = totalOf("zomato", bill, ago(MINUTE));
    assert.ok(typeof total !== "string", String(total));
    const rows = [row("swiggy", 33500), row("zomato", 33500, { total })];
    return lowestTotal(rows, NOW)?.checked;
  };
  assert.equal(checked(0), 2);
  assert.equal(checked(1), undefined);
  // A merged line that names it counts too.
  assert.equal(checked(0, ["other", "optional"]), 2);
  assert.equal(checked(1, ["other", "optional"]), undefined);
});
