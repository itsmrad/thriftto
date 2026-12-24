import type { Attributes, Offer } from "@thriftto/core/shop";

export const NOW = new Date("2026-12-23T09:00:00.000Z");
export const shops = [
  { id: "amazon", name: "Amazon" },
  { id: "flipkart", name: "Flipkart" },
  { id: "meesho", name: "Meesho" },
  { id: "myntra", name: "Myntra" },
] as const;
type Store = (typeof shops)[number]["id"];
type Extra = Partial<Omit<Offer, "attributes">> & {
  attributes?: Partial<Attributes>;
};

const PHONE: Attributes = {
  brand: "Zentra",
  model: "Nova 5",
  modelNumber: null,
  gtin: null,
  ramGb: 8,
  storageGb: 128,
  colour: "Blue",
  size: null,
  pack: null,
  condition: "new",
  bundle: null,
};

/** A made-up phone at 100 rupees, in stock for everyone, seen now. */
export function offer(
  store: Store,
  id = "1",
  { attributes, ...extra }: Extra = {},
): Offer {
  return {
    key: { store, storeProductId: id, variantKey: "" },
    url: `https://www.${store}.com/${id}`,
    title: "Zentra Nova 5 5G (Blue, 128 GB) (8 GB RAM)",
    variantText: null,
    variants: null,
    imageUrl: null,
    attributes: { ...PHONE, ...attributes },
    packText: null,
    pricePaise: 10_000,
    audience: "everyone",
    mrpPaise: null,
    inStock: true,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    withOffers: null,
    place: null,
    seen: {
      at: NOW.toISOString(),
      by: "this-phone",
      page: "search",
      method: "dom",
    },
    ...extra,
  };
}

/** What a search of one shop said. */
export const ok = (...offers: Offer[]) => ({
  state: "ok" as const,
  at: NOW.toISOString(),
  data: { offers, flags: [], cardsSeen: null },
});
export const empty = { state: "empty" as const, at: NOW.toISOString() };
