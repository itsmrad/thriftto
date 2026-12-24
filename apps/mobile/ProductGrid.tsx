import * as Haptics from "expo-haptics";
import { useRef, useState } from "react";
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { mediaUrl, type Provider, type ReviewItem, STORES } from "./capture";
import { type CartItem, MAX_QUANTITY, needsReview, paise } from "./cart";
import {
  cartLines,
  lowest,
  lowestClaim,
  productLines,
  SORTS,
  type Sort,
  type Suggestion,
  storeOptions,
} from "./grid";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import { quoteAge } from "./quotes";
import type { StoreResult } from "./search";
import {
  availableQuantity,
  NO_PRICE,
  noneConfirmed,
  notCompared,
  type ProductPacks,
  UNCONFIRMED,
} from "./shopping";
import { GRID_TEXT_SCALE, numerals, radius, space, type as t } from "./tokens";
import { Button, palette as c, Icon, Sheet, StoreDot, StoreMark } from "./ui";

/** The narrowest tile, at normal text, that shows the longest store name whole. */
const NARROWEST = 104;

/** Three columns from a 360 pt screen on, two if the text is larger. */
export function gridColumns(width: number, fontScale: number) {
  const content = Math.min(width, 680) - 2 * space.m;
  const scale = Math.min(fontScale, GRID_TEXT_SCALE);
  const three = (content - 2 * space.m) / 3;
  const columns = three / scale >= NARROWEST ? 3 : 2;
  return {
    columns,
    tile: Math.floor((content - space.m * (columns - 1)) / columns),
  };
}

/** The room of a tile's lines at this text size. A tile that is `tight` has lines more for its names. */
function tileLines(width: number, fontScale: number) {
  const k = Math.min(fontScale || 1, GRID_TEXT_SCALE);
  return {
    /** The tile's width as if the text had its normal size. */
    wide: width / k,
    tight: width / k < NARROWEST,
    room: (style: { lineHeight: number }, count = 1) => ({
      height: Math.ceil(style.lineHeight * count * k),
    }),
  };
}

/** About how wide a price is, in its text's size: a digit or "₹" up to 0.65, the signs between them 0.3. */
const ems = (text: string) =>
  [...text].reduce((sum, sign) => sum + (/[.,]/.test(sign) ? 0.3 : 0.65), 0);

const CHIP = 32;
/** A finger needs 44 pt; these are drawn about 30 high. */
const REACH = { top: 7, bottom: 7 };
/** Plus and minus are 37 wide on a 360 pt phone. */
const SIGN_REACH = { ...REACH, left: space.xs, right: space.xs };

export function FilterBar({
  missing,
  sort,
  setSort,
  brand,
  openBrands,
}: {
  missing: readonly Provider[];
  sort: Sort;
  setSort: (next: Sort) => void;
  brand: string | undefined;
  openBrands: (() => void) | undefined;
}) {
  /** The line on stores left out keeps its room, or the cards would move up as the last store answers. */
  const held = useRef(false);
  if (missing.length) held.current = true;
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.chips}
      >
        {openBrands && (
          <Button
            accessibilityLabel={
              brand ? `Brand: ${brand}. Change brand` : "Filter by brand"
            }
            hitSlop={REACH}
            onPress={openBrands}
            style={[s.chip, !!brand && s.chipOn]}
          >
            <Text
              numberOfLines={1}
              style={[s.chipText, !!brand && s.chipTextOn]}
            >
              {brand ?? "Brand"}
            </Text>
            <Icon name="down" size={14} color={brand ? c.green : c.muted} />
          </Button>
        )}
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Sort"
          style={s.sorts}
        >
          {SORTS.map((option) => (
            <Button
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={`Sort by ${option.toLowerCase()}`}
              accessibilityState={{ checked: option === sort }}
              hitSlop={REACH}
              onPress={() => setSort(option)}
              style={[s.chip, option === sort && s.chipOn]}
            >
              <Text style={[s.chipText, option === sort && s.chipTextOn]}>
                {option}
              </Text>
            </Button>
          ))}
        </View>
      </ScrollView>
      {/* Said once for the whole list. No line limit, so names wrap and are never cut. */}
      {held.current && (
        <Text aria-hidden={!missing.length} style={s.left}>
          {missing.length ? notCompared(missing, true) : " "}
        </Text>
      )}
    </>
  );
}

export function BrandSheet({
  brands,
  brand,
  choose,
  close,
  reduced,
}: {
  brands: { name: string; count: number }[];
  brand: string | undefined;
  choose: (next: string | undefined) => void;
  close: () => void;
  reduced: boolean;
}) {
  return (
    <Sheet
      title="Brand"
      closeLabel="Close brands"
      close={close}
      reduced={reduced}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel="Brand">
        {[{ name: "All brands", count: 0 }, ...brands].map((entry) => {
          const value = entry.count ? entry.name : undefined;
          const on = value === brand;
          return (
            <Button
              key={entry.name}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={
                entry.count ? `${entry.name}, ${entry.count}` : entry.name
              }
              onPress={() => {
                choose(value);
                close();
              }}
              style={s.listRow}
            >
              <Text numberOfLines={1} style={[s.listText, s.grow]}>
                {entry.name}
              </Text>
              {entry.count > 0 && <Text style={s.listMeta}>{entry.count}</Text>}
              <View style={[s.radio, on && s.radioOn]}>
                {on && <Icon name="check" size={14} color={c.onGreen} />}
              </View>
            </Button>
          );
        })}
      </View>
    </Sheet>
  );
}

export function Suggestions({
  items,
  choose,
}: {
  items: Suggestion[];
  choose: (text: string) => void;
}) {
  if (!items.length) return null;
  return (
    <View style={s.suggestions}>
      {items.map((item) => {
        const image =
          typeof item.image === "number"
            ? item.image
            : mediaUrl(item.provider, item.image);
        return (
          <Button
            key={`${item.kind}:${item.text}`}
            accessibilityLabel={`Search for ${item.text}${item.kind === "recent" ? ", recent search" : ""}`}
            onPress={() => choose(item.text)}
            style={s.listRow}
          >
            <View style={s.thumb}>
              {image ? (
                <Image
                  source={typeof image === "number" ? image : { uri: image }}
                  style={s.thumbImage}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <Icon
                  name={item.kind === "recent" ? "clock" : "search"}
                  size={18}
                  color={c.muted}
                />
              )}
            </View>
            <Text numberOfLines={1} style={[s.listText, s.grow]}>
              {item.text}
            </Text>
            <Icon name="arrow" size={16} color={c.muted} />
          </Button>
        );
      })}
    </View>
  );
}

export function GridSkeleton({
  width,
  count,
}: {
  width: number;
  count: number;
}) {
  const { fontScale } = useWindowDimensions();
  const { tight, room } = tileLines(width, fontScale);
  // The sort buttons and the line on stores left out come above the cards, so their room is kept.
  const filters =
    2 * space.s +
    Math.max(CHIP, Math.ceil(t.meta.lineHeight * fontScale)) +
    Math.ceil(t.caption.lineHeight * fontScale) +
    space.s;
  return (
    <View
      accessible
      accessibilityLabel="Loading prices"
      accessibilityRole="progressbar"
      style={[s.skeletons, { marginTop: filters }]}
    >
      {Array.from({ length: count }, (_, index) => `tile-${index}`).map(
        (id) => (
          <View key={id} style={{ width }}>
            <View style={s.card}>
              <View style={s.boneTile} />
            </View>
            <View style={[s.boneLine, s.priceRow, room(t.price)]}>
              <View style={[s.bone, s.bonePrice]} />
            </View>
            <View style={[s.boneLine, room(t.meta, tight ? 3 : 2)]}>
              <View style={[s.bone, s.boneName]} />
            </View>
            <View style={[s.boneLine, room(t.caption)]}>
              <View style={[s.bone, s.bonePack]} />
            </View>
            <View style={[s.boneLine, room(t.caption, tight ? 2 : 1)]}>
              <View style={[s.bone, s.boneStore]} />
            </View>
          </View>
        ),
      )}
    </View>
  );
}

export function ProductTile({
  product,
  cart,
  connected,
  unconfirmed,
  missing,
  now,
  width,
  sort,
  open,
  details,
  step,
  refresh,
}: {
  product: ProductPacks;
  cart: readonly CartItem[];
  connected: readonly Provider[];
  unconfirmed: readonly Provider[];
  missing: readonly Provider[];
  now: Date;
  width: number;
  sort: Sort;
  open: () => void;
  details: () => void;
  step: (line: CartItem, quantity: number) => void;
  refresh: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  // Every line keeps its room, so the grid stays put while stores answer.
  const { wide, tight, room } = tileLines(width, fontScale);
  const pack = product.packs[0];
  const first = pack?.items[0];
  if (!pack || !first) return null;
  const best = lowest(pack, now, unconfirmed);
  const low = best ?? lowest(pack, now, []);
  const unsure = !!low && !best;
  const claim = lowestClaim(pack, now, connected, missing, unconfirmed);
  const shown = low?.item ?? first;
  // Only the shown pack's, so + and − never change another pack. They repeat the most recent choice.
  const lines = cartLines(cart, first, pack.pack);
  const last = lines.at(-1);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  // With ADD, the card says so if another pack of it is in the cart.
  const otherLines = count ? [] : productLines(cart, product);
  const otherPacks = [...new Set(otherLines.map((l) => l.pack.toLowerCase()))];
  const inCart =
    otherPacks.length > 1
      ? `${otherLines.reduce((sum, line) => sum + line.quantity, 0)} in cart`
      : otherPacks[0]
        ? `${otherPacks[0]} in cart`
        : "";
  const store = low && STORES[low.item.provider].name;
  const stale = !low && pack.items.some((item) => item.available);
  const unit = low?.unit?.label ?? "";
  const options =
    product.packs.length > 1 ? `${product.packs.length} options` : "";
  const others = low?.others
    ? `, ${low.others} more store${low.others === 1 ? "" : "s"}`
    : "";
  const cost = low ? price(low.pricePaise) : "";
  const mrp = low?.mrpPaise ? price(low.mrpPaise) : "";
  const summary = low
    ? `${cost}, ${claim ? `${claim.label.toLowerCase()} ` : ""}on ${store}${unsure ? `, ${UNCONFIRMED}` : others}${mrp && `, MRP ${mrp}`}${unit ? `, ${unit}` : ""}`
    : stale
      ? "price outdated"
      : "out of stock";
  // Whole or not at all: a price cut half-way reads as another one.
  const mrpFits =
    ems(cost) * t.price.fontSize + ems(`.${mrp}`) * t.micro.fontSize <= wide;
  // Never both: a price that may be for another area is not called the lowest.
  const badge =
    claim?.short ??
    (unsure && !noneConfirmed(connected, unconfirmed) ? UNCONFIRMED : "");
  const nameLines = tight ? 3 : 2;
  return (
    <View style={{ width }}>
      <View>
        <Button
          accessibilityLabel={`${shown.label}, ${pack.pack}, ${summary}${count ? `, ${count} in cart` : inCart && `, ${inCart}`}`}
          accessibilityHint="Shows prices at every store"
          onPress={details}
          style={s.card}
        >
          <ProductImage
            large
            bare
            wide
            raised={count > 0}
            provider={pack.imageProvider}
            uri={pack.imageUrl}
          />
        </Button>
        {!!badge && (
          <View pointerEvents="none" style={s.badge}>
            {/* No line limit, so the words wrap and are never cut. */}
            <Text
              maxFontSizeMultiplier={GRID_TEXT_SCALE}
              accessibilityLabel={claim?.label}
              style={s.badgeText}
            >
              {badge}
            </Text>
          </View>
        )}
        {count > 0 && last ? (
          <View style={[s.control, s.stepper]}>
            <Button
              accessibilityLabel={`Remove one ${last.label}, ${last.pack}`}
              disabled={needsReview(last)}
              hitSlop={SIGN_REACH}
              onPress={() => step(last, last.quantity - 1)}
              style={s.stepButton}
            >
              <Icon name="minus" size={16} color={c.onGreen} />
            </Button>
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={`${count} in cart`}
              maxFontSizeMultiplier={GRID_TEXT_SCALE}
              style={s.stepCount}
            >
              {count}
            </Text>
            <Button
              accessibilityLabel={`Add one more ${last.label}, ${last.pack}, ${last.pinned ? STORES[last.provider].name : "auto-adjust"}`}
              disabled={needsReview(last) || last.quantity >= MAX_QUANTITY}
              hitSlop={SIGN_REACH}
              onPress={() => step(last, last.quantity + 1)}
              style={s.stepButton}
            >
              <Icon name="plus" size={16} color={c.onGreen} />
            </Button>
          </View>
        ) : (
          <Button
            accessibilityLabel={
              stale
                ? `Check prices for ${shown.label}`
                : `Add ${shown.label}, ${pack.pack}${options ? `, ${options}` : ""}${inCart && `, ${inCart}`}`
            }
            disabled={!low && !stale}
            hitSlop={REACH}
            onPress={stale ? refresh : open}
            style={[s.control, s.add, !low && !stale && s.addOff]}
          >
            <Text
              maxFontSizeMultiplier={GRID_TEXT_SCALE}
              style={[s.addText, !low && !stale && s.addTextOff]}
            >
              {stale ? "CHECK" : "ADD"}
            </Text>
          </Button>
        )}
      </View>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={GRID_TEXT_SCALE}
        style={[s.priceRow, room(t.price)]}
      >
        {low ? (
          <>
            <Text style={s.price}>{cost}</Text>
            {!!mrp && mrpFits && <Text style={s.mrp}> {mrp}</Text>}
          </>
        ) : (
          <Text style={s.status}>
            {stale ? "Price outdated" : "Out of stock"}
          </Text>
        )}
      </Text>
      {/* Another pack in the cart takes the name's last line, so no row gets higher and neither pack is cut. */}
      <View style={room(t.meta, nameLines)}>
        <Text
          numberOfLines={inCart ? nameLines - 1 : nameLines}
          maxFontSizeMultiplier={GRID_TEXT_SCALE}
          style={s.name}
        >
          {shown.label}
        </Text>
        {!!inCart && (
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={GRID_TEXT_SCALE}
            style={s.meta}
          >
            {inCart}
          </Text>
        )}
      </View>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={GRID_TEXT_SCALE}
        style={[s.meta, room(t.caption)]}
      >
        <Text style={s.packText}>{pack.pack}</Text>
        {!!options && <Text> · {options}</Text>}
      </Text>
      {sort === "Unit price" && (
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={GRID_TEXT_SCALE}
          style={[s.meta, room(t.caption)]}
        >
          {unit}
        </Text>
      )}
      <View style={[s.metaRow, room(t.caption, tight ? 2 : 1)]}>
        {low && <StoreDot provider={low.item.provider} />}
        <Text
          numberOfLines={tight ? 2 : 1}
          maxFontSizeMultiplier={GRID_TEXT_SCALE}
          style={s.storeName}
        >
          {store ?? ""}
        </Text>
      </View>
    </View>
  );
}

type Choice = "auto" | Provider;

export function AddSheet({
  product,
  cart,
  connected,
  elsewhere = [],
  unconfirmed,
  missing,
  results,
  counts,
  now,
  reduced,
  close,
  add,
}: {
  product: ProductPacks;
  cart: readonly CartItem[];
  connected: readonly Provider[];
  elsewhere?: readonly Provider[];
  unconfirmed: readonly Provider[];
  missing: readonly Provider[];
  /** What each store answered in this search. */
  results: Partial<Record<Provider, StoreResult | "loading">>;
  /** False for an offer from before, which the sheet may still show. */
  counts: (item: ReviewItem) => boolean;
  now: Date;
  reduced: boolean;
  close: () => void;
  add: (item: ReviewItem, quantity: number, pinned: boolean) => void;
}) {
  const [size, setSize] = useState(product.packs[0]?.pack);
  const [chosen, setChoice] = useState<Choice>("auto");
  const [quantity, setQuantity] = useState(1);
  if (!size) return null;
  // By name: a store that answers late can change the order. Only the user's tap changes the pack or a chosen store.
  const listed = product.packs.find((entry) => entry.pack === size);
  const pack = listed ?? { pack: size, items: [] };
  const packs = listed ? product.packs : [...product.packs, pack];
  const best = lowest(pack, now, unconfirmed);
  const low = best ?? lowest(pack, now, []);
  const unsure = !!low && !best;
  const claim = lowestClaim(pack, now, connected, missing, unconfirmed);
  const labelled = !noneConfirmed(connected, unconfirmed);
  const options = storeOptions(pack, connected, unconfirmed, cart, now);
  const selectable = options.filter((o) => !o.reason);
  const only = selectable.length === 1 ? selectable[0]?.provider : undefined;
  const choice: Choice = chosen === "auto" ? (only ?? chosen) : chosen;
  const photo = pack.imageUrl
    ? pack
    : product.packs.find((entry) => entry.imageUrl);
  const option = options.find((o) => o.provider === choice);
  const offer = choice === "auto" ? (low?.item ?? pack.items[0]) : option?.item;
  const checking =
    chosen === "auto"
      ? Object.values(results).includes("loading")
      : results[chosen] === "loading";
  const wait =
    offer && counts(offer)
      ? undefined
      : checking
        ? "Checking price"
        : "No price now";
  const picked =
    wait || option?.reason ? undefined : choice === "auto" ? low?.item : offer;
  const limit = picked ? availableQuantity(cart, picked) : 0;
  const count = wait ? quantity : Math.max(0, Math.min(quantity, limit));
  const name =
    (low?.item ?? pack.items[0] ?? product.packs[0]?.items[0])?.label ?? "";
  const total = wait ?? (picked ? price(paise(picked.priceInr) * count) : "—");
  const where = choice === "auto" ? "auto-adjust" : STORES[choice].name;
  return (
    <Sheet
      title="Add to cart"
      closeLabel="Close"
      close={close}
      reduced={reduced}
      footer={
        <View style={s.footer}>
          <View style={s.stepperLarge}>
            <Button
              accessibilityLabel="Decrease quantity"
              disabled={count <= 1}
              onPress={() => setQuantity(count - 1)}
              style={s.stepLarge}
            >
              <Icon name="minus" size={16} color={c.ivory} />
            </Button>
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={`Quantity ${count}`}
              style={s.stepLargeCount}
            >
              {count}
            </Text>
            <Button
              accessibilityLabel="Increase quantity"
              disabled={count >= limit}
              onPress={() => setQuantity(count + 1)}
              style={s.stepLarge}
            >
              <Icon name="plus" size={16} color={c.ivory} />
            </Button>
          </View>
          <Button
            accessibilityLabel={`Add ${count} ${name}, ${pack.pack}, ${where}, ${total}`}
            disabled={!picked || count < 1}
            onPress={() => {
              if (!picked) return;
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              ).catch(() => undefined);
              add(picked, count, chosen !== "auto");
              close();
            }}
            style={s.primary}
          >
            <Text style={s.primaryText}>{wait ?? `Add · ${total}`}</Text>
          </Button>
        </View>
      }
    >
      <View style={s.hero}>
        <View style={s.heroPhoto}>
          <ProductImage
            large
            provider={photo?.imageProvider}
            uri={photo?.imageUrl}
          />
        </View>
        <View style={s.grow}>
          <Text accessibilityRole="header" numberOfLines={3} style={s.title}>
            {name}
          </Text>
          <Text style={s.metaBody}>{pack.pack}</Text>
          {only && claim?.all ? (
            <Text style={s.heroPrice}>Only on {STORES[only].name}</Text>
          ) : low ? (
            <Text style={s.heroPrice}>From {price(low.pricePaise)}</Text>
          ) : null}
          {unsure && <Text style={s.metaBody}>{UNCONFIRMED}</Text>}
          {!!missing.length && (
            <Text style={s.metaBody}>{notCompared(missing)}</Text>
          )}
        </View>
      </View>
      {packs.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="radiogroup"
          accessibilityLabel="Pack size"
          contentContainerStyle={s.chips}
        >
          {packs.map((entry) => (
            <Button
              key={entry.pack}
              accessibilityRole="radio"
              accessibilityLabel={entry.pack}
              accessibilityState={{ checked: entry === pack }}
              onPress={() => {
                setSize(entry.pack);
                setChoice("auto");
              }}
              style={[s.chip, entry === pack && s.chipOn]}
            >
              <Text style={[s.chipText, entry === pack && s.chipTextOn]}>
                {entry.pack}
              </Text>
            </Button>
          ))}
        </ScrollView>
      )}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Buy from"
        style={s.choices}
      >
        {!only && (
          <Button
            accessibilityRole="radio"
            accessibilityState={{ checked: choice === "auto", disabled: !low }}
            accessibilityLabel={`Auto-adjust${low ? `, from ${price(low.pricePaise)}` : ""}`}
            disabled={!low}
            onPress={() => setChoice("auto")}
            style={[s.option, choice === "auto" && s.optionOn]}
          >
            <View style={[s.radio, choice === "auto" && s.radioOn]}>
              {choice === "auto" && (
                <Icon name="check" size={14} color={c.onGreen} />
              )}
            </View>
            <View style={s.grow}>
              <Text numberOfLines={1} style={s.optionTitle}>
                Auto-adjust
              </Text>
            </View>
            <View style={s.end}>
              <Text style={s.optionPrice}>
                {low ? price(low.pricePaise) : "—"}
              </Text>
            </View>
          </Button>
        )}
        {options.map(({ provider, item, deltaPaise, reason: why }) => {
          const store = STORES[provider].name;
          const reason = elsewhere.includes(provider)
            ? NO_PRICE
            : !item && missing.includes(provider)
              ? "Not compared"
              : why;
          const on = choice === provider;
          const age = item && quoteAge(item.observedAt, now);
          const unchecked = unconfirmed.includes(provider);
          const amount = item && price(paise(item.priceInr));
          const delta =
            deltaPaise === undefined
              ? ""
              : deltaPaise === 0
                ? ""
                : `+${price(deltaPaise)}`;
          const lead = deltaPaise === 0 ? claim : undefined;
          return (
            <Button
              key={provider}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: !!reason }}
              accessibilityLabel={`${store}, ${reason ?? `${amount}, ${unchecked ? `${UNCONFIRMED}, ` : lead ? `${lead.label.toLowerCase()}, ` : deltaPaise && best ? `${delta} more than ${STORES[best.item.provider].name}, ` : ""}in stock, ${age?.label}`}`}
              disabled={!!reason}
              onPress={() => setChoice(provider)}
              style={[s.option, on && s.optionOn]}
            >
              <View style={[s.radio, on && s.radioOn]}>
                {on && <Icon name="check" size={14} color={c.onGreen} />}
              </View>
              <StoreMark small provider={provider} />
              <View style={s.grow}>
                <Text numberOfLines={1} style={s.optionTitle}>
                  {store}
                </Text>
                <Text numberOfLines={1} style={s.meta}>
                  {reason ??
                    `In stock · ${age?.label.replace("Seen ", "") ?? ""}`}
                </Text>
                {item && unchecked && labelled && (
                  <Text style={s.meta}>{UNCONFIRMED}</Text>
                )}
                {lead && !lead.all && (
                  <Text style={[s.meta, s.lowest]}>{lead.label}</Text>
                )}
              </View>
              {!reason && (
                <View style={s.end}>
                  <Text style={s.optionPrice}>{amount}</Text>
                  <Text style={[s.meta, lead && s.lowest]}>
                    {lead?.all ? lead.label : delta}
                  </Text>
                </View>
              )}
            </Button>
          );
        })}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  chips: { gap: space.s, paddingVertical: space.s },
  sorts: { flexDirection: "row", gap: space.s },
  chip: {
    minHeight: CHIP,
    minWidth: 0,
    gap: space.xs,
    paddingHorizontal: space.m,
    borderRadius: radius.s,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.ink,
  },
  chipOn: { backgroundColor: c.raised, borderColor: c.ivory },
  chipText: { ...t.meta, color: c.ivory },
  chipTextOn: { fontWeight: "600" },
  listRow: {
    justifyContent: "flex-start",
    gap: space.m,
    minHeight: 56,
    paddingVertical: space.s,
    borderRadius: 0,
  },
  listText: { ...t.body, color: c.ivory },
  listMeta: { ...t.meta, color: c.muted, ...numerals },
  suggestions: { marginTop: space.s },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: radius.s,
    backgroundColor: c.tile,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  thumbImage: { width: 32, height: 32 },
  skeletons: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.m,
    rowGap: space.s,
  },
  bone: { flex: 1, backgroundColor: c.press, borderRadius: space.xs },
  // As high as a tile's picture.
  boneTile: { width: "100%", aspectRatio: 1.25 },
  boneLine: { paddingTop: space.xs },
  bonePrice: { width: "45%" },
  boneName: { width: "90%" },
  bonePack: { width: "40%" },
  boneStore: { width: "60%" },
  left: { ...t.caption, color: c.muted, marginBottom: space.s },
  card: {
    minWidth: 0,
    minHeight: 0,
    borderRadius: radius.m,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.tile,
    overflow: "hidden",
  },
  badge: {
    position: "absolute",
    top: space.xs,
    left: space.xs,
    maxWidth: "90%",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.s,
    backgroundColor: c.pack,
  },
  badgeText: { ...t.micro, fontWeight: "600", color: c.onpack },
  control: {
    position: "absolute",
    right: space.xs,
    bottom: space.xs,
    minHeight: 30,
    borderRadius: radius.s,
    borderCurve: "continuous",
  },
  add: {
    minWidth: 48,
    paddingHorizontal: space.s,
    borderWidth: 1,
    borderColor: c.green,
    backgroundColor: c.greenSoft,
  },
  // Whole, or the picture would shine through.
  addOff: { borderColor: c.border, opacity: 1 },
  addText: { ...t.label, fontWeight: "700", color: c.green },
  addTextOff: { color: c.muted },
  // As wide as the picture, so both signs have room for a finger.
  stepper: {
    left: space.xs,
    flexDirection: "row",
    alignItems: "center",
    // Seen in dark, where it is white on a white photo.
    borderWidth: 1,
    borderColor: c.onGreen,
    backgroundColor: c.green,
  },
  stepButton: { flex: 1, minWidth: 0, minHeight: 30, borderRadius: radius.s },
  stepCount: {
    ...t.bodyStrong,
    color: c.onGreen,
    minWidth: 20,
    textAlign: "center",
    ...numerals,
  },
  priceRow: { marginTop: space.xs },
  price: { ...t.price, color: c.ivory, ...numerals },
  mrp: {
    ...t.micro,
    color: c.muted,
    textDecorationLine: "line-through",
    ...numerals,
  },
  status: { ...t.meta, color: c.muted },
  name: { ...t.meta, color: c.ivory },
  packText: { fontWeight: "600", color: c.ivory },
  storeName: { ...t.caption, color: c.ivory, flexShrink: 1 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  meta: { ...t.caption, color: c.muted, flexShrink: 1 },
  metaBody: { ...t.meta, color: c.muted },
  lowest: { color: c.green, fontWeight: "600" },
  heroPrice: { ...t.bodyStrong, color: c.ivory, marginTop: space.xs },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingTop: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  stepperLarge: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    borderRadius: radius.m,
    backgroundColor: c.raised,
  },
  stepLarge: { minWidth: 44, minHeight: 48, borderRadius: radius.m },
  stepLargeCount: {
    ...t.title,
    color: c.ivory,
    minWidth: 20,
    textAlign: "center",
    ...numerals,
  },
  primary: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.m,
    backgroundColor: c.green,
    paddingHorizontal: space.l,
  },
  primaryText: { ...t.title, color: c.onGreen, ...numerals },
  hero: { flexDirection: "row", alignItems: "center", gap: space.l },
  heroPhoto: { width: 96 },
  title: { ...t.title, color: c.ivory },
  choices: { gap: space.s, marginTop: space.s },
  option: {
    justifyContent: "flex-start",
    gap: space.m,
    minHeight: 64,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderRadius: radius.m,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  optionOn: { borderColor: c.green, backgroundColor: c.greenSoft },
  optionTitle: { ...t.bodyStrong, color: c.ivory },
  optionPrice: { ...t.bodyStrong, color: c.ivory, ...numerals },
  end: { alignItems: "flex-end", gap: 2 },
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
});
