/**
 * The way back to a company's page where a ride may be running, at the top of the Rides tab. It
 * reads nothing from that page, so it only ever says "may".
 */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { radius, space, type } from "../tokens";
import { Button, palette as c } from "../ui";
import { ARM_MS } from "./cover.ts";
import { running } from "./memory.ts";

/** How often the line is looked at, so it also goes by itself. */
const LOOK_MS = 10_000;

/** `companies`: those whose page `open` can open. Others get no line, as its button would be dead. */
export function Running({
  companies,
  active,
  open,
}: {
  companies: readonly { id: string; name: string }[];
  /** Whether Rides is the tab on the screen. */
  active: boolean;
  open: (id: string) => void;
}) {
  const [ids, setIds] = useState(running.list);
  const hidden = useRef(0);
  useEffect(() => {
    if (!active) return;
    const look = () => void running.load().then(() => setIds(running.list()));
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [active]);

  function hide(id: string) {
    // The next line moves up under the finger: the second half of a double tap leaves it.
    if (Date.now() - hidden.current < ARM_MS) return;
    hidden.current = Date.now();
    void running.forget(id);
    setIds(running.list());
  }

  return ids.map((id) => {
    const name = companies.find((company) => company.id === id)?.name;
    return name ? (
      <View key={id} style={s.card}>
        <Text style={s.words}>Your ride at {name} may still be running</Text>
        <View style={s.buttons}>
          <Button
            accessibilityLabel={`Open ${name}'s page`}
            onPress={() => open(id)}
            style={s.open}
          >
            <Text style={s.openText}>Open {name}'s page</Text>
          </Button>
          <Button
            accessibilityLabel={`Hide: your ride at ${name} may still be running`}
            onPress={() => hide(id)}
            style={s.hide}
          >
            <Text style={s.hideText}>Hide</Text>
          </Button>
        </View>
      </View>
    ) : null;
  });
}

const s = StyleSheet.create({
  card: {
    gap: space.s,
    padding: space.l,
    borderRadius: radius.l,
    backgroundColor: c.tinted,
  },
  words: { ...type.bodyStrong, color: c.ivory },
  // With large text "Hide" goes under the button, whole.
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  open: {
    flexGrow: 1,
    minHeight: 48,
    paddingHorizontal: space.l,
    borderRadius: radius.m,
    backgroundColor: c.raised,
  },
  openText: {
    ...type.bodyStrong,
    color: c.ivory,
    flexShrink: 1,
    textAlign: "center",
  },
  hide: { minHeight: 48, paddingHorizontal: space.m },
  hideText: { ...type.label, color: c.ivory },
});
