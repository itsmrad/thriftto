import type {
  AttributeName,
  Match,
  Offer,
  Paise,
  SameReason,
  SimilarReason,
  UnsureReason,
} from "@thriftto/core/shop";
import {
  join,
  MODEL_END,
  MODEL_WORDS,
  NOISE,
  readOnce,
  repeatsUnit,
  type Side,
  spells,
  within,
  wordsOf,
} from "./match-title.js";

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
  let at = 1;
  if (brand) at = brandAt((a.brand ? b : a).words, brand);
  // Packed goods start with their brand.
  else if (a.kind === "packed" && b.kind === "packed")
    at = a.words[0] && a.words[0] === b.words[0] ? 0 : -1;
  if (at < 0) return "different";
  // "Generic" on a title that starts with the brand may be a copy.
  return at > 0 || a.saysNoBrand || b.saysNoBrand ? "unknown" : "same";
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

const equalCode = (a: Side, b: Side) =>
  a.codeProves && b.codeProves && a.code === b.code;
const equalGtin = (a: Side, b: Side) => !!a.gtin && a.gtin === b.gtin;

function modelWords(side: Side, brand: string, packed: boolean) {
  const end = packed ? -1 : side.title.search(MODEL_END);
  const text = packed
    ? side.pack.nameText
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
      ? Math.min(one.length, two.length) + (brand ? 1 : 0) >= 3
      : specific(one) && specific(two),
    other:
      !equal &&
      (both(packed ? () => true : digit) ||
        [...onlyOne, ...onlyTwo].some((word) => MODEL_WORDS.has(word))),
    longer: !equal && [...onlyOne, ...onlyTwo].some(digit),
  };
}

const DETAILS = ["storageGb", "ramGb", "colour", "size"] as const;
const UNREAD = ["colour", "modelNumber", "pack", "specs"] as const;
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

/** Does `a` say something that `b` doesn't and that may matter? */
function lacks(a: Side, b: Side, kind: string) {
  const brand = a.brand || b.brand;
  const packed = kind === "packed";
  const known = new Set([
    ...b.said,
    ...(a.colour ?? "").split(" "),
    ...(compareModels(a, b, packed).equal ? modelWords(a, brand, packed) : []),
    ...a.words.slice(0, spells(a.words, brand)),
  ]);
  // The model field only adds doubt: it never makes up for a shorter title.
  return [...a.said, ...a.unsaid].some(
    (word) =>
      !known.has(word) &&
      !/^\d+[gt]b$/.test(word) &&
      // Only wired earphones are sold with and without one.
      !(word === "mic" && a.said.includes("bluetooth")),
  );
}

/** An amount whose part names its job, such as "4gb graphics". */
const OWN_JOB =
  /^\d+(?:\.\d+)?gb ((?:ddr\d )?(?:ram|rom|storage|ssd|hdd|emmc|graphics))$/;

/** The storage and RAM of a phone, told apart by their size alone. */
const PHONE_MEMORY = /^(?:\d+gb(?: ram| rom| storage)?(?: |$))+$/;

/** Changes no other word's meaning, wherever it stands. */
const FILLER = /^(?:with|smartphone|in|on|over|the|ear)$/;

/** "Bluetooth Headset", unless an amount stands before it: "30H Bluetooth". */
const BLUETOOTH_EARPHONES =
  /(?<!(?:^| )(?:\d+(?:\.\d+)?[a-z]+|\d+\.\d+) )\b(?:bluetooth )+(?=(?:(?:in|on|over|the|ear) )*(?:earphones|headphones|headset|earbuds|neckband)\b)/g;

/** What a side says, without the parts that mean the same in any place. */
function wordsInPlace(side: Side, other: Side, kind: string) {
  const jobs = side.parts.map((part) => OWN_JOB.exec(part)?.[1]);
  const settled =
    ["phone", "tablet"].includes(kind) &&
    [side, other].every(
      ({ storageGb, ramGb = "0", parts }) =>
        storageGb &&
        Number(ramGb) < 32 &&
        parts.every((part) => !/\dgb\b/.test(part) || PHONE_MEMORY.test(part)),
    );
  const free = (part: string, i: number) =>
    part === side.colour ||
    (settled && PHONE_MEMORY.test(part)) ||
    (jobs[i] &&
      jobs.indexOf(jobs[i]) === jobs.lastIndexOf(jobs[i]) &&
      other.parts.includes(part));
  return side.parts
    .filter((part, i) => !free(part, i))
    .concat(kind === "packed" ? side.pack.line : [])
    .flatMap((part) => part.split(" "));
}

/** Do the words that both say stand in another order? "8GB RAM, 4GB Graphics"
 *  has every word of "4GB RAM, 8GB Graphics", so an amount only counts together
 *  with its place. */
function ordersDiffer(a: Side, b: Side, kind: string) {
  const shared =
    kind === "packed" &&
    [a, b].some(({ pack }) => pack.shared || /\d/.test(pack.nameText));
  // One weight and one count of one thing: the pack rule compares them.
  const plain = kind === "packed" && !shared;
  const one = plain ? wordsOf(a.pack.nameText) : wordsInPlace(a, b, kind);
  const two = plain ? wordsOf(b.pack.nameText) : wordsInPlace(b, a, kind);
  // Two amounts of one unit: a word that only one side says may be their job.
  const exact = shared || repeatsUnit(one) || repeatsUnit(two);
  const bare = [one, two].map((words) =>
    words.join(" ").replace(BLUETOOTH_EARPHONES, ""),
  );
  // Left out on both sides or on neither.
  const skip = bare.some((text) => /\bbluetooth\b/.test(text))
    ? ""
    : "bluetooth";
  const compared = (words: string[], others: string[]) =>
    words
      .filter(
        (word) =>
          !FILLER.test(word) &&
          word !== skip &&
          (exact || others.includes(word)),
      )
      .filter((word, i, all) => word !== all[i - 1])
      .join(" ");
  return compared(one, two) !== compared(two, one);
}

const detailsMissing: Rule = (a, b, kind) => {
  const names = new Set<AttributeName>();
  // Said by one side only counts for every kind of product.
  for (const name of DETAILS)
    if (
      !a[name] !== !b[name] ||
      a.unsettled.includes(name) ||
      b.unsettled.includes(name)
    )
      names.add(name);
  if (a.colour === "" || b.colour === "") names.add("colour");
  for (const name of UNREAD)
    if (a.unread[name] !== b.unread[name]) names.add(name);
  const need = (name: (typeof DETAILS)[number]) => {
    if (!a[name] || !b[name]) names.add(name);
  };
  // "S24 with Case" on both sides counts as an accessory and is a phone too.
  const is = (...kinds: string[]) =>
    [a, b].some((side) => kinds.includes(side.kind ?? ""));
  if (is("phone", "tablet")) {
    need("storageGb");
    // An iPhone's name and storage settle its RAM, which Apple never says.
    if ((a.brand || b.brand) !== "apple" || !a.words.includes("iphone"))
      need("ramGb");
  }
  if (is("fashion") || a.watch || b.watch) need("size");
  if (kind !== "packed") need("colour");
  else if (!a.pack.amount || !b.pack.amount) names.add("pack");
  // Two used items or two bundles are not alike by that word alone.
  if (a.condition !== "new") names.add("condition");
  if (a.bundle) names.add("bundle");
  if (
    a.cut ||
    b.cut ||
    lacks(a, b, kind) ||
    lacks(b, a, kind) ||
    ordersDiffer(a, b, kind)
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
  let found = judge(readOnce(a), readOnce(b));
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

/** Both prices, only for a pair the current rules call the same as the offers
 *  are now, and only at prices everyone gets for something in stock. The one
 *  way to compare prices across stores: an "unsure" or "similar" match does not
 *  fit the type, and gives null anyway. */
export function pricesToCompare(
  match: SameMatch,
  a: Offer,
  b: Offer,
): { a: Paise; b: Paise } | null {
  const is = (offer: Offer, key: Offer["key"]) =>
    offer.key.store === key.store &&
    offer.key.storeProductId === key.storeProductId &&
    offer.key.variantKey === key.variantKey &&
    offer.audience === "everyone" &&
    offer.inStock !== false;
  return match.verdict === "same" &&
    match.rulesVersion === RULES_VERSION &&
    is(a, match.a) &&
    is(b, match.b) &&
    (match.reason === "confirmed-by-review" ||
      matchOffers(a, b)?.verdict === "same") &&
    a.pricePaise !== null &&
    b.pricePaise !== null
    ? { a: a.pricePaise, b: b.pricePaise }
    : null;
}
