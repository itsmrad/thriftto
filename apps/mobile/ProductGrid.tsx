import * as Haptics from "expo-haptics";
import { useState } from "react";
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
  shownPrice,
  storeOptions,
} from "./grid";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import { quoteAge } from "./quotes";
import type { StoreResult } from "./search";
import {
  availableQuantity,
  comes,
  laterNow,
  NO_PRICE,
  noneConfirmed,
  notCompared,
  type ProductPacks,
  UNCONFIRMED,
} from "./shopping";
import { GRID_TEXT_SCALE, numerals, radius, space, type as t } from "./tokens";
import { Button, palette as c, Icon, Sheet, StoreDot, StoreMark } from "./ui";

/** Columns that keep the pack chip and ADD on one row without truncating "500 ml". */
export function gridColumns(width: number, fontScale: number) {
  const content = Math.min(width, 680) - 2 * space.m;
  const scale = Math.min(fontScale, GRID_TEXT_SCALE);
  const three = (content - 2 * space.m) / 3;
  const columns = three / scale >= 112 ? 3 : 2;
  return {
    columns,
    tile: Math.floor((content - space.m * (columns - 1)) / columns),
  };
}

const CONTROL_WIDTH = 58;

export function FilterBar({
  sort,
  setSort,
  brand,
  openBrands,
}: {
  sort: Sort;
  setSort: (next: Sort) => void;
  brand: string | undefined;
  openBrands: (() => void) | undefined;
}) {
  return (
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
          onPress={openBrands}
          style={[s.chip, !!brand && s.chipOn]}
        >
          <Text numberOfLines={1} style={[s.chipText, !!brand && s.chipTextOn]}>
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
  return (
    <View
      accessible
      accessibilityLabel="Loading prices"
      accessibilityRole="progressbar"
      style={s.skeletons}
    >
      {Array.from({ length: count }, (_, index) => `tile-${index}`).map(
        (id) => (
          <View key={id} style={{ width }}>
            <View style={s.boneTile} />
            <View style={[s.bone, s.bonePrice]} />
            <View style={[s.bone, s.boneName]} />
            <View style={[s.bone, s.boneMeta]} />
            <View style={[s.bone, s.boneUnit]} />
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
  open: () => void;
  details: () => void;
  step: (line: CartItem, quantity: number) => void;
  refresh: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const k = Math.min(fontScale || 1, GRID_TEXT_SCALE);
  const pack = product.packs[0];
  const first = pack?.items[0];
  if (!pack || !first) return null;
  const low = shownPrice(pack, now, unconfirmed);
  const unsure = !!low && unconfirmed.includes(low.item.provider);
  /** No store has it with quick delivery: the card leads to the stores instead of ADD. */
  const slow = low && comes(low.item);
  const claim = lowestClaim(pack, now, connected, missing, unconfirmed);
  const shown = low?.item ?? first;
  // Only the shown pack's, so + and − never change another pack. They repeat the most recent choice.
  const lines = cartLines(cart, first, pack.pack);
  const last = lines.at(-1);
  /** Its store brings it later now: no more of it at the old quick price. */
  const lastSlow =
    !!laterNow(last, now) ||
    pack.items.some(
      (item) =>
        item.later && `${item.provider}:${item.productId}` === last?.key,
    );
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
  const summary = low
    ? `${price(low.pricePaise)}, ${claim ? `${claim.label.toLowerCase()} ` : ""}on ${store}${slow ? `, ${slow.toLowerCase()}` : ""}${unsure ? `, ${UNCONFIRMED}` : others}${low.mrpPaise ? `, MRP ${price(low.mrpPaise)}` : ""}${unit ? `, ${unit}` : ""}`
    : stale
      ? "price outdated"
      : "out of stock";
  const fixed = (lineHeight: number, lines = 1) => ({
    height: Math.ceil(lineHeight * lines * k),
  });
  return (
    <View style={{ width }}>
      <View style={s.card}>
        <Button
          accessibilityLabel={`${shown.label}, ${pack.pack}, ${summary}${count ? `, ${count} in cart` : inCart && `, ${inCart}`}`}
          accessibilityHint="Shows prices at every store"
          onPress={details}
          style={s.tilePress}
        >
          <ProductImage
            large
            bare
            provider={pack.imageProvider}
            uri={pack.imageUrl}
          />
        </Button>
        <View style={s.bar}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={GRID_TEXT_SCALE}
            style={s.packText}
          >
            {pack.pack}
          </Text>
        </View>
      </View>
      <View style={s.actions}>
        {count > 0 && last ? (
          <View style={[s.control, s.stepper]}>
            <Button
              accessibilityLabel={`Remove one ${last.label}, ${last.pack}`}
              disabled={needsReview(last)}
              hitSlop={{ top: space.s, bottom: space.s }}
              onPress={() => step(last, last.quantity - 1)}
              style={s.stepButton}
            >
              <Icon name="minus" size={14} color={c.onGreen} />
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
              disabled={
                needsReview(last) || last.quantity >= MAX_QUANTITY || lastSlow
              }
              hitSlop={{ top: space.s, bottom: space.s }}
              onPress={() => step(last, last.quantity + 1)}
              style={s.stepButton}
            >
              <Icon name="plus" size={14} color={c.onGreen} />
            </Button>
          </View>
        ) : (
          <Button
            accessibilityLabel={
              stale
                ? `Check prices for ${shown.label}`
                : slow
                  ? `View ${shown.label}, ${slow.toLowerCase()}`
                  : `Add ${shown.label}, ${pack.pack}${options ? `, ${options}` : ""}${inCart && `, ${inCart}`}`
            }
            disabled={!low && !stale}
            onPress={stale ? refresh : slow ? details : open}
            style={[s.control, s.add, !low && !stale && s.addOff]}
          >
            <View style={s.addInner}>
              <Text
                maxFontSizeMultiplier={GRID_TEXT_SCALE}
                style={[
                  s.addText,
                  stale && s.checkText,
                  !low && !stale && s.addTextOff,
                ]}
              >
                {stale ? "CHECK" : slow ? "VIEW" : "ADD"}
              </Text>
              {options && !stale ? (
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={GRID_TEXT_SCALE}
                  style={s.addOptions}
                >
                  {options}
                </Text>
              ) : null}
            </View>
          </Button>
        )}
      </View>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={GRID_TEXT_SCALE}
        style={[s.priceRow, fixed(t.price.lineHeight)]}
      >
        {low ? (
          <>
            <Text style={s.price}>{price(low.pricePaise)}</Text>
            {low.mrpPaise ? (
              <Text style={s.mrp}> {price(low.mrpPaise)}</Text>
            ) : null}
          </>
        ) : (
          <Text style={s.status}>
            {stale ? "Price outdated" : "Out of stock"}
          </Text>
        )}
      </Text>
      <Text
        numberOfLines={2}
        maxFontSizeMultiplier={GRID_TEXT_SCALE}
        style={[s.name, fixed(t.body.lineHeight, 2)]}
      >
        {shown.label}
      </Text>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={GRID_TEXT_SCALE}
        style={[s.meta, fixed(t.caption.lineHeight)]}
      >
        {/* In place of the unit price: ADD has no room for a pack like "500 ml", and a line more would move the grid. */}
        {inCart || unit}
      </Text>
      <View style={[s.metaRow, fixed(t.label.lineHeight)]}>
        {low && <StoreDot provider={low.item.provider} />}
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={GRID_TEXT_SCALE}
          style={s.storeName}
        >
          {store ?? ""}
        </Text>
      </View>
      {/* No line limit: the time is never cut. */}
      {slow && (
        <Text maxFontSizeMultiplier={GRID_TEXT_SCALE} style={s.meta}>
          {slow}
        </Text>
      )}
      {unsure && !noneConfirmed(connected, unconfirmed) ? (
        <Text maxFontSizeMultiplier={GRID_TEXT_SCALE} style={s.meta}>
          {UNCONFIRMED}
        </Text>
      ) : slow ? null : (
        // Always takes its line, so the grid stays put while stores answer.
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={GRID_TEXT_SCALE}
          accessibilityLabel={claim?.label}
          style={[s.meta, s.lowest, fixed(t.caption.lineHeight)]}
        >
          {claim?.short ?? ""}
        </Text>
      )}
      {/* No line limit, so names wrap and are never cut; two lines are held so the grid stays put. */}
      {!!missing.length && (
        <Text
          maxFontSizeMultiplier={GRID_TEXT_SCALE}
          style={[s.meta, { minHeight: fixed(t.caption.lineHeight, 2).height }]}
        >
          {notCompared(missing, true)}
        </Text>
      )}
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
  buy,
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
  buy: (item: ReviewItem) => void;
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
  // One that comes later isn't added: its store opens instead. Never by default beside a quick one.
  const later =
    !wait && (choice === "auto" ? !low : option?.slow) && offer?.later
      ? offer
      : undefined;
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
        later ? (
          <View style={s.footer}>
            <Text style={[s.metaBody, s.grow]}>{comes(later)}</Text>
            <Button
              accessibilityLabel={`Open ${name} on ${STORES[later.provider].name}`}
              onPress={() => {
                close();
                buy(later);
              }}
              style={s.primary}
            >
              <Text style={s.primaryText}>
                Open on {STORES[later.provider].name}
              </Text>
            </Button>
          </View>
        ) : (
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
        )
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
          {only && claim?.all && !options.some((o) => o.slow) ? (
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
        {options.map(({ provider, item, deltaPaise, reason: why, slow }) => {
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
          const timed = slow && reason === why;
          const lead = deltaPaise === 0 ? claim : undefined;
          return (
            <Button
              key={provider}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: !!reason && !timed }}
              accessibilityLabel={`${store}, ${timed ? `${amount}, ${reason?.toLowerCase()}${unchecked ? `, ${UNCONFIRMED}` : ""}, ${age?.label}` : (reason ?? `${amount}, ${unchecked ? `${UNCONFIRMED}, ` : lead ? `${lead.label.toLowerCase()}, ` : deltaPaise && best ? `${delta} more than ${STORES[best.item.provider].name}, ` : ""}in stock, ${age?.label}`)}`}
              disabled={!!reason && !timed}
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
                <Text numberOfLines={timed ? undefined : 1} style={s.meta}>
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
              {(!reason || timed) && (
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
    minHeight: 32,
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
    columnGap: space.s,
    rowGap: space.xl,
    marginTop: space.s,
  },
  bone: { backgroundColor: c.surface, borderRadius: space.xs },
  boneTile: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: radius.m,
    backgroundColor: c.surface,
  },
  bonePrice: { width: "45%", height: t.price.lineHeight, marginTop: 44 },
  boneName: { width: "90%", height: 2 * t.label.lineHeight, marginTop: 4 },
  boneMeta: { width: "70%", height: t.caption.lineHeight, marginTop: 4 },
  boneUnit: { width: "50%", height: t.caption.lineHeight },
  card: {
    borderRadius: radius.m,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.tile,
    overflow: "hidden",
  },
  tilePress: { borderRadius: 0, minWidth: 0, minHeight: 0 },
  bar: {
    height: 36,
    justifyContent: "center",
    paddingLeft: 6,
    paddingRight: CONTROL_WIDTH + 2,
    backgroundColor: c.raised,
  },
  packText: { ...t.label, color: c.ivory },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: -38,
    height: 40,
  },
  control: { width: CONTROL_WIDTH, minWidth: CONTROL_WIDTH, height: 40 },
  add: {
    minHeight: 40,
    borderRadius: radius.s,
    borderWidth: 1.5,
    borderColor: c.green,
    backgroundColor: c.greenSoft,
  },
  addInner: { alignItems: "center" },
  addOff: { borderColor: c.border, backgroundColor: c.surface },
  addText: { ...t.bodyStrong, fontWeight: "700", color: c.green },
  addTextOff: { color: c.muted },
  checkText: { ...t.label, fontWeight: "700" },
  addOptions: { ...t.micro, color: c.muted, marginTop: -2 },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radius.s,
    backgroundColor: c.green,
  },
  stepButton: { flex: 1, minWidth: 0, minHeight: 40, borderRadius: radius.s },
  stepCount: {
    ...t.label,
    fontWeight: "700",
    color: c.onGreen,
    minWidth: 16,
    textAlign: "center",
    ...numerals,
  },
  priceRow: { marginTop: space.s },
  price: { ...t.price, color: c.ivory, ...numerals },
  mrp: {
    ...t.micro,
    color: c.muted,
    textDecorationLine: "line-through",
    ...numerals,
  },
  status: { ...t.meta, color: c.muted },
  name: { ...t.body, color: c.ivory, marginTop: 2 },
  storeName: { ...t.label, color: c.ivory, flexShrink: 1 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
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
