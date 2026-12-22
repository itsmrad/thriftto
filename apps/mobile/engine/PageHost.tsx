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
  useWindowDimensions,
  View,
} from "react-native";
import { WebView } from "react-native-webview";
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
  onLoadStart: () => void;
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
      onLoadStart={() => engine.started(key)}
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
}: {
  engine: Engine;
  page: HostPage;
  inset: { top: number; bottom: number };
  visible: boolean;
  bar: Props["bar"];
  back: Props["back"];
}) {
  const web = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const { width, height } = useWindowDimensions();
  const goBack = canGoBack ? () => web.current?.goBack() : undefined;
  const onBack = useEffectEvent(() => (goBack ? goBack() : back(page)));
  useEffect(() => {
    if (!visible) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, [visible]);
  return (
    <>
      <View
        pointerEvents={visible ? "auto" : "none"}
        accessibilityViewIsModal={visible}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
        style={[
          s.page,
          {
            top: inset.top,
            width,
            height: height - inset.top - inset.bottom,
            opacity: visible ? 1 : 0,
            zIndex: visible ? 1 : 0,
          },
        ]}
      >
        <SourcePage
          engine={engine}
          page={page}
          web={web}
          canGoBack={setCanGoBack}
        />
      </View>
      {visible && <View style={s.bar}>{bar(page, goBack)}</View>}
    </>
  );
}

type Props = {
  engine: Engine;
  /** Room for the bar and the safe areas. Every page has this size from the start. */
  inset: { top: number; bottom: number };
  /** Drawn above the shown page. `goBack` is there when the page has history of its own. */
  bar: (page: HostPage, goBack: (() => void) | undefined) => ReactNode;
  /** Android's back button, once the page has no history left. */
  back: (page: HostPage) => void;
};

/**
 * Holds every engine page. Mount it once, above the navigator, and never unmount it.
 * It must stay in the app's window. Behind a `fullScreen` or default modal, iOS starts no page and slows
 * down the ones that run, so our own covering screens use `overFullScreen`.
 */
export function PageHost({ engine, inset, bar, back }: Props) {
  const pages = useSyncExternalStore(engine.subscribe, engine.pages);
  const shown = pages.findLast((page) => page.shown);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) =>
      engine.setActive(state !== "background"),
    );
    return () => listener.remove();
  }, [engine]);
  return (
    // While a page is shown, no touch may reach the screens below.
    <View
      pointerEvents={shown ? "auto" : "box-none"}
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
        />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  page: { position: "absolute", left: 0 },
  bar: { position: "absolute", left: 0, right: 0, top: 0, zIndex: 2 },
});
