/** The Rides tab before ride compare is in the app: it says so and does nothing else. */
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { space, type } from "../tokens";
import { palette as c, Icon } from "../ui";

export function RidesSoon() {
  return (
    <SafeAreaView style={s.screen}>
      {/* Large text on a small phone scrolls. */}
      <ScrollView contentContainerStyle={s.middle}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon name="car" size={48} />
        </View>
        <Text accessibilityRole="header" style={s.title}>
          Ride compare is coming soon
        </Text>
        <Text style={s.line}>
          You'll compare Uber, Ola and Rapido here and book on their own pages.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.ink },
  middle: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: space.m,
    padding: space.l,
  },
  title: { ...type.title, color: c.ivory, textAlign: "center" },
  line: { ...type.body, color: c.muted, textAlign: "center" },
});
