import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import type { Story } from "../history";
import { numerals, space, type as t } from "../tokens";
import { palette as c } from "../ui";
import { draw } from "./price-chart";
import { dayText } from "./price-words";
import { rupees } from "./words";

const HEIGHT = 160;

/** The prices this phone saw. Slide along it, or swipe up and down with a
 *  screen reader, to read each one. */
export function PriceChart({ story, now }: { story: Story; now: Date }) {
  const { points } = story;
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number>();
  const at = picked !== undefined && points[picked] ? picked : undefined;
  const shown = at ?? points.length - 1;
  const point = points[shown];
  if (!point) return null;
  const chart = draw(points, now.getTime(), width, HEIGHT);
  const mark = chart.marks[shown];
  const from = dayText(point.fromAt, now);
  const to = dayText(point.toAt, now);
  const words = `${rupees(point.pricePaise)}, seen ${from === to ? "on" : "from"} ${from}${from === to ? "" : ` to ${to}`}${point.inStock === false ? ", sold out" : ""}`;
  const pick = (x: number) => setPicked(chart.nearest(x));
  const first = dayText(points[0]?.fromAt ?? 0, now);
  return (
    <View>
      <Text style={[s.note, at !== undefined && s.picked]}>
        {at === undefined ? "Slide along the chart to see each price." : words}
      </Text>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Prices seen since ${first}`}
        accessibilityValue={{ text: words }}
        accessibilityActions={[
          { name: "increment", label: "Later price" },
          { name: "decrement", label: "Earlier price" },
        ]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) =>
          setPicked(
            Math.min(
              Math.max(shown + (actionName === "increment" ? 1 : -1), 0),
              points.length - 1,
            ),
          )
        }
        style={s.row}
      >
        <View style={s.prices}>
          <Text style={s.note}>{rupees(chart.high)}</Text>
          {chart.low !== chart.high && (
            <Text style={s.note}>{rupees(chart.low)}</Text>
          )}
        </View>
        <View
          style={s.plot}
          onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onResponderGrant={({ nativeEvent }) => pick(nativeEvent.locationX)}
          onResponderMove={({ nativeEvent }) => pick(nativeEvent.locationX)}
        >
          {width > 0 && (
            // Touches stay with the box, so that their place is counted from its edge.
            <Svg width={width} height={HEIGHT} pointerEvents="none">
              {chart.gaps.map((gap) => (
                <Rect
                  key={gap.x}
                  x={gap.x}
                  width={gap.width}
                  height={HEIGHT}
                  fill={c.tile}
                />
              ))}
              {[...new Set([chart.highY, chart.lowY])].map((y) => (
                <Line
                  key={y}
                  x1={0}
                  x2={width}
                  y1={y}
                  y2={y}
                  stroke={c.border}
                />
              ))}
              {chart.lines.map(({ d, soldOut }) => (
                <Path
                  key={d}
                  d={d}
                  fill="none"
                  stroke={soldOut ? c.muted : c.mint}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  {...(soldOut && { strokeDasharray: "2 6" })}
                />
              ))}
              {chart.dots.map(({ x, y }) => (
                <Circle key={x} cx={x} cy={y} r={3.5} fill={c.mint} />
              ))}
              {at !== undefined && mark && (
                <Line
                  x1={mark.x}
                  x2={mark.x}
                  y1={0}
                  y2={HEIGHT}
                  stroke={c.muted}
                />
              )}
              {mark && (
                <Circle
                  cx={mark.x}
                  cy={mark.y}
                  r={7}
                  fill={point.inStock === false ? c.muted : c.mint}
                  stroke={c.ink}
                  strokeWidth={2}
                />
              )}
            </Svg>
          )}
        </View>
      </View>
      <View style={s.days} aria-hidden>
        <Text style={s.note}>{first}</Text>
        <Text style={s.note}>{dayText(now.getTime(), now)}</Text>
      </View>
      {chart.gaps.length > 0 && (
        <Text style={s.note}>
          The line breaks where the price was not seen for more than 48 hours.
        </Text>
      )}
      {chart.lines.some((line) => line.soldOut) && (
        <Text style={s.note}>Dashed: sold out at that price.</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  note: { ...t.meta, color: c.muted, ...numerals },
  picked: { ...t.label, color: c.ivory },
  row: { flexDirection: "row", gap: space.s, marginTop: space.s },
  // As tall as the chart, taller when the text is large.
  prices: { justifyContent: "space-between", minHeight: HEIGHT },
  plot: { flex: 1, height: HEIGHT },
  days: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: space.s,
    marginVertical: space.xs,
  },
});
