import { StyleSheet, Text } from "react-native";
import { radius, space, type as t } from "../tokens";
import { palette as c } from "../ui";

/** Stands beside the price of a result the shop was paid to show. */
export function Ad() {
  return (
    <Text accessibilityLabel="Ad" style={s.ad}>
      Ad
    </Text>
  );
}

const s = StyleSheet.create({
  ad: {
    ...t.caption,
    paddingHorizontal: space.s,
    borderWidth: 1,
    borderColor: c.outline,
    borderRadius: radius.pill,
    color: c.ivory,
  },
});
