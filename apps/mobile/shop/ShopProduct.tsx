import type { Offer } from "@thriftto/core/shop";
import { type ComponentProps, useEffect, useEffectEvent } from "react";
import {
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ProductImage } from "../ProductImage";
import { quoteAge } from "../quotes";
import { numerals, radius, space, type as t } from "../tokens";
import { Button, palette as c, Icon, Skeleton, useQuoteTime } from "../ui";
import { Ad } from "./Ad";
import { Compare } from "./Compare.tsx";
import { PriceHistorySlot } from "./PriceHistorySlot";
import type { ShopRead } from "./run";
import { deliveryText, priceText, problem, rupees, waitText } from "./words";

/** `row` is what the search showed, there at once. `read` is the product page, when it has answered. */
export function ShopProduct({
  row,
  read,
  name,
  active,
  waiting,
  again,
  open,
  close,
  around,
}: {
  row: Offer;
  read: ShopRead | undefined;
  name: string;
  /** Android's Back is ours. */
  active: boolean;
  /** The groceries are being searched, so the product page is not read yet. */
  waiting: boolean;
  again: () => void;
  open: () => void;
  close: () => void;
  /** The search this product is from. None for one from the watchlist. */
  around:
    | Omit<ComponentProps<typeof Compare>, "opened" | "waiting">
    | undefined;
}) {
  const now = useQuoteTime();
  const large = useWindowDimensions().fontScale > 1.5;
  const page = read?.state === "ok" ? read.data.offers[0] : undefined;
  const offer = page ?? row;
  const age = quoteAge(offer.seen.at, now);
  // A product page may not say the price with offers: the search's stays, with its own age.
  // Not when it is sold out, or the price is no higher than it.
  const kept =
    page &&
    !page.withOffers &&
    page.inStock !== false &&
    row.withOffers &&
    (page.pricePaise === null || page.pricePaise > row.withOffers.paise)
      ? row.withOffers
      : null;
  const less = kept ?? offer.withOffers;
  const wrong = read && read.state !== "ok" ? problem(read, name) : undefined;
  const others = page?.variants
    ?.filter((v) => v.key?.storeProductId !== offer.key.storeProductId)
    .map(
      (v) =>
        Object.values(v.options).join(", ") +
        (v.inStock === false ? " (sold out)" : ""),
    );
  const facts = [
    ["Stock", stock(offer)],
    ["Delivery", deliveryText(offer)],
    ["Sold by", offer.seller],
    ["This option", offer.variantText],
    ["Other options", others?.join("\n")],
  ].filter((fact): fact is [string, string] => !!fact[1]);
  const pressed = useEffectEvent(() => {
    if (active) close();
    return active;
  });
  useEffect(() => {
    const key = BackHandler.addEventListener("hardwareBackPress", () =>
      pressed(),
    );
    return () => key.remove();
  }, []);
  return (
    <SafeAreaView style={s.root}>
      <View style={s.bar}>
        <Button
          accessibilityLabel={around ? "Back to results" : "Back to watchlist"}
          onPress={close}
        >
          <Icon name="back" />
        </Button>
        <Text accessibilityRole="header" style={s.name}>
          {name}
        </Text>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.picture}>
          <ProductImage
            uri={offer.imageUrl ?? row.imageUrl ?? undefined}
            provider="shop"
            large
          />
        </View>
        <Text style={s.title}>{offer.title}</Text>
        <View style={s.prices}>
          <Text style={[s.price, offer.pricePaise === null && s.none]}>
            {priceText(offer)}
          </Text>
          {offer.pricePaise !== null && offer.mrpPaise !== null && (
            <Text style={s.note}>
              MRP <Text style={s.struck}>{rupees(offer.mrpPaise)}</Text>
            </Text>
          )}
          {row.sponsored && <Ad />}
        </View>
        <Text style={s.note}>
          {age.label} at {name}
        </Text>
        {page && age.stale && (
          <Button
            accessibilityLabel={`Check ${name} again`}
            onPress={again}
            style={s.again}
          >
            <Text style={s.link}>Check again</Text>
          </Button>
        )}
        <PriceHistorySlot offer={offer} />
        {!read && waiting && <Text style={s.note}>{waitText(name)}</Text>}
        {!read && !waiting && (
          <View
            accessible
            accessibilityLabel={`Reading ${name}’s product page`}
          >
            <Skeleton />
          </View>
        )}
        {wrong && (
          <View accessibilityLiveRegion="polite" style={s.wrong}>
            <Text style={s.strong}>{wrong.title}</Text>
            <Text style={s.note}>{wrong.text}</Text>
            <Button accessibilityLabel={`Try ${name} again`} onPress={again}>
              <Text style={s.link}>Try again</Text>
            </Button>
          </View>
        )}
        {facts.map(([label, value]) => (
          <View key={label} accessible style={[s.fact, large && s.tall]}>
            <Text style={[s.label, !large && s.side]}>{label}</Text>
            <Text style={s.value}>{value}</Text>
          </View>
        ))}
        {(!!offer.extras?.length || less) && (
          <View style={[s.fact, large && s.tall]}>
            <Text style={[s.label, !large && s.side]}>With offers</Text>
            <View style={[s.offers, !large && s.rest]}>
              <Text style={s.note}>
                Not in the price above. Conditions not known: they may depend on
                your card or account.
              </Text>
              {less && (
                <Text style={s.value}>
                  {rupees(less.paise)}, {less.text}
                </Text>
              )}
              {kept && (
                <Text style={s.note}>
                  {quoteAge(row.seen.at, now).label} in the search
                </Text>
              )}
              {offer.extras?.map((extra) => (
                <Text key={extra.text} style={s.value}>
                  {extra.text}
                </Text>
              ))}
            </View>
          </View>
        )}
        {around && <Compare opened={offer} waiting={waiting} {...around} />}
      </ScrollView>
      <Button
        accessibilityLabel={`Open on ${name}`}
        onPress={open}
        style={s.open}
      >
        <Text style={s.openText}>Open on {name}</Text>
      </Button>
    </SafeAreaView>
  );
}

const stock = ({ inStock }: Offer) =>
  inStock === null ? undefined : inStock ? "In stock" : "Out of stock";

const s = StyleSheet.create({
  // Its own safe area: a view laid over the screen ignores the one below.
  root: { ...StyleSheet.absoluteFill, backgroundColor: c.ink },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.s,
  },
  name: { ...t.title, color: c.ivory, flex: 1 },
  content: { padding: space.l, paddingTop: space.s, gap: space.s },
  picture: { width: 220, maxWidth: "100%", alignSelf: "center" },
  title: { ...t.title, color: c.ivory },
  prices: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: space.s,
  },
  price: { ...t.display, color: c.ivory, ...numerals },
  none: { ...t.heading, color: c.muted },
  struck: { textDecorationLine: "line-through" },
  note: { ...t.meta, color: c.muted, ...numerals },
  strong: { ...t.bodyStrong, color: c.ivory },
  wrong: {
    alignItems: "flex-start",
    padding: space.m,
    borderRadius: radius.l,
    backgroundColor: c.tile,
  },
  link: { ...t.bodyStrong, color: c.mint },
  again: { alignSelf: "flex-start" },
  fact: {
    flexDirection: "row",
    gap: space.m,
    paddingVertical: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  /** With large text the value stands under its name. */
  tall: { flexDirection: "column", gap: space.xs },
  label: { ...t.meta, color: c.muted },
  side: { width: 96 },
  rest: { flex: 1 },
  value: { ...t.body, color: c.ivory, flexShrink: 1, ...numerals },
  offers: { gap: space.s },
  open: { margin: space.l, marginTop: space.s, backgroundColor: c.green },
  openText: { ...t.bodyStrong, color: c.onGreen },
});
