import type { Offer } from "@thriftto/core/shop";
import { useContext, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Story } from "../history";
import { WATCH_LIMIT } from "../history/tracker";
import { numerals, space, type as t } from "../tokens";
import { Button, palette as c, Skeleton, useQuoteTime } from "../ui";
import { PriceChart } from "./PriceChart";
import { PriceTracker, useTracked } from "./price-tracker";
import { NOT_EVERYONES, seenText, soldOut, storyText } from "./price-words";

const FULL = `You already watch ${WATCH_LIMIT} products, and that is the limit. Stop watching one to add this.`;
const FAILED = "Your phone couldn’t save this. Try again.";

/** What this phone knows about the price of the product on the screen. */
export function PriceHistorySlot({ offer }: { offer: Offer }) {
  const tracker = useContext(PriceTracker);
  const id = JSON.stringify(offer.key);
  const now = useQuoteTime();
  const found = useTracked(id, async (from) => ({
    story: await from.read(offer.key),
    list: await from.watched(),
  }));
  const [trouble, setTrouble] = useState<{ id: string; text: string }>();
  if (!tracker) return null;
  const watching = found?.list?.some(({ key }) => sameKey(key, offer.key));
  async function press() {
    if (!tracker) return;
    const text = watching
      ? (await tracker.unwatch(offer.key))
        ? undefined
        : FAILED
      : { watched: undefined, full: FULL, failed: FAILED }[
          await tracker.watch(offer)
        ];
    setTrouble(text ? { id, text } : undefined);
  }
  return (
    <View style={s.root}>
      <Text accessibilityRole="header" style={s.title}>
        Price history
      </Text>
      {!found ? (
        <View accessible accessibilityLabel="Reading the price history">
          <Skeleton />
        </View>
      ) : found.story ? (
        <History key={id} story={found.story} now={now} />
      ) : (
        <Text style={s.note}>
          The prices kept on this phone can’t be read right now.
        </Text>
      )}
      {found?.list && (
        <>
          <Button
            accessibilityLabel={
              watching
                ? `Stop watching ${offer.title}`
                : `Watch this price: ${offer.title}`
            }
            onPress={() => void press()}
            style={s.watch}
          >
            <Text style={s.link}>
              {watching ? "Stop watching" : "Watch this price"}
            </Text>
          </Button>
          <Text style={s.note}>
            {watching
              ? "Checked when you open thriftto, not in between."
              : "A watched price is checked when you open thriftto."}
          </Text>
        </>
      )}
      {trouble?.id === id && (
        <Text accessibilityLiveRegion="polite" style={s.trouble}>
          {trouble.text}
        </Text>
      )}
    </View>
  );
}

const sameKey = (a: Offer["key"], b: Offer["key"]) =>
  a.store === b.store &&
  a.storeProductId === b.storeProductId &&
  a.variantKey === b.variantKey;

function History({ story, now }: { story: Story; now: Date }) {
  const [lowest, ...rest] = storyText(story, now);
  const first = story.points[0];
  const last = story.points.at(-1);
  return (
    <>
      {soldOut(story) && <Text style={s.strong}>{seenText(story, now)}</Text>}
      {!first || !last ? (
        <Text style={s.note}>
          No price kept yet. The history starts with the first price this phone
          sees.
        </Text>
      ) : (
        <>
          <Text style={story.lowest ? s.strong : s.note}>{lowest}</Text>
          {rest.map((line) => (
            <Text key={line} style={s.note}>
              {line}
            </Text>
          ))}
          {story.signedIn && <Text style={s.note}>{NOT_EVERYONES}</Text>}
          {new Date(first.fromAt).toDateString() ===
          new Date(last.toAt).toDateString() ? (
            <Text style={s.note}>
              The chart starts when there is a second day to compare.
            </Text>
          ) : (
            <PriceChart story={story} now={now} />
          )}
        </>
      )}
    </>
  );
}

const s = StyleSheet.create({
  root: {
    gap: space.xs,
    paddingVertical: space.m,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  title: { ...t.title, color: c.ivory },
  strong: { ...t.bodyStrong, color: c.ivory, ...numerals },
  note: { ...t.meta, color: c.muted, ...numerals },
  watch: { alignSelf: "flex-start" },
  link: { ...t.bodyStrong, color: c.mint },
  trouble: { ...t.body, color: c.warning },
});
