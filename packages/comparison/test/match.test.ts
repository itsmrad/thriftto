import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Attributes,
  type Match,
  matchSchema,
  type Offer,
  offerSchema,
} from "@thriftto/core/shop";
import {
  type Decision,
  matchOffers,
  pricesToCompare,
  RULES_VERSION,
} from "../dist/match.js";

type Store = Offer["key"]["store"];
type Extra = Partial<Omit<Offer, "attributes" | "key">> & Partial<Attributes>;

const URLS: Partial<Record<Store, string>> = {
  amazon: "https://www.amazon.in/dp/B000000001",
  flipkart: "https://www.flipkart.com/x/p/itm1",
  meesho: "https://www.meesho.com/x/p/1",
  myntra: "https://www.myntra.com/1",
  jiomart: "https://www.jiomart.com/product/1",
  "flipkart-minutes": "https://www.flipkart.com/x/p/itm2",
};
const NAMES = [
  "brand",
  "model",
  "modelNumber",
  "gtin",
  "ramGb",
  "storageGb",
  "colour",
  "size",
  "pack",
  "condition",
  "bundle",
] as const;

function offer(store: Store, title: string, extra: Extra = {}): Offer {
  const attributes = Object.fromEntries(
    NAMES.map((name) => [name, extra[name] ?? null]),
  );
  const rest = Object.fromEntries(
    Object.entries(extra).filter(([name]) => !NAMES.includes(name as "brand")),
  );
  const quick = store === "jiomart" || store === "flipkart-minutes";
  return {
    key: { store, storeProductId: `${store}-1`, variantKey: "" },
    url: URLS[store] ?? "",
    title,
    variantText: null,
    variants: null,
    imageUrl: null,
    attributes: attributes as Attributes,
    packText: null,
    pricePaise: null,
    audience: null,
    mrpPaise: null,
    inStock: null,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    withOffers: null,
    place: quick ? { pin: "400017", storeId: "s1" } : null,
    seen: {
      at: "2026-12-22T18:00:00.000Z",
      by: "this-phone",
      page: "search",
      method: "dom",
    },
    ...rest,
  };
}
const amazon = (title: string, extra?: Extra) => offer("amazon", title, extra);
const flipkart = (title: string, extra?: Extra) =>
  offer("flipkart", title, extra);

const short = (match: Match | null) =>
  match === null
    ? "no match"
    : [match.verdict, match.reason, ...match.differs, ...match.missing].join(
        " ",
      );

/** The pair in both directions; the answers must agree. */
function both(a: Offer, b: Offer, decision?: Decision) {
  const one = matchOffers(a, b, decision);
  const two = matchOffers(b, a, decision);
  assert.equal(short(one), short(two), "the direction must not matter");
  for (const match of [one, two]) if (match) matchSchema.parse(match);
  return short(one);
}

// REAL: word for word from store pages captured for the parser fixtures.
const ROCKERZ =
  "boAt Rockerz 255 Pro+, 60H Battery, Fast Charge, IPX7, Dual Pair,Low Latency,Magnetic Buds, App Support, in Ear Wireless Bluetooth Neckband with Mic Earphones (Active Black)";
const FOR_ONEPLUS =
  "Original for OnePlus Wireless Z2 Bluetooth Neckband Earphones with Mic, 45dB Hybrid ANC, Deep Bass, 12.4mm Drivers, 10 Mins Fast Charge, 28 Hrs Battery Black";
const HARMONICS =
  "Portronics Harmonics Z7 Bluetooth Wireless in Ear Earphones with Upto 40 Hours Playback, 10mm Dynamic Driver, Gaming Mode, High Bass, IPX4 Water and Sweat Resistant, Type C Fast Charging(Black)";
const WUKONG =
  "TRIGGR Wukong 35dB ANC, 4-mic ENC, Dual Pairing, 60H Battery, Monkey-king Design, v6.0 Bluetooth Gaming";
const KURTI =
  "Cotton Kurti For Women With Embroidery ! Women Pure Cotton Straight Kurti ! Pink Cotton Kurti ! Plus size Kurti ! Kurti For Girls ! Causal Wear Kurti ! long Kurti";
const ROADSTER =
  "Roadster Men Green & White Pure Cotton Colourblocked Polo Collar T-shirt";
const REDMI =
  "Redmi 15C 5G Prime Edition (Dusk Purple, 4GB + 128GB) | Massive 6000mAh Battery | Segment's Largest 17.53cm Display Up to 120Hz | MediaTek Dimensity 6300 | 33W Fast Charging | 50MP AI Dual Camera";

const rockerzSearch = amazon(ROCKERZ, { pricePaise: 109800 });
const rockerzPage = amazon(ROCKERZ, {
  pricePaise: 109800,
  brand: "boAt",
  model: "Rockerz",
  modelNumber: "Rockerz",
  colour: "Active Black",
});
const rockerz = (title: string, extra: Extra = {}) =>
  flipkart(title, {
    brand: "boAt",
    variantText: "Active Black, In the Ear",
    ...extra,
  });
const rockerzFlipkart =
  "boAt Rockerz 255 Pro+ with 60 Hours Playback Bluetooth";

const S24 = "Samsung Galaxy S24 5G (Onyx Black, 8GB RAM, 256GB Storage)";
const s24 = amazon(S24);
const s24Flipkart = (title: string, extra: Extra = {}) =>
  flipkart(title, { brand: "SAMSUNG", ramGb: 8, ...extra });
const S24F = "SAMSUNG Galaxy S24 5G (Onyx Black, 256 GB)";

const court = (title: string, store: Store, extra: Extra = {}) =>
  offer(store, title, {
    brand: "Nike",
    modelNumber: "DH2987-101",
    size: "8",
    colour: "White",
    ...extra,
  });
const milk = (store: Store, title: string, packText: string | null = null) =>
  offer(store, title, { packText });

/** Real titles are the constants above and the milk marked R; the rest is made up. */
const PAIRS: [string, Offer, Offer, string][] = [
  [
    "1 R/M same earphones",
    rockerzSearch,
    rockerz(rockerzFlipkart, { pricePaise: 119900 }),
    "same same-model-and-variant",
  ],
  ["2 M/M same phone", s24, s24Flipkart(S24F), "same same-model-and-variant"],
  [
    "3 M/M same model number",
    amazon(
      "Sony WH-1000XM5 Wireless Noise Cancelling Over Ear Headphones with Mic, 30 Hours Battery (Black)",
      { modelNumber: "WH-1000XM5" },
    ),
    flipkart("SONY WH 1000XM5 with 30 Hours Battery Life Bluetooth Headset", {
      brand: "SONY",
      variantText: "Black, On the Ear",
      modelNumber: "WH1000XM5",
    }),
    "same same-model-number",
  ],
  [
    "4 M/R same milk",
    milk("jiomart", "Amul Taaza Homogenised Toned Milk, 200 ml"),
    milk("flipkart-minutes", "Amul Taaza Toned Milk", "200 ml"),
    "same same-name-and-pack",
  ],
  [
    "5 M/M same shoe",
    court("Nike Court Vision Sneakers (White)", "amazon"),
    court("Nike Men Court Vision Low", "myntra"),
    "same same-model-number",
  ],
  [
    "6 R/M model too short",
    rockerzPage,
    rockerz("boAt Rockerz Bluetooth"),
    "unsure missing-details model",
  ],
  [
    "7 R/M shorter model",
    rockerzPage,
    rockerz("boAt Rockerz 255 with 60H Battery Bluetooth"),
    "similar different-model model",
  ],
  [
    "8 R/M other colour",
    rockerzPage,
    rockerz(rockerzFlipkart, { variantText: "Navy Blue, In the Ear" }),
    "similar different-variant colour",
  ],
  [
    "9 R/M other battery",
    rockerzPage,
    rockerz("boAt Rockerz 255 Pro+ with 25 Hours Playback Bluetooth"),
    "unsure conflicting-details specs",
  ],
  [
    "10 R/M near colour",
    amazon(HARMONICS),
    flipkart("Portronics Harmonics Z7 with 40 Hours Playback Bluetooth", {
      brand: "Portronics",
      variantText: "Jet Black, In the Ear",
    }),
    "unsure missing-details colour",
  ],
  [
    "11 R/M model without a digit",
    flipkart(WUKONG, {
      brand: "TRIGGR",
      variantText: "Carbon Fury, True Wireless",
    }),
    amazon("TRIGGR Wukong True Wireless Earbuds (Carbon Fury)"),
    "unsure missing-details model",
  ],
  [
    "12 R/M made for the brand",
    amazon(FOR_ONEPLUS, { pricePaise: 59900 }),
    flipkart("OnePlus Bullets Wireless Z2 Bluetooth Headset", {
      brand: "OnePlus",
      variantText: "Black, In the Ear",
      pricePaise: 179900,
    }),
    "similar lookalike",
  ],
  [
    "13 M/M other storage",
    s24,
    s24Flipkart("SAMSUNG Galaxy S24 5G (Onyx Black, 128 GB)"),
    "similar different-variant storageGb",
  ],
  [
    "14 M/M no storage or RAM",
    amazon("Samsung Galaxy S24 5G Smartphone (Onyx Black)"),
    s24Flipkart(S24F),
    "unsure missing-details storageGb ramGb",
  ],
  [
    "15 M/M renewed",
    amazon(`${S24} (Renewed)`),
    s24Flipkart(S24F),
    "similar different-condition condition",
  ],
  [
    "16 R/R other pack",
    milk("jiomart", "Amul Taaza Homogenised Toned Milk 500 ml"),
    milk("flipkart-minutes", "Amul Taaza Toned Milk (200 ml)"),
    "similar different-pack pack",
  ],
  [
    "17 M/M two small, one big",
    milk("jiomart", "Amul Taaza Toned Milk, 2 x 500 ml"),
    milk("flipkart-minutes", "Amul Taaza Toned Milk, 1 L"),
    "similar different-pack pack",
  ],
  [
    "18 R/M price far apart",
    rockerzSearch,
    rockerz(rockerzFlipkart, { pricePaise: 39900 }),
    "unsure price-far-apart",
  ],
  [
    "19 R/M fashion without a code",
    offer("myntra", ROADSTER, { brand: "Roadster" }),
    flipkart(ROADSTER, { brand: "Roadster" }),
    "similar lookalike",
  ],
  [
    "20 R/R unrelated",
    offer("meesho", KURTI),
    offer("myntra", ROADSTER, { brand: "Roadster" }),
    "no match",
  ],
];

for (const [name, a, b, expected] of PAIRS) {
  test(`design pair ${name}`, () => {
    offerSchema.parse(a);
    offerSchema.parse(b);
    assert.equal(both(a, b), expected);
  });
}
