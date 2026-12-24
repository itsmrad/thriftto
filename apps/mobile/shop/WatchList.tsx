import type { ShopStore } from "@thriftto/core/shop";
import { useEffect, useEffectEvent, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Watched } from "../history";
import { isDue, resting } from "../history/tracker";
import { ProductImage } from "../ProductImage";
import { numerals, space, type as t } from "../tokens";
import { Button, palette as c, Icon, Skeleton, useQuoteTime } from "../ui";
import { useTracked } from "./price-tracker";
import {
  checkText,
  fallText,
  NOT_EVERYONES,
  SHOPS,
  seenText,
  soldOut,
} from "./price-words";
import { rupees } from "./words";

/** The watched products. `check` starts a round of looks; the tracker itself
 *  keeps to one look at a product in 6 hours. */
export function WatchList({
  active,
  check,
  open,
  close,
}: {
  /** Android's Back is ours. */
  active: boolean;
  check: () => void;
  open: (item: Watched) => void;
  close: () => void;
}) {
  const now = useQuoteTime();
  const [failed, setFailed] = useState(false);
  const found = useTracked("list", async (from) => ({
    list: await from.watched(),
    status: from.status(),
    drop: from.unwatch,
  }));
  const pressed = useEffectEvent(() => {
    if (active) close();
    return active;
  });
  useEffect(() => {
    const key = BackHandler.addEventListener("hardwareBackPress", () =>
      pressed(),
    );
    return () => key.remove();
  }, []);
  const list = found?.list;
  const status = found?.status;
  const rests = resting(list ?? [], now.getTime());
  const due = list?.some((item) => isDue(item, rests, now.getTime()));
  return (
    <SafeAreaView style={s.root}>
      <View style={s.bar}>
        <Button accessibilityLabel="Back" onPress={close}>
          <Icon name="back" />
        </Button>
        <Text accessibilityRole="header" style={s.heading}>
          Watchlist
        </Text>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        {!found && (
          <View accessible accessibilityLabel="Reading your watchlist">
            <Skeleton />
          </View>
        )}
        {list === null && (
          <Text style={s.note}>
            The watchlist on this phone can’t be read right now. Nothing was
            deleted.
          </Text>
        )}
        {list?.length === 0 && (
          <>
            <Text style={s.strong}>Nothing watched yet</Text>
            <Text style={s.note}>
              Open a product and choose “Watch this price”.
            </Text>
          </>
        )}
        {!!list?.length && (
          <>
            <Text accessibilityLiveRegion="polite" style={s.note}>
              {status === "checking"
                ? "Checking your watched prices."
                : status === "offline"
                  ? "You were offline, so not every price was checked. These are the last seen ones."
                  : "Prices are checked when you open thriftto, each at most once in 6 hours."}
            </Text>
            {list.map((item) => (
              <Row
                key={JSON.stringify(item.key)}
                item={item}
                rest={rests.get(item.key.store)}
                now={now}
                open={() => open(item)}
                drop={() =>
                  void found?.drop(item.key).then((ok) => setFailed(!ok))
                }
              />
            ))}
            {failed && (
              <Text accessibilityLiveRegion="polite" style={s.trouble}>
                Your phone couldn’t save this. Try again.
              </Text>
            )}
            {due && status !== "checking" && (
              <Button
                accessibilityLabel="Check now"
                onPress={check}
                style={s.check}
              >
                <Text style={s.link}>Check now</Text>
              </Button>
            )}
            <Text style={s.note}>
              Kept on this phone only. If you delete thriftto, this list goes
              with it.
            </Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({
  item,
  rest,
  now,
  open,
  drop,
}: {
  item: Watched;
  rest: Watched["check"] | undefined;
  now: Date;
  open: () => void;
  drop: () => void;
}) {
  const price = item.current && rupees(item.current.pricePaise);
  const gone = !!soldOut(item);
  const fall = fallText(item, now);
  const look = checkText(item, now, rest ?? undefined);
  const shop = SHOPS[item.key.store as ShopStore];
  const lines = [
    seenText(item, now),
    // The notice of a fall says it itself.
    !fall && item.signedIn && item.current && NOT_EVERYONES,
    !fall &&
      item.targetPaise !== null &&
      `Your price: ${rupees(item.targetPaise)}`,
  ].filter((line): line is string => !!line);
  return (
    <View style={s.row}>
      <Button
        accessibilityLabel={[
          item.title,
          shop,
          price && (gone ? `last price ${price}` : price),
          fall,
          ...lines,
          look,
        ]
          .filter(Boolean)
          .join(". ")}
        onPress={open}
        style={s.product}
      >
        <ProductImage uri={item.imageUrl ?? undefined} provider="shop" />
        <View style={s.words}>
          <View style={s.top}>
            <Text style={s.name}>{item.title}</Text>
            {price && <Text style={[s.price, gone && s.gone]}>{price}</Text>}
          </View>
          <Text style={s.note}>{shop}</Text>
          {fall && <Text style={s.fall}>{fall}</Text>}
          {lines.map((line) => (
            <Text key={line} style={s.note}>
              {line}
            </Text>
          ))}
          <Text style={[s.note, item.check?.state === "failed" && s.unchecked]}>
            {look}
          </Text>
        </View>
      </Button>
      <Button
        accessibilityLabel={`Stop watching ${item.title}, ${shop}`}
        onPress={drop}
      >
        <Icon name="close" size={18} color={c.muted} />
      </Button>
    </View>
  );
}

const s = StyleSheet.create({
  // Its own safe area: a view laid over the screen ignores the one below.
  root: { ...StyleSheet.absoluteFill, backgroundColor: c.ink },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.s,
  },
  heading: { ...t.title, color: c.ivory, flex: 1 },
  content: { padding: space.l, paddingTop: space.s, gap: space.s },
  strong: { ...t.bodyStrong, color: c.ivory },
  note: { ...t.meta, color: c.muted, ...numerals },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  product: {
    flex: 1,
    alignItems: "flex-start",
    justifyContent: "flex-start",
    gap: space.m,
    paddingVertical: space.m,
  },
  words: { flex: 1, gap: space.xs },
  // The price goes under the name when both don't fit, as with large text.
  top: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: space.m,
  },
  name: {
    ...t.bodyStrong,
    color: c.ivory,
    flexGrow: 1,
    flexBasis: 120,
    flexShrink: 1,
  },
  price: { ...t.price, color: c.ivory, ...numerals },
  gone: { color: c.muted },
  fall: { ...t.label, color: c.mint, ...numerals },
  unchecked: { color: c.amber },
  check: { alignSelf: "flex-start" },
  link: { ...t.bodyStrong, color: c.mint },
  trouble: { ...t.body, color: c.warning },
});
