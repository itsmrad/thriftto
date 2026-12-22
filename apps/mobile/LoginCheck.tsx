import {
  type ComponentType,
  createElement,
  type ReactNode,
  type Ref,
  useRef,
  useState,
} from "react";
import { StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import {
  allowInWebView,
  blockedLabel,
  COMPANIES,
  COMPANY_LABEL,
  type Company,
  type FaresSeen,
  lookScript,
  readAnswers,
  type SignedIn,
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
  renderError?: () => ReactNode;
  onShouldStartLoadWithRequest?: (request: {
    url: string;
    isTopFrame?: boolean;
  }) => boolean;
  onOpenWindow?: (event: NativeEvent<{ targetUrl: string }>) => void;
  onLoad?: () => void;
  onMessage?: (event: NativeEvent<{ data: string }>) => void;
  onError?: () => void;
  onHttpError?: () => void;
  onLoadSubResourceError?: () => void;
  onContentProcessDidTerminate?: () => void;
  onRenderProcessGone?: () => void;
};

// Platform prop types intersect to never under exactOptionalPropertyTypes.
const Web = WebView as unknown as ComponentType<WebProps>;

const shared = {
  originWhitelist: ["*"],
  sharedCookiesEnabled: true,
  setSupportMultipleWindows: false,
  javaScriptCanOpenWindowsAutomatically: false,
  webviewDebuggingEnabled: false,
};

const CLEANUP =
  "When you're done, sign out of each company, then delete Expo Go.";

function Check() {
  const web = useRef<WebView>(null);
  const [company, setCompany] = useState<Company>();
  const [uri, setUri] = useState("");
  const [signedIn, setSignedIn] = useState<SignedIn>("unknown");
  const [faresSeen, setFaresSeen] = useState<FaresSeen>("no");
  const [blocked, setBlocked] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  function resetAnswers() {
    setSignedIn("unknown");
    setFaresSeen("no");
    setBlocked("");
    setLoadFailed(false);
  }

  function open(next: Company) {
    resetAnswers();
    setCompany(next);
    setUri(START_URL[next]);
  }

  function decide(url: string, top?: boolean) {
    if (allowInWebView(url, top)) return true;
    setBlocked(blockedLabel(url));
    return false;
  }

  const ignore = () => undefined;

  if (!company)
    return (
      <SafeAreaView style={s.root} edges={["top", "left", "right", "bottom"]}>
        <StatusBar
          barStyle={scheme === "light" ? "dark-content" : "light-content"}
        />
        <Text accessibilityRole="header" style={s.title}>
          Page check
        </Text>
        <Text style={s.note}>
          Sign in and look at the fares only. Stop before any Book, Request or
          Confirm button.
        </Text>
        {COMPANIES.map((id) => (
          <Button
            key={id}
            accessibilityLabel={COMPANY_LABEL[id]}
            onPress={() => open(id)}
            style={s.choice}
          >
            <Text style={s.choiceLabel}>{COMPANY_LABEL[id]}</Text>
          </Button>
        ))}
        <Text style={s.note}>{CLEANUP}</Text>
      </SafeAreaView>
    );

  return (
    <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
      <StatusBar
        barStyle={scheme === "light" ? "dark-content" : "light-content"}
      />
      <Bar>
        <Button
          accessibilityLabel="Back to the three choices"
          onPress={() => {
            setCompany(undefined);
            resetAnswers();
          }}
        >
          <Text style={s.action}>Back</Text>
        </Button>
        <Text accessibilityRole="header" style={s.barTitle}>
          {COMPANY_LABEL[company]}
        </Text>
        <Button
          accessibilityLabel="Reload"
          onPress={() => {
            resetAnswers();
            web.current?.reload();
          }}
        >
          <Text style={s.action}>Reload</Text>
        </Button>
      </Bar>
      <View style={s.status}>
        <Text accessibilityLiveRegion="polite" style={s.statusLine}>
          signed in: {signedIn} · fares seen: {faresSeen}
          {blocked
            ? blocked.includes(".")
              ? ` · blocked: ${blocked}`
              : ` · ${blocked}`
            : ""}
          {loadFailed ? " · Page did not load" : ""}
        </Text>
        <Text style={s.note}>
          Sign in and look at the fares only. Stop before any Book, Request or
          Confirm button.
        </Text>
        {company === "uber" && (
          <Text style={s.note}>
            Type MG Road Metro Station and Indiranagar Metro Station.
          </Text>
        )}
        <Text style={s.note}>{CLEANUP}</Text>
      </View>
      {createElement(Web, {
        ...shared,
        ref: web,
        source: { uri },
        style: s.web,
        allowsBackForwardNavigationGestures: true,
        renderError: () => <Text style={s.note}>Page did not load</Text>,
        onShouldStartLoadWithRequest: (request) =>
          decide(request.url, request.isTopFrame),
        onOpenWindow: (event) => {
          const target = event.nativeEvent.targetUrl;
          if (decide(target, true)) setUri(target);
        },
        onLoad: () => {
          setLoadFailed(false);
          web.current?.injectJavaScript(lookScript(company));
        },
        onMessage: (event) => {
          const answers = readAnswers(event.nativeEvent.data);
          if (!answers) return;
          setSignedIn(answers.signedIn);
          setFaresSeen(answers.faresSeen);
        },
        onError: () => setLoadFailed(true),
        onHttpError: ignore,
        onLoadSubResourceError: ignore,
        onContentProcessDidTerminate: () => setLoadFailed(true),
        onRenderProcessGone: () => setLoadFailed(true),
      })}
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
  status: { paddingBottom: 8 },
  statusLine: {
    color: c.ivory,
    fontSize: 15,
    fontWeight: "600",
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  web: { flex: 1, backgroundColor: "#fff" },
});
