import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { type ReviewItem, STORES } from "./capture";
import { type CartItem, paise } from "./cart";
import { price } from "./products";
import { alternative, quoteAge, rankedPacks, unitPrice } from "./quotes";
import type { PackGroup } from "./search";
import { availableQuantity, type ProductPacks } from "./shopping";
import {
  Button,
  palette as c,
  design,
  Icon,
  Reveal,
  Sheet,
  StoreMark,
} from "./ui";

type Props = {
  now: Date;
  refresh: () => void;
  product: ProductPacks;
  cart: readonly CartItem[];
  reduced: boolean;
  buy: (item: ReviewItem) => void;
  add: (item: ReviewItem, count: number) => void;
};

function Amount({ item, now }: { item: ReviewItem; now: Date }) {
  const value = paise(item.priceInr);
  const mrp = item.mrpInr ? paise(item.mrpInr) : 0;
  const discount = mrp > value ? Math.floor(((mrp - value) * 100) / mrp) : 0;
  const unit = unitPrice(item.pack, value);
  const age = quoteAge(item.observedAt, now);
  return (
    <>
      <View style={s.amount}>
        <Text style={s.price}>{price(value)}</Text>
        {mrp > value && <Text style={s.mrp}>{price(mrp)}</Text>}
        {discount > 0 && <Text style={s.mint}>{discount}% off</Text>}
      </View>
      <Text style={[s.meta, age.stale && s.warning]}>
        {unit ? `${unit.label} · ` : ""}
        {age.label}
      </Text>
    </>
  );
}

function Picture({
  item,
  large = false,
}: {
  item: ReviewItem;
  large?: boolean;
}) {
  return (
    <View style={large ? s.hero : s.picture}>
      {item.imageUrl ? (
        <Image
          source={{ uri: item.imageUrl }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Icon name="bag" size={large ? 60 : 36} color={c.muted} />
      )}
    </View>
  );
}

export function ProductCard(props: Props) {
  const { product, reduced } = props;
  const [initial, setInitial] = useState<number>();
  const pack = product.packs[0];
  const item = pack?.items[0];
  if (!item || !pack) return null;
  const count = new Set(pack.items.map((entry) => entry.provider)).size;
  const stale = quoteAge(item.observedAt, props.now).stale;
  const details = `${count} store${count === 1 ? "" : "s"}${product.packs.length > 1 ? ` · ${product.packs.length} packs` : ""}`;
  return (
    <Reveal reduced={reduced}>
      <View style={s.card}>
        <Button
          accessibilityLabel={`Compare ${item.label}, ${pack.pack}, ${item.available ? price(paise(item.priceInr)) : "Out of stock"}, ${quoteAge(item.observedAt, props.now).label}, ${details}`}
          onPress={() => setInitial(0)}
          style={s.summary}
        >
          <Picture item={item} />
          <View style={s.grow}>
            <Text style={s.note}>{pack.pack}</Text>
            <Text style={s.name}>{item.label}</Text>
            {item.available ? (
              <Amount item={item} now={props.now} />
            ) : (
              <Text style={s.note}>Out of stock</Text>
            )}
            <Text style={s.mint}>{details} ›</Text>
          </View>
        </Button>
        <View style={s.row}>
          <StoreMark small provider={item.provider} />
          <Text style={[s.note, s.grow]}>
            {item.available && !stale
              ? `Lowest at ${STORES[item.provider].name}`
              : STORES[item.provider].name}
          </Text>
          <Button
            accessibilityLabel={
              stale
                ? `Refresh prices for ${item.label}`
                : `Add ${item.label}, choose store and quantity`
            }
            disabled={!stale && !item.available}
            style={s.add}
            onPress={() => (stale ? props.refresh() : setInitial(1))}
          >
            <Text style={s.addText}>{stale ? "Re-check" : "ADD"}</Text>
            {!stale && <Icon name="plus" color={c.ink} size={16} />}
          </Button>
        </View>
      </View>
      {initial !== undefined && (
        <ProductSheet
          {...props}
          initial={initial}
          close={() => setInitial(undefined)}
        />
      )}
    </Reveal>
  );
}

function ProductSheet({
  now,
  refresh,
  product,
  cart,
  reduced,
  buy,
  add,
  initial,
  close,
}: Props & { initial: number; close: () => void }) {
  const [selected, setSelected] = useState(product.packs[0]?.items[0]?.id);
  const [compare, setCompare] = useState(false);
  const [quantity, setQuantity] = useState(initial);
  const group =
    product.packs.find((pack) =>
      pack.items.some((item) => item.id === selected),
    ) ?? product.packs[0];
  const item =
    group?.items.find((entry) => entry.id === selected) ?? group?.items[0];
  if (!item || !group) return null;
  const ranked = rankedPacks(product.packs, now);
  const stale = quoteAge(item.observedAt, now).stale;
  const gap = group.items.find((entry) => !entry.available);
  const other = gap && alternative(product.packs, gap, now);
  const limit = availableQuantity(cart, item);
  const count = stale ? 0 : Math.min(quantity, limit);
  const total = price(paise(item.priceInr) * count);
  const name = STORES[item.provider].name;
  const label = `${count} item${count === 1 ? "" : "s"} · ${total} · Add to cart`;
  const savings =
    group.items.reduce(
      (max, entry) =>
        entry.available && !quoteAge(entry.observedAt, now).stale
          ? Math.max(max, paise(entry.priceInr))
          : max,
      0,
    ) - paise(item.priceInr);
  function choose(next: ReviewItem) {
    setSelected(next.id);
    setQuantity((current) => Math.min(current, availableQuantity(cart, next)));
  }
  return (
    <Sheet
      title="Compare prices"
      closeLabel="Close product"
      close={close}
      reduced={reduced}
      footer={
        <View style={s.footer}>
          <View style={s.row}>
            <Button
              accessibilityLabel={`Buy ${item.label} on ${name}`}
              style={s.grow}
              onPress={() => {
                close();
                buy(item);
              }}
            >
              <Text style={s.link}>Buy on {name}</Text>
            </Button>
            {stale ? (
              <Button
                accessibilityLabel="Re-check prices"
                style={s.add}
                onPress={() => {
                  close();
                  refresh();
                }}
              >
                <Text style={s.addText}>Re-check</Text>
              </Button>
            ) : count > 0 ? (
              <View style={s.stepper}>
                <Button
                  accessibilityLabel="Decrease quantity"
                  onPress={() => setQuantity(count - 1)}
                >
                  <Text style={s.step}>−</Text>
                </Button>
                <Text
                  accessibilityLiveRegion="polite"
                  accessibilityLabel={`Quantity ${count}`}
                  style={s.step}
                >
                  {count}
                </Text>
                <Button
                  accessibilityLabel="Increase quantity"
                  disabled={count >= limit}
                  onPress={() => setQuantity(count + 1)}
                >
                  <Text style={s.step}>+</Text>
                </Button>
              </View>
            ) : (
              <Button
                accessibilityLabel={`Add ${item.label} from ${name}`}
                disabled={!limit}
                onPress={() => setQuantity(1)}
                style={s.add}
              >
                <Text style={s.addText}>
                  {!item.available
                    ? "Out of stock"
                    : limit
                      ? "ADD"
                      : "Cart limit"}
                </Text>
              </Button>
            )}
          </View>
          {count > 0 && (
            <Button
              accessibilityLabel={`${label} from ${name}`}
              onPress={() => {
                add(item, count);
                close();
              }}
              style={s.primary}
            >
              <Text style={s.addText}>{label}</Text>
            </Button>
          )}
        </View>
      }
    >
      <Picture item={item} large />
      <Text accessibilityRole="header" style={s.title}>
        {item.label}
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Choose pack size"
        style={s.packs}
      >
        {product.packs.map((pack) => (
          <Button
            key={pack.pack}
            accessibilityRole="radio"
            accessibilityLabel={pack.pack}
            accessibilityState={{ checked: pack === group }}
            style={[s.pack, pack === group && s.selected]}
            onPress={() => {
              if (pack.items[0]) choose(pack.items[0]);
            }}
          >
            <Text style={s.mint}>{pack.pack}</Text>
          </Button>
        ))}
      </View>
      {ranked.length > 1 && (
        <Button
          accessibilityLabel="Compare different packs by unit price"
          accessibilityState={{ expanded: compare }}
          onPress={() => setCompare(!compare)}
        >
          <Text style={s.mint}>
            {compare ? "Hide unit comparison" : "Compare packs by unit price"}
          </Text>
          <Icon name={compare ? "up" : "down"} color={c.mint} />
        </Button>
      )}
      {compare && ranked.length > 1 && (
        <View>
          <Text style={s.note}>
            Different pack sizes · lowest unit price first
          </Text>
          {ranked.map(({ item: entry, unit }) => (
            <Button
              key={entry.id}
              style={s.line}
              accessibilityLabel={`Select ${entry.pack} at ${unit.label}`}
              onPress={() => {
                choose(entry);
                setCompare(false);
              }}
            >
              <Text style={s.mint}>
                {entry.pack} · {unit.label} · {price(paise(entry.priceInr))}
              </Text>
            </Button>
          ))}
        </View>
      )}
      {gap && other && (
        <Button
          accessibilityLabel={`Choose ${other.pack} from ${STORES[other.provider].name}`}
          onPress={() => choose(other)}
        >
          <Text style={s.mint}>
            {STORES[gap.provider].name} unavailable · Choose {other.pack} at{" "}
            {STORES[other.provider].name}
          </Text>
        </Button>
      )}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Choose a store"
        style={s.offers}
      >
        {group.items.map((entry) => (
          <StoreOffer
            now={now}
            key={entry.id}
            item={entry}
            group={group}
            selected={entry === item}
            choose={choose}
          />
        ))}
      </View>
      {!stale && savings > 0 && group.best.has(item.id) && (
        <Text style={s.mint}>Save {price(savings)} vs the most expensive</Text>
      )}
    </Sheet>
  );
}

function StoreOffer({
  now,
  item,
  group,
  selected,
  choose,
}: {
  item: ReviewItem;
  group: PackGroup;
  now: Date;
  selected: boolean;
  choose: (item: ReviewItem) => void;
}) {
  const age = quoteAge(item.observedAt, now);
  const best = !age.stale && group.best.has(item.id);
  const stock = item.available ? "In stock" : "Out of stock";
  const name = STORES[item.provider].name;
  return (
    <Button
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${name}, ${price(paise(item.priceInr))}, ${stock}, ${age.label}, ${unitPrice(item.pack, paise(item.priceInr))?.label ?? ""}${best ? ", cheapest" : ""}${item.mrpInr ? `, MRP ${price(paise(item.mrpInr))}` : ""}`}
      disabled={!item.available}
      style={[s.offer, selected && s.selected]}
      onPress={() => choose(item)}
    >
      <StoreMark provider={item.provider} />
      <View style={s.grow}>
        <View style={s.line}>
          <Text style={s.name}>{name}</Text>
          {best && <Text style={s.badge}>Cheapest</Text>}
        </View>
        {item.available ? (
          <Amount item={item} now={now} />
        ) : (
          <Text style={s.note}>— · {age.label}</Text>
        )}
        <Text style={s.note}>{stock}</Text>
      </View>
      <View style={[s.radio, selected && s.checked]}>
        {selected && <Icon name="check" size={14} color={c.ink} />}
      </View>
    </Button>
  );
}

const s = StyleSheet.create({
  meta: { fontSize: 13, color: c.muted },
  warning: { color: c.warning },
  card: {
    backgroundColor: c.surface,
    borderRadius: design.comparison,
    padding: 14,
    gap: 12,
    borderColor: c.border,
    borderWidth: 1,
    boxShadow: design.shadow,
  },
  summary: { gap: 16, borderRadius: design.offer },
  picture: {
    width: "30%",
    aspectRatio: 0.9,
    backgroundColor: c.raised,
    borderRadius: design.offer,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  hero: { height: 155, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1, gap: 4 },
  line: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  note: { fontSize: 14, color: c.muted, flexShrink: 1 },
  name: {
    fontSize: design.body,
    color: c.ivory,
    fontWeight: "700",
    flexShrink: 1,
  },
  title: {
    fontSize: design.title,
    fontWeight: "700",
    color: c.ivory,
    textAlign: "center",
  },
  amount: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    flexWrap: "wrap",
  },
  price: {
    color: c.ivory,
    fontSize: 24,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  mrp: {
    color: c.muted,
    textDecorationLine: "line-through",
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
  mint: { color: c.mint, fontSize: 14, fontWeight: "600", flexShrink: 1 },
  add: {
    backgroundColor: c.mint,
    gap: 8,
    paddingHorizontal: 20,
    maxWidth: "52%",
  },
  addText: {
    ...design.buttonText,
    color: c.ink,
    fontVariant: ["tabular-nums"],
  },
  link: { ...design.buttonText, color: c.mint, fontSize: 15 },
  packs: {
    flexDirection: "row",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 8,
    marginVertical: 4,
  },
  pack: {
    backgroundColor: c.ink,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 18,
  },
  offers: { gap: 8 },
  offer: {
    backgroundColor: c.ink,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: design.offer,
    gap: 12,
    padding: 12,
  },
  selected: { backgroundColor: c.tinted, borderColor: c.mint },
  badge: {
    color: c.ink,
    backgroundColor: c.mint,
    fontSize: 12,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    overflow: "hidden",
  },
  radio: {
    height: 22,
    width: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: c.outline,
    alignItems: "center",
    justifyContent: "center",
  },
  checked: { backgroundColor: c.mint, borderColor: c.mint },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 12,
    borderTopColor: c.border,
    borderTopWidth: 1,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: c.ink,
    borderRadius: design.action,
  },
  step: { color: c.mint, fontSize: 20, fontWeight: "700" },
  primary: { backgroundColor: c.mint, minHeight: 54, paddingHorizontal: 12 },
});
