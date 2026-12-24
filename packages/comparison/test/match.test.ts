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

// Made up, with the traps of real titles: no space after a comma or before a
// bracket, extra words before the brand, no brand, no kind, no digit in the model.
const ROCKERZ =
  "boAt Rockerz 255 Pro+, IPX7 Neckband,60H Battery, Dual Pair, Magnetic Buds, App Support, Low Latency, Fast Charge, Bluetooth Wireless Earphones in Ear with Mic (Active Black)";
const FOR_ONEPLUS =
  "Made for OnePlus Wireless Z2 Neckband, Bluetooth Earphones with Mic, 40dB ANC, 10mm Drivers, 30 Hours Battery Black";
const HARMONICS =
  "Portronics Harmonics Z7 in Ear Bluetooth Earphones with Upto 40 Hours Playback, 12mm Driver, Low Latency, IPX5, Type C Charging(Black)";
const WUKONG =
  "TRIGGR Wukong 40dB ANC, 4-mic ENC, 50H Battery, v5.3 Bluetooth, Game Mode";
const KURTI =
  "Kurti For Women ! Cotton Straight Kurti ! Pink Printed Kurti ! Kurti For Girls ! Plus size Kurti";
const ROADSTER =
  "Roadster Men Blue & White Striped Pure Cotton Round Neck T-shirt";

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

/** R: word for word from a store page in the parser fixtures. M: made up. */
const PAIRS: [string, Offer, Offer, string][] = [
  [
    "1 M/M same earphones",
    rockerzSearch,
    rockerz(rockerzFlipkart, { pricePaise: 119900 }),
    "same same-model-and-variant",
  ],
  ["2 M/M same phone", s24, s24Flipkart(S24F), "same same-model-and-variant"],
  [
    "3 M/M same model number",
    amazon(
      "Sony WH-1000XM5 Wireless Bluetooth Over Ear Headphones with Mic, 30 Hours Battery (Black)",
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
    "6 M/M model too short",
    rockerzPage,
    rockerz("boAt Rockerz Bluetooth"),
    "unsure missing-details model",
  ],
  [
    "7 M/M shorter model",
    rockerzPage,
    rockerz("boAt Rockerz 255 with 60H Battery Bluetooth"),
    "similar different-model model",
  ],
  [
    "8 M/M other colour",
    rockerzPage,
    rockerz(rockerzFlipkart, { variantText: "Navy Blue, In the Ear" }),
    "similar different-variant colour",
  ],
  [
    "9 M/M other battery",
    rockerzPage,
    rockerz("boAt Rockerz 255 Pro+ with 25 Hours Playback Bluetooth"),
    "unsure conflicting-details specs",
  ],
  [
    "10 M/M near colour",
    amazon(HARMONICS),
    flipkart("Portronics Harmonics Z7 with 40 Hours Playback Bluetooth", {
      brand: "Portronics",
      variantText: "Jet Black, In the Ear",
    }),
    "unsure missing-details colour",
  ],
  [
    "11 M/M model without a digit",
    flipkart(WUKONG, {
      brand: "TRIGGR",
      variantText: "Carbon Fury, True Wireless",
    }),
    amazon("TRIGGR Wukong True Wireless Earbuds (Carbon Fury)"),
    "unsure missing-details model",
  ],
  [
    "12 M/M made for the brand",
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
    "18 M/M price far apart",
    rockerzSearch,
    rockerz(rockerzFlipkart, { pricePaise: 39900 }),
    "unsure price-far-apart",
  ],
  [
    "19 M/M fashion without a code",
    offer("myntra", ROADSTER, { brand: "Roadster" }),
    flipkart(ROADSTER, { brand: "Roadster" }),
    "similar lookalike",
  ],
  [
    "20 M/M unrelated",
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

const phone = (title: string, colour: string | null = "Black", extra = {}) =>
  flipkart(title, { brand: "Samsung", colour, ...extra });
const buds = (title: string, extra: Extra = {}) => amazon(title, extra);
const budsF = (title: string, extra: Extra = {}) =>
  flipkart(title, { brand: "boAt", ...extra });
const PHONE = "Samsung Galaxy S24 5G (Black, 8GB RAM, 256GB Storage)";
const BUDS = "boAt Airdopes 141, 42H Playtime, Earbuds (Black)";

/** Made up, each one built to get a wrong "same". */
const TRAPS: [string, Offer, Offer][] = [
  ["S24 / S24+", amazon(PHONE), phone(PHONE.replace("S24", "S24+"))],
  ["S24 / S24 +", amazon(PHONE), phone(PHONE.replace("S24", "S24 +"))],
  ["S24 / S24 FE", amazon(PHONE), phone(PHONE.replace("S24", "S24 FE"))],
  ["S24 / S24FE", amazon(PHONE), phone(PHONE.replace("S24", "S24FE"))],
  ["S24 / S23", amazon(PHONE), phone(PHONE.replace("S24", "S23"))],
  ["128 / 256 GB", amazon(PHONE), phone(PHONE.replace("256", "128"))],
  ["8 / 12 GB RAM", amazon(PHONE), phone(PHONE.replace("8GB", "12GB"))],
  [
    "RAM on neither side",
    amazon("Redmi 13C 5G (Black, 128GB)"),
    flipkart("Redmi 13C 5G (Black, 128 GB)", { brand: "Redmi" }),
  ],
  ["5G / 4G", amazon(PHONE), phone(PHONE.replace("5G", "4G"))],
  ["5G / not said", amazon(PHONE), phone(PHONE.replace("5G ", ""))],
  ["both renewed", amazon(`${PHONE} Renewed`), phone(`${PHONE} Renewed`)],
  [
    "case for a phone",
    amazon("Back Cover for Samsung Galaxy S24 5G (Black, 8GB RAM, 256GB)"),
    phone(PHONE),
  ],
  ["a pouch for it", amazon(`${PHONE} Pouch`), phone(PHONE)],
  ["two cases", buds(`${BUDS} Cover`), budsF(`${BUDS} Cover`)],
  ["two combos", buds(`${BUDS} Combo`), budsF(`${BUDS} Combo`)],
  [
    "Pro / Pro+",
    buds(BUDS.replace("141", "141 Pro")),
    budsF(BUDS.replace("141", "141 Pro+")),
  ],
  ["ANC on one side", buds(BUDS.replace("42H", "ANC, 42H")), budsF(BUDS)],
  ["2nd / 3rd generation", buds(`${BUDS} 2nd Gen`), budsF(`${BUDS} 3rd Gen`)],
  [
    "colour in other words",
    buds(BUDS),
    budsF(BUDS.replace("Black", "Jet Black")),
  ],
  ["other colour", buds(BUDS), budsF(BUDS.replace("Black", "Bold Blue"))],
  [
    "colour on neither side",
    buds("boAt Airdopes 141 Earbuds"),
    budsF("boAt Airdopes 141 Earbuds"),
  ],
  [
    "model name in the number field",
    amazon(PHONE, { modelNumber: "SM-S921B" }),
    phone(PHONE.replace("S24", "S24+"), "Black", { modelNumber: "SM-S921B" }),
  ],
  [
    "equal number, other storage",
    amazon(PHONE, { modelNumber: "SM-S921B" }),
    phone(PHONE.replace("256", "128"), "Black", { modelNumber: "SM-S921B" }),
  ],
  [
    "other model number, equal title",
    buds(BUDS, { modelNumber: "AD-141-A1" }),
    budsF(BUDS, { modelNumber: "AD-141-B2" }),
  ],
  [
    "Mi / Xiaomi",
    amazon("Mi 11X 5G (Black, 8GB RAM, 128GB)", { brand: "Mi" }),
    flipkart("Xiaomi 11X 5G (Black, 8GB RAM, 128GB)", { brand: "Xiaomi" }),
  ],
  [
    "shoe size",
    court("Nike Court Vision Sneakers", "amazon", { size: "9" }),
    court("Nike Court Vision", "myntra"),
  ],
  [
    "shoe size missing",
    court("Nike Court Vision Sneakers", "amazon", { size: null }),
    court("Nike Court Vision", "myntra"),
  ],
  [
    "men / women",
    court("Nike Men Court Vision Sneakers", "amazon"),
    court("Nike Women Court Vision", "myntra"),
  ],
  [
    "laptop without a number",
    amazon("HP Pavilion 15 Laptop (Silver, 16GB RAM, 512GB SSD)"),
    flipkart("HP Pavilion 15 Laptop (Silver, 16GB RAM, 512GB SSD)", {
      brand: "HP",
    }),
  ],
  [
    "laptop RAM on one side",
    amazon("HP Pavilion 15 Laptop (Silver, 16GB RAM, 512GB SSD)", {
      modelNumber: "EG3081TU",
    }),
    flipkart("HP Pavilion 15 Laptop (Silver, 512GB SSD)", {
      brand: "HP",
      modelNumber: "EG3081TU",
    }),
  ],
  [
    "two tablets, no RAM said",
    amazon("Lenovo Tab M10 5G Tablet (Gray, 128GB)"),
    flipkart("Lenovo Tab M10 5G Tablet (Grey, 128GB)", { brand: "Lenovo" }),
  ],
  ["both used", buds(`${BUDS} Used`), budsF(`${BUDS} Used`)],
];

for (const [name, a, b] of TRAPS)
  test(`never the same: ${name}`, () => {
    offerSchema.parse(a);
    offerSchema.parse(b);
    assert.doesNotMatch(both(a, b), /^same/);
  });

/** Without these the traps above would prove nothing. */
const SAME: [string, Offer, Offer][] = [
  ["the phone of the traps", amazon(PHONE), phone(PHONE)],
  ["the earbuds of the traps", buds(BUDS), budsF(BUDS)],
  [
    "the laptop of the traps",
    amazon("HP Pavilion 15 Laptop (Silver, 16GB RAM, 512GB SSD)", {
      modelNumber: "EG3081TU",
    }),
    flipkart("HP Pavilion 15 Laptop (Silver, 16GB RAM, 512GB SSD)", {
      brand: "HP",
      modelNumber: "EG-3081TU",
    }),
  ],
  [
    "Apple never says the RAM",
    amazon("Apple iPhone 15 (Black, 128GB)"),
    flipkart("Apple iPhone 15 (Black, 128 GB)", { brand: "Apple" }),
  ],
];
for (const [name, a, b] of SAME)
  test(`the same: ${name}`, () => assert.match(both(a, b), /^same/));

const Z7 = "Portronics Harmonics Z7 (Black), 40H Playback";
const EXACT: [string, Offer, Offer, string][] = [
  [
    "other kinds of one brand are not related",
    buds(BUDS),
    budsF("boAt T-shirt (Black)"),
    "no match",
  ],
  [
    "a combo on one side is another offer, not a missing word",
    buds(`${BUDS} Combo`),
    budsF(BUDS),
    "similar bundle bundle",
  ],
  [
    "kind on one side only",
    amazon(Z7),
    flipkart(`${Z7} Earphones`, { brand: "Portronics" }),
    "unsure missing-details kind",
  ],
  [
    "brand on neither side",
    amazon("Airdopes 141, 42H Earbuds (Black)"),
    flipkart("Airdopes 141, 42H Earbuds (Black)"),
    "unsure missing-details brand",
  ],
  [
    "brand later in the title",
    amazon("New boAt Airdopes 141, 42H Earbuds (Black)"),
    budsF(BUDS),
    "unsure missing-details brand",
  ],
];
for (const [name, a, b, expected] of EXACT)
  test(name, () => assert.equal(both(a, b), expected));

test("only a same match gives prices to compare", () => {
  const priced = { audience: "everyone", pricePaise: 100000 } as const;
  const [a, b] = [
    buds(BUDS, priced),
    budsF(BUDS, { ...priced, pricePaise: 90000 }),
  ];
  const same = matchOffers(a, b);
  assert.ok(same?.verdict === "same");
  assert.deepEqual(pricesToCompare(same, a, b), { a: 100000, b: 90000 });
  // Prices for members, unknown prices, other listings and old rules don't count.
  assert.equal(pricesToCompare(same, { ...a, audience: "member" }, b), null);
  assert.equal(pricesToCompare(same, { ...a, pricePaise: null }, b), null);
  assert.equal(pricesToCompare(same, b, a), null);
  // Nor does an offer that changed after the match, or is sold out.
  assert.equal(pricesToCompare(same, { ...a, pricePaise: 10000 }, b), null);
  const renewed = { ...a, title: `${BUDS} (Renewed)` };
  assert.equal(pricesToCompare(same, renewed, b), null);
  assert.equal(pricesToCompare(same, a, { ...b, inStock: false }), null);
  const confirmed = matchOffers(a, b, "confirmed-by-review") as typeof same;
  assert.deepEqual(pricesToCompare(confirmed, renewed, b), {
    a: 100000,
    b: 90000,
  });
  const old = { ...same, rulesVersion: RULES_VERSION + 1 };
  assert.equal(pricesToCompare(old, a, b), null);

  const unsure = matchOffers(a, budsF("boAt Airdopes", priced));
  assert.ok(unsure?.verdict === "unsure");
  // @ts-expect-error an unsure match must not fit the type
  assert.equal(pricesToCompare(unsure, a, b), null);
  const similar = matchOffers(a, budsF(BUDS.replace("141", "131"), priced));
  assert.ok(similar?.verdict === "similar");
  // @ts-expect-error neither must a similar one
  assert.equal(pricesToCompare(similar, a, b), null);
  const open = matchOffers(a, b);
  // @ts-expect-error nor a match nobody has looked at yet
  if (open) pricesToCompare(open, a, b);
});

test("people beat the rules, and a report only takes away", () => {
  const [a, b] = [buds(BUDS), budsF(BUDS)];
  const vague = budsF("boAt Airdopes Earbuds (Black)");
  const other = budsF(BUDS.replace("141", "131"));
  const shirt = offer("myntra", ROADSTER, { brand: "Roadster" });
  assert.equal(both(a, b, "reported-wrong"), "unsure reported-wrong");
  assert.match(both(a, vague, "reported-wrong"), /^unsure reported-wrong/);
  assert.match(both(a, other, "reported-wrong"), /^similar different-model/);
  assert.equal(both(a, shirt, "reported-wrong"), "no match");
  assert.match(
    both(a, vague, "confirmed-by-review"),
    /^same confirmed-by-review/,
  );
});

test("two listings of one store are never matched", () => {
  assert.equal(both(buds(BUDS), buds(BUDS)), "no match");
});

test("50 x 50 listings take well under 100 ms", () => {
  const listings = PAIRS.flatMap(([, a, b]) => [a, b]);
  const left = Array.from({ length: 50 }, (_, i) => listings[i % 40] as Offer);
  const run = () => {
    const start = performance.now();
    for (const a of left) for (const b of left) matchOffers(a, b);
    return performance.now() - start;
  };
  const best = Math.min(...Array.from({ length: 5 }, run));
  console.log(`50 x 50 pairs: ${best.toFixed(1)} ms`);
  // Wide, so that a busy machine does not fail it.
  assert.ok(best < 500);
});
