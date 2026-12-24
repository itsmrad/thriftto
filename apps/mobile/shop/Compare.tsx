import type { Match, Offer } from "@thriftto/core/shop";
import { useDeferredValue } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { ProductImage } from "../ProductImage";
import { quoteAge } from "../quotes";
import { numerals, space, type as t } from "../tokens";
import { Button, palette as c, useQuoteTime } from "../ui";
import { Ad } from "./Ad";
import {
  beside,
  byPrice,
  difference,
  lowest,
  type Said,
  sameOn,
  // With its ending: without, a disk that ignores case may find this file instead.
} from "./compare.ts";
import type { ShopSource } from "./run";
import { deliveryText, priceText, problem, waitText } from "./words";

type Shop = Pick<ShopSource, "id" | "name">;
type Line = { shop: Shop; offer?: Offer; match?: Match; claim?: string };

/** The other shops under an opened product, one row for each, whatever it has to say. */
export function Compare({
  opened,
  offers,
  shops,
  said,
  waiting,
  open,
  folded = sameOn,
}: {
  opened: Offer;
  /** Every offer of the search. */
  offers: readonly Offer[];
  shops: readonly Shop[];
  /** What each shop said to the search. Leave out the opened one's while its product page is read. */
  said: Said;
  /** The groceries are being searched, so no shop is read yet. */
  waiting: boolean;
  open: (offer: Offer) => void;
  folded?: boolean;
}) {
  const now = useQuoteTime();
  // The product is on the screen before 120 titles are read.
  const ready = useDeferredValue<readonly Offer[] | null>(offers, null);
  if (!ready) return null;
  const { same, similar } = beside(opened, ready, shops, folded);
  const claim = lowest(same, shops, said, now);
  const lines = byPrice(same, now).flatMap((offer, i): Line[] => {
    const shop = shops.find(({ id }) => id === offer.key.store);
    return shop ? [{ shop, offer, ...(claim && !i ? { claim } : {}) }] : [];
  });
  const rows = (all: readonly Line[]) =>
    all.map((line) => (
      <Row
        key={line.shop.id}
        {...line}
        now={now}
        folded={folded}
        status={status(line, said[line.shop.id], waiting)}
        open={line.offer && line.offer !== opened ? open : undefined}
      />
    ));
  return (
    <View style={s.block}>
      {same.length > 1 && (
        <>
          <Text accessibilityRole="header" style={s.head}>
            Same product
          </Text>
          {rows(lines)}
        </>
      )}
      {similar.length > 0 && (
        <>
          <Text accessibilityRole="header" style={s.head}>
            {folded
              ? "Similar at other shops"
              : "Similar at other shops. Compare them yourself."}
          </Text>
          {rows(similar.map(({ shop, found }) => ({ shop, ...found })))}
        </>
      )}
    </View>
  );
}

/** What a shop has to say besides an offer. */
function status(
  { shop: { name }, offer }: Line,
  read: Said[string],
  waiting: boolean,
) {
  if (!read) return waiting ? waitText(name) : `Checking ${name}`;
  if (read.state !== "ok") return problem(read, name).title;
  return offer ? undefined : `Nothing similar at ${name}`;
}

const AUDIENCE = {
  member: "Only for members",
  personal: "Only for your account",
};

function Row({
  shop,
  offer,
  match,
  claim,
  status,
  now,
  folded,
  open,
}: Line & {
  status: string | undefined;
  now: Date;
  folded: boolean;
  open: ((offer: Offer) => void) | undefined;
}) {
  const large = useWindowDimensions().fontScale > 1.5;
  if (!offer)
    return (
      <View style={s.row}>
        <Text accessibilityLiveRegion="polite" style={s.note}>
          {status}
        </Text>
      </View>
    );
  const priced = offer.pricePaise !== null;
  // The charge alone: a shop's own words about the day may leave it out.
  const charge = deliveryText({
    ...offer,
    delivery: offer.delivery && { ...offer.delivery, dateText: null },
  });
  const notes = [
    claim,
    match && difference(match),
    priced &&
      (offer.audience
        ? offer.audience !== "everyone" && AUDIENCE[offer.audience]
        : folded && "Not known who gets this price"),
    priced && offer.inStock === false && "Out of stock",
    priced && (charge ?? (!claim && "Delivery cost not known")),
    quoteAge(offer.seen.at, now).label,
    status,
  ].filter((note): note is string => !!note);
  const label = [
    offer.sponsored && "Ad",
    `${priceText(offer)} at ${shop.name}`,
    offer.title,
    ...notes,
  ]
    .filter(Boolean)
    .join(". ");
  const inside = (
    <>
      <ProductImage uri={offer.imageUrl ?? undefined} provider="shop" />
      <View style={large ? undefined : s.words}>
        <View style={s.prices}>
          <Text style={[s.price, !priced && s.none]}>{priceText(offer)}</Text>
          <Text style={s.shop}>{shop.name}</Text>
          {offer.sponsored && <Ad />}
        </View>
        <Text style={s.title}>{offer.title}</Text>
        {notes.map((note) => (
          <Text key={note} style={s.note}>
            {note}
          </Text>
        ))}
      </View>
    </>
  );
  const style = [s.row, large ? s.tall : s.wide];
  return open ? (
    <Button
      accessibilityLabel={label}
      onPress={() => open(offer)}
      style={style}
    >
      {inside}
    </Button>
  ) : (
    <View accessible accessibilityLabel={label} style={style}>
      {inside}
    </View>
  );
}

const s = StyleSheet.create({
  block: { marginTop: space.l },
  head: { ...t.title, color: c.ivory, paddingBottom: space.s },
  row: {
    paddingVertical: space.m,
    gap: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    // Said here, or a row to press would get rounded ends.
    borderRadius: 0,
  },
  wide: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "flex-start",
  },
  tall: { flexDirection: "column", alignItems: "flex-start" },
  words: { flex: 1, gap: space.xs },
  prices: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s,
  },
  price: { ...t.price, color: c.ivory, ...numerals },
  none: { ...t.bodyStrong, color: c.muted },
  shop: { ...t.label, color: c.ivory },
  title: { ...t.body, color: c.ivory },
  note: { ...t.meta, color: c.muted, ...numerals },
});
