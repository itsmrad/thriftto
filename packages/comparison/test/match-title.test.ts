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

const sony = (words: string) => `Sony ${words} (Black)`;
/** Both sides say the same title: is the one thing it doesn't say noticed? */
const twice = (title: string, brand: string, extra: Extra = {}) =>
  [amazon(title, extra), flipkart(title, { brand, ...extra })] as const;
const onOneSide = (title: string, words: string, brand: string) =>
  [amazon(`${title} ${words}`), flipkart(title, { brand })] as const;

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
  [
    "over the ear / in the ear",
    amazon(sony("X100 Over Ear Headphones")),
    flipkart(sony("X100 In Ear Headphones"), { brand: "Sony" }),
  ],
  [
    "a phone with a case, storage on neither side",
    ...twice("Samsung Galaxy S24 5G with Case (Black)", "Samsung", {
      modelNumber: "SM-S921B",
    }),
  ],
  [
    "Generic on a title that starts with the brand",
    buds(BUDS, { brand: "Generic" }),
    budsF(BUDS),
  ],
  [
    "short name on one side",
    ...grocery("Amul Gold 500 ml", "Amul Taaza Full Milk 500 ml"),
  ],
  [
    "a word only in the other side's model field",
    buds("40mm Earbuds (Black)", { brand: "boAt", gtin: "614141000036" }),
    flipkart("boAt Earbuds (Black)", { model: "40mm", gtin: "614141000036" }),
  ],
  [
    "imported milk",
    offer("jiomart", "Amul Taaza Toned Milk 500 ml", { brand: "Imported" }),
    milk("flipkart-minutes", "Amul Taaza Toned Milk 500 ml"),
  ],
  [
    "a colour field without a colour on packed goods",
    offer("jiomart", "Amul Taaza Toned Milk 500 ml", { colour: "Printed" }),
    milk("flipkart-minutes", "Amul Taaza Toned Milk 500 ml"),
  ],
  [
    "+ free after the name",
    ...twice("boAt Airdopes 141 + Free Pen, 42H Earbuds (Black)", "boAt"),
  ],
  ["a pair of speakers", ...onOneSide(sony("X100 Speaker"), "1 Pair", "Sony")],
];

for (const [name, a, b] of TRAPS)
  test(`never the same: ${name}`, () => {
    offerSchema.parse(a);
    offerSchema.parse(b);
    assert.doesNotMatch(both(a, b), /^same/);
  });

const tuf = (memory: string) => `ASUS TUF Gaming F15 Laptop (Black, ${memory})`;
const shade = "Maybelline Superstay Matte Ink Lipstick 5 ml";
const plain = "boAt Airdopes 141 Earbuds (Black)";
const SOCKS = "Nike Everyday Crew Socks (White)";
const doubt = (title: string, brand: string, a: Extra, b: Extra) =>
  [amazon(title, { brand, ...a }), flipkart(title, { brand, ...b })] as const;
const laptops = (a: string, b: string, more: [Extra, Extra] = [{}, {}]) =>
  [
    amazon(tuf(a), { brand: "ASUS", modelNumber: "FX506HC", ...more[0] }),
    flipkart(tuf(b), { brand: "ASUS", modelNumber: "FX506HC", ...more[1] }),
  ] as const;
const soap = (a: string, b: string) =>
  grocery("Dove Beauty Bathing Soap", "Dove Beauty Bathing Soap", a, b);

/** One word of a list at a time, each in a pair that must not be the same. */
const LISTS: [string, string, (word: string) => readonly [Offer, Offer]][] = [
  [
    "a condition on both sides",
    "Renewed|Refurbished|Refurb|Reconditioned|Remanufactured|Used|Pre-owned|Pre-loved|Preloved|Open Box|Unboxed|Second Hand|2nd Hand|Like New|Demo Unit|Display Unit|Display Piece|Grade A|Grade-A|B-Grade|A+ Grade|Damaged|Defective|Faulty|Scratched|Not Working|For Parts",
    (word) => twice(`${BUDS} ${word}`, "boAt"),
  ],
  [
    "a bundle on both sides",
    "Combo|Combos|Bundle|Hamper|Kit|Freebie|Free Gift|Gift Pack|Gift Set|Gift Box|with free Pen|& Free Pen|+ Free Pen|Get 1|Buy one get one|BOGO|1+1|2+1|with Smartwatch|+ Smartwatch|& Watch|and Speaker|with Phone|and Headphones|with Buds|with Earbuds|with Earphones|with Headset|with Neckband",
    (word) => twice(`${BUDS} ${word}`, "boAt"),
  ],
  [
    "something for it on both sides",
    "Case|Cover|Battery|Batteries|Screen Protector|Cable|Strap|Charger|Adapter|Screen Guard|Tempered Glass|Ear Pads|Ear Tips|Ear Cups|Ear Hooks|Cushions|Replacement|Spare|Pouch|Sleeve|Skin|Sticker|Stand|Holder|Housing|Dummy|Replica|Clone|First Copy|Master Copy|Sample|Tester|Service|Repair|Protection Plan|Left Only|Right Only|Box Only|Warranty Only",
    (word) => twice(`${BUDS} ${word}`, "boAt"),
  ],
  [
    "one more thing with the phone",
    "with Buds|& Buds|, Headphones|with Headset|Neckband|Dual|Pair|Magnetic|Storage|Support|Life|Over|Men Sneakers",
    (word) => onOneSide(PHONE, word, "Samsung"),
  ],
  [
    "one more thing with the earbuds",
    "with Neckband|& Neckband|& Headphones|Buds|Dual|Pair|App|Pack of ten|1 Dozen",
    (word) => onOneSide(BUDS, word, "boAt"),
  ],
  [
    "a digit that names no model",
    "Bluetooth 5|Wireless 5|True 5|TWS 5|Wired 5|With 5|Upto 5|Up to 5|In Ear 5|Over Ear 5|On Ear 5|Smartphone 5|Mobile 5|Headset 5|Neckband 5|Earphones 5|Headphones 5|Earbuds 5|Speaker 5|For 5|40mm|40 min|35 dB|5 cm|5 inch|500 mAh|50 Hz|20 W|48 MP|16GB|1TB|5 mg|5 gm|5 kg|5 ml|5 L|1 pc|5 hrs|100% Bass|2025|3D|V5|BT5.3|7.1|2 in 1|5G|10x|24x7|360|IPX7|IP67|4K|10m|12V|32 bit|6 ft|32 Ohm|4 Mic|2 Way|5 Channel|2 Driver|3 Button|5 Star|1000 Series|2 Year Warranty|1 yr|6 Month|7 Day|1st|2nd|3rd|4th|USB 3|Type C 2|Class 1|No 1|Number 1",
    (word) => twice(sony(`${word} Speaker`), "Sony"),
  ],
  [
    "a brand field that names no brand",
    "Generic|Generic Brand|Unbranded|Unbranded/Generic|Non-Branded|No Brand|No Name|Brand|Local|OEM|Imported|Private Label|White Label|Other|Others|Assorted|Multi|Various|New|No|NA|N/A|Nil|Null|None|Not Applicable|Not Available|Not Specified|Not Known|Unknown|As per image",
    (brand) => twice("Airdopes 141, 42H Earbuds (Black)", brand, { brand }),
  ],
  [
    "a colour line that names no colour",
    "Multicolour|Multi|Assorted|Other|Others|NA|As shown|Standard|Default|Wireless|Wired|In the Ear|With Mic|Size M|Pack|64GB|Dual|Two Tone|Free|With Pouch|Without Pouch|As Specified|Bluetooth|WiFi|Wi-Fi|LTE|Cellular|Neckband|Earbuds|Headphones|Type C|Regular|Free Size|XL|Men|Women|Kids|Unisex|New|Single|Dual Tone|Printed|Solid|Plain|Mixed|Any|Random|As per image|See Picture|Not Specified|Not Available|Unknown|Nil|Null|None|No|Only|With Charger|Without Charger|Pro|Special Edition|Global Version",
    (variantText) =>
      twice("boAt Airdopes 141 Earbuds", "boAt", { variantText }),
  ],
  [
    "a colour field on packed goods that names no colour",
    "Multicolour|Assorted|Other|NA|As shown|Standard|Default|Wireless|Wired|In the Ear|With Mic|Mic|Size M|Size|Pack|Battery Life|Not Given|Available|With Lid|Without Lid|Multi|Others|Dual|Two Tone|Free|With Pouch|Without Pouch|As Specified|Bluetooth|WiFi|Wi-Fi|LTE|Cellular|Neckband|Earbuds|Headphones|Type C|Regular|Free Size|XL|Men|Women|Kids|Unisex|New|Single|Dual Tone|Printed|Solid|Plain|Mixed|Any|Random|As per image|See Picture|Not Specified|Not Available|Unknown|Nil|Null|None|No|Only|With Charger|Without Charger|Pro|Special Edition|Global Version|Earphones|Available Now",
    (colour) => twice(shade, "Maybelline", { colour }),
  ],
  [
    "a line without a known colour word",
    "Battery Life|Stereo Channel|Special",
    (variantText) =>
      twice("boAt Airdopes 141 Earbuds", "boAt", { variantText }),
  ],
  [
    "a plus sign of another shape",
    "S24✚|S24 ✚|S24➕|S24 ✙|S24⊕",
    (name) => [amazon(PHONE.replace("S24", name)), phone(PHONE)],
  ],
  [
    "a title that was cut",
    "...|…| ...|..",
    (end) => twice(`${BUDS}${end}`, "boAt"),
  ],
  [
    "a choice of memory in both titles",
    "8GB RAM, 128GB/256GB|8GB RAM, 128/256GB|8GB RAM, 128 GB or 256 GB|8GB RAM, 512GB/1TB|8GB/12GB RAM, 256GB|8/12GB RAM, 256GB|16GB/32GB RAM, 256GB",
    (memory) => twice(`Samsung Galaxy S24 5G (Black, ${memory})`, "Samsung"),
  ],
  [
    "a model field the title only seems to say",
    "Airdopes 14|dopes 141|Air|FE",
    (model) =>
      doubt("boAt Airdopes 141 Feather Earbuds (Black)", "boAt", { model }, {}),
  ],
  [
    "a watch without a size",
    "Smartwatch|Smart Watch|Watch|Watches",
    (word) =>
      twice(`Titan Edge ${word} (Black)`, "Titan", { modelNumber: "TT1802SM" }),
  ],
  [
    "memory before the name of the kind",
    "1TB|512GB",
    (memory) =>
      twice(`Samsung ${memory} 12GB RAM Smartphone (Black)`, "Samsung"),
  ],
  [
    "wear without a size",
    "T-shirt|Shirt|Kurti|Shoes|Sneakers|Footwear|Sandals|Slippers|Flip Flops|Loafers|Boots|Heels|Socks|Jeans|Trousers|Pants|Shorts|Leggings|Joggers|Tracksuit|Dress|Gown|Saree|Tee|Top|Sweater|Sweatshirt|Hoodie|Jacket|Blazer|Bra|Briefs|Gloves|Helmet|Cap|Belt|Ring",
    (word) =>
      twice(`Puma Court ${word} (Blue)`, "Puma", { modelNumber: "PU-12345-A" }),
  ],
  [
    "a number field that holds no number",
    "Wireless 2.0|Type C 3.0|In-Ear 2|5G Black|Black 2|Series 5|Speaker 1|1 Year Warranty|Wired-3.5mm|Stereo-2.0|Wireless-5.3|12V-2A|100-240V|1Year-Warranty|2-Channel|5G-Black|TWS-100|ABC123|Black-128GB|USB3-Black",
    (modelNumber) => twice(sony("Speaker"), "Sony", { modelNumber }),
  ],
  [
    "one thing + another",
    "Earbuds|Earphones|Headphones|Speaker|Phone|Smartphone|Earbuds & Speaker",
    (word) => twice(sony(`X100 ${word} + Headset`), "Sony"),
  ],
  [
    "a pack line half understood",
    "500 ml each, 2|500 ml/2|2 (500 ml)|2 Pouches x 500 ml|500 ml + 500 ml|2 x 500 ml|500 ml x 2|500 ml (Pack of 2)|500 ml, 2 pcs",
    (line) =>
      grocery("Amul Taaza Toned Milk", "Amul Taaza Toned Milk", line, "500 ml"),
  ],
  [
    "a laptop that isn't called one",
    "Apple MacBook Air M2 (Silver, 8GB RAM, 256GB)|HP Pavilion 15 (Silver, 16GB RAM, 512GB SSD)|HP Pavilion 15 (Silver, 16GB RAM, 1TB HDD)|HP Chromebook 15 (Silver, 8GB RAM, 128GB)|HP Notebook 15 (Silver, 8GB RAM, 256GB)|Asus Ultrabook 15 (Silver, 8GB RAM, 256GB)|HP Pavilion 15 Windows 11 (Silver, 16GB RAM, 512GB)",
    (title) => twice(title, title.split(" ")[0] ?? ""),
  ],
  [
    "Apple, but no iPhone",
    "Watch Series 10 (Black, 64GB)|TV 4K 2 (Black, 64GB)|iPad Air 11 (Blue, 128GB)",
    (title) => twice(`Apple ${title}`, "Apple"),
  ],
  [
    "a model field that says more than the title",
    "Galaxy S24 Ultra|Galaxy S23|S24 FE",
    (model) => [amazon(PHONE, { model }), phone(PHONE)],
  ],
];
for (const [name, words, pair] of LISTS)
  test(`never the same: ${name}`, () => {
    const same = words.split("|").filter((word) => {
      const [a, b] = pair(word);
      offerSchema.parse(a);
      offerSchema.parse(b);
      return both(a, b).startsWith("same");
    });
    assert.deepEqual(same, []);
  });

/** The same words, and another product: what an amount belongs to is swapped.
 *  Brand, then the two titles, with an equal model number and colour. */
const SWAPPED = `
boAt|Airdopes 141 Earbuds, 30H Bluetooth, AUX (Black)|Airdopes 141 Earbuds, 30H AUX, Bluetooth (Black)
boAt|Airdopes 141 Earbuds, 30H Wireless, AUX (Black)|Airdopes 141 Earbuds, 30H AUX, Bluetooth (Black)
boAt|Rockerz 255, 30H Bluetooth Headphones, AUX (Black)|Rockerz 255, 30H AUX, Bluetooth Headset (Black)
boAt|Rockerz 255, 5.3 Bluetooth Headphones, WiFi (Black)|Rockerz 255, 5.3 WiFi, Bluetooth Headset (Black)
Samsung|Galaxy S24 5G (Black, 128GB Storage, 512GB)|Galaxy S24 5G (Black, 512GB Storage, 128GB)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 512GB SSD, Desktop, 256GB SSD)|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 256GB SSD, Desktop, 512GB SSD)
boAt|Airdopes 141 Earbuds, 30H Bluetooth, 40H (Black)|Airdopes 141 Earbuds, 30H, 40H Bluetooth (Black)
boAt|Airdopes 141 Earbuds, 5.3 Bluetooth, WiFi (Black)|Airdopes 141 Earbuds, 5.3 WiFi, Bluetooth (Black)
Samsung|Galaxy S24 5G (Black, 12GB RAM, 128GB, 50MP Camera)|Galaxy S24 5G (Black, 50MP RAM, 128GB, 12GB Camera)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 4GB Graphics, 512GB SSD)|IdeaPad Gaming 3 Laptop (Black, 4GB RAM, 8GB Graphics, 512GB SSD)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 256GB SSD, 1TB HDD)|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 1TB SSD, 256GB HDD)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 256GB SSD, 1TB HDD)|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 1024GB SSD, 256GB HDD)
Lenovo|IdeaPad Gaming 3 Laptop (Black, RAM 8GB, Graphics 4GB, SSD 512GB)|IdeaPad Gaming 3 Laptop (Black, RAM 4GB, Graphics 8GB, SSD 512GB)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM, 4GB Graphics, 512GB SSD)|IdeaPad Gaming 3 Laptop (Black, 4GB RAM 8GB Graphics, 512GB SSD)
Lenovo|IdeaPad Gaming 3 Laptop (Black, RAM: 8GB, Graphics: 4GB, SSD: 512GB)|IdeaPad Gaming 3 Laptop (Black, Graphics: 8GB, RAM: 4GB, SSD: 512GB)
Lenovo|IdeaPad Gaming 3 Laptop (Black, RAM (8GB), Graphics (4GB), SSD 512GB)|IdeaPad Gaming 3 Laptop (Black, Graphics (8GB), RAM (4GB), SSD 512GB)
Lenovo|IdeaPad Gaming 3 Laptop (Black, RAM, 8GB, Graphics, 4GB, 512GB SSD)|IdeaPad Gaming 3 Laptop (Black, Graphics, 8GB, RAM, 4GB, 512GB SSD)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 16GB, 4GB, 512GB SSD, RAM, Graphics)|IdeaPad Gaming 3 Laptop (Black, 4GB, 16GB, 512GB SSD, RAM, Graphics)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM + 4GB Graphics, 512GB SSD)|IdeaPad Gaming 3 Laptop (Black, 4GB RAM + 8GB Graphics, 512GB SSD)
Lenovo|IdeaPad Gaming 3 Laptop (Black, 8GB RAM/4GB Graphics/512GB SSD)|IdeaPad Gaming 3 Laptop (Black, 4GB RAM/8GB Graphics/512GB SSD)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB Storage, Expandable 512GB)|Galaxy S24 5G (Black, 8GB RAM, 512GB Storage, Expandable 128GB)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB) 50MP Front 12MP Back Camera|Galaxy S24 5G (Black, 8GB RAM, 128GB) 12MP Front 50MP Back Camera
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB) 50MP Front Camera, 12MP Back Camera|Galaxy S24 5G (Black, 8GB RAM, 128GB) 50MP Back Camera, 12MP Front Camera
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB, Front: 50MP, Back: 12MP)|Galaxy S24 5G (Black, 8GB RAM, 128GB, Back: 50MP, Front: 12MP)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB, Front - 50MP - Back - 12MP)|Galaxy S24 5G (Black, 8GB RAM, 128GB, Back - 50MP - Front - 12MP)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB, 50MP Front Camera and Back Light)|Galaxy S24 5G (Black, 8GB RAM, 128GB, 50MP Back Camera and Front Light)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB, 25W Wired, 15W Wireless)|Galaxy S24 5G (Black, 8GB RAM, 128GB, 15W Wired, 25W Wireless)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB) with Cable without Adapter in box|Galaxy S24 5G (Black, 8GB RAM, 128GB) with Adapter without Cable in box
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB, 6.7 inch Main, 3.4 inch Cover Display)|Galaxy S24 5G (Black, 8GB RAM, 128GB, 3.4 inch Main, 6.7 inch Cover Display)
boAt|Airdopes 141, 40H Playback, 10H Battery, Earbuds (Black)|Airdopes 141, 10H Playback, 40H Battery, Earbuds (Black)
boAt|Airdopes 141, 40H Playback with 10H Battery, Earbuds (Black)|Airdopes 141, 10H Playback with 40H Battery, Earbuds (Black)
boAt|Airdopes 141, 40H Playback, 10H, Earbuds (Black)|Airdopes 141, 40H, 10H Playback, Earbuds (Black)
boAt|Airdopes 141, 40H Playback, 10H Battery, Earbuds (Black)|Airdopes 141, 40H Battery, 10H, Earbuds (Black)
boAt|Airdopes 141, 40H Total, 10H Buds (Black)|Airdopes 141, 10H Total, 40H Buds (Black)
boAt|Airdopes 141 Earbuds, 10mm Driver, 6mm Tweeter (Black)|Airdopes 141 Earbuds, 6mm Driver, 10mm Tweeter (Black)
boAt|Airdopes 141 Earbuds, 10 Min Charge, 90 Min Play (Black)|Airdopes 141 Earbuds, 90 Min Charge, 10 Min Play (Black)
boAt|Airdopes 141 Earbuds, 30H Bluetooth, 40H Wired (Black)|Airdopes 141 Earbuds, 40H Bluetooth, 30H Wired (Black)
boAt|Airdopes 141 Earbuds, 42dB ANC, 32dB ENC (Black)|Airdopes 141 Earbuds, 32dB ANC, 42dB ENC (Black)
boAt|Airdopes 141 Earbuds, 42H with ANC, without ENC (Black)|Airdopes 141 Earbuds, 42H with ENC, without ANC (Black)
JBL|Go 3 Speaker (Black, 20W RMS, 40W Peak)|Go 3 Speaker (Black, 40W RMS, 20W Peak)
JBL|Go 3 Speaker (Black, Bluetooth 5.3, WiFi 6)|Go 3 Speaker (Black, Bluetooth 6, WiFi 5.3)
JBL|Go 3 Speaker Black Body Red Grille|Go 3 Speaker Red Body Black Grille
Mi|Power Bank 20000mAh 3i, 22.5W Output, 18W Input (Black)|Power Bank 20000mAh 3i, 18W Output, 22.5W Input (Black)
Mi|Power Bank 20000mAh Rated, 12000mAh Typical (Black)|Power Bank 12000mAh Rated, 20000mAh Typical (Black)
Dell|Monitor 27 inch 60Hz to 144Hz Black|Monitor 27 inch 144Hz to 60Hz Black
Philips|Trimmer Black 60 min Use 90 min Charge|Trimmer Black 90 min Use 60 min Charge
Philips|Trimmer Black 4 Combs 2 Blades|Trimmer Black 2 Combs 4 Blades
Prestige|Cookware Black 24 cm Tawa, 20 cm Kadai|Cookware Black 20 cm Tawa, 24 cm Kadai
Godrej|Table Black 120 cm Width 60 cm Length|Table Black 60 cm Width 120 cm Length
Godrej|Table Black Width 120 cm Length 60 cm|Table Black Length 120 cm Width 60 cm
Godrej|Table (Black, W 120 cm, L 60 cm)|Table (Black, L 120 cm, W 60 cm)
Godrej|Table Black 120cm x 60cm|Table Black 60cm x 120cm
Godrej|Table (Black, 120cm, 60cm)|Table (Black, 60cm, 120cm)
Spigen|Black Case for Galaxy S24 not for Galaxy S23|Black Case for Galaxy S23 not for Galaxy S24
Logitech|Wired Keyboard and Wireless Mouse Black|Wireless Keyboard and Wired Mouse Black
Syska|Bulb White 9W 2 Pieces 12W 1|Bulb White 12W 2 Pieces 9W 1
boAt|Rockerz 255, 30H Headphones, Charging Case (Black)|Rockerz 255, Headphones, 30H Charging Case (Black)
boAt|Rockerz 255, 30H Neckband, Adapter Dock (Black)|Rockerz 255, Neckband, 30H Adapter Dock (Black)
boAt|Rockerz 255 Earbuds, 40H Playback, 10H Battery (Black)|Rockerz 255 Earbuds, 40H, 10H Battery (Black)
boAt|Airdopes 141 Earbuds, 30H Bluetooth, Wired (Black)|Airdopes 141 Earbuds, 30H Wired, Bluetooth (Black)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB, 4GB Virtual)|Galaxy S24 5G (Black, 8GB, 128GB, 4GB Virtual RAM)
Samsung|Galaxy S24 5G (Black, 8GB RAM, 128GB) 45W Charging, 5000mAh Power Mode|Galaxy S24 5G (Black, 8GB RAM, 128GB) 45W Power Mode, 5000mAh Charging
Lenovo|IdeaPad Gaming 3 Laptop (Black, 1.5TB SSD, 2.5TB HDD, 8GB RAM)|IdeaPad Gaming 3 Laptop (Black, 2.5TB SSD, 1.5TB HDD, 8GB RAM)
`;
/** Two groceries, "title;pack line", each with and without an equal barcode. */
const SWAPPED_PACKS = `
Tata Tea Gold 500 g with Cup|Tata Tea Gold with Cup 500 g
Tata Tea Gold 500 g with Cup|Tata Tea Gold with Cup;500 g
Tata Tea Gold 1 kg with Cup|Tata Tea Gold with Cup 1000 g
Tata Tea Gold Spoon 3, 500 g|Tata Tea Gold Spoon 500 g, 3
Tata Tea Gold 500 g, Sugar|Tata Tea Gold, Sugar 500 g
Tata Tea Gold 500 g Pack of 2 with Cup|Tata Tea Gold 500 g with Cup Pack of 2
Tata Tea Gold Pack of 2 & Cup;500 g|Tata Tea Gold & Cup Pack of 2;500 g
Tata Tea Gold Set of 2 Jar Spoon 500 g|Tata Tea Gold Jar Set of 2 Spoon 500 g
Pears Pure Bathing Soap;100 g free 50 g|Pears Pure Bathing Soap;free 100 g 50 g
Pears Pure Bathing Soap 100 g free 50 g|Pears Pure Bathing Soap free 100 g 50 g
Pears Pure Bathing Soap 50 g free with 100 g|Pears Pure Bathing Soap free 50 g with 100 g
Amul Whey Protein 24 g Protein 5 g BCAA 1 kg|Amul Whey Protein 5 g Protein 24 g BCAA 1 kg
Tata Tea Gold 2 Cups 3 Spoons 500 g|Tata Tea Gold 3 Cups 2 Spoons 500 g
Tata Tea Gold Leaf;250 g Jar, Refill|Tata Tea Gold Leaf;Jar, 250 g Refill
Tata Tea Gold Leaf;-2 kg|Tata Tea Gold Leaf;2 kg
Amul Taaza Milk 3% Fat 8% SNF 500 ml|Amul Taaza Milk 8% Fat 3% SNF 500 ml
`;
const lines = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => line.split("|") as [string, string, string]);
for (const [brand, one, two] of lines(SWAPPED))
  test(`swapped: ${one} / ${two}`, () => {
    const extra = { brand, modelNumber: "82XQ00BPIN", colour: "Black" };
    // Gray, white and red stand in the titles themselves.
    if (!/black/i.test(one))
      extra.colour = /gray/i.test(one) ? "Gray" : "White";
    const [a, b] = [`${brand} ${one}`, `${brand} ${two}`];
    assert.doesNotMatch(both(amazon(a, extra), flipkart(b, extra)), /^same/);
  });
for (const [one, two] of lines(SWAPPED_PACKS))
  test(`swapped: ${one} / ${two}`, () => {
    for (const gtin of [null, "8901030865278"]) {
      const [a, b] = [one, two].map((line, i) => {
        const [title = "", packText = null] = line.split(";");
        const store = i ? "flipkart-minutes" : "jiomart";
        return offer(store, title, { packText, gtin });
      }) as [Offer, Offer];
      assert.doesNotMatch(both(a, b), /^same/);
    }
  });

const GAMING = "Lenovo IdeaPad Gaming 3 Laptop";
const gaming = (store: Store, title: string, extra: Extra = {}) =>
  offer(store, title, {
    brand: "Lenovo",
    modelNumber: "82XQ00BPIN",
    ...extra,
  });
const JOBS = "Black, 8GB RAM, 4GB Graphics, 512GB SSD";
const OTHER_JOBS = "Black, 4GB RAM, 8GB Graphics, 512GB SSD";
const SWAPPED_FIELDS: [string, Offer, Offer][] = [
  [
    "in the variant line and in the title",
    gaming("amazon", GAMING, { variantText: JOBS }),
    gaming("flipkart", `${GAMING} (${OTHER_JOBS})`),
  ],
  [
    "in both variant lines",
    gaming("amazon", GAMING, { variantText: JOBS }),
    gaming("flipkart", GAMING, { variantText: OTHER_JOBS }),
  ],
  [
    "in a model field against its own title",
    gaming("amazon", `${GAMING} (${JOBS})`, {
      model: "IdeaPad Gaming 3 4GB RAM 8GB Graphics",
    }),
    gaming("flipkart", `${GAMING} (${JOBS})`),
  ],
  [
    "the weight of the tea, or of tea and cup",
    milk("jiomart", "Tata Tea Gold 500 g with Cup"),
    offer("flipkart-minutes", "Tata Tea Gold with Cup", {
      pack: { amount: 500, unit: "g", count: 1 },
    }),
  ],
];
for (const [name, a, b] of SWAPPED_FIELDS)
  test(`swapped: ${name}`, () => assert.doesNotMatch(both(a, b), /^same/));

/** An amount that names its own job may stand anywhere. */
const MOVED: [string, Offer, Offer][] = [
  [
    "a laptop's parts",
    gaming("amazon", `${GAMING} (${JOBS})`),
    gaming(
      "flipkart",
      `${GAMING} (8 GB RAM, 512 GB SSD, 4 GB Graphics, Black)`,
    ),
  ],
  [
    "a phone's storage and RAM",
    amazon("Samsung Galaxy S24 5G (Black, 8GB+256GB)"),
    phone("Samsung Galaxy S24 5G Smartphone (256 GB, 8 GB RAM, Black)"),
  ],
  [
    "a pack line and a count",
    milk("jiomart", "Amul Taaza Toned Milk, 2 x 500 ml"),
    milk("flipkart-minutes", "Amul Taaza Toned Milk", "500 ml x 2"),
  ],
  [
    "the colour",
    buds("boAt Airdopes 141 Earbuds, 42H Playtime (Black)"),
    budsF("boAt Airdopes 141 (Black) Earbuds, 42H Playtime"),
  ],
  [
    "a variant line that says it again",
    buds("boAt Airdopes 141 Earbuds, 42H Playtime, 10mm Drivers (Black)"),
    budsF("boAt Airdopes 141 Earbuds, 42H Playtime, 10mm Drivers (Black)", {
      variantText: "Black, 42H Playtime",
    }),
  ],
  [
    "wireless and Bluetooth",
    amazon("JBL Go 3 Wireless Bluetooth Speaker (Black)"),
    flipkart("JBL Go 3 Bluetooth Speaker (Black)", { brand: "JBL" }),
  ],
  [
    "a number in the name, the volume on the pack line",
    milk("jiomart", "Amul Taaza Milk 3% Fat 1 L"),
    milk("flipkart-minutes", "Amul Taaza Milk 3% Fat", "1000 ml"),
  ],
  [
    "one weight for a name of two things",
    milk("jiomart", "Lays Salt & Pepper Chips 50 g"),
    milk("flipkart-minutes", "Lays Salt & Pepper Chips", "50 g"),
  ],
];
for (const [name, a, b] of MOVED)
  test(`the same in another order: ${name}`, () =>
    assert.match(both(a, b), /^same/));

/** What an offer says and no rule can use is a doubt, never nothing. */
const DOUBTS: [string, Offer, Offer][] = [
  [
    "RAM fields right, graphics memory in both titles",
    ...laptops(
      "8GB RAM, 512GB SSD, 4GB Graphics",
      "16GB RAM, 512GB SSD, 4GB Graphics",
      [{ ramGb: 8 }, { ramGb: 16 }],
    ),
  ],
  [
    "storage fields right, a second disk in both titles",
    ...laptops("8GB RAM, 256GB SSD, 1TB HDD", "8GB RAM, 512GB SSD, 1TB HDD", [
      { ramGb: 8, storageGb: 256 },
      { ramGb: 8, storageGb: 512 },
    ]),
  ],
  [
    "size fields against both titles",
    ...doubt(
      "Titan Edge Analog Watch, Size M (Black)",
      "Titan",
      { modelNumber: "TT1802SM", size: "42 mm" },
      { modelNumber: "TT1802SM", size: "46 mm" },
    ),
  ],
  [
    "two sizes in each listing",
    ...doubt(
      "Nike Court Vision, Size 8, Size 9 (White)",
      "Nike",
      { modelNumber: "DH2987-101" },
      { modelNumber: "DH2987-101" },
    ),
  ],
  [
    "storage in the line against both titles",
    amazon(PHONE, { variantText: "128GB" }),
    phone(PHONE, "Black", { variantText: "128GB" }),
  ],
  [
    "RAM in the line against both titles",
    amazon(PHONE, { variantText: "12GB RAM" }),
    phone(PHONE, "Black", { variantText: "12GB RAM" }),
  ],
  [
    "8 + 8 GB RAM",
    ...laptops("8GB + 8GB RAM, 512GB SSD", "8GB RAM, 512GB SSD"),
  ],
  [
    "512 + 512 GB",
    ...laptops("8GB RAM, 512GB + 512GB SSD", "8GB RAM, 512GB SSD"),
  ],
  ...(
    [
      ["117 Ground Breaker", "15 Lover"],
      ["Red 12", "Red 14"],
      ["117 Ground Breaker", null],
    ] as const
  ).map(([a, b]): [string, Offer, Offer] => [
    `shade ${a} / ${b}`,
    ...doubt(shade, "Maybelline", { colour: a }, { colour: b }),
  ]),
  [
    "colour field against each one's own line",
    ...doubt(
      shade,
      "Maybelline",
      { colour: "Red", variantText: "Blue" },
      { colour: "Pink", variantText: "Blue" },
    ),
  ],
  ["2 pcs / not said", ...doubt(plain, "boAt", { packText: "2 pcs" }, {})],
  [
    "2 units / 1 unit",
    ...doubt(plain, "boAt", { packText: "2 units" }, { packText: "1 unit" }),
  ],
  ...[null, { count: 1, amount: 1, unit: "piece" } as const].map(
    (pack): [string, Offer, Offer] => [
      `pack field of 2 pieces / ${pack?.amount}`,
      ...doubt(
        plain,
        "boAt",
        { pack: { count: 1, amount: 2, unit: "piece" } },
        { pack },
      ),
    ],
  ),
  [
    "3 pairs of socks / 1",
    ...doubt(
      SOCKS,
      "Nike",
      { modelNumber: "SX7664-100", size: "M", packText: "3 pcs" },
      { modelNumber: "SX7664-100", size: "M", packText: "1 pcs" },
    ),
  ],
  [
    "2 pcs, pack of 2 / 2 pcs",
    ...onOneSide(`${plain} 2 pcs`, "(Pack of 2)", "boAt"),
  ],
  [
    "2 x 100 g x 3 in the title",
    ...grocery(
      "Dove Beauty Bathing Soap 2 x 100 g x 3",
      "Dove Beauty Bathing Soap 2 x 100 g",
    ),
  ],
  ...(
    [
      ["4 pcs x 100 g", "100 g"],
      ["4 pcs, 100 g each", "100 g"],
      ["2 x 100 g x 3", "2 x 100 g"],
      ["2 x 100 g x 2", "2 x 100 g"],
      ["100 g, 100 g", "100 g"],
      ["500 ml, pack of ten", "500 ml"],
      ["500 ml, buy one get one free", "500 ml"],
      ["500 ml Combo", "500 ml"],
      ["1 L Carton", "1 L Pouch"],
      ["500 g (200 g free)", "200 g"],
    ] as const
  ).map(([a, b]): [string, Offer, Offer] => [
    `pack line ${a} / ${b}`,
    ...soap(a, b),
  ]),
  [
    "a weight in the line, pieces in the field",
    ...doubt(
      plain,
      "boAt",
      { pack: { count: 1, amount: 2, unit: "piece" }, packText: "50 g" },
      { pack: { count: 1, amount: 2, unit: "piece" }, packText: "80 g" },
    ),
  ],
  ...(
    [
      ["141 ANC", "141"],
      ["141 ANC", null],
      ["141", "131"],
      ["1000141001", "1000141002"],
      ["AD-141-A1", null],
    ] as const
  ).map(([a, b]): [string, Offer, Offer] => [
    `number field ${a} / ${b}`,
    ...doubt(plain, "boAt", { modelNumber: a }, { modelNumber: b }),
  ]),
  ["a red dot / a blue dot", buds(`${BUDS} 🔴`), budsF(`${BUDS} 🔵`)],
  [
    "a red dot / a blue dot in the colour field",
    ...doubt(shade, "Maybelline", { colour: "🔴" }, { colour: "🔵" }),
  ],
  [
    "2 x 2 / 2 in the variant line",
    ...doubt(
      plain,
      "boAt",
      { variantText: "2 x 2 x 10 pcs" },
      { variantText: "2 x 10 pcs" },
    ),
  ],
  [
    "a pouch in one title",
    ...grocery("Amul Taaza Toned Milk 1 L Pouch", "Amul Taaza Toned Milk 1 L"),
  ],
  [
    "a pouch is no part of a short name",
    ...grocery("Amul Toned 1 L Pouch", "Amul Toned 1 L Pouch"),
  ],
  ["nor is a cross", ...grocery("Amul ✙ Toned 1 L", "Amul ✙ Toned 1 L")],
  [
    "storage unclear on one side, RAM on the other",
    amazon("Samsung Galaxy S24 5G (Black, 256GB)", { storageGb: 128 }),
    phone("Samsung Galaxy S24 5G (Black, 8GB RAM)", "Black", { ramGb: 12 }),
  ],
  [
    "S24 FE in the number field",
    amazon(PHONE, { modelNumber: "S24 FE" }),
    phone(PHONE),
  ],
];
for (const [name, a, b] of DOUBTS)
  test(`a doubt: ${name}`, () => {
    offerSchema.parse(a);
    offerSchema.parse(b);
    assert.doesNotMatch(both(a, b), /^same/);
  });

test("the same doubt on both sides is no difference", () => {
  const pairs = [
    laptops("8GB + 8GB RAM, 512GB SSD", "8GB + 8GB RAM, 512GB SSD"),
    twice(shade, "Maybelline", { colour: "117 Ground Breaker" }),
    twice(plain, "boAt", { modelNumber: "1000141001" }),
    twice(plain, "boAt", { modelNumber: "141" }),
    soap("1 L Pouch", "1 L Pouch"),
    twice(sony("Speaker"), "Sony", { modelNumber: "SRS-XB13" }),
    twice(sony("Speaker"), "Sony", { modelNumber: "SRS-XB100" }),
    twice(sony("Speaker"), "Sony", { modelNumber: "GO3BLK" }),
    twice("Titan Edge Watch (Black)", "Titan", {
      modelNumber: "TT1802SM",
      size: "42 mm",
    }),
    twice("Samsung Galaxy S24 5G (Black, 8GB/256GB)", "Samsung"),
    soap("4 pcs x 100 g", "4 pcs x 100 g"),
    doubt(plain, "boAt", { modelNumber: "141" }, {}),
    doubt(plain, "boAt", { packText: "1 pcs" }, {}),
  ] as const;
  for (const [a, b] of pairs) assert.match(both(a, b), /^same/);
});

test("a count on one side is another pack", () => {
  const words =
    "Pack of 2|Pack-2|Set of 2|Set 2|Lot of 2|Box of 2|2 Pack|2-Pack|2 pk|2 Sets|2 Pairs|(x2)|(2x)|Qty 2|Quantity: 2|Twin Pack|Double Pack|Duo Pack|Pack of two|Dozen|2 pcs|2 Pieces|2 Units|2 Nos|2N";
  const other = words.split("|").filter((word) => {
    const verdict = both(...onOneSide(BUDS, word, "boAt"));
    return verdict !== "similar different-pack pack";
  });
  assert.deepEqual(other, []);
  const milks = grocery(
    "Amul Taaza Toned Milk 500 ml (Case of 2)",
    "Amul Taaza Toned Milk 500 ml",
  );
  assert.equal(both(...milks), "similar different-pack pack");
});

test("the words before and after the name have their own rule", () => {
  for (const word of ["Renewed", "Refurbished"])
    assert.equal(
      both(amazon(`boAt Airdopes 141 ${word} Earbuds (Black)`), budsF(plain)),
      "similar different-condition condition",
    );
  assert.equal(
    both(...onOneSide(BUDS, "with Smartwatch", "boAt")),
    "similar bundle bundle",
  );
  assert.equal(
    both(...onOneSide(BUDS, "with Watch", "boAt")),
    "similar bundle bundle",
  );
  const milk = "Amul Taaza Toned Milk 500 ml";
  const two = offer("jiomart", `2 x ${milk}`, { brand: "Amul" });
  const one = offer("flipkart-minutes", milk, { brand: "Amul" });
  assert.equal(both(two, one), "similar different-pack pack");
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
    "the plus of a name is no bundle",
    amazon("boAt Rockerz 255 Pro+ Neckband, 60H (Black)"),
    budsF("boAt Rockerz 255 Pro+ Neckband, 60H (Black)"),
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
