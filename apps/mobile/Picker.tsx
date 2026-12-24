import { useRef, useState } from "react";
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PROVIDERS, type Provider, type ReviewItem, STORES } from "./capture";
import { type CartItem, MAX_QUANTITY, needsReview, paise } from "./cart";
import { cartLines, current, lowest, lowestClaim } from "./grid";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import { alternative, quoteAge, rankedPacks, unitPrice } from "./quotes";
import { connectionLabel } from "./Stores";
import {
  ATTENTION_TEXT,
  type Connections,
  connectionState,
  INSTAMART_BUSY,
  instamartRefused,
  STATUS_TEXT,
  type StoreResult,
} from "./search";
import {
  anotherPlace,
  availableQuantity,
  notCompared,
  type ProductPacks,
  UNCONFIRMED,
} from "./shopping";
import { numerals, radius, space, type as t } from "./tokens";
import { Button, palette as c, Icon, StoreMark } from "./ui";

type Props = {
  now: Date;
  refresh: () => void;
  product: ProductPacks;
  cart: readonly CartItem[];
  connected: readonly Provider[];
  elsewhere?: readonly Provider[];
  unconfirmed: readonly Provider[];
  missing: readonly Provider[];
  /** What each store answered in this search, or what stopped it, as the results list has it. */
  results: Partial<Record<Provider, StoreResult | "loading">>;
  /** How each store's set-up stands, and until when one is closed. */
  states?: Connections;
  /** Stores whose location is still being set. */
  pending?: readonly Provider[];
  reduced: boolean;
  buy: (item: ReviewItem) => void;
  /** False when it was refused. */
  add: (item: ReviewItem, count: number) => boolean;
  step: (line: CartItem, quantity: number) => void;
};

/** As in the cart: an offer's `id` changes each time its store is read. */
const keyOf = (item: ReviewItem) => `${item.provider}:${item.productId}`;
const size = (pack: string) => pack.toLowerCase().replace(/\s/g, "");

/** Full-page product view: every store's price on the first screen, over a sticky add bar. */
export function ProductSheet({
  now,
  refresh,
  product,
  cart,
  connected,
  elsewhere = [],
  unconfirmed,
  missing,
  results,
  states = {},
  pending = [],
  reduced,
  buy,
  add,
  step,
  close,
}: Props & { close: () => void }) {
  /** Only the user's tap changes the store or the pack. Without a price now it is the offer as last seen. */
  const [chosen, setChosen] = useState(product.packs[0]?.items[0]);
  /** Its store turned out to be at another place, so its last price isn't shown again either. */
  const [lost, setLost] = useState(false);
  const [compare, setCompare] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const large = fontScale >= LARGE_TEXT;
  /** The bar's button has a row to itself, so the plus and minus never come up where it was. */
  const tight = large || width < 360;
  /** The cart that the first tap was for: a second one before the next render adds nothing. */
  const tapped = useRef<readonly CartItem[]>(undefined);
  if (!chosen) return null;
  const checking = results[chosen.provider] === "loading";
  const listed = product.packs.find((p) => size(p.pack) === size(chosen.pack));
  const group = listed ?? { pack: chosen.pack, items: [] };
  const packs = listed ? product.packs : [...product.packs, group];
  const offer = checking
    ? undefined
    : group.items.find((entry) => keyOf(entry) === keyOf(chosen));
  if (offer && offer !== chosen) setChosen(offer);
  if (lost && offer) setLost(false);
  if (!lost && !offer && elsewhere.includes(chosen.provider)) setLost(true);
  const item = offer ?? chosen;
  const wait = checking ? "Checking price" : "No price now";
  const gone = !offer && (lost || !checking);
  const ranked = rankedPacks(product.packs, now, unconfirmed);
  const age = quoteAge(item.observedAt, now);
  const stale = !!offer && age.stale;
  const gap = group.items.find((entry) => !entry.available);
  const other = gap && alternative(product.packs, gap, now, unconfirmed);
  const limit = availableQuantity(cart, item);
  const line =
    stale || (offer && !item.available)
      ? undefined
      : cartLines(cart, item, item.pack).find(
          (entry) => entry.key === keyOf(item),
        );
  const value = paise(item.priceInr);
  const mrp = item.mrpInr ? paise(item.mrpInr) : 0;
  const discount = mrp > value ? Math.floor(((mrp - value) * 100) / mrp) : 0;
  const unit = unitPrice(item.pack, value);
  const total = gone
    ? wait
    : price(line ? paise(line.priceInr) * line.quantity : value);
  const name = STORES[item.provider].name;
  const unsure = (entry: ReviewItem) => unconfirmed.includes(entry.provider);
  const allUnsure = product.packs.every((pack) => pack.items.every(unsure));
  /** Why a store has no price here, in the words of the results list. Nothing for one that was never set up. */
  function reason(provider: Provider) {
    const state = states[provider];
    const result = results[provider];
    const on = connected.includes(provider);
    const away = on && elsewhere.includes(provider);
    // From its state, as no search asks a closed store again.
    if (typeof state === "object") return connectionLabel(provider, state);
    if (!on && pending.includes(provider)) return "Syncing…";
    if (result === "loading")
      return on && !away ? undefined : STATUS_TEXT.loading;
    if (result && instamartRefused(provider, result)) return INSTAMART_BUSY;
    if (result && connectionState(result) === "address")
      return connectionLabel(provider, "address");
    if (result?.status === "attention") return ATTENTION_TEXT[result.reason];
    if (result?.status === "timed_out") return STATUS_TEXT.timed_out;
    if (away) return anotherPlace(provider);
    if (on)
      return !allUnsure && unconfirmed.includes(provider)
        ? UNCONFIRMED
        : undefined;
    if (state === "address") return "Set location";
    if (state === "retry") return ATTENTION_TEXT.unverified;
    if (state !== "login") return undefined;
    return provider === "flipkart-minutes"
      ? "Sign in to Flipkart"
      : connectionLabel(provider, state);
  }
  /** The stores without a price here that have something to say for it. */
  const silent = PROVIDERS.flatMap((provider) => {
    const away = connected.includes(provider) && elsewhere.includes(provider);
    if (!away && group.items.some((entry) => entry.provider === provider))
      return [];
    const why = reason(provider);
    return why ? [{ provider, why }] : [];
  });
  /** Each store is named once: here, or in its own row with the reason. */
  const unnamed = notCompared(
    missing.filter((store) => !silent.some((row) => row.provider === store)),
  );
  const best = lowest(group, now, unconfirmed)?.pricePaise;
  const claim = lowestClaim(group, now, connected, missing, unconfirmed);
  const savings =
    Math.max(
      0,
      ...group.items
        .filter((entry) => current(entry, now) && !unsure(entry))
        .map((entry) => paise(entry.priceInr)),
    ) - value;
  function choose(next: ReviewItem) {
    setChosen(next);
    setLost(false);
  }
  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      // iOS stops hidden store pages behind a "fullScreen" screen.
      presentationStyle="overFullScreen"
      onRequestClose={close}
    >
      <SafeAreaView
        edges={["top", "left", "right"]}
        style={s.page}
        accessibilityViewIsModal
      >
        <View style={s.top}>
          <Button
            accessibilityLabel="Close product"
            onPress={close}
            style={s.back}
          >
            <Icon name="back" size={22} />
          </Button>
        </View>
        <ScrollView contentContainerStyle={s.scroll}>
          <View style={[s.head, large && s.stacked]}>
            <View style={s.photo}>
              <ProductImage
                large
                provider={item.imageUrl ? item.provider : group.imageProvider}
                uri={item.imageUrl ?? group.imageUrl}
              />
            </View>
            <View style={large ? s.words : [s.words, s.grow]}>
              <Text accessibilityRole="header" style={s.name}>
                {item.label}
              </Text>
              <Text style={s.meta}>{group.pack}</Text>
              <View style={s.amount}>
                <Text style={s.price}>{gone ? total : price(value)}</Text>
                {!gone && mrp > value && (
                  <Text style={s.mrp}>MRP {price(mrp)}</Text>
                )}
                {!gone && discount > 0 && (
                  <Text style={s.discount}>{discount}% off</Text>
                )}
              </View>
              <Text style={[s.meta, stale && s.warning]}>
                {unit && !gone ? `${unit.label} · ` : ""}
                {name}
                {` · ${offer ? age.label : wait}`}
                {unsure(item) ? ` · ${UNCONFIRMED}` : ""}
              </Text>
            </View>
          </View>
          {packs.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityRole="radiogroup"
              accessibilityLabel="Choose pack size"
              contentContainerStyle={s.packs}
            >
              {packs.map((pack) => {
                const low = lowest(pack, now, unconfirmed);
                const from = low ?? lowest(pack, now, []);
                return (
                  <Button
                    key={pack.pack}
                    accessibilityRole="radio"
                    accessibilityLabel={`${pack.pack}, ${from ? price(from.pricePaise) : "No fresh price"}${from && !low && !allUnsure ? `, ${UNCONFIRMED}` : ""}`}
                    accessibilityState={{ checked: pack === group }}
                    style={[s.pack, pack === group && s.packOn]}
                    onPress={() => {
                      if (pack.items[0]) choose(pack.items[0]);
                    }}
                  >
                    <Text style={s.packName}>{pack.pack}</Text>
                    <Text style={s.meta}>
                      {from ? price(from.pricePaise) : "No fresh price"}
                    </Text>
                    {from && !low && !allUnsure && (
                      <Text style={s.meta}>{UNCONFIRMED}</Text>
                    )}
                  </Button>
                );
              })}
            </ScrollView>
          )}
          <View style={s.section}>
            <Text accessibilityRole="header" style={s.name}>
              Prices at your stores
            </Text>
            {unnamed && <Text style={s.meta}>{unnamed}</Text>}
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Choose a store"
            >
              {group.items.map((entry) => (
                <StoreOffer
                  now={now}
                  key={entry.id}
                  item={entry}
                  claim={
                    current(entry, now) &&
                    !unsure(entry) &&
                    paise(entry.priceInr) === best
                      ? claim
                      : undefined
                  }
                  unsure={unsure(entry) && !allUnsure}
                  delta={
                    !offer || unsure(entry) || unsure(item)
                      ? 0
                      : paise(entry.priceInr) - value
                  }
                  selected={entry === item}
                  choose={choose}
                />
              ))}
            </View>
            {silent.map(({ provider, why }) => {
              const store = STORES[provider].name;
              const named = why.includes(store);
              return (
                <View
                  key={provider}
                  accessible
                  accessibilityLabel={named ? why : `${store}: ${why}`}
                  style={[s.offer, s.away]}
                >
                  <StoreMark provider={provider} size={32} />
                  <View style={s.grow}>
                    {!named && <Text style={s.rowText}>{store}</Text>}
                    <Text style={s.meta}>{why}</Text>
                  </View>
                </View>
              );
            })}
            {gap && other && (
              <Button
                accessibilityLabel={`Choose ${other.pack} from ${STORES[other.provider].name}`}
                onPress={() => choose(other)}
                style={s.link}
              >
                <Text style={s.linkText}>
                  {STORES[gap.provider].name} unavailable · Choose {other.pack}{" "}
                  at {STORES[other.provider].name}
                </Text>
              </Button>
            )}
            {offer &&
              !stale &&
              savings > 0 &&
              !unsure(item) &&
              value === best && (
                <Text style={s.save}>
                  Save {price(savings)} vs the most expensive store
                </Text>
              )}
            {ranked.length > 1 && (
              <Button
                accessibilityLabel="Compare different packs by unit price"
                accessibilityState={{ expanded: compare }}
                onPress={() => setCompare(!compare)}
                style={s.link}
              >
                <Text style={s.linkText}>
                  {compare
                    ? "Hide unit comparison"
                    : "Compare packs by unit price"}
                </Text>
                <Icon name={compare ? "up" : "down"} size={16} />
              </Button>
            )}
            {compare &&
              ranked.length > 1 &&
              ranked.map(({ item: entry, unit: each }) => (
                <Button
                  key={entry.id}
                  style={s.row}
                  accessibilityLabel={`Select ${entry.pack} at ${each.label}`}
                  onPress={() => {
                    choose(entry);
                    setCompare(false);
                  }}
                >
                  <Text style={[s.rowText, s.grow]}>{entry.pack}</Text>
                  <Text style={s.meta}>{each.label}</Text>
                  <Text style={s.rowText}>{price(paise(entry.priceInr))}</Text>
                </Button>
              ))}
            <Button
              accessibilityLabel={`Buy ${item.label} on ${name}`}
              onPress={() => {
                close();
                buy(item);
              }}
              style={s.link}
            >
              <Text style={s.linkText}>Open on {name}</Text>
              <Icon name="next" size={16} />
            </Button>
          </View>
        </ScrollView>
        <SafeAreaView edges={["bottom"]} style={s.bar}>
          <View style={s.grow}>
            <Text style={s.barPrice}>{total}</Text>
            <Text numberOfLines={2} style={s.meta}>
              {group.pack} · {name}
            </Text>
          </View>
          {stale ? (
            <Button
              accessibilityLabel="Re-check prices"
              style={[s.outline, tight && s.whole]}
              onPress={() => {
                close();
                refresh();
              }}
            >
              <Text style={s.outlineText}>Re-check</Text>
            </Button>
          ) : (
            <>
              {line && (
                <View style={s.stepper}>
                  <Button
                    accessibilityLabel="Decrease quantity"
                    disabled={needsReview(line)}
                    onPress={() => step(line, line.quantity - 1)}
                    style={s.step}
                  >
                    <Icon name="minus" size={16} />
                  </Button>
                  <Text
                    accessibilityLiveRegion="polite"
                    accessibilityLabel={`Quantity ${line.quantity}`}
                    style={s.count}
                  >
                    {line.quantity}
                  </Text>
                  <Button
                    accessibilityLabel="Increase quantity"
                    disabled={
                      needsReview(line) || line.quantity >= MAX_QUANTITY
                    }
                    onPress={() => step(line, line.quantity + 1)}
                    style={s.step}
                  >
                    <Icon name="plus" size={16} />
                  </Button>
                </View>
              )}
              {/* Keeps its place and width once added, so a double tap can't land on the plus. */}
              <Button
                accessibilityLabel={
                  line
                    ? `${line.quantity} item${line.quantity === 1 ? "" : "s"} · ${total} · In cart from ${name}`
                    : offer
                      ? `Add ${item.label} from ${name}`
                      : `${item.label} from ${name}, ${wait}`
                }
                disabled={!offer || !!line || !limit}
                onPress={() => {
                  if (tapped.current === cart) return;
                  tapped.current = add(item, 1) ? cart : undefined;
                }}
                style={[s.primary, tight && s.whole]}
              >
                <Text maxFontSizeMultiplier={1.2} style={s.primaryText}>
                  {line
                    ? "In cart"
                    : checking
                      ? wait
                      : offer && !item.available
                        ? "Out of stock"
                        : limit || !offer
                          ? "Add to cart"
                          : "Cart limit"}
                </Text>
              </Button>
            </>
          )}
        </SafeAreaView>
      </SafeAreaView>
    </Modal>
  );
}

function StoreOffer({
  now,
  item,
  claim,
  unsure,
  delta,
  selected,
  choose,
}: {
  item: ReviewItem;
  claim: ReturnType<typeof lowestClaim>;
  unsure: boolean;
  delta: number;
  now: Date;
  selected: boolean;
  choose: (item: ReviewItem) => void;
}) {
  const age = quoteAge(item.observedAt, now);
  const stock = item.available ? "In stock" : "Out of stock";
  const name = STORES[item.provider].name;
  const value = paise(item.priceInr);
  return (
    <Button
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${name}, ${price(value)}, ${stock}, ${age.label}, ${unitPrice(item.pack, value)?.label ?? ""}${claim ? `, ${claim.label.toLowerCase()}` : ""}${unsure ? `, ${UNCONFIRMED}` : ""}${item.mrpInr ? `, MRP ${price(paise(item.mrpInr))}` : ""}`}
      disabled={!item.available}
      style={s.offer}
      onPress={() => choose(item)}
    >
      <View style={[s.radio, selected && s.radioOn]}>
        {selected && <Icon name="check" size={12} color={c.onGreen} />}
      </View>
      <StoreMark provider={item.provider} size={32} />
      <View style={s.grow}>
        <Text style={s.rowText}>{name}</Text>
        <Text style={[s.meta, age.stale && s.warning]}>
          {stock} · {age.label}
        </Text>
        {unsure && <Text style={s.meta}>{UNCONFIRMED}</Text>}
        {claim && !claim.all && <Text style={s.lowest}>{claim.label}</Text>}
      </View>
      <View style={s.end}>
        <Text style={[s.rowText, !item.available && s.muted]}>
          {item.available ? price(value) : "—"}
        </Text>
        {claim?.all ? (
          <Text style={s.lowest}>{claim.label}</Text>
        ) : item.available && delta > 0 && !selected ? (
          <Text style={s.meta}>+{price(delta)}</Text>
        ) : null}
      </View>
    </Button>
  );
}

/** From this text size on, the words need the whole width. */
const LARGE_TEXT = 1.4;

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: c.ink },
  top: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.xs,
    minHeight: 48,
  },
  back: { minWidth: 44, minHeight: 44, borderRadius: 22 },
  scroll: { paddingBottom: space.xl },
  head: { flexDirection: "row", gap: space.l, paddingHorizontal: space.l },
  stacked: { flexDirection: "column" },
  photo: { width: 112 },
  words: { gap: space.xs },
  name: { ...t.title, color: c.ivory },
  amount: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: space.s,
  },
  price: { ...t.display, color: c.ivory, ...numerals },
  mrp: {
    ...t.meta,
    color: c.muted,
    textDecorationLine: "line-through",
    ...numerals,
  },
  discount: { ...t.label, color: c.ivory },
  meta: { ...t.caption, color: c.muted, flexShrink: 1, ...numerals },
  muted: { color: c.muted },
  warning: { color: c.warning },
  section: { paddingHorizontal: space.l, paddingTop: space.xl, gap: space.s },
  packs: { gap: space.s, paddingHorizontal: space.l, paddingTop: space.l },
  pack: {
    gap: space.s,
    paddingHorizontal: space.m,
    borderRadius: radius.m,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  packOn: { borderColor: c.green, borderWidth: 1.5 },
  packName: { ...t.bodyStrong, color: c.ivory },
  link: {
    alignSelf: "flex-start",
    justifyContent: "flex-start",
    gap: space.xs,
    minHeight: 44,
    paddingHorizontal: 0,
  },
  linkText: { ...t.label, color: c.ivory, flexShrink: 1 },
  row: {
    justifyContent: "flex-start",
    gap: space.m,
    minHeight: 44,
    borderRadius: 0,
  },
  rowText: { ...t.bodyStrong, color: c.ivory, ...numerals },
  grow: { flex: 1, minWidth: 0 },
  offer: {
    justifyContent: "flex-start",
    gap: space.m,
    minHeight: 56,
    paddingVertical: space.s,
    borderRadius: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  away: { flexDirection: "row", alignItems: "center" },
  end: { alignItems: "flex-end", gap: 2 },
  lowest: { ...t.label, color: c.green },
  save: { ...t.label, color: c.green },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: c.outline,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { backgroundColor: c.green, borderColor: c.green },
  whole: { width: "100%" },
  bar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.l,
    paddingTop: space.m,
    paddingBottom: space.m,
    backgroundColor: c.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  barPrice: { ...t.title, color: c.ivory, ...numerals },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    borderRadius: radius.l,
    backgroundColor: c.raised,
  },
  step: { minWidth: 44, minHeight: 52, borderRadius: radius.l },
  count: {
    ...t.bodyStrong,
    color: c.ivory,
    minWidth: 20,
    textAlign: "center",
    ...numerals,
  },
  primary: {
    minHeight: 52,
    // Holds "Add to cart" at its largest text size.
    minWidth: 120,
    paddingHorizontal: space.m,
    borderRadius: radius.l,
    backgroundColor: c.green,
  },
  primaryText: { ...t.bodyStrong, color: c.onGreen },
  outline: {
    minHeight: 52,
    paddingHorizontal: space.xl,
    borderRadius: radius.l,
    borderWidth: 1.5,
    borderColor: c.green,
  },
  outlineText: { ...t.bodyStrong, color: c.green },
});
