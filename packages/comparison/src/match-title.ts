import type { Offer } from "@thriftto/core/shop";

/** Each unit and the ways it is written. */
const UNITS = new Map(
  Object.entries({
    h: "h hr hrs hour hours",
    min: "min mins minute minutes",
    db: "db",
    mm: "mm",
    cm: "cm cms",
    inch: "inch inches",
    mah: "mah",
    hz: "hz",
    w: "w watt watts",
    mp: "mp",
    gb: "gb",
    tb: "tb",
    mg: "mg",
    gm: "g gm gms gram grams",
    kg: "kg kgs kilogram kilograms",
    ml: "ml",
    l: "l ltr ltrs liter liters litre litres",
    pc: "pc pcs piece pieces unit units nos n",
  }).flatMap(([unit, words]) => words.split(" ").map((word) => [word, unit])),
);
const NUMBER_UNIT = RegExp(
  `(\\d)([ -]{0,2})(${[...UNITS.keys()].join("|")})\\b`,
  "g",
);
const NUMBERS = ["two", "three", "four", "five", "six"];

/** Lower case, one spelling for units, "+" as the word "plus". */
function clean(raw: string) {
  return raw
    .slice(0, 2000)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’`´]|\p{Cf}/gu, "")
    .toLowerCase()
    .replace(/[\s\p{Cc}]+/gu, " ")
    .replace(/[‐‑−]/g, "-")
    .replace(/➕/gu, "+")
    .replace(/×/g, "x")
    .replace(/\bw\//g, "with ")
    .replace(/\bgrey\b/g, "gray")
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(NUMBER_UNIT, (all, digit, gap, word) => {
      // "5G" is the network; "5 g" is a weight.
      if (word === "g" && gap === "" && /[2-6]/.test(digit)) return all;
      return digit + UNITS.get(word);
    })
    .replace(/\b(pack|set) of (two|three|four|five|six)\b/g, (_, word, n) => {
      return `${word} of ${NUMBERS.indexOf(n) + 2}`;
    })
    .replace(/\b(?:twin|double|duo) pack\b/g, "pack of 2")
    .replace(/\bdozen\b/g, "pack of 12")
    .replace(/\bactive noise cancel\w*/g, "anc")
    .replace(/(?<![\w.])(\d+)(?:gb)? ?\+ ?(?=\d+[gt]b\b)/g, "$1gb ")
    .replace(/\+/g, " plus ")
    .trim();
}

export const wordsOf = (text: string): string[] =>
  text.match(/[\p{L}\p{M}\p{N}]+(?:\.\p{N}+)*/gu) ?? [];
/** Without spaces, but "1 41" stays apart from "141". */
export const join = (words: string[]) =>
  words
    .join(" ")
    .replace(/(?<=\d) (?=\d)/g, "_")
    .replace(/ /g, "");

const KINDS: [string, RegExp][] = [
  ["laptop", /\blaptops?\b/],
  ["tablet", /\b(?:tablets?|ipad)\b/],
  [
    "earphones",
    /\b(?:earphones?|headphones?|headsets?|earbuds?|buds|neckband|true wireless|(?:in|on)[ -]the[ -]ear)\b/,
  ],
  ["speaker", /\bspeakers?\b/],
  ["fashion", /\b(?:t-?shirts?|shirts?|kurt[ai]s?|shoes?|sneakers?)\b/],
];
const PHONE = /\b(?:smart ?phones?|mobiles?|phones?|iphone)\b/;
/** A word that makes another model of the same name. */
export const MODEL_WORDS = new Set(
  "pro plus max ultra lite mini fe se anc 4g 5g".split(" "),
);
/** Words that may stand on one side only, because they tell no two products
 *  apart. Every other word that one side lacks makes the pair "unsure", so this
 *  list only grows on hand-checked real pairs. */
export const HARMLESS = new Set(
  "with in on over the ear neckband earphones headphones headset battery life playback playtime fast charge dual pair low latency magnetic buds app support ipx7 smartphone ram storage men sneakers".split(
    " ",
  ),
);
const ACCESSORY =
  /\b(?:(?<!charging )cases?|covers?|cables?|straps?|chargers?|adapters?|protectors?|screen guard|tempered|ear ?pads?|ear ?tips|replacement|(?<!\d(?:h|mah) )batter(?:y|ies)(?! life))\b/;
const IN_THE_BOX =
  /\b(?:chargers?|cables?|adapters?)(?: is)? (?:in(?: the)? box|included)\b/g;
const BUNDLE =
  /\b(?:combo|bundle|hamper|free gift|gift (?:pack|set|box)|with free|get \d|bogo|1 plus 1)\b/;
const CONDITION =
  /\b(?:(renewed|refurbished|refurb)|used|pre ?-?owned|open ?-?box|unboxed|second ?-?hand|like new)\b/;
const COLOUR =
  /\b(?:black|white|blue|navy|red|green|gray|silver|gold|pink|purple|yellow|orange|brown|fury|smoke|lilac)\b/;
const NOT_A_COLOUR =
  /\d|\b(?:multi ?-?colou?r(?:ed)?|multi|assorted|others?|na|as shown|standard|default|wireless|wired|ear|mic|size|pack)\b/;
const NO_BRAND = new Set(
  [
    "generic",
    "unbranded",
    "nobrand",
    "na",
    "none",
    "local",
    "other",
    "oem",
  ].concat(["others", "brand", "notapplicable", "notspecified", "unknown"]),
);
export const MODEL_END =
  /[,;:|()[\]{}–—]| - |(?<![\w.])\d+(?:\.\d+)?(?:h|min|db|mm|cm|inch|mah|hz|w|mp|gb|tb|mg|gm|kg|ml|l|pc)\b|\b(?:with|upto|up to|bluetooth|wireless|true|tws|wired|smart ?phones?|mobiles?|earphones?|headphones?|headsets?|earbuds?|neckband|speakers?|in ear|over ear|on ear|for|renewed|refurbished)\b/;
/** Digits that name no model: a year, "3d", "v5.3", "2 in 1", "5g". */
export const NOISE =
  /\b(?:(?:19|20)\d\d|\d+d|v ?\d+(?:\.\d+)?|\d+ in \d+|[2-6]g|\d+ ?x)\b/g;
const AMOUNT =
  /(?<![\w.])(?:(\d+) ?[x*] ?)?(\d+(?:\.\d+)?)(ml|l|mg|gm|kg|pc)\b(?: ?[x*] ?(\d+)\b)?/g;
const COUNT =
  /\b(?:pack|set|box|lot|combo|bundle|case)(?: of|-)? ?(\d+)\b|(?<![\w.])(\d+)[ -]?(?:packs?|pk|sets?|pairs?)\b|^(\d+) ?x |\((?:x ?(\d+)|(\d+) ?x)\)|\b(?:qty|quantity)[: ]*(\d+)\b/g;
type Known = string | undefined;
/** A field and the title must not contradict each other. */
const agree = (field: Known, title: Known) =>
  field && title && field !== title ? undefined : field || title;
export const within = (short: string, long: string) => {
  const words = new Set(long.split(" "));
  return short.split(" ").every((word) => words.has(word));
};

function memory(text: string) {
  const all = new Set<number>();
  const ram = new Set<number>();
  for (const [, n, unit] of text.matchAll(/(?<![\w.])(\d+)([gt]b)\b/g))
    all.add(Number(n) * (unit === "tb" ? 1024 : 1));
  for (const [, before, after] of text.matchAll(
    /(?<![\w.])(\d+)gb(?: [a-z]+\d?x?)? ram\b|\bram[ :-]{0,3}(\d+)gb\b/g,
  ))
    ram.add(Number(before ?? after));
  const storage = Math.max(...[...all].filter((n) => !ram.has(n)));
  // Every other amount counts as RAM, so none is dropped without a word.
  const rest = [...all].filter((n) => n !== storage || n < 32);
  return {
    storageGb: storage >= 32 ? String(storage) : undefined,
    ramGb: rest.sort((x, y) => x - y).join("+") || undefined,
  };
}

function colourOf({ attributes, variantText }: Offer, title: string): Known {
  const known = (text: string) =>
    text && !NOT_A_COLOUR.test(text) ? wordsOf(text).join(" ") : undefined;
  const field = known(clean(attributes.colour ?? ""));
  const parts = clean(variantText ?? "").split(/[,;|()]/);
  const line = known(
    (parts.find((part) => COLOUR.test(part)) ?? parts[0] ?? "").trim(),
  );
  // The first part is the name: "Black Shark 4".
  const named = title
    .split(/[,;:|()[\]{}]| - /)
    .slice(1)
    .filter((part) => COLOUR.test(part) && wordsOf(part).length < 5)
    .map(known);
  let colour: Known;
  for (const next of [field, line, ...named]) {
    if (!next) continue;
    if (!colour || within(colour, next)) colour = next;
    else if (!within(next, colour)) return undefined;
  }
  return colour;
}

function amounts(text: string) {
  return Array.from(text.matchAll(AMOUNT), ([raw, before, n, unit, after]) => {
    const large = unit === "l" || unit === "kg";
    const size = Math.round(Number(n) * (large ? 1000 : 1) * 1000) / 1000;
    return {
      raw,
      unit: unit === "l" ? "ml" : unit === "kg" ? "gm" : (unit ?? ""),
      size,
      count: before ?? after,
    };
  });
}

/** Pack line first, then the last amount in the title. */
function packOf({ attributes: { pack }, packText }: Offer, title: string) {
  // On a pack line "5g" is a weight.
  const line = clean((packText ?? "").replace(/(\d)g\b/gi, "$1 g"));
  const fromLine = amounts(line).at(-1);
  const inTitle = amounts(title).at(-1);
  const field = pack && {
    unit: { ml: "ml", g: "gm", piece: "pc" }[pack.unit],
    size: pack.amount,
  };
  const first = field ?? fromLine ?? inTitle;
  const clash = [fromLine, inTitle].some(
    (other) =>
      first && other && other.unit === first.unit && other.size !== first.size,
  );
  const counts = new Set<number>();
  if (pack) counts.add(pack.count);
  for (const { count } of [fromLine, inTitle].flatMap((x) => x ?? []))
    if (count) counts.add(Number(count));
  for (const text of [line, title])
    for (const found of text.matchAll(COUNT))
      counts.add(Number(found.slice(1).find(Boolean)));
  const pieces = amounts(title).filter(({ unit }) => unit === "pc");
  return {
    amount: first && !clash ? `${first.size}${first.unit}` : undefined,
    weighed: !!first && first.unit !== "pc",
    /** "2 pcs" of an earphone is two of them. */
    pieces: new Set([...counts, ...pieces.map(({ size }) => size)]),
    counts,
    nameText: (inTitle && inTitle.unit === first?.unit
      ? title.replace(inTitle.raw, " ")
      : title
    )
      .replace(COUNT, " ")
      .replace(/\b(?:homogeni[sz]ed|pouch)\b/g, " "),
  };
}

/** A code such as "WH-1000XM5": 5 or more letters and digits. */
function codeOf(raw: string | null): Known {
  const code = wordsOf(clean(raw ?? "")).join("");
  const own = code.replace(
    /\d+(?:h|mah|hz|w|mp|gb|tb|gm|kg|ml|l|mm|cm|inch|pc|db)(?!\p{L})|bluetooth|android|wifi|version|model|usb|gen|(?:19|20)\d\d/gu,
    "",
  );
  return own.length >= 5 && /\d/.test(own) && /\p{L}/u.test(own)
    ? code
    : undefined;
}

function gtinOf(raw: string | null): Known {
  const gtin = raw?.padStart(14, "0");
  // These prefixes are for a shop's own use, so two shops can share one.
  return gtin && !/^0(?:2|02|04|00000[02])/.test(gtin) ? gtin : undefined;
}

function read(offer: Offer) {
  const { attributes, key } = offer;
  const title = clean(offer.title);
  const line = clean(offer.variantText ?? "");
  const text = `${title} | ${line}`;
  const words = wordsOf(title);
  const brand =
    // Meesho's "brand" is its supplier.
    key.store === "meesho" ? "" : join(wordsOf(clean(attributes.brand ?? "")));
  const pack = packOf(offer, title);
  const kinds = KINDS.flatMap(([name, re]) => (re.test(text) ? name : []));
  const mem = memory(text);
  const kind =
    (offer.packText || attributes.pack) && pack.weighed
      ? "packed"
      : (kinds.find((name) => ["laptop", "tablet"].includes(name)) ??
        (/\b[45]g\b/.test(text) || mem.storageGb
          ? "phone"
          : (kinds[0] ??
            (PHONE.test(text)
              ? "phone"
              : pack.weighed
                ? "packed"
                : undefined))));
  const specs = new Map<string, Set<string>>();
  const note = (name: string, value: string) =>
    specs.set(name, (specs.get(name) ?? new Set()).add(value));
  for (const [, n, unit] of text.matchAll(
    /(?<![\w.])(\d+(?:\.\d+)?)([a-z]+)\b/g,
  ))
    if (n && unit && UNITS.get(unit) === unit && !/^(?:[gt]b|pc)$/.test(unit))
      note(unit, String(Number(n)));
  const size = clean(attributes.size ?? "").replace(/^size /, "");
  const told =
    /\bsize[: ]*((?:uk|us|eu|ind)? ?\d+(?:\.\d+)?|xs|s|m|x*l)\b/.exec(
      text,
    )?.[1];
  const conditions = CONDITION.exec(text);
  return {
    title,
    words,
    brand: NO_BRAND.has(brand) ? "" : brand,
    kind,
    pack,
    specs,
    storageGb: agree(attributes.storageGb?.toString(), mem.storageGb),
    ramGb: agree(attributes.ramGb?.toString(), mem.ramGb),
    colour: colourOf(offer, kind === "packed" ? "" : title),
    size: agree(join(wordsOf(size)), told && join(wordsOf(told))),
    code: codeOf(attributes.modelNumber),
    gtin: gtinOf(attributes.gtin),
    condition:
      attributes.condition && attributes.condition !== "new"
        ? attributes.condition
        : conditions
          ? conditions[1]
            ? "refurbished"
            : "used"
          : "new",
    bundle: attributes.bundle === true || BUNDLE.test(text),
    extra: ACCESSORY.test(text.replace(IN_THE_BOX, " ")),
    /** Every word but the pack, for the last look at what one side lacks. */
    said: wordsOf(
      `${kind === "packed" ? pack.nameText : title.replace(COUNT, " ")} | ${line}`,
    ).map((word) => (word === "wireless" ? "bluetooth" : word)),
    // Core allows 300 characters, so a title that long was probably cut.
    cut: offer.title.length >= 300,
    pricePaise: offer.pricePaise,
  };
}
export type Side = ReturnType<typeof read>;

/** By content, never by object, so a changed offer is read again. */
const readBefore = new Map<string, Side>();
export function readOnce(offer: Offer) {
  const { key, title, variantText, packText, attributes, pricePaise } = offer;
  const id = JSON.stringify([
    key.store,
    title,
    variantText,
    packText,
    attributes,
    pricePaise,
  ]);
  let side = readBefore.get(id);
  if (!side) {
    if (readBefore.size >= 500) readBefore.clear();
    side = read(offer);
    readBefore.set(id, side);
  }
  return side;
}
