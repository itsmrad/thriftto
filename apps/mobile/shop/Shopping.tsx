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
import { Ad } from "./Ad";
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
import { deliveryText, priceText, problem, rupees, waitText } from "./words";

type Said = ShopRead | { state: "no-search" };
type Reads = Record<string, Said | undefined>;
/** Beside other shops, one shows this many results until the user asks for the rest. */
const FIRST = 6;
const shopOf = (offer: Offer) =>
  shops.find((shop) => shop.id === offer.key.store) as ShopSource;
const idOf = ({ key }: Offer) => `${key.store}:${key.storeProductId}`;
const found = (read: Said | undefined) =>
  read?.state === "ok" ? read.data.offers : [];

/** A screen reader skips what lies under another view. */
const covered = (hidden: boolean) => ({
  accessibilityElementsHidden: hidden,
  importantForAccessibility: hidden
    ? ("no-hide-descendants" as const)
    : ("auto" as const),
});

/**
 * Searches the shops. `onOffers` hears every offer that was read; nothing is saved here.
 * `onVisit` hears when a shop's own page opens: there the user can change the place or the
 * sign-in that a grocery store on the same site goes by.
 */
export function Shopping({
  active,
  groceriesBusy,
  onOffers,
  onVisit,
}: {
  /** The Shop tab is in front. Behind another one everything goes on, but Android's Back is not ours. */
  active: boolean;
  /** A grocery search is running. No hidden page is read beside it; a shop page the user opened stays. */
  groceriesBusy: boolean;
  onVisit: (shop: ShopSource["id"]) => void;
  onOffers?: (offers: readonly Offer[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [words, setWords] = useState<string>();
  const [reads, setReads] = useState<Reads>({});
  const [products, setProducts] = useState<
    Record<string, ShopRead | undefined>
  >({});
  const [open, setOpen] = useState<Offer>();
  const [visit, setVisit] = useState<{ source: ShopSource; url: string }>();
  const [whole, setWhole] = useState<readonly string[]>([]);
  const searching = useRef<AbortController>(undefined);
  const looking = useRef<AbortController>(undefined);
  const now = useQuoteTime();
  const { fontScale } = useWindowDimensions();
  const columns = fontScale > 1.5 ? 1 : 2;
  useEffect(
    () => () => {
      searching.current?.abort();
      looking.current?.abort();
    },
    [],
  );

  function heard(read: ShopRead) {
    if (read.state === "ok") onOffers?.(read.data.offers);
  }
  /** One shop's search. The other shops' results and faults stay as they are. */
  function ask(source: ShopSource, asked: string) {
    const signal = searching.current?.signal;
    const url = source.search(asked);
    setReads((all) => ({
      ...all,
      [source.id]: url ? undefined : { state: "no-search" },
    }));
    if (!url) return;
    void readPage(source, "search", url, signal).then((read) => {
      if (signal?.aborted) return;
      setReads((all) => ({ ...all, [source.id]: read }));
      heard(read);
    });
  }
  function search() {
    const asked = draft.trim();
    // A second tap on the same search is not a second load.
    if (!asked || (asked === words && shops.some(({ id }) => !reads[id])))
      return;
    Keyboard.dismiss();
    searching.current?.abort();
    searching.current = new AbortController();
    setWords(asked);
    setProducts({});
    setWhole([]);
    for (const source of shops) ask(source, asked);
  }
  function look(offer: Offer) {
    const id = idOf(offer);
    looking.current?.abort();
    looking.current = new AbortController();
    const { signal } = looking.current;
    setOpen(offer);
    setProducts((all) => ({ ...all, [id]: undefined }));
    void readProduct(offer.key, signal).then((read) => {
      if (signal.aborted) return;
      setProducts((all) => ({ ...all, [id]: read }));
      heard(read);
    });
  }
  function enter(source: ShopSource, url: string) {
    onVisit(source.id);
    setVisit({ source, url });
  }
  function leave() {
    looking.current?.abort();
    setOpen(undefined);
  }

  // Shop after shop, each in its own order: nothing proves yet that two shops sell the same thing.
  const rows = (words === undefined ? [] : shops).flatMap((source) => {
    const offers = found(reads[source.id]);
    const some = shops.length > 1 && !whole.includes(source.id);
    const shown = some ? offers.slice(0, FIRST) : offers;
    const lines: { source: ShopSource; offers?: Offer[]; more?: number }[] = [
      { source },
    ];
    for (let i = 0; i < shown.length; i += columns)
      lines.push({ source, offers: shown.slice(i, i + columns) });
    if (shown.length < offers.length)
      lines.push({ source, more: offers.length });
    return lines;
  });
  return (
    <SafeAreaView style={s.root}>
      <ShopPages groceriesBusy={groceriesBusy} />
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
          data={rows}
          keyExtractor={({ source, offers, more }) =>
            offers?.[0] ? idOf(offers[0]) : `${source.id}${more ? ":more" : ""}`
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.list}
          renderItem={({ item: { source, offers, more } }) =>
            offers ? (
              <View style={s.row}>
                {offers.map((offer) => (
                  <Result
                    key={idOf(offer)}
                    offer={offer}
                    shop={source.name}
                    now={now}
                    width={columns === 1 ? "100%" : "50%"}
                    open={() =>
                      products[idOf(offer)]?.state === "ok"
                        ? setOpen(offer)
                        : look(offer)
                    }
                  />
                ))}
              </View>
            ) : more ? (
              <Button
                accessibilityLabel={`Show all ${more} at ${source.name}`}
                onPress={() => setWhole((all) => [...all, source.id])}
              >
                <Text style={s.link}>
                  Show all {more} at {source.name}
                </Text>
              </Button>
            ) : (
              <ShopState
                name={source.name}
                read={reads[source.id]}
                waiting={groceriesBusy}
                again={() => words && ask(source, words)}
                open={() =>
                  words &&
                  enter(
                    source,
                    // The shop's front page, when it can't be asked for these words.
                    source.search(words) ?? `https://${source.hosts[0]}/`,
                  )
                }
              />
            )
          }
          ListHeaderComponent={
            words === undefined ? (
              <View style={s.state}>
                <Text style={s.head}>What are you looking for?</Text>
                <Text style={s.note}>
                  thriftto reads the shop’s own page on this phone.
                </Text>
              </View>
            ) : undefined
          }
        />
      </View>
      {open && (
        <View style={StyleSheet.absoluteFill} {...covered(!!visit)}>
          <ShopProduct
            row={open}
            read={products[idOf(open)]}
            name={shopOf(open).name}
            active={active}
            waiting={groceriesBusy}
            again={() => look(open)}
            open={() => {
              const url = productLink(open.url);
              if (url) enter(shopOf(open), url);
            }}
            close={leave}
          />
        </View>
      )}
      {visit && (
        <ShopVisit
          {...visit}
          active={active}
          close={() => setVisit(undefined)}
        />
      )}
    </SafeAreaView>
  );
}

/** What a shop has to say, other than its results. */
function ShopState({
  name,
  read,
  waiting,
  again,
  open,
}: {
  name: string;
  read: Said | undefined;
  waiting: boolean;
  again: () => void;
  open: () => void;
}) {
  if (!read) {
    const label = waiting ? waitText(name) : `Searching ${name}`;
    return (
      <View
        accessible
        accessibilityLabel={label}
        accessibilityLiveRegion="polite"
        style={s.state}
      >
        <Text style={s.note}>{label}</Text>
        {!waiting && <Skeleton />}
        {!waiting && <Skeleton />}
      </View>
    );
  }
  if (read.state === "ok")
    return (
      <Text accessibilityLiveRegion="polite" style={[s.note, s.state]}>
        {read.data.offers.length}{" "}
        {read.data.offers.length === 1 ? "result" : "results"} at {name}, in its
        own order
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
        {read.state !== "empty" && read.state !== "no-search" && (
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
  width,
  open,
}: {
  offer: Offer;
  shop: string;
  now: Date;
  width: "50%" | "100%";
  open: () => void;
}) {
  const mrp =
    offer.pricePaise !== null && offer.mrpPaise !== null
      ? rupees(offer.mrpPaise)
      : undefined;
  // Apart from the price: it needs a coupon, a card or an account.
  const cheaper =
    offer.withOffers &&
    `${rupees(offer.withOffers.paise)} with offers, conditions not known`;
  const delivery = deliveryText(offer);
  const seen = quoteAge(offer.seen.at, now).label;
  return (
    <Button
      accessibilityLabel={[
        offer.sponsored && "Ad",
        offer.title,
        `${priceText(offer)} at ${shop}`,
        mrp && `MRP ${mrp}`,
        cheaper,
        delivery,
        seen,
      ]
        .filter(Boolean)
        .join(". ")}
      onPress={open}
      style={[s.tile, { width }]}
    >
      <View style={s.picture}>
        <ProductImage uri={offer.imageUrl ?? undefined} provider="shop" large />
      </View>
      <Text numberOfLines={3} style={s.title}>
        {offer.title}
      </Text>
      <View style={s.prices}>
        <Text style={[s.price, offer.pricePaise === null && s.none]}>
          {priceText(offer)} <Text style={s.note}>{shop}</Text>
        </Text>
        {offer.sponsored && <Ad />}
      </View>
      {mrp && (
        <Text style={s.note}>
          MRP <Text style={s.struck}>{mrp}</Text>
        </Text>
      )}
      {cheaper && <Text style={s.note}>{cheaper}</Text>}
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
  row: { flexDirection: "row" },
  tile: {
    flexDirection: "column",
    alignItems: "stretch",
    justifyContent: "flex-start",
    padding: space.s,
    gap: space.xs,
  },
  picture: { marginBottom: space.xs },
  prices: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  title: { ...t.label, color: c.ivory },
  price: { ...t.price, color: c.ivory, ...numerals },
  none: { ...t.bodyStrong, color: c.muted },
  struck: { textDecorationLine: "line-through" },
});
