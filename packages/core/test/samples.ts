/** MADE UP: every product, id, price, seller and date below is invented. */

const phone = {
  brand: "Samsung",
  model: "Galaxy S24",
  modelNumber: null,
  gtin: null,
  ramGb: 8,
  storageGb: 256,
  colour: "Onyx Black",
  size: null,
  pack: null,
  condition: "new" as const,
  bundle: false,
};

export const MADE_UP_KEY = {
  store: "amazon" as const,
  storeProductId: "B0EXAMPLE1",
  variantKey: "",
};

export const MADE_UP_SEEN = {
  at: "2026-12-22T10:15:00.000Z",
  by: "this-phone" as const,
  page: "product" as const,
  method: "dom" as const,
};

export const MADE_UP_OFFER = {
  key: MADE_UP_KEY,
  url: "https://www.amazon.in/dp/B0EXAMPLE1",
  title: "Samsung Galaxy S24 5G (Onyx Black, 8GB RAM, 256GB Storage)",
  variantText: "Onyx Black, 8GB RAM, 256GB Storage",
  variants: [
    {
      key: {
        store: "amazon" as const,
        storeProductId: "B0EXAMPLE2",
        variantKey: "",
      },
      options: { color_name: "Marble Grey", size_name: "256GB" },
      inStock: null,
    },
  ],
  imageUrl: null,
  attributes: phone,
  packText: null,
  pricePaise: 5499900,
  audience: "everyone" as const,
  mrpPaise: 7999900,
  inStock: true,
  seller: "Example Retail",
  rating: { outOf5: 4.3, count: 1250 },
  delivery: {
    pin: null,
    chargePaise: 0,
    dateText: "Friday, 26 December",
    etaMinutes: null,
  },
  extras: [
    {
      kind: "bank-offer" as const,
      text: "10% off with Example Bank cards",
      amountPaise: null,
      code: null,
    },
  ],
  sponsored: null,
  withOffers: null,
  place: null,
  seen: MADE_UP_SEEN,
};

export const MADE_UP_QUICK_OFFER = {
  key: {
    store: "blinkit" as const,
    storeProductId: "10000001",
    variantKey: "",
  },
  url: "https://blinkit.com/prn/example-toned-milk/prid/10000001",
  title: "Example Dairy Toned Milk",
  variantText: null,
  variants: null,
  imageUrl: null,
  attributes: {
    brand: "Example Dairy",
    model: null,
    modelNumber: null,
    gtin: null,
    ramGb: null,
    storageGb: null,
    colour: null,
    size: null,
    pack: { count: 1, amount: 500, unit: "ml" as const },
    condition: null,
    bundle: null,
  },
  packText: "500 ml",
  pricePaise: 2900,
  audience: "everyone" as const,
  mrpPaise: null,
  inStock: true,
  seller: null,
  rating: null,
  delivery: {
    pin: "560001",
    chargePaise: null,
    dateText: null,
    etaMinutes: 12,
  },
  extras: null,
  sponsored: false,
  withOffers: null,
  place: { pin: "560001", storeId: "web" },
  seen: {
    at: "2026-12-22T10:16:00.000Z",
    by: "this-phone" as const,
    page: "search" as const,
    method: "dom" as const,
  },
};

export const MADE_UP_PAGE = {
  offers: [MADE_UP_OFFER],
  flags: [],
  cardsSeen: 1,
};

export const MADE_UP_PRODUCT = {
  id: "0b5f6c1e-7a51-4c0e-9d55-2f6f0c7a1001",
  name: "Samsung Galaxy S24, 8 GB, 256 GB, Onyx Black",
  attributes: phone,
  imageUrl: null,
  listings: [
    MADE_UP_KEY,
    {
      store: "flipkart" as const,
      storeProductId: "MOBEXAMPLE000001",
      variantKey: "",
    },
  ],
};

export const MADE_UP_OBSERVATION = {
  id: "3c9d2b4a-1f60-4e2b-8a77-5d1e9b3c2002",
  key: MADE_UP_KEY,
  place: null,
  pricePaise: 5499900,
  audience: "everyone" as const,
  mrpPaise: 7999900,
  inStock: true,
  seller: "Example Retail",
  seen: MADE_UP_SEEN,
};

export const MADE_UP_SHARED_OBSERVATION = {
  id: "3c9d2b4a-1f60-4e2b-8a77-5d1e9b3c2002",
  key: MADE_UP_KEY,
  pricePaise: 5499900,
  audience: "everyone" as const,
  mrpPaise: 7999900,
  inStock: true,
  title: MADE_UP_OFFER.title,
  brand: "Samsung",
  image: null,
  seen: {
    at: MADE_UP_SEEN.at,
    page: MADE_UP_SEEN.page,
    method: MADE_UP_SEEN.method,
  },
};

export const MADE_UP_POINT = {
  key: MADE_UP_KEY,
  place: null,
  fromAt: "2026-12-20T08:00:00.000Z",
  toAt: "2026-12-22T10:15:00.000Z",
  pricePaise: 5499900,
  audience: "everyone" as const,
  mrpPaise: 7999900,
  inStock: true,
  reports: 3,
  trust: "own" as const,
};

export const MADE_UP_MATCH_SAME = {
  a: MADE_UP_KEY,
  b: {
    store: "flipkart" as const,
    storeProductId: "MOBEXAMPLE000001",
    variantKey: "",
  },
  verdict: "same" as const,
  reason: "same-model-and-variant" as const,
  differs: [],
  missing: [],
  rulesVersion: 1,
};

export const MADE_UP_MATCH_SIMILAR = {
  a: MADE_UP_KEY,
  b: {
    store: "flipkart" as const,
    storeProductId: "MOBEXAMPLE000002",
    variantKey: "",
  },
  verdict: "similar" as const,
  reason: "different-variant" as const,
  differs: ["storageGb" as const],
  missing: [],
  rulesVersion: 1,
};

export const MADE_UP_MATCH_UNSURE = {
  a: MADE_UP_KEY,
  b: {
    store: "meesho" as const,
    storeProductId: "900000001",
    variantKey: "",
  },
  verdict: "unsure" as const,
  reason: "missing-details" as const,
  differs: [],
  missing: ["ramGb" as const, "storageGb" as const],
  rulesVersion: 1,
};

export const MADE_UP_ALERT = {
  id: "8e7a1d90-6b3f-4b58-b1c4-0a9f6e2d3003",
  key: MADE_UP_KEY,
  place: null,
  targetPaise: 4999900,
  state: "active" as const,
  createdAt: "2026-12-22T10:20:00.000Z",
  expiresAt: "2027-06-20T10:20:00.000Z",
  lastFiredAt: null,
  lastCheck: {
    at: "2026-12-22T10:20:00.000Z",
    result: "ok" as const,
    pricePaise: 5499900,
  },
};

export const MADE_UP_WATCH = {
  key: MADE_UP_KEY,
  addedAt: "2026-12-22T10:20:00.000Z",
};

export const MADE_UP_PLACE = { pin: "560001", storeId: "web" };
export const MADE_UP_PACK = { count: 1, amount: 500, unit: "ml" as const };
export const MADE_UP_FLAG = {
  code: "priceAmbiguous" as const,
  detail: "two prices on the card",
};
