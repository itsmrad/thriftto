import * as Haptics from "expo-haptics";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { type Provider, type ReviewItem, STORES } from "./capture";
import { type CartItem, MAX_QUANTITY, needsReview, paise } from "./cart";
import { cartLines, lowest, SORTS, type Sort, storeOptions } from "./grid";
import { ProductImage } from "./ProductImage";
import { price } from "./products";
import { quoteAge } from "./quotes";
import { availableQuantity, type ProductPacks } from "./shopping";
import { Button, palette as c, design, Icon, Sheet, StoreMark } from "./ui";

export function SortChips({
  value,
  change,
}: {
  value: Sort;
  change: (next: Sort) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel="Sort results"
      contentContainerStyle={s.chips}
    >
      {SORTS.map((sort) => (
        <Button
          key={sort}
          accessibilityRole="radio"
          accessibilityLabel={`Sort by ${sort.toLowerCase()}${sort === "Relevance" ? "" : ", lowest first"}`}
          accessibilityState={{ checked: sort === value }}
          onPress={() => change(sort)}
          style={[s.chip, sort === value && s.chipOn]}
        >
          <Text style={[s.chipText, sort === value && s.chipTextOn]}>
            {sort}
          </Text>
        </Button>
      ))}
    </ScrollView>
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
          <View key={id} style={[s.card, { width }]}>
            <View style={s.boneTile} />
            <View style={[s.bone, { width: "45%", height: 14 }]} />
            <View style={[s.bone, { width: "90%" }]} />
            <View style={[s.bone, { width: "70%" }]} />
          </View>
        ),
      )}
    </View>
  );
}

/** The newest cart line for this product (any pack): + and − repeat the last choice. */
function productLines(cart: readonly CartItem[], product: ProductPacks) {
  const lines = new Set(
    product.packs.flatMap((pack) =>
      pack.items[0] ? cartLines(cart, pack.items[0], pack.pack) : [],
    ),
  );
  return cart.filter((entry) => lines.has(entry));
}

export function ProductTile({
  product,
  cart,
  now,
  width,
  open,
  details,
  step,
  refresh,
}: {
  product: ProductPacks;
  cart: readonly CartItem[];
  now: Date;
  width: number;
  open: () => void;
  details: () => void;
  step: (line: CartItem, quantity: number) => void;
  refresh: () => void;
}) {
  const pack = product.packs[0];
  const first = pack?.items[0];
  if (!pack || !first) return null;
  const low = lowest(pack, now);
  const shown = low?.item ?? first;
  const lines = productLines(cart, product);
  const last = lines.at(-1);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const store = low && STORES[low.item.provider].name;
  const stale = !low && pack.items.some((item) => item.available);
  const summary = low
    ? `lowest ${price(low.pricePaise)} on ${store}${low.others ? `, ${low.others} more store${low.others === 1 ? "" : "s"}` : ""}${low.unit ? `, ${low.unit.label}` : ""}`
    : stale
      ? "prices older than 30 minutes"
      : "out of stock";
  return (
    <View style={[s.card, { width }]}>
      <Button
        accessibilityLabel={`${shown.label}, ${pack.pack}, ${summary}${count ? `, ${count} in cart` : ""}`}
        accessibilityHint="Opens price details"
        onPress={details}
        style={s.tileButton}
      >
        <ProductImage large uri={pack.imageUrl ?? shown.imageUrl} />
      </Button>
      <View style={s.overlap}>
        {count > 0 && last ? (
          <View style={s.stepper}>
            <Button
              accessibilityLabel={`Remove one ${last.label}, ${last.pack}`}
              disabled={needsReview(last)}
              onPress={() => step(last, last.quantity - 1)}
              style={s.stepButton}
            >
              <Text maxFontSizeMultiplier={1.6} style={s.stepText}>
                −
              </Text>
            </Button>
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={`${count} in cart`}
              maxFontSizeMultiplier={1.6}
              style={s.stepText}
            >
              {count}
            </Text>
            <Button
              accessibilityLabel={`Add one more ${last.label}, ${last.pack}, ${last.pinned ? STORES[last.provider].name : "auto-adjust"}`}
              disabled={needsReview(last) || last.quantity >= MAX_QUANTITY}
              onPress={() => step(last, last.quantity + 1)}
              style={s.stepButton}
            >
              <Text maxFontSizeMultiplier={1.6} style={s.stepText}>
                +
              </Text>
            </Button>
          </View>
        ) : (
          <Button
            accessibilityLabel={
              stale
                ? `Re-check prices for ${shown.label}`
                : `Add ${shown.label}, ${pack.pack}. Choose auto-adjust or a store`
            }
            disabled={!low && !stale}
            onPress={stale ? refresh : open}
            style={s.add}
          >
            <Text maxFontSizeMultiplier={1.6} style={s.addText}>
              {stale ? "CHECK" : "ADD"}
            </Text>
          </Button>
        )}
      </View>
      <View style={s.packRow}>
        <Text maxFontSizeMultiplier={1.6} style={s.pack}>
          {pack.pack}
        </Text>
        {product.packs.length > 1 && (
          <Text style={s.options}>{product.packs.length} options</Text>
        )}
      </View>
      <View style={s.priceRow}>
        <Text style={s.price}>{low ? price(low.pricePaise) : "—"}</Text>
        {low?.mrpPaise && <Text style={s.mrp}>{price(low.mrpPaise)}</Text>}
      </View>
      <Text numberOfLines={3} style={s.name}>
        {shown.label}
      </Text>
      <Text style={[s.meta, low && s.lowest]}>
        {low
          ? `Lowest on ${store}${low.others ? ` · +${low.others} store${low.others === 1 ? "" : "s"}` : ""}`
          : stale
            ? "Prices older than 30 min"
            : "Out of stock"}
      </Text>
      {low?.unit && <Text style={s.meta}>{low.unit.label}</Text>}
    </View>
  );
}

type Choice = "auto" | Provider;

export function AddSheet({
  product,
  cart,
  connected,
  now,
  reduced,
  close,
  add,
}: {
  product: ProductPacks;
  cart: readonly CartItem[];
  connected: readonly Provider[];
  now: Date;
  reduced: boolean;
  close: () => void;
  add: (item: ReviewItem, quantity: number, pinned: boolean) => void;
}) {
  const [packIndex, setPackIndex] = useState(0);
  const [choice, setChoice] = useState<Choice>("auto");
  const [quantity, setQuantity] = useState(1);
  const pack = product.packs[packIndex] ?? product.packs[0];
  const low = pack && lowest(pack, now);
  if (!pack) return null;
  const options = storeOptions(pack, connected, cart, now);
  const picked =
    choice === "auto"
      ? low?.item
      : options.find((o) => o.provider === choice && !o.reason)?.item;
  const limit = picked ? availableQuantity(cart, picked) : 0;
  const count = Math.max(0, Math.min(quantity, limit));
  const name = (low?.item ?? pack.items[0])?.label ?? "";
  const total = picked ? price(paise(picked.priceInr) * count) : "—";
  const where =
    choice === "auto" ? "auto-adjust" : STORES[choice as Provider].name;
  return (
    <Sheet
      title="Add to cart"
      closeLabel="Close add to cart"
      close={close}
      reduced={reduced}
      footer={
        <View style={s.footer}>
          <View style={s.stepperLarge}>
            <Button
              accessibilityLabel="Decrease quantity"
              disabled={count <= 1}
              onPress={() => setQuantity(count - 1)}
              style={s.stepButton}
            >
              <Text style={s.stepText}>−</Text>
            </Button>
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={`Quantity ${count}`}
              style={s.stepText}
            >
              {count}
            </Text>
            <Button
              accessibilityLabel="Increase quantity"
              disabled={count >= limit}
              onPress={() => setQuantity(count + 1)}
              style={s.stepButton}
            >
              <Text style={s.stepText}>+</Text>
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
              add(picked, count, choice !== "auto");
              close();
            }}
            style={s.primary}
          >
            <Text style={s.primaryText}>Add to cart · {total}</Text>
          </Button>
        </View>
      }
    >
      <View style={s.heading}>
        <ProductImage uri={pack.imageUrl ?? low?.item.imageUrl} />
        <View style={s.grow}>
          <Text accessibilityRole="header" style={s.title}>
            {name}
          </Text>
          <Text style={s.meta}>{pack.pack}</Text>
        </View>
      </View>
      {product.packs.length > 1 && (
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Choose pack size"
          style={s.packs}
        >
          {product.packs.map((entry, index) => (
            <Button
              key={entry.pack}
              accessibilityRole="radio"
              accessibilityLabel={entry.pack}
              accessibilityState={{ checked: entry === pack }}
              onPress={() => {
                setPackIndex(index);
                setChoice("auto");
              }}
              style={[s.chip, entry === pack && s.chipOn]}
            >
              <Text style={[s.chipText, entry === pack && s.chipTextOn]}>
                {entry.pack}
              </Text>
            </Button>
          ))}
        </View>
      )}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Where to buy"
        style={s.choices}
      >
        <Button
          accessibilityRole="radio"
          accessibilityState={{ checked: choice === "auto", disabled: !low }}
          accessibilityLabel={`Auto-adjust, recommended. We pick the store at checkout to make your whole cart cheapest${low ? `. From ${price(low.pricePaise)}` : ""}`}
          disabled={!low}
          onPress={() => setChoice("auto")}
          style={[s.option, choice === "auto" && s.optionOn]}
        >
          <View style={[s.radio, choice === "auto" && s.radioOn]}>
            {choice === "auto" && <Icon name="check" size={14} color={c.ink} />}
          </View>
          <View style={s.grow}>
            <View style={s.line}>
              <Text style={s.optionTitle}>Auto-adjust</Text>
              <Text style={s.badge}>Recommended</Text>
            </View>
            <Text style={s.meta}>
              We pick the store at checkout to make your whole cart cheapest.
            </Text>
          </View>
          <Text style={s.optionPrice}>
            {low ? `from ${price(low.pricePaise)}` : "—"}
          </Text>
        </Button>
        {options.map(({ provider, item, deltaPaise, reason }) => {
          const store = STORES[provider].name;
          const on = choice === provider;
          const age = item && quoteAge(item.observedAt, now);
          const amount = item && price(paise(item.priceInr));
          const delta =
            deltaPaise === undefined
              ? undefined
              : deltaPaise === 0
                ? "Lowest"
                : `+${price(deltaPaise)}`;
          return (
            <Button
              key={provider}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: !!reason }}
              accessibilityLabel={`${store}, ${reason ?? `${amount}, ${delta === "Lowest" ? "lowest price" : `${delta} more than lowest`}, in stock, ${age?.label}`}`}
              disabled={!!reason}
              onPress={() => setChoice(provider)}
              style={[s.option, on && s.optionOn]}
            >
              <View style={[s.radio, on && s.radioOn]}>
                {on && <Icon name="check" size={14} color={c.ink} />}
              </View>
              <StoreMark small provider={provider} />
              <View style={s.grow}>
                <Text style={s.optionTitle}>{store}</Text>
                <Text style={s.meta}>
                  {reason ?? `In stock · ${age?.label ?? ""}`}
                </Text>
              </View>
              {!reason && (
                <View style={s.end}>
                  <Text style={s.optionPrice}>{amount}</Text>
                  <Text style={[s.delta, deltaPaise === 0 && s.lowest]}>
                    {delta}
                  </Text>
                </View>
              )}
            </Button>
          );
        })}
      </View>
      <Text style={s.note}>
        Delivery times are shown by each store at checkout.
      </Text>
    </Sheet>
  );
}

const s = StyleSheet.create({
  chips: { gap: 8, paddingVertical: 8 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  chipOn: { backgroundColor: c.greenSoft, borderColor: c.green },
  chipText: { color: c.ivory, fontSize: 14, fontWeight: "600" },
  chipTextOn: { color: c.green },
  skeletons: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  bone: { backgroundColor: c.border, height: 10, borderRadius: 5 },
  boneTile: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: 12,
    backgroundColor: c.border,
    marginBottom: 18,
  },
  card: {
    backgroundColor: c.surface,
    borderRadius: 16,
    padding: 8,
    gap: 4,
    marginBottom: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  tileButton: { borderRadius: 12, minWidth: 0 },
  overlap: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: -22,
    paddingHorizontal: 4,
  },
  packRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  pack: {
    flexShrink: 1,
    color: c.ivory,
    backgroundColor: c.ink,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 12,
    fontWeight: "600",
    overflow: "hidden",
  },
  add: {
    minWidth: 64,
    minHeight: 36,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: c.green,
    backgroundColor: c.greenSoft,
    paddingHorizontal: 12,
  },
  addText: {
    color: c.green,
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 36,
    borderRadius: 8,
    backgroundColor: c.green,
  },
  stepperLarge: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    backgroundColor: c.green,
    paddingHorizontal: 4,
  },
  stepButton: { minWidth: 32, minHeight: 36, borderRadius: 8 },
  stepText: {
    color: c.ink,
    fontSize: 16,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
  options: { color: c.muted, fontSize: 11, fontWeight: "600" },
  priceRow: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    columnGap: 6,
    marginTop: 4,
  },
  price: {
    color: c.ivory,
    fontSize: 18,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.4,
  },
  mrp: {
    color: c.muted,
    fontSize: 12,
    textDecorationLine: "line-through",
    fontVariant: ["tabular-nums"],
  },
  name: { color: c.ivory, fontSize: 13, fontWeight: "600", lineHeight: 18 },
  meta: { color: c.muted, fontSize: 12, lineHeight: 16, flexShrink: 1 },
  lowest: { color: c.green, fontWeight: "700" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  primary: {
    flex: 1,
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: c.green,
    paddingHorizontal: 12,
  },
  primaryText: {
    ...design.buttonText,
    color: c.ink,
    fontVariant: ["tabular-nums"],
  },
  heading: { flexDirection: "row", alignItems: "center", gap: 16 },
  grow: { flex: 1, gap: 2 },
  title: { color: c.ivory, fontSize: 18, fontWeight: "700" },
  packs: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choices: { gap: 8, marginTop: 8 },
  option: {
    justifyContent: "flex-start",
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  optionOn: { borderColor: c.green, backgroundColor: c.greenSoft },
  optionTitle: { color: c.ivory, fontSize: 16, fontWeight: "700" },
  optionPrice: {
    color: c.ivory,
    fontSize: 16,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
    textAlign: "right",
  },
  end: { alignItems: "flex-end", gap: 2 },
  delta: { color: c.muted, fontSize: 12, fontWeight: "600" },
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  badge: {
    color: c.ink,
    backgroundColor: c.green,
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: c.outline,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { backgroundColor: c.green, borderColor: c.green },
  note: { color: c.muted, fontSize: 12, marginTop: 8, textAlign: "center" },
});
