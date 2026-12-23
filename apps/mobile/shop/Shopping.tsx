import type { Offer } from "@thriftto/core/shop";
import { useEffect, useRef, useState } from "react";
import {
  FlatList,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ProductImage } from "../ProductImage";
import { quoteAge } from "../quotes";
import { numerals, radius, space, type as t } from "../tokens";
import {
  Button,
  palette as c,
  design,
  Icon,
  Skeleton,
  scheme,
  useQuoteTime,
} from "../ui";
import {
  productLink,
  readPage,
  readProduct,
  type ShopRead,
  type ShopSource,
  shops,
} from "./run";
import { ShopPages } from "./ShopPages";
import { ShopProduct } from "./ShopProduct";
import { ShopVisit } from "./ShopVisit";
import { deliveryText, priceText, problem, rupees } from "./words";

type Reads = Record<string, ShopRead | undefined>;
const shopOf = (offer: Offer) =>
  shops.find((shop) => shop.id === offer.key.store) as ShopSource;

/** A screen reader skips what lies under another view. */
const covered = (hidden: boolean) => ({
  accessibilityElementsHidden: hidden,
  importantForAccessibility: hidden
    ? ("no-hide-descendants" as const)
    : ("auto" as const),
});

/** Searches the shops. `onOffers` hears every offer that was read; nothing is saved here. */
export function Shopping({
  onOffers,
}: {
  onOffers?: (offers: readonly Offer[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [words, setWords] = useState<string>();
  const [reads, setReads] = useState<Reads>({});
  const [products, setProducts] = useState<Reads>({});
  const [open, setOpen] = useState<Offer>();
  const [visit, setVisit] = useState<{ source: ShopSource; url: string }>();
  const running = useRef<AbortController>(undefined);
  const now = useQuoteTime();
  const { fontScale } = useWindowDimensions();
  const columns = fontScale > 1.5 ? 1 : 2;
  useEffect(() => () => running.current?.abort(), []);

  function begin() {
    running.current?.abort();
    running.current = new AbortController();
    return running.current.signal;
  }
  function heard(read: ShopRead) {
    if (read.state === "ok") onOffers?.(read.data.offers);
  }
  function search() {
    const asked = draft.trim();
    // A second tap on the same search is not a second load.
    if (!asked || (asked === words && shops.some(({ id }) => !reads[id])))
      return;
    Keyboard.dismiss();
    const signal = begin();
    setWords(asked);
    setReads({});
    setProducts({});
    for (const source of shops)
      void readPage(source, "search", source.search(asked), signal).then(
        (read) => {
          if (signal.aborted) return;
          setReads((all) => ({ ...all, [source.id]: read }));
          heard(read);
        },
      );
  }
  function look(offer: Offer) {
    const id = offer.key.storeProductId;
    const signal = begin();
    setOpen(offer);
    setProducts((all) => ({ ...all, [id]: undefined }));
    void readProduct(offer.key, signal).then((read) => {
      if (signal.aborted) return;
      setProducts((all) => ({ ...all, [id]: read }));
      heard(read);
    });
  }
  function leave() {
    running.current?.abort();
    setOpen(undefined);
  }

  const offers = shops.flatMap(({ id }) => {
    const read = reads[id];
    return read?.state === "ok" ? read.data.offers : [];
  });
  return (
    <SafeAreaView style={s.root}>
      <ShopPages />
      <View style={s.root} {...covered(!!open || !!visit)}>
        <View style={s.box}>
          <Icon name="search" color={c.muted} />
          <TextInput
            accessibilityLabel="Search shops"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={search}
            returnKeyType="search"
            maxLength={80}
            autoCorrect={false}
            keyboardAppearance={scheme}
            placeholder={`Search ${shops.map(({ name }) => name).join(", ")}`}
            placeholderTextColor={c.placeholder}
            selectionColor={c.selection}
            cursorColor={c.ivory}
            selectionHandleColor={c.ivory}
            style={s.input}
          />
          <Button accessibilityLabel="Search" onPress={search} style={s.go}>
            <Icon name="arrow" color={c.onGreen} />
          </Button>
        </View>
        <FlatList
          key={columns}
          data={offers}
          numColumns={columns}
          keyExtractor={({ key }) => `${key.store}:${key.storeProductId}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.list}
          renderItem={({ item }) => (
            <Result
              offer={item}
              shop={shopOf(item).name}
              now={now}
              open={() =>
                products[item.key.storeProductId]?.state === "ok"
                  ? setOpen(item)
                  : look(item)
              }
            />
          )}
          ListHeaderComponent={
            words === undefined ? (
              <View style={s.state}>
                <Text style={s.head}>What are you looking for?</Text>
                <Text style={s.note}>
                  thriftto reads the shop’s own page on this phone.
                </Text>
              </View>
            ) : (
              <View>
                {shops.map((source) => (
                  <ShopState
                    key={source.id}
                    name={source.name}
                    read={reads[source.id]}
                    again={search}
                    open={() => setVisit({ source, url: source.search(words) })}
                  />
                ))}
              </View>
            )
          }
        />
      </View>
      {open && (
        <View style={StyleSheet.absoluteFill} {...covered(!!visit)}>
          <ShopProduct
            row={open}
            read={products[open.key.storeProductId]}
            name={shopOf(open).name}
            again={() => look(open)}
            open={() => {
              const url = productLink(open.url);
              if (url) setVisit({ source: shopOf(open), url });
            }}
            close={leave}
          />
        </View>
      )}
      {visit && <ShopVisit {...visit} close={() => setVisit(undefined)} />}
    </SafeAreaView>
  );
}

/** What a shop has to say, other than its results. */
function ShopState({
  name,
  read,
  again,
  open,
}: {
  name: string;
  read: ShopRead | undefined;
  again: () => void;
  open: () => void;
}) {
  if (!read)
    return (
      <View
        accessible
        accessibilityLabel={`Searching ${name}`}
        accessibilityLiveRegion="polite"
        style={s.state}
      >
        <Text style={s.note}>Searching {name}</Text>
        <Skeleton />
        <Skeleton />
      </View>
    );
  if (read.state === "ok")
    return (
      <Text accessibilityLiveRegion="polite" style={[s.note, s.state]}>
        {read.data.offers.length} results at {name}, in its own order
      </Text>
    );
  const { title, text, open: visit } = problem(read, name);
  return (
    <View accessibilityLiveRegion="polite" style={s.state}>
      <Text style={s.head}>{title}</Text>
      <Text style={s.note}>{text}</Text>
      <View style={s.actions}>
        {visit && (
          <Button
            accessibilityLabel={`Open ${name}`}
            onPress={open}
            style={s.act}
          >
            <Text style={s.actText}>Open {name}</Text>
          </Button>
        )}
        {read.state !== "empty" && (
          <Button accessibilityLabel={`Try ${name} again`} onPress={again}>
            <Text style={s.link}>Try again</Text>
          </Button>
        )}
      </View>
    </View>
  );
}

function Result({
  offer,
  shop,
  now,
  open,
}: {
  offer: Offer;
  shop: string;
  now: Date;
  open: () => void;
}) {
  const mrp =
    offer.pricePaise !== null && offer.mrpPaise !== null
      ? rupees(offer.mrpPaise)
      : undefined;
  const delivery = deliveryText(offer);
  const seen = quoteAge(offer.seen.at, now).label;
  return (
    <Button
      accessibilityLabel={[
        offer.sponsored && "Sponsored",
        offer.title,
        `${priceText(offer)} at ${shop}`,
        mrp && `MRP ${mrp}`,
        delivery,
        seen,
      ]
        .filter(Boolean)
        .join(". ")}
      onPress={open}
      style={s.tile}
    >
      <View style={s.picture}>
        <ProductImage
          uri={offer.imageUrl ?? undefined}
          provider="amazon-now"
          large
        />
        {offer.sponsored && <Text style={s.ad}>Sponsored</Text>}
      </View>
      <Text numberOfLines={3} style={s.title}>
        {offer.title}
      </Text>
      <Text style={[s.price, offer.pricePaise === null && s.none]}>
        {priceText(offer)} <Text style={s.note}>{shop}</Text>
      </Text>
      {mrp && (
        <Text style={s.note}>
          MRP <Text style={s.struck}>{mrp}</Text>
        </Text>
      )}
      {delivery && <Text style={s.note}>{delivery}</Text>}
      <Text style={s.note}>{seen}</Text>
    </Button>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    margin: space.l,
    marginBottom: space.s,
    paddingLeft: space.m,
    borderWidth: 1,
    borderColor: c.outline,
    borderRadius: design.field,
    backgroundColor: c.surface,
  },
  input: { ...t.body, flex: 1, minHeight: design.target, color: c.ivory },
  go: { backgroundColor: c.green, borderRadius: radius.pill },
  list: { paddingHorizontal: space.s, paddingBottom: space.xxl },
  state: { paddingHorizontal: space.s, paddingVertical: space.s, gap: space.s },
  head: { ...t.heading, color: c.ivory },
  note: { ...t.meta, color: c.muted, ...numerals },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  act: { backgroundColor: c.green, paddingHorizontal: space.l },
  actText: { ...t.bodyStrong, color: c.onGreen },
  link: { ...t.bodyStrong, color: c.mint, paddingHorizontal: space.s },
  tile: {
    flex: 1,
    flexDirection: "column",
    alignItems: "stretch",
    justifyContent: "flex-start",
    padding: space.s,
    gap: space.xs,
  },
  picture: { marginBottom: space.xs },
  ad: {
    ...t.caption,
    position: "absolute",
    left: space.s,
    top: space.s,
    paddingHorizontal: space.s,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    overflow: "hidden",
    color: c.muted,
    backgroundColor: c.surface,
  },
  title: { ...t.label, color: c.ivory },
  price: { ...t.price, color: c.ivory, ...numerals },
  none: { ...t.bodyStrong, color: c.muted },
  struck: { textDecorationLine: "line-through" },
});
