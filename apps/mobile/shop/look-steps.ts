import { readShopLink } from "@thriftto/core/links";
import type { Offer } from "@thriftto/core/shop";

/** The look kit: one search and one product at each shop, in this order, each by a tap of its own. */
export const ORDER = ["meesho", "myntra", "flipkart", "amazon"] as const;
export type Shop = (typeof ORDER)[number];
export type PageKind = "search" | "product";
export type Part = "afterAnswer" | "atDone";
type Answer = { state: string; data?: { offers: readonly Offer[] } };

/** One load. It is saved before the page opens, so also a crash uses the load up. */
export type Look = {
  build: string;
  shop: Shop;
  page: PageKind;
  asked: string;
  startedAt: string;
  /** Only a refusal's or an error's is told. */
  httpStatus?: number;
  /** Until our reader's answer. */
  seconds?: number;
  /** What the reader said, word for word, and what the app made of it. */
  said?: unknown;
  answer?: Answer;
  href?: string;
  sentTo?: string;
  /** Why this shop is over. */
  stopped?: string;
  /** The product to open next. */
  product?: string;
  /** Not loaded: the tester left it out. */
  leftOut?: true;
  trouble?: string;
};
export type Looks = Record<string, Look | undefined>;

export const PREFIX = "thriftto:look:";
export const keyOf = (shop: Shop, page: PageKind) => `${PREFIX}${shop}:${page}`;
export const KEYS = ORDER.flatMap((shop) => [
  keyOf(shop, "search"),
  keyOf(shop, "product"),
]);

/** The one load that may come next. A page once asked for is never offered again. */
export function nextStep(
  looks: Looks,
): { shop: Shop; page: PageKind; product?: string } | undefined {
  for (const shop of ORDER) {
    const search = looks[keyOf(shop, "search")];
    if (!search) return { shop, page: "search" };
    if (search.stopped || search.leftOut || !search.product) continue;
    if (!looks[keyOf(shop, "product")])
      return { shop, page: "product", product: search.product };
  }
}

/** Why an answer ends the shop, if it does. */
export function stopOf(answer: Answer): string | undefined {
  if (answer.state === "blocked") return "refused";
  if (answer.state === "needs-user") return "a check or a sign-in";
}

/** Where a page may not go. Nothing: a small move that says nothing about the page. */
export function leaves(href: string): string | undefined {
  if (/^https?:/i.test(href)) return "sent to another site";
  if (!/^(?:about|blob|data|javascript):/i.test(href)) return "sent to an app";
}

/** The first product of a search that is no known ad: from the reader's answer, else from the page's links. */
export function productOf(
  shop: Shop,
  answer: Answer | undefined,
  links: readonly string[],
): string | undefined {
  const offers = answer?.data?.offers ?? [];
  const offer = offers.find((one) => one.sponsored !== true) ?? offers[0];
  if (offer) return offer.key.storeProductId;
  for (const href of links) {
    const link = readShopLink(href);
    if (link.status === "product" && link.store === shop) return link.productId;
  }
}

export function lineOf(look: Look | undefined): string {
  if (!look) return "not asked";
  if (look.leftOut) return "left out";
  const { answer, stopped, seconds } = look;
  const said = answer
    ? `${answer.state}${answer.data ? `, ${answer.data.offers.length} offers` : ""}${"code" in answer ? ` (${answer.code})` : ""}, ${seconds} s`
    : "no answer kept";
  return `${stopped ? `Stopped: ${stopped}. ` : ""}${said}${look.trouble ? `. Trouble: ${look.trouble}` : ""}`;
}
