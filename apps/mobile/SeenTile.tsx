import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Alert,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { type Provider, STORES } from "./capture";
import { paise } from "./cart";
import type { Area } from "./location";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import {
  ATTENTION_TEXT,
  replied,
  STATUS_TEXT,
  type StoreResult,
} from "./search";
import {
  type SeenPrice,
  type SeenProduct,
  seenAgo,
  seenPrices,
  seenProducts,
} from "./seen";
import { GRID_TEXT_SCALE, numerals, radius, space, type as t } from "./tokens";
import { Button, palette as c, StoreDot } from "./ui";

export const seen = seenPrices(AsyncStorage);

type Results = Partial<Record<Provider, StoreResult | "loading">>;

/** The last prices for this search, while its stores answer. `confirmed`: the stores whose place counts now. */
export function useSeen(
  query: string,
  area: Area | undefined,
  confirmed: readonly Provider[],
  results: Results,
) {
  const [read, setRead] = useState<{
    query: string;
    scope: string | undefined;
    prices: SeenPrice[];
  }>();
  const scope = area?.scope;
  const latest = useRef({ area, confirmed });
  useLayoutEffect(() => {
    latest.current = { area, confirmed };
  });
  const stores = confirmed.join();
  const searching = Object.values(results).includes("loading");
  // biome-ignore lint/correctness/useExhaustiveDependencies: a store confirmed during the search brings its prices.
  useEffect(() => {
    if (!searching) return;
    let wanted = true;
    void seen
      .read(query, latest.current.area, latest.current.confirmed)
      .then((prices) => wanted && setRead({ query, scope, prices }));
    return () => {
      wanted = false;
    };
  }, [query, scope, stores, searching]);
  const prices =
    read?.query === query && read.scope === scope ? read.prices : [];
  return {
    products: seenProducts(
      prices.filter(({ provider }) => confirmed.includes(provider)),
      query,
      confirmed.filter((provider) => replied(results[provider])),
    ),
    /** One store's answer, for the place that counts when it comes. */
    keep: (words: string, provider: Provider, result: StoreResult) =>
      void seen.keep(
        words,
        latest.current.area,
        latest.current.confirmed,
        provider,
        result,
      ),
  };
}

/** Holds the place and the size of the ProductTile that follows it. It can't be added, and says why if tapped. */
export function SeenTile({
  product: { last, gone },
  answer,
  now,
  width,
}: {
  product: SeenProduct;
  /** What the store of this price said in this search. */
  answer: StoreResult | "loading" | undefined;
  now: Date;
  width: number;
}) {
  const { fontScale } = useWindowDimensions();
  const k = Math.min(fontScale || 1, GRID_TEXT_SCALE);
  const fixed = (lineHeight: number, lines = 1) => ({
    height: Math.ceil(lineHeight * lines * k),
  });
  const store = STORES[last.provider].name;
  const amount = price(paise(last.lastPriceInr));
  const ago = seenAgo(last.seenAt, now);
  const failed =
    gone || typeof answer !== "object"
      ? ""
      : answer.status === "attention"
        ? ATTENTION_TEXT[answer.reason]
        : STATUS_TEXT[answer.status];
  const line = { numberOfLines: 1, maxFontSizeMultiplier: GRID_TEXT_SCALE };
  return (
    <Button
      accessibilityLabel={`${last.label}, ${last.pack}, ${gone ? "no price now" : `last price ${amount} on ${store}, ${ago}${failed && `, ${failed}`}`}`}
      accessibilityHint="Says why it can’t be added"
      onPress={() =>
        Alert.alert(
          last.label,
          gone
            ? "Your stores answered without this product, so there is no price to add."
            : `${store} showed ${amount} in ${last.place}. ${ago}. ${failed ? `${failed}. Search again for its current price.` : "You can add it once its current price is here."}`,
        )
      }
      style={[s.tile, { width }]}
    >
      <View style={s.card}>
        <ProductImage large bare provider={last.provider} uri={last.imageUrl} />
        <View style={s.bar}>
          <Text {...line} style={s.pack}>
            {last.pack}
          </Text>
        </View>
      </View>
      <Text {...line} style={[s.price, fixed(t.price.lineHeight)]}>
        {gone ? <Text style={s.none}>No price now</Text> : amount}
      </Text>
      <Text
        {...line}
        numberOfLines={2}
        style={[s.name, fixed(t.body.lineHeight, 2)]}
      >
        {last.label}
      </Text>
      <Text {...line} style={[s.meta, fixed(t.caption.lineHeight)]}>
        {gone ? "" : ago}
      </Text>
      <View style={[s.store, fixed(t.label.lineHeight)]}>
        {!gone && <StoreDot provider={last.provider} />}
        <Text {...line} style={s.storeName}>
          {gone ? "" : store}
        </Text>
      </View>
      {/* The room of "Lowest" and of the stores not compared. */}
      <Text
        {...line}
        numberOfLines={3}
        style={[s.meta, fixed(t.caption.lineHeight, 3)]}
      >
        {failed}
      </Text>
    </Button>
  );
}

const s = StyleSheet.create({
  tile: {
    flexDirection: "column",
    alignItems: "stretch",
    justifyContent: "flex-start",
    borderRadius: 0,
  },
  card: {
    borderRadius: radius.m,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.tile,
    overflow: "hidden",
  },
  bar: {
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 6,
    backgroundColor: c.raised,
  },
  pack: { ...t.label, color: c.ivory },
  // ADD hangs 2 below the photo there.
  price: { ...t.price, ...numerals, color: c.muted, marginTop: space.s + 2 },
  none: { ...t.meta, color: c.muted },
  name: { ...t.body, color: c.ivory, marginTop: 2 },
  meta: { ...t.caption, color: c.muted },
  store: { flexDirection: "row", alignItems: "center", gap: 6 },
  storeName: { ...t.label, color: c.ivory, flexShrink: 1 },
});
