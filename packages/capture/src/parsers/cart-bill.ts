export type FeeKind = "delivery" | "handling" | "smallCart" | "other";

/** Known: the store takes no smaller order. Unclear: it names an amount, but not whether a smaller order is refused. */
export type Minimum =
  { state: "known" | "unclear"; paise: number } | { state: "unknown" };

/** What a cart page showed. A null item total means there was no bill we could read; a null fee is an unknown one. */
export type CartReading = {
  itemsPaise: number | null;
  fees: Record<FeeKind, number | null>;
  /** The page's own names for what is counted under "other". */
  otherLabels: string[];
  minimum: Minimum;
};

const AMOUNT = /([-−–]\s*)?₹\s*([-−–]\s*)?(\d[\d,]*(?:\.\d{1,2})?)|\bfree\b/gi;
const ITEMS = /^(?:items?|items? total|sub ?total)$/i;
const TOTAL =
  /^(?:grand total|to pay|total payable|amount payable|bill total)$/i;
/** Advice on the page, not a line of the bill. */
const HINT =
  /\b(?:add|shop)\b.*\b(?:more|worth)\b|\bsaved?\b|\bmin(?:imum|\.)? (?:order|cart|basket)\b/i;
const DEDUCTION =
  /\b(?:coupon|discount|promo|voucher|cashback|gift ?card|credits?|wallet)\b/i;
/** Only for some people, ways to pay or by choice, so never a fee for everyone. */
const CONDITIONAL =
  /\b(?:member(?:s|ship)?|subscri\w+|pass|plus|prime|gold|vip|upi|card|cod|cash on delivery|pay ?later|emi|net ?banking|tip|donation)\b/i;
const KINDS: [RegExp, FeeKind][] = [
  [/\b(?:small|low) (?:cart|order|basket)\b/i, "smallCart"],
  [/\bhandling\b/i, "handling"],
  [/\bdelivery\b/i, "delivery"],
];
const MINIMUM =
  /\bmin(?:imum|\.)? (?:order|cart|basket)(?: value| amount)?(?: (?:is|of))?\s*:?\s*₹\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
const REFUSED =
  /\b(?:can(?:not|['’]t| not)|unable to|not (?:able|allowed|possible))\b.*\b(?:order|check ?out|proceed)\b|\b(?:needed|required) to (?:order|place|check ?out|proceed)\b/i;

/** A minimum for free delivery stops no order. */
const FREE = /\bfree\b/i;

const paise = (inr: string) => Math.round(Number(inr.replace(/,/g, "")) * 100);

/** Invisible, or struck through and so no longer charged. */
function gone(el: Element) {
  if (
    el.matches(
      'script,style,noscript,template,[hidden],[aria-hidden="true"],s,del,strike,[class*="line-through"],[style*="line-through"]',
    )
  )
    return true;
  if (typeof getComputedStyle !== "function") return false;
  const style = getComputedStyle(el);
  return (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.textDecorationLine.includes("line-through")
  );
}

function shown(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (node.nodeType !== 1 || gone(node as Element)) return "";
  return [...node.childNodes].map(shown).join(" ").replace(/\s+/g, " ").trim();
}

/** An undefined amount means words only; null means there are several and we can't tell which one counts. */
type Row = { label: string; text: string; paise: number | null | undefined };

/** The smallest parts that hold both words and an amount, and the words left between them, in page order. */
function rows(node: Node): Row[] {
  if (node.nodeType === 1 && gone(node as Element)) return [];
  const found = [...node.childNodes].flatMap(rows);
  if (found.some((row) => row.paise !== undefined)) return found;
  const text = shown(node);
  const label = text
    .replace(AMOUNT, " ")
    .replace(/[^\p{L}\p{M}\d]+/gu, " ")
    .trim();
  if (!/\p{L}/u.test(label)) return [];
  const [amount, second] = text.matchAll(AMOUNT);
  if (!amount) return [{ label, text, paise: undefined }];
  if (second) return [{ label, text, paise: null }];
  const value = amount[3] ? paise(amount[3]) : 0;
  return [{ label, text, paise: amount[1] || amount[2] ? -value : value }];
}

function minimumOrder(all: readonly Row[]): Minimum {
  const found = all.flatMap(({ text }) => {
    const amount = MINIMUM.exec(text)?.[1];
    return amount
      ? [
          {
            paise: paise(amount),
            known: REFUSED.test(text) && !FREE.test(text),
          },
        ]
      : [];
  });
  const [first] = found;
  if (!first || found.some((other) => other.paise !== first.paise))
    return { state: "unknown" };
  return {
    state: found.some(({ known }) => known) ? "known" : "unclear",
    paise: first.paise,
  };
}

const priced =
  (words: RegExp) =>
  ({ label, paise }: Row) =>
    paise !== undefined && words.test(label);

const kindsIn = (label: string) =>
  KINDS.filter(([words]) => words.test(label)).map(([, kind]) => kind);

/**
 * Reads the bill of a store's cart from its labels alone. No real cart page has been saved yet, so this knows no
 * store's markup and nothing in the app calls it. It reads only between the item total and the total to pay.
 * Fees count only if the lines add up to the total shown; then a fee the bill doesn't name was not charged.
 */
export function readCartBill(root: Element): CartReading {
  const all = rows(root);
  const minimum = minimumOrder(all);
  const unread = (itemsPaise: number | null): CartReading => ({
    itemsPaise,
    fees: { delivery: null, handling: null, smallCart: null, other: null },
    otherLabels: [],
    minimum,
  });
  const start = all.findIndex(priced(ITEMS));
  const end = all.findIndex((row, i) => i > start && priced(TOTAL)(row));
  const items = all[start]?.paise ?? null;
  if (items === null || end < 0) return unread(null);

  const bill = all.slice(start + 1, end);
  // A second item total is another delivery, and one bill can't speak for both.
  if (bill.some(priced(ITEMS))) return unread(null);
  const isNote = ({ paise, text }: Row) =>
    paise === undefined || HINT.test(text);
  const notes = bill.filter(isNote);
  // "With membership" or "coupon applied" next to a fee doesn't say which fee it lowered.
  if (notes.some(({ text }) => CONDITIONAL.test(text) || DEDUCTION.test(text)))
    return unread(items);

  const fees = { delivery: 0, handling: 0, smallCart: 0, other: 0 };
  const unknown = new Set<FeeKind>();
  const listed = new Set<FeeKind>();
  const otherLabels: string[] = [];
  let sum = items;
  for (const { label, paise } of bill.filter((row) => !isNote(row))) {
    if (paise == null) return unread(items);
    const deduction = DEDUCTION.test(label);
    sum += deduction ? -Math.abs(paise) : paise;
    const kinds = kindsIn(label);
    // Never counted, but a fee that is free or lower through a coupon isn't everyone's fee.
    if (deduction && (paise < 0 || !kinds.length)) continue;
    if (!kinds.length) {
      kinds.push("other");
      otherLabels.push(label);
    }
    for (const kind of kinds) {
      listed.add(kind);
      fees[kind] += paise;
      if (deduction || paise < 0 || kinds.length > 1 || CONDITIONAL.test(label))
        unknown.add(kind);
    }
  }
  // Without a sum that adds up, a line is missing or misread, and nobody knows which.
  if (sum !== all[end]?.paise) return unread(items);
  // "Delivery charge: shown at checkout" names a fee without its amount.
  for (const kind of notes.flatMap(({ label }) => kindsIn(label)))
    if (!listed.has(kind)) unknown.add(kind);
  const fee = (kind: FeeKind) => (unknown.has(kind) ? null : fees[kind]);
  return {
    itemsPaise: items,
    fees: {
      delivery: fee("delivery"),
      handling: fee("handling"),
      smallCart: fee("smallCart"),
      other: fee("other"),
    },
    otherLabels,
    minimum,
  };
}
