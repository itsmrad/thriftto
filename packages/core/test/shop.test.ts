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

test("a price of 0 is refused, while a free delivery charge may be 0", () => {
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, pricePaise: 0 }).success,
    false,
  );
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, mrpPaise: 0 }).success,
    false,
  );
  assert.equal(
    offerSchema.safeParse({
      ...MADE_UP_OFFER,
      withOffers: { paise: 0, text: "with Example Bank card" },
    }).success,
    false,
  );
  assert.equal(
    priceObservationSchema.safeParse({ ...MADE_UP_OBSERVATION, pricePaise: 0 })
      .success,
    false,
  );
  assert.equal(
    sharedObservationSchema.safeParse({
      ...MADE_UP_SHARED_OBSERVATION,
      pricePaise: 0,
    }).success,
    false,
  );
  assert.equal(
    pricePointSchema.safeParse({ ...MADE_UP_POINT, pricePaise: 0 }).success,
    false,
  );
  assert.equal(
    alertSchema.safeParse({ ...MADE_UP_ALERT, targetPaise: 0 }).success,
    false,
  );
  assert.equal(
    deliverySchema.safeParse({ ...MADE_UP_OFFER.delivery, chargePaise: 0 })
      .success,
    true,
  );
  assert.equal(
    extraSchema.safeParse({
      ...MADE_UP_OFFER.extras?.[0],
      amountPaise: 0,
    }).success,
    true,
  );
});

test("same is refused when differs or missing is not empty", () => {
  assert.equal(
    matchSchema.safeParse({
      ...MADE_UP_MATCH_SAME,
      differs: ["storageGb"],
    }).success,
    false,
  );
  assert.equal(
    matchSchema.safeParse({
      ...MADE_UP_MATCH_SAME,
      missing: ["ramGb", "storageGb"],
    }).success,
    false,
  );
  assert.equal(
    matchSchema.safeParse({
      ...MADE_UP_MATCH_SAME,
      reason: "confirmed-by-review",
      differs: ["storageGb"],
    }).success,
    true,
  );
});

test("quick stores need a place and shops have none", () => {
  const groceryKey = MADE_UP_QUICK_OFFER.key;
  const groceryPlace = MADE_UP_QUICK_OFFER.place;
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_QUICK_OFFER, place: null }).success,
    false,
  );
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, place: groceryPlace }).success,
    false,
  );
  assert.equal(
    priceObservationSchema.safeParse({
      ...MADE_UP_OBSERVATION,
      key: groceryKey,
      place: null,
    }).success,
    false,
  );
  assert.equal(
    priceObservationSchema.safeParse({
      ...MADE_UP_OBSERVATION,
      place: groceryPlace,
    }).success,
    false,
  );
  assert.equal(
    pricePointSchema.safeParse({
      ...MADE_UP_POINT,
      key: groceryKey,
      place: null,
    }).success,
    false,
  );
  assert.equal(
    pricePointSchema.safeParse({ ...MADE_UP_POINT, place: groceryPlace })
      .success,
    false,
  );
  assert.equal(
    alertSchema.safeParse({ ...MADE_UP_ALERT, key: groceryKey, place: null })
      .success,
    false,
  );
  assert.equal(
    alertSchema.safeParse({ ...MADE_UP_ALERT, place: groceryPlace }).success,
    false,
  );
  assert.equal(
    priceObservationSchema.safeParse({
      ...MADE_UP_OBSERVATION,
      key: groceryKey,
      place: groceryPlace,
    }).success,
    true,
  );
});

test("times must be UTC with milliseconds", () => {
  assert.equal(
    seenSchema.safeParse({ ...MADE_UP_SEEN, at: "2026-12-22T10:15:00Z" })
      .success,
    false,
  );
  assert.equal(
    seenSchema.safeParse({
      ...MADE_UP_SEEN,
      at: "2026-12-22T15:45:00.000+05:30",
    }).success,
    false,
  );
});

test("GTIN, text, point order and alert checks refuse bad values", () => {
  assert.equal(
    attributesSchema.safeParse({
      ...MADE_UP_OFFER.attributes,
      gtin: "00000000",
    }).success,
    false,
  );
  assert.equal(
    attributesSchema.safeParse({
      ...MADE_UP_OFFER.attributes,
      gtin: "123456789",
    }).success,
    false,
  );
  assert.equal(
    attributesSchema.safeParse({
      ...MADE_UP_OFFER.attributes,
      gtin: "5901234123450",
    }).success,
    false,
  );
  assert.equal(
    attributesSchema.safeParse({
      ...MADE_UP_OFFER.attributes,
      gtin: "5901234123457",
    }).success,
    true,
  );
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, title: "" }).success,
    false,
  );
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, title: " Milk" }).success,
    false,
  );
  assert.equal(
    offerSchema.safeParse({ ...MADE_UP_OFFER, title: "Milk\n" }).success,
    false,
  );
  assert.equal(
    pricePointSchema.safeParse({
      ...MADE_UP_POINT,
      fromAt: "2026-12-22T10:15:00.000Z",
      toAt: "2026-12-20T08:00:00.000Z",
    }).success,
    false,
  );
  assert.equal(
    alertSchema.safeParse({
      ...MADE_UP_ALERT,
      createdAt: "2027-06-20T10:20:00.000Z",
      expiresAt: "2026-12-22T10:20:00.000Z",
    }).success,
    false,
  );
  assert.equal(
    alertSchema.safeParse({
      ...MADE_UP_ALERT,
      lastCheck: {
        at: "2026-12-22T10:20:00.000Z",
        result: "failed",
        pricePaise: 5499900,
      },
    }).success,
    false,
  );
  assert.equal(
    alertSchema.safeParse({
      ...MADE_UP_ALERT,
      lastCheck: {
        at: "2026-12-22T10:20:00.000Z",
        result: "ok",
        pricePaise: null,
      },
    }).success,
    false,
  );
});
