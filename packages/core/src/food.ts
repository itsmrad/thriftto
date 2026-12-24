import { z } from "zod";
import {
  type IsoTime,
  type Paise,
  paiseSchema,
  positivePaiseSchema,
  text,
} from "./shop.js";

/** `app`: sells only in its own app, so it never has a price. `own-kitchen`:
 *  never the same dish as another's. `billMustShow`: without a line for each, a
 *  bill is no total. A convenience or handling fee covers "platform". */
export const FOOD_SERVICES = {
  swiggy: {
    name: "Swiggy",
    on: "web",
    sells: "restaurants",
    hosts: ["www.swiggy.com"],
    billMustShow: ["delivery", "tax", "platform"],
  },
  zomato: {
    name: "Zomato",
    on: "web",
    sells: "restaurants",
    hosts: ["www.zomato.com"],
    billMustShow: ["delivery", "tax", "platform"],
  },
  bistro: {
    name: "Bistro",
    on: "web",
    sells: "own-kitchen",
    hosts: ["bistro.blinkit.com"],
    billMustShow: ["delivery"],
  },
  toing: {
    name: "Toing",
    on: "app",
    sells: "restaurants",
    hosts: [],
    billMustShow: [],
  },
  swish: {
    name: "Swish",
    on: "app",
    sells: "own-kitchen",
    hosts: [],
    billMustShow: [],
  },
} as const;

export const webFoodServiceSchema = z.enum(["swiggy", "zomato", "bistro"]);

/** The page's own. A page without ids gives `name:<name>|<portion>`. */
const id = text(320);
/** The address the page shows, the user's own: never in a log, a report or a
 *  fixture. */
const place = text(300).nullable();
const cardsSeen = z.int().nonnegative().nullable();

/** Minutes. */
export const etaSchema = z
  .strictObject({ from: z.int().positive(), to: z.int().positive() })
  .refine((eta) => eta.to >= eta.from, { path: ["to"], message: "to" });

function onService(service: WebFoodService, value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.href === value &&
      (FOOD_SERVICES[service].hosts as readonly string[]).includes(url.hostname)
    );
  } catch {
    return false;
  }
}

// Null below: the page didn't say, or we couldn't read it. Never 0, never a
// guess. "From ₹199" is not a price: null.
export const restaurantSchema = z
  .strictObject({
    service: webFoodServiceSchema,
    id,
    name: text(200),
    url: z.string().max(2048),
    address: text(300).nullable(),
    area: text(100).nullable(),
    licence: z
      .string()
      .regex(/^[0-9]{14}$/)
      .nullable(),
    open: z.boolean().nullable(),
    delivers: z.boolean().nullable(),
    eta: etaSchema.nullable(),
    offerText: text(300).nullable(),
  })
  .superRefine((restaurant, ctx) => {
    if (!onService(restaurant.service, restaurant.url)) {
      ctx.addIssue({ code: "custom", path: ["url"], message: "service url" });
    }
  });

export const dishSchema = z.strictObject({
  /** Null: no id of its own and this name + portion stands twice. Shown, never
   *  picked or matched. */
  id: id.nullable(),
  name: text(200),
  description: text(500).nullable(),
  portion: text(100).nullable(),
  diet: z.enum(["veg", "egg", "non-veg"]).nullable(),
  options: z.enum(["none", "optional", "required"]).nullable(),
  pricePaise: positivePaiseSchema.nullable(),
  available: z.boolean().nullable(),
});

// A reader merges a dish listed twice only if every field is equal.
function idsOnce(rows: readonly { id: string | null }[]) {
  const ids = rows.flatMap((row) => row.id ?? []);
  return new Set(ids).size === ids.length;
}

export const restaurantsPageSchema = z
  .strictObject({
    restaurants: z.array(restaurantSchema).min(1),
    place,
    cardsSeen,
  })
  .superRefine((page, ctx) => {
    if (!idsOnce(page.restaurants)) {
      ctx.addIssue({ code: "custom", path: ["restaurants"], message: "id" });
    }
  });

export const menuPageSchema = z
  .strictObject({
    restaurant: restaurantSchema,
    dishes: z.array(dishSchema).min(1),
    place,
    cardsSeen,
  })
  .superRefine((page, ctx) => {
    if (!idsOnce(page.dishes)) {
      ctx.addIssue({ code: "custom", path: ["dishes"], message: "id" });
    }
  });

/** A line the page merges covers several kinds; a kind is named only if the
 *  line's own words name it ("Taxes and charges": tax and other, never delivery
 *  or platform). `optional`: tip, donation. Shown as free = 0. */
export const chargeSchema = z.strictObject({
  covers: z
    .array(
      z.enum([
        "delivery",
        "packing",
        "platform",
        "surge",
        "small-order",
        "tax",
        "optional",
        "other",
      ]),
    )
    .min(1),
  text: text(100),
  paise: paiseSchema.nullable(),
});

export const billSchema = z.strictObject({
  itemsPaise: paiseSchema.nullable(),
  charges: z.array(chargeSchema),
  /** 0: none on the page. Only what the page itself took off. */
  discountPaise: paiseSchema.nullable(),
  /** Wallet, credit, gift card, refund used. 0: none on the page. */
  ownMoneyPaise: paiseSchema.nullable(),
  /** Null: the page doesn't show it. */
  account: z.enum(["guest", "signed-in"]).nullable(),
  offerText: text(300).nullable(),
  /** Only the page's own payable total. */
  totalPaise: positivePaiseSchema.nullable(),
});

/** An empty basket is the page answer `empty`. */
export const basketPageSchema = z.strictObject({
  service: webFoodServiceSchema,
  restaurantId: id.nullable(),
  lines: z
    .array(
      z.strictObject({
        dishId: id,
        name: text(200),
        quantity: z.int().positive(),
        /** []: the page shows none. Null: it says there is a choice, but not
         *  which. */
        options: z.array(text(200)).nullable(),
        /** The whole line, on the same basis as `itemsPaise` (both before or
         *  both after a discount), else null. */
        paise: positivePaiseSchema.nullable(),
      }),
    )
    .min(1),
  /** Basket lines the page showed, read or not. */
  cardsSeen,
  bill: billSchema.nullable(),
  eta: etaSchema.nullable(),
  place,
  /** The page's own words for why it can't be ordered (minimum, closed, no
   *  delivery). */
  stopText: text(300).nullable(),
});

export const mealSchema = z
  .strictObject({
    service: webFoodServiceSchema,
    restaurantId: id,
    lines: z
      .array(z.strictObject({ dishId: id, quantity: z.int().min(1).max(10) }))
      .min(1)
      .max(10),
  })
  .superRefine((meal, ctx) => {
    if (!idsOnce(meal.lines.map((line) => ({ id: line.dishId })))) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "dishId" });
    }
    if (meal.lines.reduce((sum, line) => sum + line.quantity, 0) > 20) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "quantity" });
    }
  });

export type DishesPrice = { includes: "dishes"; paise: Paise; at: IsoTime };
export type NoTotal =
  "total-not-shown" | "fees-not-read" | "own-money-used" | "does-not-add-up";
declare const proven: unique symbol; // only `totalOf` makes a FinalTotal
export type FinalTotal = {
  includes: "everything";
  service: WebFoodService;
  paise: Paise;
  at: IsoTime;
  bill: Bill;
  readonly [proven]: true;
};

/** The page's own total, never our sum, and only from a fully read bill. */
export function totalOf(
  service: WebFoodService,
  bill: Bill | null,
  at: IsoTime,
): FinalTotal | NoTotal {
  if (bill === null || bill.totalPaise === null) return "total-not-shown";
  const { itemsPaise, charges, discountPaise, ownMoneyPaise, totalPaise } =
    bill;
  const mustShow = FOOD_SERVICES[service]
    .billMustShow as readonly Charge["covers"][number][];
  if (
    itemsPaise === null ||
    discountPaise === null ||
    ownMoneyPaise === null ||
    !mustShow.every((kind) => charges.some((c) => c.covers.includes(kind)))
  ) {
    return "fees-not-read";
  }
  let sum = itemsPaise - discountPaise;
  for (const charge of charges) {
    if (charge.paise === null) return "fees-not-read";
    sum += charge.paise;
  }
  if (ownMoneyPaise > 0) return "own-money-used";
  if (Math.abs(sum - totalPaise) > 100) return "does-not-add-up";
  return {
    includes: "everything",
    service,
    paise: totalPaise,
    at,
    bill,
  } as FinalTotal;
}

export const dishKeySchema = z.strictObject({
  service: webFoodServiceSchema,
  restaurantId: id,
  dishId: id,
});

export const aspectSchema = z.enum([
  "kitchen",
  "restaurant",
  "outlet",
  "name",
  "combo",
  "portion",
  "diet",
  "options",
  "choice",
  "price",
]);

const pair = {
  a: dishKeySchema,
  b: dishKeySchema,
  rulesVersion: z.int().positive(),
};

export const foodMatchSchema = z
  .discriminatedUnion("verdict", [
    z.strictObject({ ...pair, verdict: z.literal("same") }),
    z.strictObject({
      ...pair,
      verdict: z.literal("similar"),
      differs: z.array(aspectSchema),
      missing: z.array(aspectSchema),
    }),
  ])
  .superRefine((match, ctx) => {
    const services = [match.a.service, match.b.service];
    if (services[0] === services[1]) {
      ctx.addIssue({ code: "custom", path: ["b"], message: "service" });
    }
    if (
      match.verdict === "same" &&
      services.some((s) => FOOD_SERVICES[s].sells === "own-kitchen")
    ) {
      ctx.addIssue({ code: "custom", path: ["verdict"], message: "same" });
    }
    if (
      match.verdict === "similar" &&
      match.differs.length + match.missing.length === 0
    ) {
      ctx.addIssue({ code: "custom", path: ["differs"], message: "aspect" });
    }
  });

export type WebFoodService = z.infer<typeof webFoodServiceSchema>;
export type Eta = z.infer<typeof etaSchema>;
export type Restaurant = z.infer<typeof restaurantSchema>;
export type Dish = z.infer<typeof dishSchema>;
export type RestaurantsPage = z.infer<typeof restaurantsPageSchema>;
export type MenuPage = z.infer<typeof menuPageSchema>;
export type Charge = z.infer<typeof chargeSchema>;
export type Bill = z.infer<typeof billSchema>;
export type BasketPage = z.infer<typeof basketPageSchema>;
export type Meal = z.infer<typeof mealSchema>;
export type Aspect = z.infer<typeof aspectSchema>;
export type FoodMatch = z.infer<typeof foodMatchSchema>;
