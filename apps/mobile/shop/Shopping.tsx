import type { Offer } from "@thriftto/core/shop";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AppState,
  FlatList,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Tracker, Watched } from "../history";
import { ProductImage } from "../ProductImage";
import { quoteAge } from "../quotes";
import { numerals, radius, space, type as t } from "../tokens";
import {
  Button,
  palette as c,
  design,
  Icon,
  scheme,
  useQuoteTime,
} from "../ui";
import { Ad } from "./Ad";
import { byPrice, type Card, idOf, lowest, oneList } from "./compare.ts";
import { PriceTracker } from "./price-tracker";
import { soldOut } from "./price-words";
import {
  myTurn,
  pageOf,
  productLink,
  readPage,
  readProduct,
  readWatched,
  type ShopRead,
  type ShopSource,
  setInFront,
  shops,
} from "./run";
import { ShopPages } from "./ShopPages";
import { ShopProduct } from "./ShopProduct";
import { ShopVisit } from "./ShopVisit";
import { WatchEntry } from "./WatchEntry";
import { WatchList } from "./WatchList";
import { deliveryText, priceText, problem, rupees, waitText } from "./words";

type Said = ShopRead | { state: "no-search" };
type Reads = Record<string, Said | undefined>;
/** Cards side by side, and how many the list has up to here. */
type Row = { cards: Card[]; end: number };
const shopOf = (offer: Offer) =>
  shops.find((shop) => shop.id === offer.key.store) as ShopSource;

/** A watched product as a result, with what this phone last knew, until its page is read. */
function rowOf(item: Watched, url: string): Offer {
  const { key, title, imageUrl, current, signedIn } = item;
  const gone = soldOut(item);
  const price = gone ? null : (current?.pricePaise ?? null);
  return {
    key,
    url,
    title,
    imageUrl,
    pricePaise: price,
    audience: price === null || signedIn ? null : "everyone",
    inStock: gone ? false : (current?.inStock ?? null),
    seen: {
      at: gone ?? current?.at ?? item.addedAt,
      by: "this-phone",
      page: "product",
      method: "dom",
    },
    attributes: {
      brand: null,
      model: null,
      modelNumber: null,
      gtin: null,
      ramGb: null,
      storageGb: null,
      colour: null,
      size: null,
      pack: null,
      condition: null,
      bundle: null,
    },
    variantText: null,
    variants: null,
    packText: null,
    mrpPaise: null,
    seller: null,
    rating: null,
    delivery: null,
    extras: null,
    sponsored: null,
    withOffers: null,
    place: null,
  };
}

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
  tracker,
  onOffers,
  onVisit,
}: {
  /** The Shop tab is in front. Behind another one everything goes on, but Android's Back is not ours. */
  active: boolean;
  /** A grocery search is running. No hidden page is read beside it; a shop page the user opened stays. */
  groceriesBusy: boolean;
  onVisit: (shop: ShopSource["id"]) => void;
  /** Null until the app's own storage was read: then no price is kept and nothing is watched. */
  tracker: Tracker | null;
  onOffers?: ((offers: readonly Offer[]) => void) | undefined;
}) {
  const [draft, setDraft] = useState("");
  const [words, setWords] = useState<string>();
  const [reads, setReads] = useState<Reads>({});
  const [products, setProducts] = useState<
    Record<string, ShopRead | undefined>
  >({});
  const [open, setOpen] = useState<Offer>();
  const [visit, setVisit] = useState<{ source: ShopSource; url: string }>();
  const [list, setList] = useState<Card[]>([]);
  /** How many of its cards have been on the screen. A late shop's come after those. */
  const seen = useRef(0);
  const see = useCallback(
    ({ viewableItems }: { viewableItems: readonly { item: Row }[] }) => {
      for (const { item } of viewableItems)
        seen.current = Math.max(seen.current, item.end);
    },
    [],
  );
  const [listed, setListed] = useState(false);
  const [news, setNews] = useState<ReadonlySet<string>>(new Set());
  const [away, setAway] = useState(false);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) =>
      setAway(state === "background"),
    );
    return () => listener.remove();
  }, []);
  const inFront = active && !away;
  useLayoutEffect(() => {
    setInFront(inFront);
    return () => setInFront(false);
  }, [inFront]);
  const check = useCallback(() => {
    void tracker?.checkWatched(readWatched, myTurn).then((fallen) => {
      if (fallen.length)
        setNews(
          (old) =>
            new Set([...old, ...fallen.map((f) => JSON.stringify(f.key))]),
        );
    });
  }, [tracker]);
  useEffect(() => {
    if (inFront) check();
  }, [inFront, check]);
  const searching = useRef<AbortController>(undefined);
  const looking = useRef<AbortController>(undefined);
  const now = useQuoteTime();
  const { width, fontScale } = useWindowDimensions();
  const columns = fontScale > 1.5 ? 1 : fontScale > 1.2 || width < 360 ? 2 : 3;
  const tile = `${100 / columns}%` as const;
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
      if (read.state === "ok") {
        const { offers } = read.data;
        const kept = seen.current;
        setList((shown) => oneList(shown, [offers], kept));
      }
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
    setList([]);
    seen.current = 0;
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
  function show(offer: Offer) {
    if (products[idOf(offer)]?.state === "ok") setOpen(offer);
    else look(offer);
  }
  function enter(source: ShopSource, url: string) {
    onVisit(source.id);
    setVisit({ source, url });
  }
  function leave() {
    looking.current?.abort();
    setOpen(undefined);
  }

  const rows: Row[] = [];
  for (let i = 0; i < list.length; i += columns) {
    const cards = list.slice(i, i + columns);
    rows.push({ cards, end: i + cards.length });
  }
  return (
    <PriceTracker value={tracker}>
      <SafeAreaView style={s.root}>
        <ShopPages groceriesBusy={groceriesBusy} />
        <View style={s.root} {...covered(listed || !!open || !!visit)}>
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
              placeholder="Search shops"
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
            keyExtractor={({ cards: [card], end }) =>
              card ? idOf(card[0]) : `${end}`
            }
            onViewableItemsChanged={see}
            // What a shop says above the list pushes nothing away that the user looks at.
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.list}
            renderItem={({ item: { cards } }) => (
              <View style={s.row}>
                {cards.map((card) => (
                  <Result
                    key={idOf(card[0])}
                    card={card}
                    claim={lowest(card, shops, reads, now)}
                    now={now}
                    width={tile}
                    open={show}
                  />
                ))}
              </View>
            )}
            ListHeaderComponent={
              <>
                {tracker && (
                  <WatchEntry news={news} open={() => setListed(true)} />
                )}
                {words === undefined ? (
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
                        waiting={groceriesBusy}
                        now={now}
                        again={() => ask(source, words)}
                        open={() =>
                          enter(
                            source,
                            // The shop's front page, when it can't be asked for these words.
                            source.search(words) ??
                              `https://${source.hosts[0]}/`,
                          )
                        }
                      />
                    ))}
                  </View>
                )}
              </>
            }
            ListFooterComponent={
              words !== undefined &&
              !groceriesBusy &&
              shops.some(({ id }) => !reads[id]) ? (
                <Loading
                  count={list.length ? columns : 2 * columns}
                  width={tile}
                  scale={fontScale}
                />
              ) : undefined
            }
          />
        </View>
        {listed && (
          <View style={StyleSheet.absoluteFill} {...covered(!!open || !!visit)}>
            <WatchList
              active={active}
              check={check}
              open={(item) => {
                const page = pageOf(item.key);
                if (page) show(rowOf(item, page.url));
              }}
              close={() => {
                setListed(false);
                // They stood in the entry, and in the list.
                setNews(new Set());
              }}
            />
          </View>
        )}
        {open && (
          <View style={StyleSheet.absoluteFill} {...covered(!!visit)}>
            <ShopProduct
              key={idOf(open)}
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
              around={
                listed
                  ? undefined
                  : {
                      offers: list.flat(),
                      shops,
                      said: {
                        ...reads,
                        [open.key.store]: products[idOf(open)],
                      },
                      open: show,
                    }
              }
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
    </PriceTracker>
  );
}

/** Results to come, in the size of a result. The shop's row says it aloud. */
function Loading({
  count,
  width,
  scale,
}: {
  count: number;
  width: `${number}%`;
  scale: number;
}) {
  const bone = (height: number, width: `${number}%`) => (
    <View style={[s.bone, { height: height * scale, width }]} />
  );
  return (
    <View aria-hidden style={[s.row, s.wrap]}>
      {Array.from({ length: count }, (_, i) => `tile-${i}`).map((id) => (
        <View key={id} style={[s.tile, { width }]}>
          <View style={[s.bone, s.square]} />
          {bone(t.price.lineHeight, "60%")}
          {bone(3 * t.label.lineHeight, "100%")}
          {bone(t.meta.lineHeight, "50%")}
          {bone(t.meta.lineHeight, "80%")}
        </View>
      ))}
    </View>
  );
}

/** What a shop has to say, other than its results: one row. */
function ShopState({
  name,
  read,
  waiting,
  now,
  again,
  open,
}: {
  name: string;
  read: Said | undefined;
  waiting: boolean;
  now: Date;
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
      </View>
    );
  }
  if (read.state === "ok")
    return (
      <View style={s.fault}>
        <Text accessibilityLiveRegion="polite" style={[s.note, s.why]}>
          {read.data.offers.length}{" "}
          {read.data.offers.length === 1 ? "result" : "results"} at {name}, in
          its own order
        </Text>
        {quoteAge(read.at, now).stale && (
          <Button accessibilityLabel={`Check ${name} again`} onPress={again}>
            <Text style={s.link}>Check again</Text>
          </Button>
        )}
      </View>
    );
  const { title, text, open: visit } = problem(read, name);
  return (
    <View accessibilityLiveRegion="polite" style={s.fault}>
      <View style={s.why}>
        <Text style={s.strong}>{title}</Text>
        <Text style={s.note}>{text}</Text>
      </View>
      <View style={s.actions}>
        {visit && (
          <Button accessibilityLabel={`Open ${name}`} onPress={open}>
            <Text style={s.link}>Open {name}</Text>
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
  card,
  claim,
  now,
  width,
  open,
}: {
  /** More than one offer only for the same product: then each shop's price, lowest first. */
  card: Card;
  claim: string | undefined;
  now: Date;
  width: `${number}%`;
  open: (offer: Offer) => void;
}) {
  const [offer = card[0], ...rest] = byPrice(card, now);
  const shop = shopOf(offer).name;
  const others = rest.map((one) =>
    [
      one.sponsored && "Ad",
      `${priceText(one)} ${shopOf(one).name}`,
      quoteAge(one.seen.at, now).label,
    ]
      .filter(Boolean)
      .join(". "),
  );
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
        card[0].title,
        `${priceText(offer)} at ${shop}`,
        claim,
        mrp && `MRP ${mrp}`,
        cheaper,
        delivery,
        seen,
        ...others,
      ]
        .filter(Boolean)
        .join(". ")}
      onPress={() => open(offer)}
      style={[s.tile, { width }]}
    >
      <View style={s.picture}>
        <ProductImage
          uri={card[0].imageUrl ?? undefined}
          provider="shop"
          large
        />
      </View>
      <View style={s.prices}>
        <Text style={[s.price, offer.pricePaise === null && s.none]}>
          {priceText(offer)}
        </Text>
        {offer.sponsored && <Ad />}
      </View>
      {claim && <Text style={s.note}>{claim}</Text>}
      {mrp && (
        <Text style={s.note}>
          MRP <Text style={s.struck}>{mrp}</Text>
        </Text>
      )}
      {cheaper && <Text style={s.note}>{cheaper}</Text>}
      <Text numberOfLines={3} style={s.title}>
        {card[0].title}
      </Text>
      <Text style={s.note}>{shop}</Text>
      {delivery && <Text style={s.note}>{delivery}</Text>}
      <Text style={s.note}>{seen}</Text>
      {others.map((line) => (
        <Text key={line} style={s.note}>
          {line}
        </Text>
      ))}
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
  strong: { ...t.label, color: c.ivory },
  // The links stand beside the words, or under them when there is no room.
  fault: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    paddingHorizontal: space.s,
    paddingVertical: space.xs,
  },
  why: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
  actions: { flexDirection: "row", flexWrap: "wrap" },
  link: { ...t.bodyStrong, color: c.mint, paddingHorizontal: space.s },
  row: { flexDirection: "row" },
  wrap: { flexWrap: "wrap" },
  bone: { borderRadius: radius.s, backgroundColor: c.surface },
  square: { width: "100%", aspectRatio: 1, marginBottom: space.xs },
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
