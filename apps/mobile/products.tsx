import AsyncStorage from "@react-native-async-storage/async-storage";
import type { SearchResult } from "@thriftto/comparison";
import { useEffect, useState } from "react";
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { quoteAge, unitPrice } from "./quotes";
import {
  Button,
  palette as c,
  design,
  Icon,
  Reveal,
  serif,
  useQuoteTime,
} from "./ui";

export type Group = SearchResult["groups"][number];
export type Provider = Group["offers"][number]["provider"];
export const stores: Record<Provider, string> = {
  blinkit: "Blinkit",
  zepto: "Zepto",
  instamart: "Instamart",
  bigbasket: "BigBasket",
  "amazon-now": "Amazon Now",
  "flipkart-minutes": "Flipkart Minutes",
  jiomart: "JioMart",
};

export const groceries = [
  { name: "Milk", short: "Milk", image: require("./assets/products/milk.png") },
  { name: "Eggs", short: "Eggs", image: require("./assets/products/eggs.png") },
  { name: "Atta", short: "Atta", image: require("./assets/products/atta.png") },
  { name: "Rice", short: "Rice", image: require("./assets/products/rice.png") },
  {
    name: "Bread",
    short: "Bread",
    image: require("./assets/products/bread.png"),
  },
  {
    name: "Cooking Oil",
    short: "Oil",
    image: require("./assets/products/oil.png"),
  },
  {
    name: "Paneer",
    short: "Paneer",
    image: require("./assets/products/paneer.png"),
  },
];

const favoritesKey = "swiftto:saved";

export function useFavorites() {
  const [saved, setSaved] = useState<string[]>();
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    async function read() {
      try {
        const stored: unknown = JSON.parse(
          (await AsyncStorage.getItem(favoritesKey)) ?? "[]",
        );
        if (
          !Array.isArray(stored) ||
          !stored.every((item) => typeof item === "string")
        ) {
          throw new Error("Invalid saved groceries");
        }
        setSaved(
          groceries
            .map((item) => item.name)
            .filter((name) => stored.includes(name)),
        );
      } catch {
        setTemporary(true);
        setSaved([]);
      }
    }
    void read();
  }, []);

  function toggle(name: string) {
    if (!saved) return;
    const next = saved.includes(name)
      ? saved.filter((item) => item !== name)
      : [...saved, name];
    setSaved(next);
    if (temporary) return;
    void AsyncStorage.setItem(favoritesKey, JSON.stringify(next)).catch(() =>
      setTemporary(true),
    );
  }
  return { saved, toggle, temporary };
}

const recentKey = "thriftto.recentSearches";

/** The last six searches, kept on this device only. */
export function useRecentSearches() {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    void AsyncStorage.getItem(recentKey)
      .then((raw) => {
        const value: unknown = JSON.parse(raw ?? "[]");
        if (Array.isArray(value))
          setRecent(
            value
              .filter(
                (item): item is string =>
                  typeof item === "string" &&
                  item.length > 0 &&
                  item.length <= 64,
              )
              .slice(0, 6),
          );
      })
      .catch(() => {});
  }, []);
  function remember(query: string) {
    const clean = query.trim().replace(/\s+/g, " ");
    if (!clean || clean.length > 64) return;
    setRecent((current) => {
      const next = [
        clean,
        ...current.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
      ].slice(0, 6);
      void AsyncStorage.setItem(recentKey, JSON.stringify(next)).catch(
        () => {},
      );
      return next;
    });
  }
  return { recent, remember };
}

export type RecentItem = { label: string; pack: string; imageUrl?: string };

const itemsKey = "thriftto.recentItems";

function recentItem(value: unknown): RecentItem | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { label, pack, imageUrl } = value as Record<string, unknown>;
  if (typeof label !== "string" || !label || label.length > 128) return;
  if (typeof pack !== "string" || pack.length > 32) return;
  const photo =
    typeof imageUrl === "string" &&
    imageUrl.length <= 2048 &&
    URL.parse(imageUrl)?.protocol === "https:"
      ? imageUrl
      : undefined;
  return photo ? { label, pack, imageUrl: photo } : { label, pack };
}

/** Products the person added to a cart, newest first, kept on this device only. */
export function useRecentItems() {
  const [items, setItems] = useState<RecentItem[]>([]);
  useEffect(() => {
    void AsyncStorage.getItem(itemsKey)
      .then((raw) => {
        const value: unknown = JSON.parse(raw ?? "[]");
        if (Array.isArray(value))
          setItems(
            value
              .map(recentItem)
              .filter((item) => !!item)
              .slice(0, 12),
          );
      })
      .catch(() => {});
  }, []);
  function remember(next: RecentItem) {
    const item = recentItem(next);
    if (!item) return;
    setItems((current) => {
      const list = [
        item,
        ...current.filter(
          (entry) => entry.label !== item.label || entry.pack !== item.pack,
        ),
      ].slice(0, 12);
      void AsyncStorage.setItem(itemsKey, JSON.stringify(list)).catch(() => {});
      return list;
    });
  }
  return { items, remember };
}

export function price(paise: number) {
  return `₹${(paise / 100).toFixed(paise % 100 ? 2 : 0)}`;
}

function grocery(group: Group) {
  return groceries.find(({ name }) => group.label.endsWith(name));
}

export function Product({
  group,
  groups,
  choose,
  reduced,
  favorites,
}: {
  group: Group;
  groups: Group[];
  choose: (sku: string) => void;
  reduced: boolean;
  favorites: ReturnType<typeof useFavorites>;
}) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 305;
  const item = grocery(group);
  const saved = item && favorites.saved?.includes(item.name);
  const now = useQuoteTime();
  const winners = group.offers.filter(
    (offer) =>
      offer.lowest &&
      offer.available &&
      offer.fresh &&
      !quoteAge(offer.observedAt, now).stale,
  );
  const first = winners[0];
  const packs = groups.filter(
    (other) => other.label === group.label && other.variant === group.variant,
  );
  const products = groups.filter(
    (entry, index) =>
      groups.findIndex(
        (other) =>
          other.label === entry.label && other.variant === entry.variant,
      ) === index,
  );
  const size = Math.min(200, width * (compact ? 0.3 : 0.43));
  return (
    <View>
      {products.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {products.map((product) => (
            <Button
              key={product.sku}
              accessibilityLabel={grocery(product)?.name ?? product.label}
              accessibilityState={{ selected: packs.includes(product) }}
              onPress={() => choose(product.sku)}
              style={s.option}
            >
              <Text style={[s.caption, packs.includes(product) && s.active]}>
                {grocery(product)?.name ?? product.label}
              </Text>
            </Button>
          ))}
        </ScrollView>
      )}
      <Reveal key={group.sku} reduced={reduced}>
        <View style={s.hero}>
          <View style={s.summary}>
            <Text style={s.eyebrow}>
              {saved ? "SAVED IN SEARCH" : "YOUR SEARCH"}
            </Text>
            <Text style={s.title} accessibilityRole="header">
              {item?.name ?? group.label}
            </Text>
            <Text style={s.caption}>
              {group.variant} · {group.pack}
            </Text>
            {group.lowestPricePaise !== null && first ? (
              <View accessibilityLiveRegion="polite">
                <Text style={s.price}>{price(group.lowestPricePaise)}</Text>
                <Text style={s.caption}>
                  {unitPrice(group.pack, group.lowestPricePaise)?.label}{" "}
                  {quoteAge(first.observedAt, now).label}
                </Text>
                <Text style={s.lowest}>
                  {winners.length === 1
                    ? `Lowest at ${stores[first.provider]}`
                    : `Lowest at ${winners.length} stores`}
                </Text>
              </View>
            ) : (
              <Text style={s.caption}>No prices to compare</Text>
            )}
          </View>
          {item && (
            <View style={{ width: size, height: size }}>
              <View pointerEvents="none" style={s.halo}>
                <Svg width="100%" height="100%">
                  <Defs>
                    <RadialGradient
                      id="aura"
                      cx="50%"
                      cy="50%"
                      rx="50%"
                      ry="50%"
                    >
                      <Stop offset="0" stopColor={c.mint} stopOpacity={0.26} />
                      <Stop offset="1" stopColor={c.mint} stopOpacity={0} />
                    </RadialGradient>
                  </Defs>
                  <Rect width="100%" height="100%" fill="url(#aura)" />
                </Svg>
              </View>
              <Image source={item.image} style={s.art} resizeMode="contain" />
              <Button
                accessibilityLabel={
                  saved
                    ? `Remove ${item.name} from saved groceries`
                    : `Save ${item.name}`
                }
                accessibilityState={{ selected: !!saved }}
                disabled={!favorites.saved}
                onPress={() => favorites.toggle(item.name)}
                style={s.favorite}
              >
                <Icon
                  name="heart"
                  color={saved ? c.mint : c.ivory}
                  filled={!!saved}
                />
              </Button>
            </View>
          )}
        </View>
      </Reveal>
      {favorites.temporary && (
        <Text accessibilityRole="alert" style={s.caption}>
          Saved groceries are only available during this session.
        </Text>
      )}
      {packs.length > 1 && (
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Pack size"
          style={s.segment}
        >
          {packs.map(({ pack, sku }) => {
            const selected = sku === group.sku;
            return (
              <Button
                key={sku}
                accessibilityLabel={pack}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                onPress={() => choose(sku)}
                style={[s.pack, selected && s.selected]}
              >
                {selected && <Icon name="check" size={17} color={c.ink} />}
                <Text style={[s.packName, selected && { color: c.ink }]}>
                  {pack}
                </Text>
              </Button>
            );
          })}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  discovery: { gap: 20, marginTop: 22 },
  matches: { gap: 6 },
  heading: {
    fontSize: design.title,
    letterSpacing: -0.55,
    fontWeight: "700",
    color: c.ivory,
    marginBottom: 6,
  },
  choice: {
    paddingVertical: 8,
    paddingLeft: 10,
    paddingRight: 18,
    gap: 14,
    borderRadius: design.card,
    backgroundColor: c.surface,
  },
  thumbnail: { width: 50, height: 50 },
  item: { fontSize: 17, fontWeight: "600", color: c.ivory, flex: 1 },
  option: { marginRight: 22 },
  active: { color: c.mint, textDecorationLine: "underline", fontWeight: "700" },
  hero: { flexDirection: "row", alignItems: "center", marginVertical: 20 },
  summary: { flex: 1, gap: 3 },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.35,
    fontWeight: "700",
    color: c.muted,
  },
  title: {
    fontSize: 37,
    letterSpacing: -1.3,
    color: c.ivory,
    fontFamily: serif,
  },
  caption: { fontSize: 15, color: c.muted },
  price: {
    fontSize: 48,
    fontWeight: "700",
    letterSpacing: -2,
    color: c.ivory,
    marginTop: 10,
  },
  lowest: { fontSize: 14, fontWeight: "600", color: c.mint },
  halo: {
    position: "absolute",
    width: "145%",
    height: "145%",
    left: "-22.5%",
    top: "-22.5%",
  },
  art: { width: "100%", height: "100%" },
  favorite: {
    position: "absolute",
    right: -4,
    top: -8,
    backgroundColor: c.surface,
    borderRadius: design.action,
    borderWidth: 1,
    borderColor: c.border,
  },
  segment: {
    flexWrap: "wrap",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 18,
    padding: 4,
    flexDirection: "row",
  },
  pack: { flexGrow: 1, gap: 6, paddingHorizontal: 10, borderRadius: 14 },
  selected: { backgroundColor: c.mint },
  packName: { fontWeight: "700", fontSize: 16, color: c.ivory, flexShrink: 1 },
});
