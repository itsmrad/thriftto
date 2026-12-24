import { useEffect, useEffectEvent, useRef, useState } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { visibleDecision } from "../bridge";
import { mock } from "../mock-origin";
import { space, type as t } from "../tokens";
import { Button, palette as c, confirmExternal, Icon } from "../ui";
import type { WebView } from "../WebView";
import { limiter, onShop, type ShopSource } from "./run";
import { fromPage, toPage, Web } from "./web";

/** The shop's own page. thriftto reads, hides and presses nothing here. */
export function ShopVisit({
  source,
  url,
  active,
  close,
}: {
  source: ShopSource;
  url: string;
  active: boolean;
  close: () => void;
}) {
  const web = useRef<WebView>(null);
  const [failed, setFailed] = useState(false);
  const [earlier, setEarlier] = useState(false);
  /** Another site's host, when the page has moved there. */
  const [elsewhere, setElsewhere] = useState<string>();
  const back = () => (earlier && !failed ? web.current?.goBack() : close());
  const pressed = useEffectEvent(() => {
    if (active) back();
    return active;
  });
  const stopped = useEffectEvent(close);
  useEffect(() => {
    const slot = limiter.acquire(source, "user", {
      start() {},
      stop: () => stopped(),
      refused() {},
    });
    const key = BackHandler.addEventListener("hardwareBackPress", () =>
      pressed(),
    );
    return () => {
      key.remove();
      slot.release();
    };
  }, [source]);
  return (
    <SafeAreaView style={s.root}>
      <View style={s.bar}>
        <Button accessibilityLabel="Back" onPress={back}>
          <Icon name="back" />
        </Button>
        <View style={s.names}>
          <Text
            accessibilityRole="header"
            // Another site's address stays whole: its end says whose page it is.
            numberOfLines={elsewhere ? undefined : 1}
            style={s.name}
          >
            {elsewhere ?? source.name}
          </Text>
          <Text numberOfLines={1} style={s.note}>
            {elsewhere ? `Not ${source.name}’s own page` : "Its own page"}
          </Text>
        </View>
        <Button accessibilityLabel={`Close ${source.name}`} onPress={close}>
          <Icon name="close" />
        </Button>
      </View>
      {failed ? (
        <View style={s.failed}>
          <Text style={s.name}>{source.name}’s page didn’t load</Text>
          <Text style={s.note}>
            Check your connection. If you were ordering, look at your orders
            first.
          </Text>
          <Button
            accessibilityLabel={`Load ${source.name} again`}
            onPress={() => setFailed(false)}
            style={s.again}
          >
            <Text style={s.againText}>Try again</Text>
          </Button>
        </View>
      ) : (
        <Web
          ref={web}
          source={{ uri: toPage(url) }}
          style={s.page}
          originWhitelist={["*"]}
          setSupportMultipleWindows={false}
          javaScriptCanOpenWindowsAutomatically={false}
          allowsBackForwardNavigationGestures
          onNavigationStateChange={(page) => {
            setEarlier(page.canGoBack);
            const href = fromPage(page.url, url);
            const host = URL.parse(href)?.host;
            setElsewhere(host && !onShop(source, href) ? host : undefined);
          }}
          onError={() => setFailed(true)}
          onShouldStartLoadWithRequest={(request) => {
            if (mock) return request.url === toPage(url);
            if (
              request.isTopFrame === false ||
              request.url === "about:blank" ||
              onShop(source, request.url)
            )
              return true;
            if (visibleDecision(request.url) !== "block")
              confirmExternal(request.url);
            return false;
          }}
        />
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  // Its own safe area: a view laid over the screen ignores the one below.
  root: { ...StyleSheet.absoluteFill, backgroundColor: c.ink },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.s,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  names: { flex: 1, paddingHorizontal: space.s },
  name: { ...t.title, color: c.ivory },
  note: { ...t.meta, color: c.muted },
  page: { flex: 1 },
  failed: { padding: space.l, gap: space.s },
  again: {
    alignSelf: "flex-start",
    backgroundColor: c.green,
    paddingHorizontal: space.l,
  },
  againText: { ...t.bodyStrong, color: c.onGreen },
});
