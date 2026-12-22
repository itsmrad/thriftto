import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertSchema,
  attributesSchema,
  deliverySchema,
  extraSchema,
  listingKeySchema,
  matchSchema,
  offerSchema,
  packSchema,
  pageFlagSchema,
  pageReadSchema,
  placeSchema,
  priceObservationSchema,
  pricePointSchema,
  productSchema,
  ratingSchema,
  seenSchema,
  sharedObservationSchema,
  variantSchema,
  watchSchema,
  withOffersSchema,
} from "../dist/shop.js";
import {
  MADE_UP_ALERT,
  MADE_UP_FLAG,
  MADE_UP_KEY,
  MADE_UP_MATCH_SAME,
  MADE_UP_MATCH_SIMILAR,
  MADE_UP_MATCH_UNSURE,
  MADE_UP_OBSERVATION,
  MADE_UP_OFFER,
  MADE_UP_PACK,
  MADE_UP_PAGE,
  MADE_UP_PLACE,
  MADE_UP_POINT,
  MADE_UP_PRODUCT,
  MADE_UP_QUICK_OFFER,
  MADE_UP_SEEN,
  MADE_UP_SHARED_OBSERVATION,
  MADE_UP_WATCH,
} from "./samples.ts";

const cases = [
  ["listingKey", listingKeySchema, MADE_UP_KEY],
  ["place", placeSchema, MADE_UP_PLACE],
  ["seen", seenSchema, MADE_UP_SEEN],
  ["pack", packSchema, MADE_UP_PACK],
  ["attributes", attributesSchema, MADE_UP_OFFER.attributes],
  ["extra", extraSchema, MADE_UP_OFFER.extras?.[0]],
  ["delivery", deliverySchema, MADE_UP_OFFER.delivery],
  ["variant", variantSchema, MADE_UP_OFFER.variants?.[0]],
  ["rating", ratingSchema, MADE_UP_OFFER.rating],
  [
    "withOffers",
    withOffersSchema,
    { paise: 4999900, text: "with Example Bank card" },
  ],
  ["offer", offerSchema, MADE_UP_OFFER],
  ["quickOffer", offerSchema, MADE_UP_QUICK_OFFER],
  ["pageFlag", pageFlagSchema, MADE_UP_FLAG],
  ["pageRead", pageReadSchema, MADE_UP_PAGE],
  ["product", productSchema, MADE_UP_PRODUCT],
  ["observation", priceObservationSchema, MADE_UP_OBSERVATION],
  ["shared", sharedObservationSchema, MADE_UP_SHARED_OBSERVATION],
  ["point", pricePointSchema, MADE_UP_POINT],
  ["matchSame", matchSchema, MADE_UP_MATCH_SAME],
  ["matchSimilar", matchSchema, MADE_UP_MATCH_SIMILAR],
  ["matchUnsure", matchSchema, MADE_UP_MATCH_UNSURE],
  ["alert", alertSchema, MADE_UP_ALERT],
  ["watch", watchSchema, MADE_UP_WATCH],
] as const;

test("each schema accepts its sample", () => {
  for (const [name, schema, sample] of cases) {
    assert.ok(sample);
    const parsed = schema.safeParse(sample);
    assert.equal(parsed.success, true, name);
  }
});

test("each required field, removed in turn, is refused", () => {
  for (const [name, schema, sample] of cases) {
    assert.ok(sample);
    for (const key of Object.keys(sample)) {
      const copy = { ...sample } as Record<string, unknown>;
      delete copy[key];
      assert.equal(schema.safeParse(copy).success, false, `${name}.${key}`);
    }
  }
});

test("bad money, bad times, a hostile link and an unproven same are refused", () => {
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, pricePaise: -1 }).success,
    false,
  );
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, pricePaise: 10.5 }).success,
    false,
  );
  assert.equal(
    seenSchema.safeParse({ ...MADE_UP_SEEN, at: "2026-12-22T10:15:00.000" })
      .success,
    false,
  );
  assert.equal(
    seenSchema.safeParse({ ...MADE_UP_SEEN, at: "2026-12-22 10:15:00Z" })
      .success,
    false,
  );
  for (const url of [
    "http://www.amazon.in/dp/B0EXAMPLE1",
    "https://www.amazon.in.evil.invalid/dp/B0EXAMPLE1",
    "https://evil.invalid/dp/B0EXAMPLE1",
    "https://user:pass@www.amazon.in/dp/B0EXAMPLE1",
    "javascript:alert(1)",
  ]) {
    assert.equal(
      offerSchema.safeParse({ ...MADE_UP_OFFER, url }).success,
      false,
      url,
    );
  }
  const { reason: _, ...sameWithoutReason } = MADE_UP_MATCH_SAME;
  assert.equal(matchSchema.safeParse(sameWithoutReason).success, false);
  assert.equal(
    matchSchema.safeParse({ ...MADE_UP_MATCH_SAME, reason: "lookalike" })
      .success,
    false,
  );
});
