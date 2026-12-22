import {
  type ComponentType,
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AppState,
  BackHandler,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { WebView } from "react-native-webview";
import type { SourceId } from "../../../packages/core/src/source.ts";
import { space, type } from "../tokens";
import { Button, palette } from "../ui";
import type { Engine, HostPage } from "./runner";

type NativeEvent<T> = { nativeEvent: T };
// Platform prop types intersect to never under exactOptionalPropertyTypes.
const Web = WebView as unknown as ComponentType<{
  ref: Ref<WebView>;
  source: { uri: string };
  style: object;
  originWhitelist: string[];
  sharedCookiesEnabled: boolean;
  setSupportMultipleWindows: boolean;
  javaScriptCanOpenWindowsAutomatically: boolean;
  webviewDebuggingEnabled: boolean;
  injectedJavaScript: string;
  onShouldStartLoadWithRequest: (request: {
    url: string;
    isTopFrame?: boolean;
  }) => boolean;
  onLoadStart: (event: NativeEvent<{ url: string }>) => void;
  onNavigationStateChange: (nav: { canGoBack: boolean }) => void;
  onMessage: (event: NativeEvent<{ data: string; url: string }>) => void;
  onHttpError: (
    event: NativeEvent<{ statusCode: number; url: string }>,
  ) => void;
  onError: (event: NativeEvent<{ code: number }>) => void;
  onContentProcessDidTerminate: () => void;
  onRenderProcessGone: () => void;
}>;

/** One WebView for one load. It never moves or reloads itself; a new key makes a new one. */
export function SourcePage({
  engine,
  page,
  web,
  canGoBack,
}: {
  engine: Engine;
  page: HostPage;
  web: { current: WebView | null };
  canGoBack: (can: boolean) => void;
}) {
  const { key } = page;
  // The first address stays: a changed source would load the page again.
  const source = useRef({ uri: page.url });
  useEffect(() => {
    engine.attach(key, (code) => web.current?.injectJavaScript(code));
  }, [engine, key, web]);
  return (
    <Web
      ref={web}
      source={source.current}
      style={StyleSheet.absoluteFill}
      originWhitelist={["*"]}
      sharedCookiesEnabled
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      webviewDebuggingEnabled={typeof __DEV__ !== "undefined" && __DEV__}
      injectedJavaScript={page.script}
      onShouldStartLoadWithRequest={({ url, isTopFrame }) =>
        engine.allow(key, url, isTopFrame)
      }
      onLoadStart={({ nativeEvent }) => engine.started(key, nativeEvent.url)}
      onNavigationStateChange={(nav) => canGoBack(nav.canGoBack)}
      onMessage={({ nativeEvent }) =>
        engine.message(key, nativeEvent.url, nativeEvent.data)
      }
      onHttpError={({ nativeEvent }) =>
        engine.httpError(key, nativeEvent.url, nativeEvent.statusCode)
      }
      onError={({ nativeEvent }) => engine.loadError(key, nativeEvent.code)}
      // iOS also calls this when a view is taken down. Its key is gone by then, so nothing happens.
      onContentProcessDidTerminate={() => engine.crashed(key)}
      onRenderProcessGone={() => engine.crashed(key)}
    />
  );
}

/** One page in its fixed place. It never moves; showing it changes opacity, touches and layer. */
function Slot({
  engine,
  page,
  inset,
  visible,
  bar,
  back,
  name,
}: {
  engine: Engine;
  page: HostPage;
  inset: { top: number; bottom: number };
  visible: boolean;
  bar: Props["bar"];
  back: Props["back"];
  name: Props["name"];
}) {
  const web = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const { width, height } = useWindowDimensions();
  const goBack = canGoBack ? () => web.current?.goBack() : undefined;
  const leave = () => (goBack ? goBack() : back(page));
  const onBack = useEffectEvent(leave);
  useEffect(() => {
    if (!visible) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, [visible]);
  // Another site must not look like the store, or take a login meant for it.
  const open = visible && !page.left;
  const box = {
    top: inset.top,
    width,
    height: height - inset.top - inset.bottom,
  };
  return (
    <>
      <View
        pointerEvents={open ? "auto" : "none"}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        style={[s.page, box, { opacity: open ? 1 : 0, zIndex: open ? 1 : 0 }]}
      >
        <SourcePage
          engine={engine}
          page={page}
          web={web}
          canGoBack={setCanGoBack}
        />
      </View>
      {visible && page.left && (
        <View style={[s.page, s.left, box]}>
          <Text accessibilityRole="header" style={s.title}>
            This page left {name(page.source)}
          </Text>
          <Button accessibilityLabel="Go back" style={s.back} onPress={leave}>
            <Text style={s.label}>Go back</Text>
          </Button>
        </View>
      )}
      {visible && <View style={s.bar}>{bar(page, goBack)}</View>}
    </>
  );
}

type Props = {
  engine: Engine;
  /** Room for the bar and the safe areas. Every page has this size from the start. */
  inset: { top: number; bottom: number };
  /**
   * Drawn above the shown page, with a way to close it. It must show `page.host`, where the page really is.
   * `goBack` is there when the page has history of its own.
   */
  bar: (page: HostPage, goBack: (() => void) | undefined) => ReactNode;
  /** Android's back button, once the page has no history left. */
  back: (page: HostPage) => void;
  /** What the user calls this source. */
  name: (source: SourceId) => string;
};

/**
 * Holds every engine page. Mount it once, above the navigator, and never unmount it.
 * It must stay in the app's window. Behind a `fullScreen` or default modal, iOS starts no page and slows
 * down the ones that run, so our own covering screens use `overFullScreen`.
 */
export function PageHost({ engine, inset, bar, back, name }: Props) {
  const pages = useSyncExternalStore(engine.subscribe, engine.pages);
  const shown = pages.find((page) => page.shown);
  useEffect(() => {
    // "inactive" is the app switcher or a system sheet: the user doesn't see the page either.
    const update = (state?: string | null) =>
      engine.setActive(state === "active");
    update(AppState.currentState);
    const listener = AppState.addEventListener("change", update);
    return () => listener.remove();
  }, [engine]);
  return (
    // While a page is shown, no touch and no VoiceOver may reach the screens below. The bar is inside.
    <View
      pointerEvents={shown ? "auto" : "box-none"}
      accessibilityViewIsModal={!!shown}
      style={StyleSheet.absoluteFill}
    >
      {pages.map((page) => (
        <Slot
          key={page.key}
          engine={engine}
          page={page}
          inset={inset}
          visible={page === shown}
          bar={bar}
          back={back}
          name={name}
        />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  page: { position: "absolute", left: 0 },
  left: {
    zIndex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.l,
    padding: space.xl,
    backgroundColor: palette.ink,
  },
  title: { ...type.heading, color: palette.ivory, textAlign: "center" },
  back: { paddingHorizontal: space.xl, backgroundColor: palette.mint },
  label: { ...type.bodyStrong, color: palette.onGreen },
  bar: { position: "absolute", left: 0, right: 0, top: 0, zIndex: 2 },
});
