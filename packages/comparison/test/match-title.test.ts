import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Attributes,
  type Match,
  matchSchema,
  type Offer,
  offerSchema,
} from "@thriftto/core/shop";
import { matchOffers } from "../dist/match.js";

type Store = Offer["key"]["store"];
type Extra = Partial<Omit<Offer, "attributes" | "key">> & Partial<Attributes>;

const URLS: Partial<Record<Store, string>> = {
  amazon: "https://www.amazon.in/dp/B000000001",
  flipkart: "https://www.flipkart.com/x/p/itm1",
  meesho: "https://www.meesho.com/x/p/1",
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
function both(a: Offer, b: Offer) {
  const one = matchOffers(a, b);
  const two = matchOffers(b, a);
  assert.equal(short(one), short(two), "the direction must not matter");
  for (const match of [one, two]) if (match) matchSchema.parse(match);
  return short(one);
}

// REAL: word for word from store pages captured for the parser fixtures.
const REDMI =
  "Redmi 15C 5G Prime Edition (Dusk Purple, 4GB + 128GB) | Massive 6000mAh Battery | Segment's Largest 17.53cm Display Up to 120Hz | MediaTek Dimensity 6300 | 33W Fast Charging | 50MP AI Dual Camera";

const milk = (store: Store, title: string, packText: string | null = null) =>
  offer(store, title, { packText });

const phone = (title: string, colour: string | null = "Black", extra = {}) =>
  flipkart(title, { brand: "Samsung", colour, ...extra });
const buds = (title: string, extra: Extra = {}) => amazon(title, extra);
const budsF = (title: string, extra: Extra = {}) =>
  flipkart(title, { brand: "boAt", ...extra });
const PHONE = "Samsung Galaxy S24 5G (Black, 8GB RAM, 256GB Storage)";
const BUDS = "boAt Airdopes 141, 42H Playtime, Earbuds (Black)";
const grocery = (a: string, b: string, packA?: string, packB?: string) =>
  [milk("jiomart", a, packA), milk("flipkart-minutes", b, packB)] as const;

/** Made up, each one built to get a wrong "same" by the way a title is read. */
const TRAPS: [string, Offer, Offer][] = [
  ["1 TB / 256 GB", amazon(PHONE), phone(PHONE.replace("256GB", "1TB"))],
  [
    "RAM not marked: 4GB + 128GB / 6GB + 128GB",
    amazon(REDMI),
    flipkart(REDMI.replace("4GB +", "6GB +"), { brand: "Redmi" }),
  ],
  [
    "RAM not marked: 4+128GB / 6+128GB",
    amazon(REDMI.replace("4GB +", "4+")),
    flipkart(REDMI.replace("4GB +", "6+"), { brand: "Redmi" }),
  ],
  [
    "storage field against the title",
    amazon(PHONE, { storageGb: 128 }),
    phone(PHONE),
  ],
  ["Pro after the bracket", amazon(`${PHONE} Ultra`), phone(PHONE)],
  ["Enterprise Edition", amazon(`${PHONE} Enterprise Edition`), phone(PHONE)],
  ["renewed", amazon(`(Renewed) ${PHONE}`), phone(PHONE)],
  ["open box", amazon(`${PHONE} Open Box`), phone(PHONE)],
  ["case after the bracket", buds(`${BUDS} Case Cover`), budsF(BUDS)],
  ["left bud only", buds(`${BUDS} Left`), budsF(BUDS)],
  [
    "wired / wireless",
    amazon("HyperX Cloud 2 Headset (Black)"),
    flipkart("HyperX Cloud 2 Wireless Headset (Black)", { brand: "HyperX" }),
  ],
  [
    "with and without a mic",
    buds("boAt Bassheads 100 Earphones (Black)"),
    budsF("boAt Bassheads 100 Earphones with Mic (Black)"),
  ],
  [
    "noise cancelling on one side",
    buds(BUDS),
    budsF(`${BUDS} Noise Cancelling`),
  ],
  ["other words on each side", buds(`${BUDS} Star`), budsF(`${BUDS} Elite`)],
  ["a battery for it", amazon(`${PHONE} Battery`), phone(PHONE)],
  ["a word nobody planned for", buds(`${BUDS} Damaged`), budsF(BUDS)],
  ["a bare number", buds(`${BUDS} II`), budsF(BUDS)],
  ["combo", buds(`${BUDS} Combo`), budsF(BUDS)],
  ["pack of 2", buds(`${BUDS} Pack of 2`), budsF(BUDS)],
  ["pack of two", buds(`${BUDS} (Pack of Two)`), budsF(BUDS)],
  ["(x2)", buds(`${BUDS} (x2)`), budsF(BUDS)],
  ["2 pcs", buds(`${BUDS} 2 pcs`), budsF(BUDS)],
  ["generation on one side", buds(`${BUDS} (Gen 2)`), budsF(BUDS)],
  [
    "a year is no model",
    buds("boAt New 2025 Earbuds, 42H (Black)"),
    budsF("boAt New 2025 Earbuds, 42H (Black)"),
  ],
  [
    "battery on one side",
    buds(BUDS),
    budsF("boAt Airdopes 141 Earbuds (Black)"),
  ],
  [
    "colour field against the title",
    buds(BUDS),
    budsF(BUDS, { colour: "Blue" }),
  ],
  [
    "multicolour",
    buds("boAt Airdopes 141 Earbuds", { colour: "Multicolor" }),
    budsF("boAt Airdopes 141 Earbuds", { colour: "Multicolor" }),
  ],
  ["Lightning / USB-C", buds(`${BUDS} USB-C`), budsF(`${BUDS} Lightning`)],
  [
    "neckband / earbuds",
    buds(`${BUDS} Neckband`.replace("Earbuds", "")),
    budsF(BUDS),
  ],
  ["words in Hindi", buds(`${BUDS} \u092a\u094d\u0930\u094b`), budsF(BUDS)],
  [
    "a look-alike letter",
    buds(BUDS.replace("141", "141 \u0420ro")),
    budsF(BUDS),
  ],
  [
    "cut title",
    buds(`${BUDS} ${"x".repeat(300 - BUDS.length - 1)}`),
    budsF(BUDS),
  ],
  [
    "a capacity as model number",
    amazon("Sony Speaker (Black)", { modelNumber: "10000mAh" }),
    flipkart("Sony Speaker (Black)", {
      brand: "Sony",
      modelNumber: "10000 mAh",
    }),
  ],
  [
    "a shop's own barcode",
    buds("boAt Earbuds (Black)", { gtin: "2000000000008" }),
    budsF("boAt Earbuds (Black)", { gtin: "2000000000008" }),
  ],
  [
    "supplier as brand",
    offer("meesho", "Airdopes 141, 42H Earbuds (Black)", { brand: "boAt" }),
    budsF(BUDS),
  ],
  [
    "2 x 500 ml / 1 L",
    ...grocery("Amul Taaza Toned Milk 2 x 500 ml", "Amul Taaza Toned Milk 1 L"),
  ],
  [
    "500 ml x 2 / 500 ml",
    ...grocery(
      "Amul Taaza Toned Milk 500 ml x 2",
      "Amul Taaza Toned Milk 500 ml",
    ),
  ],
  [
    "500 g / 500 ml",
    ...grocery("Amul Masti Dahi 500 g", "Amul Masti Dahi 500 ml"),
  ],
  [
    "protein is not the pack",
    ...grocery(
      "Amul 25g Protein Buffalo Milk 450 ml",
      "Amul 20g Protein Buffalo Milk 450 ml",
    ),
  ],
  [
    "Calci+ / Calci",
    ...grocery("Amul Calci+ Toned Milk 500 ml", "Amul Calci Toned Milk 500 ml"),
  ],
  [
    "Gold / Taaza",
    ...grocery("Amul Gold Full Milk 500 ml", "Amul Taaza Full Milk 500 ml"),
  ],
  ["short name", ...grocery("Amul Milk 500 ml", "Amul Milk 500 ml")],
  [
    "words swapped",
    ...grocery(
      "Cadbury Milk Chocolate Powder 100 g",
      "Cadbury Chocolate Milk Powder 100 g",
    ),
  ],
  [
    "pack line against title",
    ...grocery(
      "Amul Taaza Toned Milk 1 L",
      "Amul Taaza Toned Milk 1 L",
      "500 ml",
      "1 L",
    ),
  ],
  [
    "extra free",
    ...grocery(
      "Amul Taaza Toned Milk 500 ml + 100 ml Free",
      "Amul Taaza Toned Milk 100 ml",
    ),
  ],
  [
    "half a kilo",
    ...grocery("Tata Sampann Toor Dal 1/2 kg", "Tata Sampann Toor Dal 2 kg"),
  ],
  [
    "a memory card is no phone",
    amazon("SanDisk Extreme 3 Memory Card (Gold, 128GB)"),
    flipkart("SanDisk Extreme 3 Memory Card (Gold, 128GB)", {
      brand: "SanDisk",
    }),
  ],
];

for (const [name, a, b] of TRAPS)
  test(`never the same: ${name}`, () => {
    offerSchema.parse(a);
    offerSchema.parse(b);
    assert.doesNotMatch(both(a, b), /^same/);
  });

/** Without these the traps above would prove nothing. */
const SAME: [string, Offer, Offer][] = [
  [
    "real title on both sides",
    amazon(REDMI),
    flipkart(REDMI, { brand: "Redmi" }),
  ],
  [
    "the milk of the traps",
    ...grocery(
      "Amul Taaza Toned Milk 500 ml",
      "Amul Taaza Toned Milk",
      undefined,
      "0.5 L",
    ),
  ],
  [
    "protein is no pack",
    ...grocery(
      "Amul 25g Protein Buffalo Milk 450 ml",
      "Amul 25g Protein Buffalo Milk 450 ml",
    ),
  ],
  [
    "one barcode, written with 12 and 13 digits",
    buds("boAt Earbuds (Black)", { gtin: "614141000036" }),
    budsF("boAt Earbuds (Black)", { gtin: "0614141000036" }),
  ],
];
for (const [name, a, b] of SAME)
  test(`the same: ${name}`, () => assert.match(both(a, b), /^same/));

test("no title can crash it or slow it down", () => {
  const odd = [
    "",
    " ",
    "+",
    "()[]{}|,;:",
    "boAt",
    "\u0000\u200b\u202e",
    "\ud800",
    "__proto__ constructor toString",
    "बोट एयरडोप्स १४१",
    "ボート 141",
    "$&$1\\1.*(a+)+$",
    ..."1x+(gb -".split("").map((c) => c.repeat(300_000)),
    ..."1 x |9gb |pack of |a, |black |1gb+|active noise "
      .split("|")
      .map((c) => c.repeat(50_000)),
  ];
  const start = performance.now();
  for (const title of odd) {
    for (const [a, b] of [
      [buds(title), budsF(BUDS)],
      [buds(title), budsF(title)],
      [
        buds(BUDS, { variantText: title, packText: title }),
        budsF(BUDS, {
          brand: title,
          colour: title,
          size: title,
          modelNumber: title,
        }),
      ],
    ] as const) {
      assert.doesNotMatch(
        short(matchOffers(a, b)),
        /^same/,
        title.slice(0, 20),
      );
      assert.doesNotMatch(
        short(matchOffers(b, a)),
        /^same/,
        title.slice(0, 20),
      );
    }
  }
  assert.ok(performance.now() - start < 5_000);
});
