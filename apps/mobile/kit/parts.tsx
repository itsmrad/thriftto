import { type ComponentProps, type ReactNode, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import { radius, space, type as t, weights } from "../tokens";
import { Button, palette as c, Icon } from "../ui";

type IconName = ComponentProps<typeof Icon>["name"];

/** From this text size on, words need a line of their own. */
const LARGE_TEXT = 1.4;

function usePress() {
  const [down, setDown] = useState(false);
  return {
    down,
    touch: {
      onPressIn: () => setDown(true),
      onPressOut: () => setDown(false),
    },
  };
}

const actions = {
  main: { ground: c.green, ink: c.onGreen },
  quiet: { ground: c.tile, ink: c.ivory },
  danger: { ground: c.warning, ink: c.ink },
};

export function Action({
  label,
  onPress,
  kind,
  icon,
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  kind: keyof typeof actions;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
}) {
  const { ground, ink } = disabled
    ? { ground: c.tile, ink: c.muted }
    : actions[kind];
  const off = busy || disabled;
  return (
    <Button
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: off }}
      disabled={off}
      onPress={onPress}
      style={[s.action, { backgroundColor: ground }]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={ink} />
      ) : (
        icon && <Icon name={icon} color={ink} />
      )}
      <Text style={[s.actionText, { color: ink }]}>{label}</Text>
    </Button>
  );
}

export function Chip({
  label,
  spoken = label,
  chosen = false,
  onPress,
  icon,
  role = "button",
}: {
  label: string;
  /** What a screen reader says, if the words alone don't tell what a press does. */
  spoken?: string;
  chosen?: boolean;
  onPress: () => void;
  icon?: IconName;
  role?: "radio" | "button";
}) {
  const { down, touch } = usePress();
  const ink = chosen ? c.ink : c.ivory;
  return (
    <Button
      {...touch}
      ownPress
      accessibilityLabel={spoken}
      accessibilityRole={role}
      accessibilityState={
        role === "radio" ? { checked: chosen } : { selected: chosen }
      }
      onPress={onPress}
      style={[s.chip, chosen ? s.chosen : down && s.pressed]}
    >
      {icon && <Icon name={icon} color={ink} />}
      <Text style={[s.chipText, { color: ink }]}>{label}</Text>
    </Button>
  );
}

/** The amber sign, always beside words. */
export function Warning({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill={c.amber}
        fillRule="evenodd"
        d="M12 2.6c.7 0 1.3.35 1.65.95l8.7 15.2c.7 1.25-.2 2.75-1.65 2.75H3.3c-1.45 0-2.35-1.5-1.65-2.75l8.7-15.2c.35-.6.95-.95 1.65-.95ZM11 9v5.2h2V9h-2Zm1 6.7a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"
      />
    </Svg>
  );
}

/** Words on a small ground, never a button. */
export function Tag({
  label,
  kind,
}: {
  label: string;
  kind: "low" | "plain" | "warn";
}) {
  const sign = t.caption.lineHeight * useWindowDimensions().fontScale;
  return (
    <View style={[s.tag, kind === "low" && s.low]}>
      {kind === "warn" && <Warning size={sign} />}
      <Text style={[s.tagText, kind === "low" && s.lowText]}>{label}</Text>
    </View>
  );
}

/** A square to press with its name under it. Its parent wraps: with large text two stand side by side, or one if a word needs the width. */
export function Tile({
  label,
  spoken = label,
  onPress,
  children,
  width,
}: {
  label: string;
  /** What a screen reader says, if the name alone doesn't tell what a press does. */
  spoken?: string;
  onPress: () => void;
  children: ReactNode;
  width: number;
}) {
  const { down, touch } = usePress();
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= LARGE_TEXT;
  return (
    <Button
      {...touch}
      ownPress
      accessibilityLabel={spoken}
      onPress={onPress}
      style={[
        s.tile,
        large
          ? [s.tileLarge, { minWidth: space.xxl * 2 * fontScale }]
          : { width },
      ]}
    >
      <View style={[s.square, { width }, down && s.pressed]}>{children}</View>
      <Text style={[s.tileText, large && s.beside]}>{label}</Text>
    </Button>
  );
}

/** With `onPress` the whole row is one button with an arrow, or with `end`, which then only shows something; without it, `end` may be a control. */
export function Row({
  title,
  detail,
  spoken,
  end,
  lead,
  onPress,
  last = false,
}: {
  title: string;
  detail?: string;
  /** Without it the phone reads every word in the row, a tag in `end` too. */
  spoken?: string;
  end?: ReactNode;
  lead?: ReactNode;
  onPress?: () => void;
  last?: boolean;
}) {
  const { down, touch } = usePress();
  const large = useWindowDimensions().fontScale >= LARGE_TEXT;
  const style = [s.row, !last && s.line, down && s.pressed];
  const content = (
    <>
      {lead}
      <View style={s.words}>
        <Text style={s.title}>{title}</Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
        {large && end}
      </View>
      {!large && end}
      {onPress && !end && <Icon name="next" size={space.l} color={c.muted} />}
    </>
  );
  if (!onPress) return <View style={style}>{content}</View>;
  return (
    <Button
      {...touch}
      ownPress
      accessibilityLabel={spoken as string}
      onPress={onPress}
      style={style}
    >
      {content}
    </Button>
  );
}

const s = StyleSheet.create({
  action: {
    minHeight: 52,
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    borderRadius: radius.l,
    // These colours say "disabled" already; Button would halve them.
    opacity: 1,
  },
  actionText: {
    ...t.body,
    fontWeight: weights.bold,
    flexShrink: 1,
    textAlign: "center",
  },
  chip: {
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.outline,
  },
  chosen: { backgroundColor: c.ivory, borderColor: c.ivory },
  chipText: { ...t.label, flexShrink: 1, textAlign: "center" },
  pressed: { backgroundColor: c.press },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    maxWidth: "100%",
    flexShrink: 1,
    gap: space.xs,
    paddingHorizontal: space.s,
    paddingVertical: space.xs,
    // Round ends on one line; `pill` would cut the words of a tag with several.
    borderRadius: radius.m,
    backgroundColor: c.band,
  },
  tagText: {
    ...t.caption,
    fontWeight: weights.semibold,
    color: c.ivory,
    flexShrink: 1,
  },
  low: { backgroundColor: c.ivory },
  lowText: { color: c.ink },
  tile: {
    flexDirection: "column",
    justifyContent: "flex-start",
    gap: space.s,
    borderRadius: 0,
  },
  tileLarge: {
    flexDirection: "row",
    flexWrap: "wrap",
    flexGrow: 1,
    flexBasis: "40%",
  },
  square: {
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.xl,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: c.tile,
  },
  tileText: { ...t.label, color: c.ivory, textAlign: "center" },
  beside: { flexShrink: 1, textAlign: "left" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    minHeight: 56,
    gap: space.m,
    paddingVertical: space.s,
    borderRadius: 0,
  },
  line: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  // A long tag beside it wraps before the title gets less than this.
  words: { flex: 1, minWidth: "40%", gap: space.xs },
  title: { ...t.bodyStrong, color: c.ivory },
  detail: { ...t.meta, color: c.muted },
});
