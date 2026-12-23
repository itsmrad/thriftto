import { z } from "zod";
import {
  positivePaiseSchema,
  type ShopStore,
  sharedObservationSchema,
  shopListingKeySchema,
} from "./shop.js";

const PRODUCT_ID: Record<ShopStore, RegExp> = {
  amazon: /^[A-Z0-9]{10}$/,
  flipkart: /^[A-Z0-9]{16}$/,
  meesho: /^[a-z0-9]{4,20}$/,
  myntra: /^[1-9][0-9]{4,9}$/,
};

/** Hosts a reader has been seen to use. A store without one shares no image. */
const IMAGE_HOSTS: Record<ShopStore, readonly string[]> = {
  amazon: ["m.media-amazon.com", "images-eu.ssl-images-amazon.com"],
  flipkart: [
    "rukminim1.flixcart.com",
    "rukminim2.flixcart.com",
    "rukminim3.flixcart.com",
  ],
  meesho: [],
  myntra: [],
};

/** Longer texts would let one device fill the database. */
const IMAGE_MAX = 300;

/** ₹1 crore. Anything above is a misread, and must fit a Postgres integer. */
const sharedPaise = positivePaiseSchema.max(1_000_000_000);

export const apiListingKeySchema = shopListingKeySchema.refine(
  (key) => PRODUCT_ID[key.store].test(key.storeProductId),
  "product id",
);

export const observationSchema = sharedObservationSchema
  .extend({
    key: apiListingKeySchema,
    pricePaise: sharedPaise,
    mrpPaise: sharedPaise.nullable(),
  })
  .refine(({ key, image }) => {
    if (image === null) return true;
    // This also runs on an image the shared check has refused.
    if (image.length > IMAGE_MAX || !URL.canParse(image)) return false;
    const url = new URL(image);
    return (
      IMAGE_HOSTS[key.store].includes(url.hostname) && !url.search && !url.hash
    );
  }, "image")
  .refine(
    ({ pricePaise, mrpPaise }) => mrpPaise === null || mrpPaise >= pricePaise,
    "mrp",
  );

export const observationsRequestSchema = z.strictObject({
  observations: z.array(observationSchema).min(1).max(100),
});

export const priceReportSchema = z.strictObject({
  id: z.uuid(),
  key: apiListingKeySchema,
  shownPaise: sharedPaise,
  actualPaise: sharedPaise.nullable(),
});

export const deviceResponseSchema = z.strictObject({ key: z.string() });

export const historyResponseSchema = z.strictObject({
  asOf: z.iso.datetime({ precision: 3 }),
  days: z.array(
    z.strictObject({
      day: z.iso.date(),
      lowPaise: positivePaiseSchema,
      highPaise: positivePaiseSchema,
      lastPaise: positivePaiseSchema,
      reports: z.int().positive(),
      confirmed: z.boolean(),
    }),
  ),
});

export type ObservationsRequest = z.infer<typeof observationsRequestSchema>;
export type PriceReport = z.infer<typeof priceReportSchema>;
export type HistoryResponse = z.infer<typeof historyResponseSchema>;
