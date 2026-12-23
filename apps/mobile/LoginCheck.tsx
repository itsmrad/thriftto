import {
  type ComponentRef,
  type ComponentType,
  createElement,
  type ReactNode,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AppState,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import {
  allowInWebView,
  coverActive,
  coverChanged,
  coverFailed,
  coverMessage,
  coverView,
  freshCover,
  PAGE_SCRIPT,
  PRESS_LOGIN_SCRIPT,
  type Rect,
  SITE_LABEL,
  START_URL,
} from "./login-check";
import { Bar, Button, palette as c, scheme } from "./ui";

type NativeEvent<T> = { nativeEvent: T };
type WebProps = {
  ref?: Ref<WebView>;
  source: { uri: string };
  style?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  webviewDebuggingEnabled?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  allowsLinkPreview?: boolean;
  injectedJavaScriptBeforeContentLoaded?: string;
  injectedJavaScriptBeforeContentLoadedForMainFrameOnly?: boolean;
  renderError?: () => ReactNode;
  onShouldStartLoadWithRequest?: (request: {
    url: string;
    isTopFrame?: boolean;
  }) => boolean;
  onOpenWindow?: (event: NativeEvent<{ targetUrl: string }>) => void;
  onLoadStart?: () => void;
  onNavigationStateChange?: () => void;
  onMessage?: (event: NativeEvent<{ data: string; url: string }>) => void;
  onError?: () => void;
  onHttpError?: () => void;
  onLoadSubResourceError?: () => void;
  onContentProcessDidTerminate?: () => void;
  onRenderProcessGone?: () => void;
};

// Platform prop types intersect to never under exactOptionalPropertyTypes.
const Web = WebView as unknown as ComponentType<WebProps>;

const SOURCE = { uri: START_URL };
const CLEANUP = "When you're done, this simulator is erased.";

// Everything except the hole takes the touch. With no hole, everything does.
function Cover({ hole, reason }: { hole?: Rect; reason: string }) {
  if (!hole)
    return (
      <View testID="cover" style={[s.shade, s.all]}>
        <Text style={s.why}>{reason}</Text>
      </View>
    );
  const { x, y, w, h } = hole;
  return [
    { side: "above", place: { left: 0, right: 0, top: 0, height: y } },
    { side: "below", place: { left: 0, right: 0, top: y + h, bottom: 0 } },
    { side: "left", place: { left: 0, width: x, top: y, height: h } },
    { side: "right", place: { left: x + w, right: 0, top: y, height: h } },
  ].map(({ side, place }) => (
    <View key={side} testID="cover" style={[s.shade, place]} />
  ));
}

function Check() {
  const web = useRef<WebView>(null);
  const keys = useRef<ComponentRef<typeof TextInput>>(null);
  const cover = useRef(freshCover());
  const shown = useRef(coverView(cover.current, 0));
  const [view, setView] = useState(shown.current);
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);

  function apply(next = cover.current) {
    cover.current = next;
    const now = coverView(next, Date.now());
    if (JSON.stringify(now) === JSON.stringify(shown.current)) return;
    if (shown.current.hole && !now.hole) {
      // Take the keyboard away from the page: a key must not reach it either.
      keys.current?.focus();
      keys.current?.blur();
    }
    shown.current = now;
    setView(now);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: apply only reads refs.
  useEffect(() => {
    const timer = setInterval(() => apply(), 200);
    const away = AppState.addEventListener("change", (state) =>
      apply(coverActive(cover.current, state === "active")),
    );
    return () => {
      clearInterval(timer);
      away.remove();
    };
  }, []);

  function restart(next: boolean) {
    setBlocked(false);
    apply(
      coverActive(
        freshCover(),
        (AppState.currentState ?? "active") === "active",
      ),
    );
    setOpen(next);
  }

  const bar = (
    <StatusBar
      barStyle={scheme === "light" ? "dark-content" : "light-content"}
    />
  );

  if (!open)
    return (
      <SafeAreaView style={s.root} edges={["top", "left", "right", "bottom"]}>
        {bar}
        <Text accessibilityRole="header" style={s.title}>
          Ola login check{SITE_LABEL}
        </Text>
        <Text style={s.note}>
          Only the sign-in form takes taps. Nothing here can book a ride.
        </Text>
        {Platform.OS === "ios" ? (
          <Button
            accessibilityLabel="Open Ola"
            onPress={() => restart(true)}
            style={s.choice}
          >
            <Text style={s.choiceLabel}>Open Ola</Text>
          </Button>
        ) : (
          <Text style={s.note}>This check runs on an iPhone only.</Text>
        )}
        <Text style={s.note}>{CLEANUP}</Text>
      </SafeAreaView>
    );

  const failed = () => apply(coverFailed(cover.current));
  const changed = () => apply(coverChanged(cover.current));
  const ignore = () => undefined;

  return (
    <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
      {bar}
      <Bar>
        <Button accessibilityLabel="Back" onPress={() => restart(false)}>
          <Text style={s.action}>Back</Text>
        </Button>
        <Text accessibilityRole="header" style={s.barTitle}>
          Ola{SITE_LABEL}
        </Text>
        <Button
          accessibilityLabel="Sign in to Ola"
          onPress={() => {
            apply({ ...cover.current, noLogin: false });
            web.current?.injectJavaScript(PRESS_LOGIN_SCRIPT);
          }}
        >
          <Text style={s.action}>Sign in to Ola</Text>
        </Button>
      </Bar>
      <Text accessibilityLiveRegion="polite" style={s.status} numberOfLines={1}>
        signed in: {view.signedIn}
        {blocked ? " · a page or window was blocked" : ""}
      </Text>
      <TextInput
        ref={keys}
        style={s.keys}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        autoCorrect={false}
        caretHidden
        // A key pressed just as the cover shuts lands here: it is not kept.
        value=""
      />
      {/* A new size (rotation) moves the form: cover until it is found again. */}
      <View style={s.page} onLayout={changed}>
        <View
          testID="page"
          style={s.page}
          // Covered, the web view gets nothing at all, a hovering mouse included.
          pointerEvents={view.hole ? "auto" : "none"}
          accessibilityElementsHidden={!view.hole}
          importantForAccessibility={view.hole ? "auto" : "no-hide-descendants"}
        >
          {createElement(Web, {
            ref: web,
            source: SOURCE,
            style: s.web,
            // Every address is decided below, so none is handed to another app.
            originWhitelist: ["*"],
            sharedCookiesEnabled: true,
            setSupportMultipleWindows: false,
            javaScriptCanOpenWindowsAutomatically: false,
            webviewDebuggingEnabled: false,
            allowsBackForwardNavigationGestures: false,
            allowsLinkPreview: false,
            injectedJavaScriptBeforeContentLoaded: PAGE_SCRIPT,
            injectedJavaScriptBeforeContentLoadedForMainFrameOnly: false,
            renderError: () => <Text style={s.note}>Page did not load</Text>,
            onShouldStartLoadWithRequest: (request) => {
              const ok = allowInWebView(request.url, request.isTopFrame);
              if (!ok) setBlocked(true);
              return ok;
            },
            // A new window is never opened.
            onOpenWindow: () => setBlocked(true),
            onLoadStart: changed,
            onNavigationStateChange: changed,
            onMessage: (event) =>
              apply(
                coverMessage(
                  cover.current,
                  event.nativeEvent.data,
                  event.nativeEvent.url,
                  Date.now(),
                ),
              ),
            onError: failed,
            onHttpError: ignore,
            onLoadSubResourceError: ignore,
            onContentProcessDidTerminate: failed,
            onRenderProcessGone: failed,
          })}
        </View>
        <Cover {...view} />
      </View>
      <SafeAreaView edges={["bottom"]} />
    </SafeAreaView>
  );
}

export default function LoginCheck() {
  return (
    <SafeAreaProvider>
      <Check />
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  title: {
    color: c.ivory,
    fontSize: 22,
    fontWeight: "700",
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  barTitle: {
    color: c.ivory,
    fontSize: 17,
    fontWeight: "700",
    flexShrink: 1,
  },
  note: {
    color: c.muted,
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  choice: {
    marginHorizontal: 20,
    marginTop: 12,
    backgroundColor: c.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 16,
  },
  choiceLabel: { color: c.ivory, fontWeight: "700", fontSize: 17 },
  action: { color: c.mint, fontWeight: "600", fontSize: 15 },
  status: {
    color: c.ivory,
    fontSize: 15,
    fontWeight: "600",
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  keys: { position: "absolute", width: 1, height: 1, opacity: 0 },
  page: { flex: 1 },
  web: { flex: 1, backgroundColor: "#fff" },
  shade: { position: "absolute", backgroundColor: "rgba(0,0,0,0.3)" },
  all: {
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: "flex-end",
  },
  why: {
    color: c.ivory,
    backgroundColor: c.ink,
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
    padding: 16,
  },
});
