import { useRef, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { type Provider, type ReviewItem, STORES } from "./capture";
import { type CartItem, MAX_QUANTITY, needsReview, paise } from "./cart";
import { cartLines, current, lowest, lowestClaim, shownPrice } from "./grid";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import { alternative, quoteAge, rankedPacks, unitPrice } from "./quotes";
import type { StoreResult } from "./search";
import {
  availableQuantity,
  comes,
  NO_PRICE,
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
  /** What each store answered in this search. */
  results: Partial<Record<Provider, StoreResult | "loading">>;
  reduced: boolean;
  buy: (item: ReviewItem) => void;
  /** False when it was refused. */
  add: (item: ReviewItem, count: number) => boolean;
  step: (line: CartItem, quantity: number) => void;
};

/** As in the cart: an offer's `id` changes each time its store is read. */
const keyOf = (item: ReviewItem) => `${item.provider}:${item.productId}`;
const size = (pack: string) => pack.toLowerCase().replace(/\s/g, "");

/** Full-page product view: photo, packs, every store's price and a sticky add bar. */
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
    stale || item.later || (offer && !item.available)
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
  /** It isn't added: its store opens instead. */
  const slow = !gone && comes(item);
  const unsure = (entry: ReviewItem) => unconfirmed.includes(entry.provider);
  const allUnsure = product.packs.every((pack) => pack.items.every(unsure));
  const best = lowest(group, now, unconfirmed)?.pricePaise;
  const claim = lowestClaim(group, now, connected, missing, unconfirmed);
  const savings =
    Math.max(
      0,
      ...group.items
        .filter(
          (entry) => !entry.later && current(entry, now) && !unsure(entry),
        )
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
          <Text numberOfLines={1} style={s.topTitle}>
            {item.label}
          </Text>
        </View>
        <ScrollView contentContainerStyle={s.scroll}>
          <View style={s.photo}>
            <View style={s.photoInner}>
              <ProductImage
                large
                bare
                provider={item.imageUrl ? item.provider : group.imageProvider}
                uri={item.imageUrl ?? group.imageUrl}
              />
            </View>
          </View>
          <View style={s.body}>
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
            {slow && <Text style={s.meta}>{slow}</Text>}
          </View>
          {packs.length > 1 && (
            <>
              <View style={s.divider} />
              <View style={s.section}>
                <Text accessibilityRole="header" style={s.heading}>
                  Select unit
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Choose pack size"
                  contentContainerStyle={s.packs}
                >
                  {packs.map((pack) => {
                    const from = shownPrice(pack, now, unconfirmed);
                    const low = from && !unsure(from.item);
                    const mark = from && comes(from.item);
                    return (
                      <Button
                        key={pack.pack}
                        accessibilityRole="radio"
                        accessibilityLabel={`${pack.pack}, ${from ? price(from.pricePaise) : "No fresh price"}${mark ? `, ${mark.toLowerCase()}` : ""}${from && !low && !allUnsure ? `, ${UNCONFIRMED}` : ""}`}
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
                        {mark && <Text style={s.meta}>{mark}</Text>}
                        {from && !low && !allUnsure && (
                          <Text style={s.meta}>{UNCONFIRMED}</Text>
                        )}
                      </Button>
                    );
                  })}
                </ScrollView>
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
                      <Text style={s.rowText}>
                        {price(paise(entry.priceInr))}
                      </Text>
                    </Button>
                  ))}
              </View>
            </>
          )}
          <View style={s.divider} />
          <View style={s.section}>
            <Text accessibilityRole="header" style={s.heading}>
              Prices at your stores
            </Text>
            {!!missing.length && (
              <Text style={s.meta}>{notCompared(missing)}</Text>
            )}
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
                    !entry.later &&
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
            {connected
              .filter((provider) => elsewhere.includes(provider))
              .map((provider) => (
                <View
                  key={provider}
                  accessible
                  accessibilityLabel={`${STORES[provider].name}, ${NO_PRICE}`}
                  style={[s.offer, s.away]}
                >
                  <StoreMark provider={provider} size={36} />
                  <View style={s.grow}>
                    <Text style={s.rowText}>{STORES[provider].name}</Text>
                    <Text style={s.meta}>{NO_PRICE}</Text>
                  </View>
                </View>
              ))}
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
              !slow &&
              !unsure(item) &&
              value === best && (
                <Text style={s.save}>
                  Save {price(savings)} vs the most expensive store
                </Text>
              )}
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
            <Text numberOfLines={1} style={s.meta}>
              {group.pack} · {name}
            </Text>
            {slow && <Text style={s.meta}>{slow}</Text>}
          </View>
          {stale ? (
            <Button
              accessibilityLabel="Re-check prices"
              style={s.outline}
              onPress={() => {
                close();
                refresh();
              }}
            >
              <Text style={s.outlineText}>Re-check</Text>
            </Button>
          ) : slow ? (
            <Button
              accessibilityLabel={`Open ${item.label} on ${name}`}
              style={s.primary}
              onPress={() => {
                close();
                buy(item);
              }}
            >
              <Text maxFontSizeMultiplier={1.2} style={s.primaryText}>
                Open on {name}
              </Text>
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
                style={s.primary}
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
  const stock = item.available ? (comes(item) ?? "In stock") : "Out of stock";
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
      <StoreMark provider={item.provider} size={36} />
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
  topTitle: { ...t.label, color: c.ivory, flex: 1, marginRight: space.l },
  scroll: { paddingBottom: space.xl },
  photo: {
    marginHorizontal: space.l,
    paddingVertical: space.s,
    borderRadius: radius.l,
    overflow: "hidden",
    backgroundColor: c.tile,
    alignItems: "center",
  },
  photoInner: { width: "66%" },
  body: { paddingHorizontal: space.l, paddingTop: space.l, gap: space.xs },
  name: { ...t.heading, color: c.ivory },
  amount: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: space.s,
    marginTop: space.s,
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
  divider: { height: space.s, backgroundColor: c.band, marginTop: space.l },
  section: { paddingHorizontal: space.l, paddingTop: space.l, gap: space.m },
  heading: { ...t.title, color: c.ivory },
  packs: { gap: space.s },
  pack: {
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 2,
    minWidth: 96,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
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
    minHeight: 40,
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
    minHeight: 64,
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
  bar: {
    flexDirection: "row",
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
    minHeight: 48,
    borderRadius: radius.m,
    backgroundColor: c.raised,
  },
  step: { minWidth: 40, minHeight: 48, borderRadius: radius.m },
  count: {
    ...t.bodyStrong,
    color: c.ivory,
    minWidth: 20,
    textAlign: "center",
    ...numerals,
  },
  primary: {
    minHeight: 48,
    // Holds "Add to cart" at its largest text size.
    minWidth: 120,
    paddingHorizontal: space.m,
    borderRadius: radius.m,
    backgroundColor: c.green,
  },
  primaryText: { ...t.bodyStrong, color: c.onGreen },
  outline: {
    minHeight: 48,
    paddingHorizontal: space.l,
    borderRadius: radius.m,
    borderWidth: 1.5,
    borderColor: c.green,
  },
  outlineText: { ...t.bodyStrong, color: c.green },
});
