import type {
  AttributeName,
  Match,
  Offer,
  Paise,
  SameReason,
  SimilarReason,
  UnsureReason,
} from "@thriftto/core/shop";

/** Bump when a rule or word list changes: stored results are then worked out again. */
export const RULES_VERSION = 1;

/** The only verdict whose prices may be compared. */
export type SameMatch = Extract<Match, { verdict: "same" }>;
/** What people said about this pair. It beats the rules. */
export type Decision = Extract<
  SameReason | UnsureReason,
  "confirmed-by-review" | "reported-wrong"
>;

type Verdict =
  | { verdict: "same"; reason: SameReason }
  | {
      verdict: "similar";
      reason: SimilarReason;
      differs?: AttributeName[];
      missing?: AttributeName[];
    }
  | {
      verdict: "unsure";
      reason: UnsureReason;
      differs?: AttributeName[];
      missing?: AttributeName[];
    };

const UNITS: [string, string][] = [
  ["h", "hours?|hrs?|h"],
  ["min", "minutes?|mins?"],
  ["db", "db"],
  ["mm", "mm"],
  ["cm", "cms?"],
  ["inch", "inch(?:es)?"],
  ["mah", "mah"],
  ["hz", "hz"],
  ["w", "watts?|w"],
  ["mp", "mp"],
  ["gb", "gb"],
  ["tb", "tb"],
  ["mg", "mg"],
  ["gm", "grams?|gms?|g"],
  ["kg", "kgs?|kilograms?"],
  ["ml", "ml"],
  ["l", "lit(?:er|re)s?|ltrs?|l"],
  ["pc", "pcs?|pieces?|units?|nos|n"],
];
const UNIT = new Map(UNITS.map(([name, re]) => [name, RegExp(`^(?:${re})$`)]));
const NUMBER_UNIT = RegExp(
  `(\\d)([ -]{0,2})(${UNITS.map(([, re]) => re).join("|")})\\b`,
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
      for (const [name, re] of UNIT) if (re.test(word)) return digit + name;
      return all;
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

const wordsOf = (text: string): string[] =>
  text.match(/[\p{L}\p{M}\p{N}]+(?:\.\p{N}+)*/gu) ?? [];
/** Without spaces, but "1 41" stays apart from "141". */
const join = (words: string[]) =>
  words
    .join(" ")
    .replace(/(?<=\d) (?=\d)/g, "_")
    .replace(/ /g, "");

const KINDS: [string, RegExp][] = [
  ["laptop", /\b(?:laptops?|notebook|macbook|chromebook)\b/],
  ["tablet", /\b(?:tablets?|ipad|tab)\b/],
  ["tv", /\b(?:tv|television)\b/],
  ["watch", /\b(?:smart ?)?watch(?:es)?\b/],
  [
    "drive",
    /\b(?:ssd|pen ?drive|flash drive|memory card|micro ?sd|hard disk)\b/,
  ],
  ["power bank", /\bpower ?bank\b/],
  [
    "earphones",
    /\b(?:earphones?|headphones?|headsets?|earbuds?|ear ?pods|air ?pods|airdopes|buds|neckband|tws|true wireless|(?:in|on|over)[ -]the[ -]ear)\b/,
  ],
  ["speaker", /\b(?:speakers?|sound ?bar)\b/],
  [
    "fashion",
    /\b(?:t-?shirts?|shirts?|kurt[ai]s?|kurtis|sarees?|jeans|trousers?|dress(?:es)?|shoes?|sneakers?|sandals?|slippers?|jackets?|hoodies?|shorts|skirts?|leggings?|socks|sweatshirts?|tops?)\b/,
  ],
];
const PHONE = /\b(?:smart ?phones?|mobiles?|phones?|iphone)\b/;
/** A word that makes another model of the same name. */
const MODEL_WORDS = new Set(
  "pro plus max ultra lite mini fe se neo prime turbo edge fold flip play power note air anc enc 4g 5g lte cellular edition special limited international global imported without".split(
    " ",
  ),
);
const ACCESSORY =
  /\b(?:(?<!charging )(?:case|cases)|covers?|cables?|straps?|chargers?|adapters?|adaptors?|protectors?|screen guard|tempered|skins?|stickers?|holders?|stand|mount|sleeve|ear ?pads?|cushions?|(?:ear|silicone) ?tips|lanyard|keychain|replacement|spare|dummy|toy|replica|copy|left|right|only|single|empty|bag|remote|box only)\b/;
const IN_THE_BOX =
  /\b(?:chargers?|cables?|adapters?)(?: is)? (?:in(?: the)? box|included)\b/g;
const BUNDLE =
  /\b(?:combo|bundle|hamper|free gift|gift (?:pack|set|box)|with free|get \d|bogo|1 plus 1)\b/;
const CONDITION =
  /\b(?:(renewed|refurbished|refurb)|used|pre ?-?owned|open ?-?box|unboxed|second ?-?hand|like new)\b/;
const COLOUR =
  /\b(?:black|white|blue|navy|red|green|gray|silver|gold|golden|pink|purple|violet|yellow|orange|brown|beige|cream|maroon|teal|cyan|magenta|lilac|lavender|mint|olive|peach|coral|bronze|copper|titanium|graphite|charcoal|midnight|starlight|ivory|khaki|mustard|turquoise|burgundy|wine|rose|sand|platinum)\b/;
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
const MODEL_END =
  /[,;:|()[\]{}–—]| - |(?<![\w.])\d+(?:\.\d+)?(?:h|min|db|mm|cm|inch|mah|hz|w|mp|gb|tb|mg|gm|kg|ml|l|pc)\b|\b(?:with|upto|up to|bluetooth|wireless|true|tws|wired|smart ?phones?|mobiles?|earphones?|headphones?|headsets?|earbuds?|neckband|speakers?|in ear|over ear|on ear|for|renewed|refurbished)\b/;
/** Digits that name no model: a year, "3d", "v5.3", "2 in 1", "5g". */
const NOISE =
  /\b(?:(?:19|20)\d\d|\d+d|v ?\d+(?:\.\d+)?|\d+ in \d+|[2-6]g|\d+ ?x)\b/g;
const GENERATION =
  /\b(?:\d+(?:st|nd|rd|th)? gen(?:eration)?|gen(?:eration)? \d+|(?:19|20)\d\d(?= |[,)|]|$)|(?:mark|mk) ?(?:\d+|i+))\b/g;
const AMOUNT =
  /(?<![\w.])(?:(\d+) ?[x*] ?)?(\d+(?:\.\d+)?)(ml|l|mg|gm|kg|pc)\b(?: ?[x*] ?(\d+)\b)?/g;
const COUNT =
  /\b(?:pack|set|box|lot|combo|bundle|case)(?: of|-)? ?(\d+)\b|(?<![\w.])(\d+)[ -]?(?:packs?|pk|sets?|pairs?)\b|^(\d+) ?x |\((?:x ?(\d+)|(\d+) ?x)\)|\b(?:qty|quantity)[: ]*(\d+)\b/g;
/** Words of which only one can be true. */
const EITHER: [string, RegExp][] = [
  ["buds", /\b(?:tws|true wireless|earbuds?)\b/],
  ["neckband", /\bneckband\b/],
  ["over", /\b(?:over|on)[ -]the[ -]ear\b|\b(?:over|on)[ -]ear\b/],
];
const PLUG: [string, RegExp][] = [
  ["c", /\b(?:usb|type)[ -]?c\b/],
  ["lightning", /\blightning\b/],
  ["micro", /\bmicro[ -]?usb\b/],
];
const WEARER: [string, RegExp][] = [
  ["men", /\b(?:men|mens|man)\b/],
  ["women", /\b(?:women|womens|woman|ladies)\b/],
  ["children", /\b(?:kids?|boys?|girls?|children|baby)\b/],
];

type Known = string | undefined;
/** A field and the title must not contradict each other. */
const agree = (field: Known, title: Known) =>
  field && title && field !== title ? undefined : field || title;
const within = (short: string, long: string) => {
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
    ).replace(COUNT, " "),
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
  const text = `${title} | ${clean(offer.variantText ?? "")}`;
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
      : (kinds.find((name) =>
          ["laptop", "tablet", "tv", "watch", "drive"].includes(name),
        ) ??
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
    if (n && unit && UNIT.has(unit) && !/^(?:[gt]b|pc)$/.test(unit))
      note(unit, String(Number(n)));
  for (const [group, list] of Object.entries({ EITHER, PLUG, WEARER }))
    for (const [value, re] of list) if (re.test(text)) note(group, value);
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
    kinds,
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
    /** Everything in the full text that may tell two models apart. */
    marks: [
      ...new Set([
        ...wordsOf(text).filter((word) => MODEL_WORDS.has(word)),
        ...Array.from(text.matchAll(GENERATION), ([found]) => join([found])),
      ]),
    ].sort(),
    /** Words in another script or other digits: not understood. */
    foreign: wordsOf(text)
      .filter((word) => /[^\p{ASCII}]/u.test(word))
      .sort(),
    // Core allows 300 characters, so a title that long was probably cut.
    cut: offer.title.length >= 300,
    pricePaise: offer.pricePaise,
  };
}
type Side = ReturnType<typeof read>;

/** How many words from `start` on spell the brand; 0 when they don't. */
function spells(words: string[], brand: string, start = 0) {
  let text = "";
  for (let i = start; i < words.length && text.length < brand.length; i++) {
    text += words[i];
    if (text === brand) return i - start + 1;
  }
  return 0;
}
const brandAt = (words: string[], brand: string) =>
  words.findIndex((_, i) => spells(words, brand, i) > 0);

/** Share of the shorter title's words that the other has too. */
function shared(a: Side, b: Side) {
  const [short, long] = [new Set(a.words), new Set(b.words)].sort(
    (x, y) => x.size - y.size,
  ) as [Set<string>, Set<string>];
  return [...short].filter((word) => long.has(word)).length / (short.size || 1);
}

function brands(a: Side, b: Side): "same" | "different" | "unknown" {
  if (a.brand && b.brand) return a.brand === b.brand ? "same" : "different";
  const brand = a.brand || b.brand;
  if (!brand) {
    if (a.kind !== "packed" || b.kind !== "packed") return "unknown";
    return a.words[0] && a.words[0] === b.words[0] ? "same" : "different";
  }
  const at = brandAt((a.brand ? b : a).words, brand);
  return at === 0 ? "same" : at > 0 ? "unknown" : "different";
}

function isAccessory(side: Side, other: Side) {
  if (side.kind !== "packed" && side.extra) return true;
  const at = brandAt(side.words, other.brand || other.words[0] || "-");
  return side.words
    .slice(0, Math.max(at, 0))
    .some(
      (word, i, all) =>
        word === "for" || (word === "with" && all[i - 1] === "compatible"),
    );
}

const equalCode = (a: Side, b: Side) => !!a.code && a.code === b.code;
const equalGtin = (a: Side, b: Side) => !!a.gtin && a.gtin === b.gtin;

function modelWords(side: Side, brand: string, packed: boolean) {
  const end = packed ? -1 : side.title.search(MODEL_END);
  const text = packed
    ? side.pack.nameText.replace(/\b(?:homogeni[sz]ed|pouch)\b/g, " ")
    : side.title.slice(0, end < 0 ? undefined : end);
  const words = wordsOf(text);
  return words.slice(spells(words, brand));
}
const specific = (words: string[]) =>
  /\d/.test(words.join(" ").replace(NOISE, ""));

function compareModels(a: Side, b: Side, packed: boolean) {
  const brand = a.brand || b.brand;
  const one = modelWords(a, brand, packed);
  const two = modelWords(b, brand, packed);
  const onlyOne = one.filter((word) => !two.includes(word));
  const onlyTwo = two.filter((word) => !one.includes(word));
  const equal = join(one) === join(two);
  const both = (test: (word: string) => boolean) =>
    onlyOne.some(test) && onlyTwo.some(test);
  const digit = (word: string) => /\d/.test(word);
  return {
    equal,
    /** A name of one or two words, such as "Amul Milk", fits several goods. */
    enough: packed
      ? one.length + (brand ? 1 : 0) >= 3
      : specific(one) && specific(two),
    other:
      !equal &&
      (both(packed ? () => true : digit) ||
        [...onlyOne, ...onlyTwo].some((word) => MODEL_WORDS.has(word))),
    longer: !equal && [...onlyOne, ...onlyTwo].some(digit),
  };
}

const DETAILS = ["storageGb", "ramGb", "colour", "size"] as const;
const similar = (
  reason: SimilarReason,
  differs: AttributeName[] = [],
): Verdict => ({ verdict: "similar", reason, differs });
const missing = (...names: AttributeName[]): Verdict => ({
  verdict: "unsure",
  reason: "missing-details",
  missing: names,
});
const conflict = (...names: AttributeName[]): Verdict => ({
  verdict: "unsure",
  reason: "conflicting-details",
  differs: names,
});

/** undefined: the next rule decides. null: not related at all. */
type Rule = (a: Side, b: Side, kind: string) => Verdict | null | undefined;

const differentKinds: Rule = (a, b) =>
  a.kind && b.kind && a.kind !== b.kind ? null : undefined;

const kindOnOneSide: Rule = (a, b) => {
  if (!a.kind === !b.kind || equalCode(a, b) || equalGtin(a, b)) return;
  return shared(a, b) < 0.5 ? null : missing("kind");
};

const bundleOnOneSide: Rule = (a, b) =>
  brands(a, b) === "same" && a.bundle !== b.bundle
    ? similar("bundle", ["bundle"])
    : undefined;

const accessoryOnOneSide: Rule = (a, b) =>
  isAccessory(a, b) !== isAccessory(b, a) ? similar("lookalike") : undefined;

const differentBrands: Rule = (a, b) => {
  if (brands(a, b) !== "different") return;
  return shared(a, b) < 0.5 ? null : similar("lookalike", ["brand"]);
};

const fashionWithoutCode: Rule = (a, b, kind) =>
  kind === "fashion" && !equalCode(a, b) && !equalGtin(a, b)
    ? similar("lookalike")
    : undefined;

const brandUnknown: Rule = (a, b) =>
  brands(a, b) === "unknown" ? missing("brand") : undefined;

const modelNotEqual: Rule = (a, b, kind) => {
  const models = compareModels(a, b, kind === "packed");
  const codes = (["gtin", "code"] as const).filter(
    (name) => a[name] && b[name] && a[name] !== b[name],
  );
  if (equalCode(a, b) || equalGtin(a, b)) {
    // An equal number under two different names: one of them is wrong.
    if (models.other && kind !== "packed") return conflict("model");
  } else {
    if (models.enough && (models.other || models.longer))
      return similar("different-model", ["model"]);
    if (!models.equal || !models.enough) return missing("model");
    if (!["phone", "tablet", "earphones", "speaker", "packed"].includes(kind))
      return missing("modelNumber");
    if (kind !== "packed" && a.marks.join() !== b.marks.join())
      return missing("model");
  }
  if (codes.length)
    return conflict(
      ...codes.map((name) => (name === "code" ? "modelNumber" : name)),
    );
  return;
};

const differentCondition: Rule = (a, b) =>
  a.condition !== b.condition
    ? similar("different-condition", ["condition"])
    : undefined;

const differentPack: Rule = (a, b, kind) => {
  const field = kind === "packed" ? "counts" : "pieces";
  const [one, two] = [a, b].map(({ pack }) =>
    pack[field].size > 1 ? undefined : ([...pack[field]][0] ?? 1),
  );
  if (!one || !two) return missing("pack");
  const amount =
    kind === "packed" &&
    a.pack.amount &&
    b.pack.amount &&
    a.pack.amount !== b.pack.amount;
  return one !== two || amount
    ? similar("different-pack", ["pack"])
    : undefined;
};

const differentVariant: Rule = (a, b) => {
  const differs = DETAILS.filter((name) => {
    const [one, two] = [a[name], b[name]];
    return one && two && one !== two;
  });
  if (!differs.length) return;
  const [one = "", two = ""] = [a.colour, b.colour];
  // "Black" may or may not be "Jet Black".
  return differs.join() === "colour" && (within(one, two) || within(two, one))
    ? missing("colour")
    : similar("different-variant", differs);
};

const conflictingSpecs: Rule = (a, b, kind) => {
  if (kind === "packed") return;
  for (const [name, values] of a.specs) {
    const others = b.specs.get(name);
    if (others && ![...values].some((value) => others.has(value)))
      return conflict("specs");
  }
  return;
};

const detailsMissing: Rule = (a, b, kind) => {
  const names = new Set<AttributeName>();
  // Said by one side only counts for every kind of product.
  for (const name of DETAILS) if (!a[name] !== !b[name]) names.add(name);
  const need = (name: (typeof DETAILS)[number]) => {
    if (!a[name] || !b[name]) names.add(name);
  };
  if (kind === "phone" || kind === "tablet") {
    need("storageGb");
    if ((a.brand || b.brand) !== "apple") need("ramGb"); // Apple never says it
  }
  if (kind === "fashion") need("size");
  if (kind !== "packed") need("colour");
  else if (!a.pack.amount || !b.pack.amount) names.add("pack");
  // Two used items or two bundles are not alike by that word alone.
  if (a.condition !== "new") names.add("condition");
  if (a.bundle) names.add("bundle");
  if (a.kinds.join() !== b.kinds.join() && a.kinds.length && b.kinds.length)
    names.add("kind");
  const hours = !a.specs.has("h") !== !b.specs.has("h");
  if (
    a.cut ||
    b.cut ||
    a.foreign.join() !== b.foreign.join() ||
    // One name is sold with 25, 50 and 60 hours.
    (hours && kind === "earphones" && !equalCode(a, b) && !equalGtin(a, b))
  )
    names.add("specs");
  return names.size ? missing(...names) : undefined;
};

const priceFarApart: Rule = ({ pricePaise: a }, { pricePaise: b }) =>
  a !== null && b !== null && Math.min(a, b) * 2 < Math.max(a, b)
    ? { verdict: "unsure", reason: "price-far-apart" }
    : undefined;

const everythingPassed: Rule = (a, b, kind) => ({
  verdict: "same",
  reason: equalGtin(a, b)
    ? "same-gtin"
    : equalCode(a, b)
      ? "same-model-number"
      : kind === "packed"
        ? "same-name-and-pack"
        : "same-model-and-variant",
});

/** In this order: the first one that answers decides. */
const RULES: Rule[] = [
  differentKinds,
  kindOnOneSide,
  bundleOnOneSide,
  accessoryOnOneSide,
  differentBrands,
  fashionWithoutCode,
  brandUnknown,
  modelNotEqual,
  differentCondition,
  differentPack,
  differentVariant,
  conflictingSpecs,
  detailsMissing,
  priceFarApart,
  everythingPassed,
];

function judge(a: Side, b: Side): Verdict | null {
  const kind =
    isAccessory(a, b) && isAccessory(b, a)
      ? "accessory"
      : (a.kind ?? b.kind ?? "other");
  for (const rule of RULES) {
    const verdict = rule(a, b, kind);
    if (verdict !== undefined) return verdict;
  }
  return null;
}

/** Are these two listings, from two stores, the same product? null: unrelated.
 *  In doubt the answer is "unsure", which is never shown or priced as the same. */
export function matchOffers(
  a: Offer,
  b: Offer,
  decision?: Decision,
): Match | null {
  if (a.key.store === b.key.store) return null;
  let found = judge(read(a), read(b));
  if (decision === "confirmed-by-review")
    found = { ...found, verdict: "same", reason: decision };
  // A report can only take away.
  else if (decision && found && found.verdict !== "similar")
    found = { ...found, verdict: "unsure", reason: decision };
  return (
    found && {
      a: a.key,
      b: b.key,
      differs: [],
      missing: [],
      rulesVersion: RULES_VERSION,
      ...found,
    }
  );
}

/** Both prices, only for a pair the current rules call the same and only at
 *  prices everyone gets. The one way to compare prices across stores: an
 *  "unsure" or "similar" match does not fit the type, and gives null anyway. */
export function pricesToCompare(
  match: SameMatch,
  a: Offer,
  b: Offer,
): { a: Paise; b: Paise } | null {
  const is = (offer: Offer, key: Offer["key"]) =>
    offer.key.store === key.store &&
    offer.key.storeProductId === key.storeProductId &&
    offer.key.variantKey === key.variantKey &&
    offer.audience === "everyone";
  return match.verdict === "same" &&
    match.rulesVersion === RULES_VERSION &&
    is(a, match.a) &&
    is(b, match.b) &&
    a.pricePaise !== null &&
    b.pricePaise !== null
    ? { a: a.pricePaise, b: b.pricePaise }
    : null;
}
