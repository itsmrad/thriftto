import { StyleSheet, Text, View } from "react-native";
import { numerals, space, type as t } from "../tokens";
import { Button, palette as c, Icon, useQuoteTime } from "../ui";
import { useTracked } from "./price-tracker";
import { fallText } from "./price-words";

/** The way to the watchlist, and what has just fallen in price. */
export function WatchEntry({
  news,
  open,
}: {
  /** The listings whose fall was not shown yet. */
  news: ReadonlySet<string>;
  open: () => void;
}) {
  const now = useQuoteTime();
  const list = useTracked("entry", (from) => from.watched());
  const falls = (list ?? []).flatMap((item) => {
    const fall = news.has(JSON.stringify(item.key)) && fallText(item, now);
    return fall ? [`${item.title}: ${fall}`] : [];
  });
  return (
    <View accessibilityLiveRegion="polite">
      <Button
        accessibilityLabel={["Prices you watch", ...falls].join(". ")}
        onPress={open}
        style={s.row}
      >
        <View style={s.words}>
          <Text style={s.title}>Prices you watch</Text>
          {falls.map((fall) => (
            <Text key={fall} style={s.fall}>
              {fall}
            </Text>
          ))}
        </View>
        <Icon name="next" color={c.muted} />
      </Button>
    </View>
  );
}

const s = StyleSheet.create({
  row: {
    justifyContent: "flex-start",
    gap: space.s,
    paddingHorizontal: space.s,
    paddingVertical: space.s,
  },
  words: { flex: 1, gap: space.xs },
  title: { ...t.bodyStrong, color: c.ivory },
  fall: { ...t.label, color: c.mint, ...numerals },
});
