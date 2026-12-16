import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import {
  type ComponentType,
  createElement,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import {
  bridge,
  canInspect,
  minutesLocationGate,
  visibleDecision,
} from "./bridge";
import { AUTOMATIC_STORES, PROVIDERS, type Provider, STORES } from "./capture";
import { captureScript, cartScript } from "./capture.bundle";

import {
  ATTENTION_TEXT,
  CONNECTED_KEY,
  type Job,
  type JobEvent,
  parseConnected,
  SETTLE_MS,
  STATUS_TEXT,
  type StoreResult,
} from "./search";

import {
  Bar,
  Button,
  palette as c,
  confirmExternal,
  design,
  Icon,
  Sheet,
  Skeleton,
  StoreMark,
} from "./ui";

type NativeEvent<T> = { nativeEvent: T };
type WebProps = {
  ref?: Ref<WebView>;
  source: { uri: string };
  style?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  onLoad?: (event: NativeEvent<{ url: string }>) => void;
  onNavigationStateChange?: (nav: { url: string }) => void;
  onLoadStart?: (event: NativeEvent<{ url: string }>) => void;
  onShouldStartLoadWithRequest?: (request: {
    url: string;
    isTopFrame?: boolean;
  }) => boolean;
  onOpenWindow?: (event: NativeEvent<{ targetUrl: string }>) => void;
  onMessage?: (event: NativeEvent<{ data: string; url: string }>) => void;
  onHttpError?: (
    event: NativeEvent<{ statusCode: number; url: string }>,
  ) => void;
  onError?: (event: NativeEvent<{ url: string }>) => void;
};

// Platform prop types intersect to never under exactOptionalPropertyTypes.
const Web = WebView as unknown as ComponentType<WebProps>;
const shared = {
  originWhitelist: ["*"],
  sharedCookiesEnabled: true,
  setSupportMultipleWindows: false,
  javaScriptCanOpenWindowsAutomatically: false,
};

export function useConnected() {
  const [connected, setConnected] = useState<Provider[]>([]);
  useEffect(() => {
    void AsyncStorage.getItem(CONNECTED_KEY)
      .then((raw) => setConnected(parseConnected(raw)))
      .catch(() => setConnected([]));
  }, []);
  function save(next: Provider[]) {
    const list = AUTOMATIC_STORES.filter((provider) => next.includes(provider));
    setConnected(list);
    void AsyncStorage.setItem(CONNECTED_KEY, JSON.stringify(list)).catch(
      () => undefined,
    );
  }
  return {
    connected,
    connect: (provider: Provider) => save([...connected, provider]),
    disconnect: (provider: Provider) =>
      save(connected.filter((entry) => entry !== provider)),
  };
}

export type Visible = {
  orderTitle?: string;
  provider: Provider;
  uri: string;
  mode: "connect" | "fix" | "buy" | "checkout";
};

export function StorePage({
  reconcile,
  page,
  done,
  close,
  reduced,
}: {
  page: Visible;
  reconcile: (() => void) | undefined;
  done: () => void;
  close: () => void;
  reduced: boolean;
}) {
  const [uri, setUri] = useState(page.uri);
  const [loaded, setLoaded] = useState(false);
  const name = STORES[page.provider].name;
  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      statusBarTranslucent
    >
      <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
        <StatusBar barStyle="light-content" />
        <Bar>
          <Button accessibilityLabel={`Close ${name}`} onPress={close}>
            <Icon name="close" />
          </Button>
          <Text accessibilityRole="header" style={s.title}>
            {page.mode === "buy"
              ? `Buy on ${name}`
              : page.mode === "checkout"
                ? (page.orderTitle ?? `Pay on ${name}`)
                : name}
          </Text>
          {page.mode === "buy" || page.mode === "checkout" ? (
            <View style={s.spacer} />
          ) : (
            <Button
              accessibilityLabel={`Done with ${name}`}
              onPress={done}
              style={s.done}
            >
              <Text style={s.doneLabel}>Done</Text>
            </Button>
          )}
        </Bar>
        <View style={s.instructions}>
          {page.mode !== "buy" && (
            <Text style={s.note}>
              {page.mode === "connect"
                ? `Sign in and set your delivery location on ${name}, then tap Done.`
                : page.mode === "checkout"
                  ? `Check your ${name} cart, choose payment and pay on ${name}. thriftto doesn’t see this page.`
                  : `Fix what ${name} is asking for, then tap Done and try again.`}
            </Text>
          )}
        </View>
        <View style={s.grow}>
          {createElement(Web, {
            ...shared,
            source: { uri },
            onLoadStart: () => setLoaded(false),
            onLoad: () => setLoaded(true),
            style: s.web,
            allowsBackForwardNavigationGestures: true,
            onShouldStartLoadWithRequest: (request) => {
              const decision = visibleDecision(request.url, request.isTopFrame);
              if (decision === "load") return true;
              if (decision === "external") confirmExternal(request.url);
              return false;
            },
            onOpenWindow: (event) => {
              const target = event.nativeEvent.targetUrl;
              const decision = visibleDecision(target, true);
              if (decision === "load") setUri(target);
              else if (decision === "external") confirmExternal(target);
            },
          })}
        </View>
        {reconcile && (
          <Button
            accessibilityLabel={`I checked my cart on ${name}`}
            disabled={!loaded}
            onPress={reconcile}
            style={s.done}
          >
            <Text style={s.doneLabel}>I checked my cart on {name}</Text>
          </Button>
        )}
        <SafeAreaView edges={["bottom"]} />
      </SafeAreaView>
    </Modal>
  );
}

const identities = new WeakMap<Job, string>();
function jobIdentity(job: Job) {
  let id = identities.get(job);
  if (!id) {
    id = randomUUID();
    identities.set(job, id);
  }
  return id;
}

type Report = (id: string, event: JobEvent) => void;
function HiddenPage({ job, report }: { job: Job; report: Report }) {
  const web = useRef<WebView>(null);
  const [channel] = useState(() =>
    bridge(
      jobIdentity(job),
      job.url,
      job.kind === "cart" ? job.productId : undefined,
    ),
  );
  const started = useRef<string | undefined>(undefined);
  function reject(url?: string) {
    channel.invalidate();
    const location =
      job.kind === "search" &&
      job.provider === "flipkart-minutes" &&
      !!url &&
      minutesLocationGate(url);
    report(job.id, {
      type: "error",
      reason: location ? "location" : "navigation",
      url: job.url,
    });
  }
  useEffect(() => () => channel.invalidate(), [channel]);
  if (
    !canInspect(job.url) ||
    (job.kind === "search" && !AUTOMATIC_STORES.includes(job.provider))
  )
    return null;
  return createElement(Web, {
    ...shared,
    ref: web,
    source: { uri: job.url },
    style: StyleSheet.absoluteFill,
    onLoadStart: ({ nativeEvent }) => {
      if (
        !channel.allows(nativeEvent.url) ||
        (started.current &&
          (started.current !== job.url || nativeEvent.url === job.url))
      )
        return reject(nativeEvent.url);
      started.current = nativeEvent.url;
      if (job.kind === "search")
        report(job.id, { type: "loading", url: job.url });
    },
    onNavigationStateChange: (nav) => {
      if (!channel.allows(nav.url)) reject(nav.url);
    },
    onShouldStartLoadWithRequest: (request) => {
      if (request.isTopFrame === false) return false;
      if (
        channel.allows(request.url) &&
        (!started.current ||
          (started.current === job.url && request.url !== job.url))
      )
        return true;
      reject(request.url);
      return false;
    },
    onOpenWindow: () => reject(),
    onLoad: ({ nativeEvent }) => {
      if (!started.current || !channel.commit(nativeEvent.url))
        return reject(nativeEvent.url);
      const code =
        job.kind === "cart"
          ? `window.__thrifttoCart=${JSON.stringify(job)};${cartScript}`
          : `window.__thrifttoSettle=${SETTLE_MS};${captureScript}`;
      web.current?.injectJavaScript(channel.script(code));
    },
    onMessage: ({ nativeEvent }) => {
      const data = channel.accept(nativeEvent.url, nativeEvent.data);
      if (data !== undefined)
        report(job.id, { type: "message", data, url: job.url });
    },
    onHttpError: ({ nativeEvent }) => {
      if (!channel.allows(nativeEvent.url) || nativeEvent.statusCode < 400)
        return;
      channel.invalidate();
      report(job.id, {
        type: "error",
        url: job.url,
        ...([403, 429].includes(nativeEvent.statusCode)
          ? { reason: "blocked" as const }
          : {}),
      });
    },
    onError: () => {
      channel.invalidate();
      report(job.id, { type: "error", url: job.url });
    },
  });
}

export function HiddenPages({
  jobs,
  report,
}: {
  jobs: readonly Job[];
  report: Report | undefined;
}) {
  const { width, height } = useWindowDimensions();
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[s.hidden, { width, height }]}
    >
      {report &&
        jobs.map((job) => (
          <HiddenPage key={jobIdentity(job)} job={job} report={report} />
        ))}
    </View>
  );
}

export function ConnectStores({
  connected,
  results,
  open,
  disconnect,
  debug,
  setDebug,
  close,
  reduced,
}: {
  connected: readonly Provider[];
  results: Partial<Record<Provider, StoreResult | "loading">>;
  open: (page: Visible) => void;
  disconnect: (provider: Provider) => void;
  debug: boolean;
  setDebug: (on: boolean) => void;
  close: () => void;
  reduced: boolean;
}) {
  return (
    <Sheet
      title="Connect your stores"
      closeLabel="Close store list"
      close={close}
      reduced={reduced}
    >
      <Text style={s.intro}>
        Sign in once on each store. When you search, thriftto opens each
        connected store’s search page once on this device, in the background,
        and reads the prices shown. Your store sign-ins stay in this app’s
        browser on this device; thriftto never reads them.
      </Text>
      {PROVIDERS.map((provider) => {
        const on = connected.includes(provider);
        const result = results[provider];
        const attention =
          typeof result === "object" &&
          (result.status === "attention" || result.status === "timed_out")
            ? result
            : undefined;
        const name = STORES[provider].name;
        const diagnostic =
          typeof result === "object" && (attention || debug)
            ? result.diagnostic
            : undefined;
        const state =
          provider === "amazon-now"
            ? "Search manually on Amazon Now. Automatic comparison is unavailable."
            : attention
              ? attention.status === "attention" &&
                attention.reason === "location" &&
                provider === "flipkart-minutes"
                ? "Open Flipkart Minutes and choose your delivery location once"
                : STATUS_TEXT.attention
              : on
                ? "Connected"
                : "Not connected";
        return (
          <View key={provider} style={s.row}>
            <Button
              accessibilityLabel={`${name}, ${state}. ${diagnostic ?? ""} ${on || provider === "amazon-now" ? "Open store" : "Connect"}`}
              onPress={() =>
                open({
                  provider,
                  uri: attention ? attention.url : STORES[provider].start,
                  mode:
                    provider === "amazon-now"
                      ? "buy"
                      : attention
                        ? "fix"
                        : "connect",
                })
              }
              style={s.rowMain}
            >
              <StoreMark provider={provider} />
              <View style={s.grow}>
                <Text style={s.name}>{name}</Text>
                <Text style={[s.note, on && s.bestText, attention && s.warn]}>
                  {state}
                </Text>
                {diagnostic && <Text style={s.diagnostic}>{diagnostic}</Text>}
              </View>
              <Icon name="arrow" color={c.muted} size={18} />
            </Button>
            {on && (
              <Button
                accessibilityLabel={`Disconnect ${name}`}
                onPress={() => disconnect(provider)}
              >
                <Text style={s.action}>Disconnect</Text>
              </Button>
            )}
          </View>
        );
      })}
      <View style={s.row}>
        <Text style={[s.note, s.grow]}>Manual capture (debug)</Text>
        <Switch
          accessibilityRole="switch"
          hitSlop={10}
          accessibilityLabel="Manual capture (debug)"
          value={debug}
          onValueChange={setDebug}
          trackColor={{ true: c.mint, false: c.border }}
        />
      </View>
    </Sheet>
  );
}

function chipState(
  connected: boolean,
  result: StoreResult | "loading" | undefined,
) {
  if (!connected) return "Not connected";
  if (!result) return "Search again";
  if (result === "loading") return STATUS_TEXT.loading;
  if (result.status === "found") return `${result.items.length} found`;
  return result.status === "no_results" ? "No matches" : STATUS_TEXT.attention;
}

export function Results({
  connected,
  results,
  fix,
  hasProducts,
  reduced,
}: {
  reduced: boolean;
  connected: readonly Provider[];
  results: Partial<Record<Provider, StoreResult | "loading">>;
  fix: (provider: Provider, url: string) => void;
  hasProducts: boolean;
}) {
  const providers = [
    ...connected,
    ...PROVIDERS.filter((provider) => !connected.includes(provider)),
  ];
  const searching = connected.some(
    (provider) => results[provider] === "loading",
  );
  const issues = connected.flatMap((provider) => {
    const result = results[provider];
    if (typeof result !== "object" || !("url" in result)) return [];
    return [
      {
        provider,
        url: result.url,
        diagnostic: result.diagnostic,
        hint:
          result.status === "attention"
            ? provider === "flipkart-minutes" && result.reason === "location"
              ? "Open Flipkart Minutes and choose your delivery location once"
              : ATTENTION_TEXT[result.reason]
            : STATUS_TEXT.timed_out,
      },
    ];
  });
  return (
    <View style={s.results}>
      <Text accessibilityRole="header" style={s.title}>
        Your stores
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.chips}
      >
        {providers.map((provider) => {
          const name = STORES[provider].name;
          const on = connected.includes(provider);
          const result = on ? results[provider] : undefined;
          const issue = issues.find((entry) => entry.provider === provider);
          const state =
            provider === "amazon-now"
              ? "Manual search only"
              : chipState(on, result);
          const content = (
            <>
              <StoreMark small provider={provider} />
              {result === "loading" && !reduced && (
                <ActivityIndicator size="small" color={c.mint} />
              )}
              <Text
                style={[
                  s.chipText,
                  issue && s.warn,
                  typeof result === "object" &&
                    result.status === "found" &&
                    s.bestText,
                ]}
              >
                {state}
              </Text>
              {issue && <Icon name="arrow" size={16} color={c.warning} />}
            </>
          );
          return issue ? (
            <Button
              key={provider}
              accessibilityLabel={`${name}: ${state}. ${issue.hint}. Open ${name} to fix`}
              style={[s.chip, s.issue]}
              onPress={() => fix(provider, issue.url)}
            >
              {content}
            </Button>
          ) : (
            <View
              key={provider}
              accessible
              accessibilityLabel={`${name}: ${state}`}
              style={s.chip}
            >
              {content}
            </View>
          );
        })}
      </ScrollView>
      {issues.map(({ provider, hint, diagnostic }) => (
        <View key={provider} style={s.detail}>
          <Text style={[s.note, s.warn]}>
            {STORES[provider].name}: {hint}.
          </Text>
          {diagnostic && <Text style={s.diagnostic}>{diagnostic}</Text>}
        </View>
      ))}
      {searching ? (
        <View
          accessible
          accessibilityLabel="Searching your stores"
          accessibilityState={{ busy: true }}
          style={s.comparison}
        >
          <View style={s.product}>
            <View style={s.image} />
            <View style={s.grow}>
              <Skeleton />
            </View>
          </View>
          <View style={s.offer}>
            <Skeleton />
            <Skeleton />
          </View>
        </View>
      ) : (
        !hasProducts && (
          <View style={s.empty}>
            <Icon name="search" size={30} color={c.mint} />
            <Text accessibilityRole="header" style={s.name}>
              No matches yet
            </Text>
            <Text style={s.note}>
              {issues.length
                ? "Open a highlighted store above, then search again."
                : connected.length
                  ? "Try a shorter name or leave out the pack size."
                  : "Connect a store to start comparing prices."}
            </Text>
          </View>
        )
      )}
    </View>
  );
}

const s = StyleSheet.create({
  detail: {
    backgroundColor: c.surface,
    padding: 14,
    borderRadius: design.offer,
  },
  diagnostic: {
    fontSize: 13,
    lineHeight: 19,
    color: c.muted,
    marginTop: 6,
    fontVariant: ["tabular-nums"],
  },
  root: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1 },
  spacer: { width: design.target },
  instructions: { paddingHorizontal: 20, paddingBottom: 12 },
  intro: { color: c.muted, fontSize: 15, lineHeight: 22, marginBottom: 10 },
  title: {
    color: c.ivory,
    fontSize: design.title,
    letterSpacing: -0.5,
    fontWeight: "700",
    flexShrink: 1,
  },
  done: {
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 16,
  },
  doneLabel: { color: c.ink, fontWeight: "700" },
  web: { flex: 1, backgroundColor: "#fff" },
  hidden: { position: "absolute", left: 0, top: 0, opacity: 0 },
  note: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 2 },
  warn: { color: c.warning },
  action: { color: c.mint, fontWeight: "600", fontSize: 15, flexShrink: 1 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: design.card,
    backgroundColor: c.surface,
  },
  rowMain: {
    flexGrow: 1,
    flexBasis: 175,
    gap: 12,
    justifyContent: "flex-start",
  },
  name: { color: c.ivory, fontWeight: "600", fontSize: design.body },
  results: { marginTop: 24, gap: 12 },
  chips: { gap: 8 },
  chip: {
    minHeight: design.target,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: design.chip,
    backgroundColor: c.surface,
  },
  issue: { backgroundColor: "#382925" },
  chipText: { fontSize: 14, fontWeight: "600", color: c.muted },
  comparison: {
    marginTop: 6,
    padding: 8,
    gap: 8,
    borderRadius: design.comparison,
    backgroundColor: c.surface,
    boxShadow: design.shadow,
    borderWidth: 1,
    borderColor: c.border,
  },
  empty: {
    gap: 8,
    alignItems: "center",
    padding: 24,
    backgroundColor: c.surface,
    borderRadius: design.card,
  },
  product: { flexDirection: "row", alignItems: "center", padding: 10, gap: 16 },
  image: { width: 68, height: 68, borderRadius: 16, backgroundColor: c.raised },
  offer: {
    padding: 16,
    gap: 10,
    borderRadius: design.offer,
    backgroundColor: c.ink,
    borderWidth: 1,
    borderColor: "transparent",
  },
  bestText: { color: c.mint, fontWeight: "700" },
});
