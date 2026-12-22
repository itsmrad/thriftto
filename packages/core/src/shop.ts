import { z } from "zod";

export const QUICK_STORES = [
  "blinkit",
  "zepto",
  "instamart",
  "bigbasket",
  "amazon-now",
  "flipkart-minutes",
  "jiomart",
] as const;
export const SHOP_STORES = ["amazon", "flipkart", "meesho", "myntra"] as const;
export const STORES = [...QUICK_STORES, ...SHOP_STORES] as const;

const HOSTS: Record<(typeof STORES)[number], readonly string[]> = {
  blinkit: ["blinkit.com", "www.blinkit.com"],
  zepto: ["zepto.com", "www.zepto.com"],
  instamart: ["instamart.in", "swiggy.com", "www.swiggy.com"],
  bigbasket: ["www.bigbasket.com"],
  "amazon-now": ["amazon.in", "www.amazon.in"],
  "flipkart-minutes": ["www.flipkart.com"],
  jiomart: ["www.jiomart.com"],
  amazon: ["amazon.in", "www.amazon.in"],
  flipkart: ["flipkart.com", "www.flipkart.com"],
  meesho: ["meesho.com", "www.meesho.com"],
  myntra: ["myntra.com", "www.myntra.com"],
};

export const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(
      (value) =>
        // Cs is half a character, which a database refuses.
        value === value.trim() &&
        !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value),
    );

export const paiseSchema = z.int().nonnegative();
export const positivePaiseSchema = z.int().positive();
export const isoTimeSchema = z.iso.datetime({ precision: 3 });
const pinSchema = z.string().regex(/^[1-9][0-9]{5}$/);
const httpsUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        url.href === value
      );
    } catch {
      return false;
    }
  });

function gtinOk(value: string) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(value) || /^0+$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const digit = Number(value[value.length - 1 - i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return sum % 10 === 0;
}

function placeFits(key: { store: (typeof STORES)[number] }, place: unknown) {
  const quick = (QUICK_STORES as readonly string[]).includes(key.store);
  return quick ? place !== null : place === null;
}

function onStore(store: (typeof STORES)[number], value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      HOSTS[store].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export const quickStoreSchema = z.enum(QUICK_STORES);
export const shopStoreSchema = z.enum(SHOP_STORES);
export const storeSchema = z.enum(STORES);

export const listingKeySchema = z.strictObject({
  store: storeSchema,
  storeProductId: text(128),
  variantKey: z.union([z.literal(""), text(128)]),
});
export const shopListingKeySchema = listingKeySchema.extend({
  store: shopStoreSchema,
});

export const placeSchema = z.strictObject({
  pin: pinSchema,
  storeId: text(128),
});

export const readMethodSchema = z.enum(["jsonld", "embedded", "dom"]);
export const seenSchema = z.strictObject({
  at: isoTimeSchema,
  by: z.enum(["this-phone", "other-phone", "feed"]),
  page: z.enum(["search", "product"]),
  method: readMethodSchema,
});
export const sharedSeenSchema = seenSchema.omit({ by: true });

export const audienceSchema = z
  .enum(["everyone", "member", "personal"])
  .nullable();

export const packSchema = z.strictObject({
  count: z.int().positive(),
  amount: z.number().positive(),
  unit: z.enum(["ml", "g", "piece"]),
});

export const attributesSchema = z.strictObject({
  brand: text(128).nullable(),
  model: text(128).nullable(),
  modelNumber: text(64).nullable(),
  gtin: z.string().refine(gtinOk).nullable(),
  ramGb: z.number().positive().nullable(),
  storageGb: z.number().positive().nullable(),
  colour: text(64).nullable(),
  size: text(64).nullable(),
  pack: packSchema.nullable(),
  condition: z.enum(["new", "refurbished", "used"]).nullable(),
  bundle: z.boolean().nullable(),
});

export const extraSchema = z.strictObject({
  kind: z.enum(["coupon", "bank-offer", "cashback"]),
  text: text(300),
  amountPaise: paiseSchema.nullable(),
  code: text(64).nullable(),
});

export const deliverySchema = z.strictObject({
  pin: pinSchema.nullable(),
  chargePaise: paiseSchema.nullable(),
  dateText: text(128).nullable(),
  etaMinutes: z.int().nonnegative().nullable(),
});

export const variantSchema = z.strictObject({
  key: listingKeySchema.nullable(),
  options: z.record(text(64), text(128)),
  inStock: z.boolean().nullable(),
});

export const ratingSchema = z.strictObject({
  outOf5: z.number().min(0).max(5),
  count: z.int().nonnegative().nullable(),
});

export const withOffersSchema = z.strictObject({
  paise: positivePaiseSchema,
  text: text(300),
});

const offerObject = z.strictObject({
  key: listingKeySchema,
  url: httpsUrl,
  title: text(300),
  variantText: text(300).nullable(),
  variants: z.array(variantSchema).nullable(),
  imageUrl: httpsUrl.nullable(),
  attributes: attributesSchema,
  packText: text(128).nullable(),
  pricePaise: positivePaiseSchema.nullable(),
  audience: audienceSchema,
  mrpPaise: positivePaiseSchema.nullable(),
  inStock: z.boolean().nullable(),
  seller: text(128).nullable(),
  rating: ratingSchema.nullable(),
  delivery: deliverySchema.nullable(),
  extras: z.array(extraSchema).nullable(),
  sponsored: z.boolean().nullable(),
  withOffers: withOffersSchema.nullable(),
  place: placeSchema.nullable(),
  seen: seenSchema,
});

export const offerSchema = offerObject.superRefine((offer, ctx) => {
  if (!onStore(offer.key.store, offer.url)) {
    ctx.addIssue({ code: "custom", path: ["url"], message: "store url" });
  }
  if (!placeFits(offer.key, offer.place)) {
    ctx.addIssue({ code: "custom", path: ["place"], message: "place" });
  }
});

export const pageFlagSchema = z.strictObject({
  code: z.enum([
    "missingProductId",
    "availabilityUnknown",
    "priceAmbiguous",
    "priceUnitUnknown",
    "packUnknown",
    "quickServiceUnknown",
    "hostMismatch",
    "notProduct",
    "audienceUnknown",
    "variantNotChosen",
  ]),
  detail: text(300),
});

export const pageReadSchema = z.strictObject({
  offers: z.array(offerSchema),
  flags: z.array(pageFlagSchema),
  cardsSeen: z.int().nonnegative().nullable(),
});

export const productSchema = z.strictObject({
  id: z.uuid(),
  name: text(300),
  attributes: attributesSchema,
  imageUrl: httpsUrl.nullable(),
  listings: z.array(listingKeySchema).min(1),
});

export const priceObservationSchema = z
  .strictObject({
    id: z.uuid(),
    key: listingKeySchema,
    place: placeSchema.nullable(),
    pricePaise: positivePaiseSchema,
    audience: audienceSchema,
    mrpPaise: positivePaiseSchema.nullable(),
    inStock: z.boolean().nullable(),
    seller: text(128).nullable(),
    seen: seenSchema,
  })
  .superRefine((row, ctx) => {
    if (!placeFits(row.key, row.place)) {
      ctx.addIssue({ code: "custom", path: ["place"], message: "place" });
    }
  });

export const sharedObservationSchema = z.strictObject({
  id: z.uuid(),
  key: shopListingKeySchema,
  pricePaise: positivePaiseSchema,
  audience: z.literal("everyone"),
  mrpPaise: positivePaiseSchema.nullable(),
  inStock: z.boolean().nullable(),
  title: text(300),
  brand: text(128).nullable(),
  image: httpsUrl.nullable(),
  seen: sharedSeenSchema,
});

/** A stretch at one price and audience. A change of audience starts a new
 *  point. Only audience "everyone" may count for lowest or average. */
export const pricePointSchema = z
  .strictObject({
    key: listingKeySchema,
    place: placeSchema.nullable(),
    fromAt: isoTimeSchema,
    toAt: isoTimeSchema,
    pricePaise: positivePaiseSchema,
    audience: audienceSchema,
    mrpPaise: positivePaiseSchema.nullable(),
    inStock: z.boolean().nullable(),
    reports: z.int().positive(),
    trust: z.enum(["own", "confirmed", "single"]),
  })
  .superRefine((point, ctx) => {
    if (!placeFits(point.key, point.place)) {
      ctx.addIssue({ code: "custom", path: ["place"], message: "place" });
    }
    if (point.toAt < point.fromAt) {
      ctx.addIssue({ code: "custom", path: ["toAt"], message: "toAt" });
    }
  });

export const attributeNameSchema = z.enum([
  ...attributesSchema.keyof().options,
  "kind",
  "specs",
]);

export const sameReasonSchema = z.enum([
  "same-gtin",
  "same-model-number",
  "same-model-and-variant",
  "same-name-and-pack",
  "confirmed-by-review",
]);
export const similarReasonSchema = z.enum([
  "different-model",
  "different-variant",
  "different-pack",
  "different-condition",
  "bundle",
  "lookalike",
]);
export const unsureReasonSchema = z.enum([
  "missing-details",
  "conflicting-details",
  "price-far-apart",
  "reported-wrong",
]);

const matchBase = {
  a: listingKeySchema,
  b: listingKeySchema,
  differs: z.array(attributeNameSchema),
  missing: z.array(attributeNameSchema),
  rulesVersion: z.int().positive(),
};

export const matchSchema = z
  .discriminatedUnion("verdict", [
    z.strictObject({
      ...matchBase,
      verdict: z.literal("same"),
      reason: sameReasonSchema,
    }),
    z.strictObject({
      ...matchBase,
      verdict: z.literal("similar"),
      reason: similarReasonSchema,
    }),
    z.strictObject({
      ...matchBase,
      verdict: z.literal("unsure"),
      reason: unsureReasonSchema,
    }),
  ])
  .superRefine((match, ctx) => {
    if (
      match.verdict === "same" &&
      match.reason !== "confirmed-by-review" &&
      (match.differs.length > 0 || match.missing.length > 0)
    ) {
      ctx.addIssue({ code: "custom", path: ["verdict"], message: "same" });
    }
  });

export const alertSchema = z
  .strictObject({
    id: z.uuid(),
    key: listingKeySchema,
    place: placeSchema.nullable(),
    targetPaise: positivePaiseSchema,
    state: z.enum(["active", "met", "paused", "expired"]),
    createdAt: isoTimeSchema,
    expiresAt: isoTimeSchema,
    lastFiredAt: isoTimeSchema.nullable(),
    lastCheck: z
      .strictObject({
        at: isoTimeSchema,
        result: z.enum(["ok", "unavailable", "needs-attention", "failed"]),
        pricePaise: positivePaiseSchema.nullable(),
      })
      .nullable(),
  })
  .superRefine((alert, ctx) => {
    if (!placeFits(alert.key, alert.place)) {
      ctx.addIssue({ code: "custom", path: ["place"], message: "place" });
    }
    if (alert.expiresAt < alert.createdAt) {
      ctx.addIssue({
        code: "custom",
        path: ["expiresAt"],
        message: "expiresAt",
      });
    }
    const check = alert.lastCheck;
    if (!check) return;
    if (check.result === "ok" && check.pricePaise === null) {
      ctx.addIssue({
        code: "custom",
        path: ["lastCheck", "pricePaise"],
        message: "price",
      });
    }
    if (check.result === "failed" && check.pricePaise !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["lastCheck", "pricePaise"],
        message: "price",
      });
    }
  });

export const watchSchema = z.strictObject({
  key: listingKeySchema,
  addedAt: isoTimeSchema,
});

export type Paise = z.infer<typeof positivePaiseSchema>;
export type IsoTime = z.infer<typeof isoTimeSchema>;
export type QuickStore = z.infer<typeof quickStoreSchema>;
export type ShopStore = z.infer<typeof shopStoreSchema>;
export type Store = z.infer<typeof storeSchema>;
export type ListingKey<S extends Store = Store> = Omit<
  z.infer<typeof listingKeySchema>,
  "store"
> & { store: S };
export type Place = z.infer<typeof placeSchema>;
export type ReadMethod = z.infer<typeof readMethodSchema>;
export type Seen = z.infer<typeof seenSchema>;
export type Audience = z.infer<typeof audienceSchema>;
export type Pack = z.infer<typeof packSchema>;
export type Attributes = z.infer<typeof attributesSchema>;
export type Extra = z.infer<typeof extraSchema>;
export type Delivery = z.infer<typeof deliverySchema>;
export type Variant = z.infer<typeof variantSchema>;
export type Offer = z.infer<typeof offerSchema>;
export type PageFlag = z.infer<typeof pageFlagSchema>;
export type PageRead = z.infer<typeof pageReadSchema>;
export type Product = z.infer<typeof productSchema>;
export type PriceObservation = z.infer<typeof priceObservationSchema>;
export type SharedObservation = z.infer<typeof sharedObservationSchema>;
/** A stretch at one price and audience. A change of audience starts a new
 *  point. Only audience "everyone" may count for lowest or average. */
export type PricePoint = z.infer<typeof pricePointSchema>;
export type AttributeName = z.infer<typeof attributeNameSchema>;
export type SameReason = z.infer<typeof sameReasonSchema>;
export type SimilarReason = z.infer<typeof similarReasonSchema>;
export type UnsureReason = z.infer<typeof unsureReasonSchema>;
export type Match = z.infer<typeof matchSchema>;
export type Alert = z.infer<typeof alertSchema>;
export type Watch = z.infer<typeof watchSchema>;
