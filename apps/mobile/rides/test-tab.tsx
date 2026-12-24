/**
 * Phone runs only, never merged: Rides beside the whole app, as the tab bar will hold it. It is
 * mounted on the first opening and stays mounted. "Groceries in 5 s" changes the tab under a
 * window of ours, which a finger can't.
 */
import { type ReactNode, useState } from "react";
import { AppRegistry, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { space, type } from "../tokens";
import { Button, palette as c } from "../ui";
import { Rides } from "./Rides.tsx";

let show: () => void = () => {};

function Tabs({ children }: { children?: ReactNode }) {
  const [tab, setTab] = useState<"groceries" | "rides">();
  show = () => setTab("rides");
  const active = tab === "rides";
  return (
    <SafeAreaProvider>
      <View style={s.fill}>
        <View style={s.fill}>{children}</View>
        {tab && (
          <View
            style={[StyleSheet.absoluteFill, !active && s.behind]}
            pointerEvents={active ? "auto" : "none"}
          >
            <Rides active={active} />
          </View>
        )}
      </View>
      {tab && (
        <SafeAreaView edges={["bottom"]} style={s.bar}>
          <Button
            accessibilityLabel="Test: Groceries"
            onPress={() => setTab("groceries")}
          >
            <Text style={s.words}>Groceries</Text>
          </Button>
          <Button accessibilityLabel="Test: Rides" onPress={show}>
            <Text style={s.words}>Rides</Text>
          </Button>
          <Button
            accessibilityLabel="Test: Groceries in 5 seconds"
            onPress={() => setTimeout(() => setTab("groceries"), 5000)}
          >
            <Text style={s.words}>Groceries in 5 s</Text>
          </Button>
        </SafeAreaView>
      )}
    </SafeAreaProvider>
  );
}

AppRegistry.setWrapperComponentProvider(() => Tabs);

export function RidesTestEntry() {
  return (
    <Button accessibilityLabel="Test: open Rides" onPress={() => show()}>
      <Text style={s.words}>Test: open Rides</Text>
    </Button>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  // Still on display for Android, so that Rides itself has to keep the page from every key.
  behind: { opacity: 0, zIndex: -1 },
  bar: {
    flexDirection: "row",
    justifyContent: "space-around",
    backgroundColor: c.raised,
  },
  words: { ...type.label, color: c.ivory, padding: space.m },
});
