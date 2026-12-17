import { useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { mediaUrl } from "./capture";
import { ProductImage } from "./ProductImage";
import { type Group, price, stores } from "./products";
import { quoteAge, unitPrice } from "./quotes";
import {
  Button,
  palette as c,
  design,
  Icon,
  Reveal,
  StoreMark,
  useQuoteTime,
} from "./ui";

type Offer = Group["offers"][number];
const timestamp = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function observed(instant: string) {
  return timestamp.format(new Date(instant));
}

function History({ offer }: { offer: Offer }) {
  return (
    <View style={s.history}>
      <Text style={s.label} accessibilityRole="header">
        Observed history · IST
      </Text>
      {offer.history.length === 0 && (
        <Text style={s.caption}>No observed history yet</Text>
      )}
      {offer.history.map((point) => (
        <View accessible key={point.observedAt} style={s.point}>
          <Text style={s.caption}>{observed(point.observedAt)}</Text>
          <Text style={s.historyPrice}>
            {point.available ? "In stock" : "Out of stock"} ·{" "}
            {price(point.pricePaise)}
          </Text>
        </View>
      ))}
    </View>
  );
}

export default function Offers({
  refresh,
  group,
  reduced,
}: {
  group: Group;
  refresh: () => void;
  reduced: boolean;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const now = useQuoteTime();
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / fontScale < 340;
  const latest = group.offers[0]?.observedAt;
  return (
    <View style={s.section}>
      <View style={s.summary}>
        <ProductImage
          provider={
            group.offers.find(({ provider }) =>
              mediaUrl(provider, group.imageUrl),
            )?.provider
          }
          uri={group.imageUrl}
        />
        <View style={s.nameBlock}>
          <Text accessibilityRole="header" style={s.heading}>
            Available nearby
          </Text>
          <Text style={s.caption}>
            Lowest in-stock item price first · Fees unknown
          </Text>
        </View>
      </View>
      {group.offers.length === 0 && (
        <Text style={s.caption}>No store observations for this pack.</Text>
      )}
      <View style={s.list}>
        {group.offers.map((offer, index) => {
          const id = `${offer.provider}:${offer.storeId}`;
          const open = expanded.includes(id);
          const name = stores[offer.provider];

          const age = quoteAge(offer.observedAt, now);
          const eligible = offer.available && offer.fresh && !age.stale;
          const status =
            !offer.fresh || age.stale
              ? "Older observation"
              : offer.available
                ? "In stock"
                : "Out of stock";
          return (
            <View key={id} style={[index > 0 && s.rule, open && s.open]}>
              <Button
                onPress={() =>
                  setExpanded(
                    open
                      ? expanded.filter((key) => key !== id)
                      : [...expanded, id],
                  )
                }
                accessibilityLabel={`${name}, ${status}${eligible ? `, ${price(offer.pricePaise)}` : ""}${offer.lowest ? ", lowest price" : ""}`}
                accessibilityHint={
                  open ? "Hide observed history" : "Show observed history"
                }
                accessibilityState={{ expanded: open }}
                style={s.row}
              >
                {!narrow && (
                  <Text style={[s.number, offer.lowest && s.highlight]}>
                    {eligible ? index + 1 : "–"}
                  </Text>
                )}
                <StoreMark provider={offer.provider} />
                <View style={[s.info, narrow && s.stacked]}>
                  <View style={s.nameBlock}>
                    <Text style={s.name}>{name}</Text>
                    <Text style={[s.caption, offer.lowest && s.highlight]}>
                      {status}
                      {eligible && offer.lowest && " · Lowest"}
                    </Text>
                    <Text style={s.caption}>{age.label}</Text>
                    {eligible && (
                      <Text style={s.caption}>
                        {unitPrice(group.pack, offer.pricePaise)?.label}
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      s.price,
                      offer.lowest && s.highlight,
                      !eligible && s.unavailable,
                    ]}
                  >
                    {eligible ? price(offer.pricePaise) : "—"}
                  </Text>
                </View>
                <Icon
                  name={open ? "up" : "down"}
                  size={17}
                  color={open ? c.mint : c.muted}
                />
              </Button>
              {open && (
                <Reveal reduced={reduced}>
                  <History offer={offer} />
                </Reveal>
              )}
            </View>
          );
        })}
      </View>
      {group.offers.some(
        (offer) => !offer.fresh || quoteAge(offer.observedAt, now).stale,
      ) && (
        <Button accessibilityLabel="Re-check prices" onPress={refresh}>
          <Text style={s.highlight}>Re-check prices</Text>
        </Button>
      )}
      {group.truncated && (
        <Text style={s.caption}>
          Showing the first {group.offers.length} stores.
        </Text>
      )}
      <Text style={s.footnote}>
        Synthetic prices and stock, not live offers.
        {latest && `\nSample observation: ${observed(latest)} IST.`}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginTop: 26, gap: 5 },
  summary: { flexDirection: "row", alignItems: "center", gap: 14 },
  heading: {
    color: c.ivory,
    fontSize: design.title,
    fontWeight: "700",
    letterSpacing: -0.55,
  },
  caption: { color: c.muted, fontSize: 13 },
  list: {
    marginTop: 10,
    backgroundColor: c.surface,
    borderRadius: design.card,
    overflow: "hidden",
  },
  rule: { borderColor: c.border, borderTopWidth: StyleSheet.hairlineWidth },
  row: { gap: 10, paddingHorizontal: 14, paddingVertical: 16 },
  number: {
    fontWeight: "600",
    fontSize: 13,
    color: c.muted,
    minWidth: 10,
    textAlign: "center",
  },
  info: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  stacked: { flexDirection: "column", alignItems: "flex-start" },
  nameBlock: { flexGrow: 1, flexShrink: 1, gap: 4 },
  name: { fontWeight: "600", fontSize: 17, color: c.ivory },
  price: {
    fontSize: 23,
    fontWeight: "700",
    color: c.ivory,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.7,
  },
  highlight: { color: c.mint },
  unavailable: { color: c.muted },
  open: { backgroundColor: c.tinted },
  history: { paddingHorizontal: 16, paddingBottom: 18, gap: 12 },
  label: { color: c.ivory, fontWeight: "600", fontSize: 14 },
  point: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    justifyContent: "space-between",
  },
  historyPrice: { color: c.ivory, fontSize: 13, fontVariant: ["tabular-nums"] },
  footnote: {
    marginTop: 12,
    color: c.muted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
  },
});
