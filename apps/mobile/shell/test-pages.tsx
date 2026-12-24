/**
 * Phone runs only, never merged. Each tab holds two made-up pages in the app's own web view, one on show and one unseen
 * like a store's. Every page picks a number at its load and counts four times a second. Each tab shows what all six say,
 * so a page can be watched while its tab is behind. No store and no network.
 */
import { type ComponentType, useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { space, type } from "../tokens";
import { palette as c } from "../ui";
import { WebView } from "../WebView";

const Page = WebView as unknown as ComponentType<{
  source: { html: string };
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}>;

const html = `<meta name="viewport" content="width=device-width">
<body style="font:600 28px system-ui;background:#fc3"><p id="p"></p><script>
const born = Math.floor(1000 + Math.random() * 9000);
let n = 0;
setInterval(() => {
  n++;
  p.textContent = "Page " + born + ", clock " + n;
  window.ReactNativeWebView.postMessage(JSON.stringify({ born, n, width: innerWidth }));
}, 250);
</script></body>`;

type Said = {
  born: number;
  n: number;
  loads: number;
  at: number;
  gap: number;
  /** The narrowest it ever was. */
  width: number;
};
const said: Record<string, Said> = {};
const pages = ["Grocery", "Shop", "Rides"].flatMap((tab) => [
  `${tab} seen`,
  `${tab} unseen`,
]);

function hear(page: string, data: string) {
  const { born, n, width } = JSON.parse(data);
  const last = said[page];
  const at = Date.now();
  said[page] = {
    born,
    n,
    at,
    loads: (last?.loads ?? 0) + (last?.born === born ? 0 : 1),
    gap: last ? Math.max(last.gap, at - last.at) : 0,
    width: last ? Math.min(last.width, width) : width,
  };
}

export function TestTab({ name, active }: { name: string; active: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const clock = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(clock);
  }, []);
  const good = pages.every((page) => {
    const now = said[page];
    return (
      now?.loads === 1 &&
      Math.max(now.gap, Date.now() - now.at) < 2000 &&
      now.width > 0
    );
  });
  return (
    <SafeAreaView style={s.root}>
      <View style={s.unseen} pointerEvents="none">
        <Page
          source={{ html }}
          onMessage={(event) => hear(`${name} unseen`, event.nativeEvent.data)}
        />
      </View>
      <Text style={s.title}>
        TEST {name}, {Platform.OS}, {active ? "in front" : "behind"}
      </Text>
      <Text style={s.title}>{good ? "ALL GOOD" : "NOT GOOD"}</Text>
      {pages.map((page) => {
        const now = said[page];
        return (
          <Text key={page} style={s.line}>
            {page}:{" "}
            {now
              ? `page ${now.born}, clock ${now.n}, loads ${now.loads}, longest gap ${now.gap} ms, width ${now.width}`
              : "nothing yet"}
          </Text>
        );
      })}
      <View style={s.seen}>
        <Page
          source={{ html }}
          onMessage={(event) => hear(`${name} seen`, event.nativeEvent.data)}
        />
      </View>
      <Text style={s.line}>This line must stand right above the bar.</Text>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink, padding: space.m },
  title: { ...type.title, color: c.ivory },
  line: { ...type.caption, color: c.ivory, paddingVertical: space.xs },
  seen: { flex: 1 },
  unseen: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 390,
    height: 800,
    opacity: 0,
  },
});
