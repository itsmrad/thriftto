import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import {
  type ComponentType,
  createElement,
  type Ref,
  useEffect,
  useMemo,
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
  signInRedirect,
  visibleDecision,
} from "./bridge";
import { PROVIDERS, type Provider, STORES } from "./capture";
import { captureScript, cartDebugScript, cartScript } from "./capture.bundle";
import { openCartDrawer } from "./cart";

import {
  ADDRESS_PAGES,
  ATTENTION_TEXT,
  CONNECTED_KEY,
  type Connection,
  type Connections,
  connectionState,
  type Job,
  type JobEvent,
  restoreConnections,
  STATUS_TEXT,
  type StoreResult,
  settleMs,
  startSearch,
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
  scheme,
} from "./ui";

type NativeEvent<T> = { nativeEvent: T };
type WebProps = {
  ref?: Ref<WebView>;
  source: { uri: string };
  style?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  injectedJavaScript?: string;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  webviewDebuggingEnabled?: boolean;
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
  webviewDebuggingEnabled: typeof __DEV__ !== "undefined" && __DEV__,
};

export function useConnected() {
  const [states, setStates] = useState<Connections>();
  useEffect(() => {
    void AsyncStorage.multiGet([
      CONNECTED_KEY,
      "thriftto.verifiedStores",
      "thriftto.connectedStores",
    ])
      .then(([current, verified, legacy]) => {
        const saved = restoreConnections(
          current?.[1] ?? null,
          verified?.[1] ?? null,
          legacy?.[1] ?? null,
        );
        setStates((previous) => ({ ...saved, ...previous }));
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (states)
      void AsyncStorage.setItem(CONNECTED_KEY, JSON.stringify(states)).catch(
        () => undefined,
      );
  }, [states]);
  const connected = useMemo(
    () => PROVIDERS.filter((provider) => states?.[provider] === "connected"),
    [states],
  );
  function record(provider: Provider, state: Connection) {
    setStates((previous) =>
      previous?.[provider] === state
        ? previous
        : { ...previous, [provider]: state },
    );
  }
  return {
    connected,
    states: states ?? {},
    record,
    connect: (provider: Provider) => record(provider, "connected"),
    disconnect: (provider: Provider) => record(provider, "login"),
  };
}

export type Visible = {
  orderTitle?: string;
  provider: Provider;
  uri: string;
  mode: "connect" | "address" | "fix" | "buy" | "checkout";
};

export function connectionLabel(provider: Provider, state: Connection) {
  const name = STORES[provider].name;
  switch (state) {
    case "address":
      return `Set your delivery address on ${name}`;
    case "login":
      return `Sign in to ${name}`;
    case "retry":
      return "Retry";
    case "connected":
      return "Connected";
  }
}

export function StorePage({
  reconcile,
  page,
  done,
  unverified,
  close,
  reduced,
}: {
  page: Visible;
  reconcile: (() => void) | undefined;
  done: () => void;
  unverified: (state: Connection, outcome: StoreResult) => void;
  close: () => void;
  reduced: boolean;
}) {
  const [uri, setUri] = useState(page.uri);
  const storefront = useRef<WebView>(null);
  const opened = useRef(false);
  const [diagnostic, setDiagnostic] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const [notice, setNotice] = useState("");
  const verification = useRef<ReturnType<typeof startSearch> | undefined>(
    undefined,
  );
  useEffect(() => () => verification.current?.cancel(), []);
  const name = STORES[page.provider].name;
  const signIn =
    page.mode === "connect" || page.mode === "fix" ? page.provider : undefined;
  const chooseAddress = signIn && ADDRESS_PAGES[signIn];
  const [retry, setRetry] = useState(false);
  function finish() {
    if (verification.current || !loaded) return;
    if (chooseAddress) return done();
    setRetry(false);
    setDiagnostic(undefined);
    setNotice("Checking for prices…");
    verification.current = startSearch({
      query: "milk",
      connected: [page.provider],
      mount: setJobs,
      update: (provider, outcome) => {
        const state = connectionState(outcome);
        if (state !== "connected") {
          unverified(state, outcome);
          setDiagnostic(state === "retry" ? outcome.diagnostic : undefined);
          setRetry(state === "retry" || state === "login");
          setNotice(
            state === "retry"
              ? "Couldn’t verify prices. Check the store and retry."
              : connectionLabel(provider, state),
          );
        }
      },
      done: (items) => {
        verification.current = undefined;
        if (items.some((item) => Number(item.priceInr) > 0)) done();
      },
    });
  }
  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      statusBarTranslucent
    >
      <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
        <StatusBar
          barStyle={scheme === "light" ? "dark-content" : "light-content"}
        />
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
              accessibilityLabel={
                retry ? `Retry ${name} sign-in check` : `Done with ${name}`
              }
              disabled={!loaded || !!jobs.length}
              onPress={finish}
              style={s.done}
            >
              <Text style={s.doneLabel}>{retry ? "Retry" : "Done"}</Text>
            </Button>
          )}
        </Bar>
        <View style={s.instructions}>
          {page.mode !== "buy" && (
            <Text style={s.note}>
              {page.mode === "address"
                ? `Choose your delivery address on ${name}. thriftto never reads or saves it. Tap Done to check prices with a milk search.`
                : chooseAddress
                  ? `Sign in on ${name}, then tap Done to choose your delivery address.`
                  : page.mode === "connect"
                    ? `Sign in and set your delivery location on ${name}. Tap Done to check prices with a milk search.`
                    : page.mode === "checkout"
                      ? `Check your ${name} cart, choose payment and pay on ${name}.${page.provider === "blinkit" || page.provider === "amazon-now" ? " If the cart stays closed, tap the store’s cart button." : ""}`
                      : `Fix what ${name} is asking for. Tap Done to check prices with a milk search.`}
            </Text>
          )}
          {!!notice && (
            <Text accessibilityLiveRegion="polite" style={s.note}>
              {notice}
            </Text>
          )}
          {diagnostic && <Text style={s.diagnostic}>{diagnostic}</Text>}
        </View>
        <HiddenPages jobs={jobs} report={verification.current?.event} />
        <View style={s.grow}>
          {createElement(Web, {
            ...shared,
            ref: storefront,
            setSupportMultipleWindows: signIn === "instamart",
            source: { uri },
            onLoadStart: () => setLoaded(false),
            onError: () => {
              verification.current?.cancel();
              verification.current = undefined;
              setJobs([]);
              setLoaded(false);
              setDiagnostic(undefined);
              setNotice("Couldn’t load the store. Close and retry.");
            },
            onLoad: (event) => {
              setLoaded(true);
              if (page.mode !== "checkout" || opened.current) return;
              const script = openCartDrawer(
                page.provider,
                event.nativeEvent.url,
              );
              if (!script) return;
              opened.current = true;
              storefront.current?.injectJavaScript(script);
            },
            style: s.web,
            allowsBackForwardNavigationGestures: true,
            onShouldStartLoadWithRequest: (request) => {
              const decision = visibleDecision(
                request.url,
                request.isTopFrame,
                signIn,
              );
              if (decision === "load") return true;
              if (decision === "external") confirmExternal(request.url);
              return false;
            },
            onOpenWindow: (event) => {
              const target = event.nativeEvent.targetUrl;
              const decision = visibleDecision(target, true, signIn);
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
const searchScript = (provider: Provider) =>
  `window.__thrifttoSettle=${settleMs(provider)};${captureScript}`;
function HiddenPage({ job, report }: { job: Job; report: Report }) {
  const web = useRef<WebView>(null);
  const [diagnostic] = useState(() =>
    typeof __DEV__ !== "undefined" && __DEV__ && job.kind === "cart"
      ? (
          require("./cart-diagnostic") as typeof import("./cart-diagnostic")
        ).cartDiagnostic(job.provider, (line) => console.log(line))
      : undefined,
  );
  useEffect(() => () => diagnostic?.finish("uncertain"), [diagnostic]);
  const [receipt] = useState(() =>
    job.kind === "cart" ? randomUUID() : undefined,
  );
  const [{ channel, atDocumentEnd }] = useState(() => {
    const channel = bridge(
      jobIdentity(job),
      job.url,
      job.kind === "cart" ? job.productId : undefined,
      job.kind === "search" && job.provider === "amazon-now"
        ? job.storefrontQuery
        : undefined,
    );
    const atDocumentEnd =
      design.ios && job.kind === "search" && channel.commit(job.url)
        ? channel.script(searchScript(job.provider))
        : undefined;
    return { channel, atDocumentEnd };
  });
  const started = useRef<string | undefined>(undefined);
  const injectedCart = useRef(false);
  function reject(url?: string) {
    diagnostic?.finish("uncertain", "navigation");
    channel.invalidate();
    const location =
      job.kind === "search" &&
      !!url &&
      ((job.provider === "flipkart-minutes" && minutesLocationGate(url)) ||
        (url !== job.url && url === ADDRESS_PAGES[job.provider]));
    report(job.id, {
      type: "error",
      reason: location
        ? "location"
        : job.kind === "search" && url && signInRedirect(job.url, url)
          ? "login"
          : "navigation",
      url: job.url,
    });
  }
  useEffect(() => () => channel.invalidate(), [channel]);
  if (
    !(
      canInspect(job.url) ||
      (job.kind === "search" &&
        job.provider === "amazon-now" &&
        job.storefrontQuery &&
        job.url === ADDRESS_PAGES["amazon-now"])
    )
  )
    return null;
  return createElement(Web, {
    ...shared,
    ref: web,
    ...(atDocumentEnd && {
      injectedJavaScript: atDocumentEnd,
      sharedCookiesEnabled: false,
    }),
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
      if (atDocumentEnd) return;
      if (injectedCart.current && nativeEvent.url === job.url) return;
      if (!started.current || !channel.commit(nativeEvent.url))
        return reject(nativeEvent.url);
      const code =
        job.kind === "cart"
          ? `window.__thrifttoCart=${JSON.stringify(job)};window.__thrifttoConfirmed=()=>window.ReactNativeWebView.postMessage(${JSON.stringify(receipt)});${diagnostic && cartDebugScript ? cartDebugScript : cartScript}`
          : searchScript(job.provider);
      injectedCart.current = job.kind === "cart";
      web.current?.injectJavaScript(channel.script(code));
    },
    onMessage: ({ nativeEvent }) => {
      if (!started.current) return;
      const data = channel.accept(
        nativeEvent.url,
        nativeEvent.data,
        diagnostic?.trace,
      );
      if (job.kind === "cart" && receipt && data === receipt) {
        diagnostic?.finish("added");
        report(job.id, {
          type: "message",
          url: job.url,
          readback: true,
          data: JSON.stringify({
            type: "thriftto-cart",
            status: "added",
            added: job.quantity,
            priceInr: job.priceInr,
          }),
        });
        return;
      }
      if (diagnostic && data !== undefined) {
        try {
          const result = JSON.parse(data);
          if (
            result?.type === "thriftto-cart" &&
            result.status !== "progress"
          ) {
            diagnostic.finish(
              result.reason === "not_confirmed" ? "not_confirmed" : "uncertain",
              result.reason,
            );
          }
        } catch {}
      }
      if (data !== undefined)
        report(job.id, { type: "message", data, url: job.url });
    },
    onHttpError: ({ nativeEvent }) => {
      if (!channel.allows(nativeEvent.url) || nativeEvent.statusCode < 400)
        return;
      diagnostic?.finish("uncertain", "http_error");
      channel.invalidate();
      report(job.id, {
        type: "error",
        url: job.url,
        statusCode: nativeEvent.statusCode,
        ...([403, 429].includes(nativeEvent.statusCode)
          ? { reason: "blocked" as const }
          : {}),
      });
    },
    onError: () => {
      diagnostic?.finish("uncertain", "load_error");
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
  states,
  results,
  open,
  disconnect,
  debug,
  setDebug,
  close,
  reduced,
}: {
  connected: readonly Provider[];
  states: Connections;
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
        connected store’s search page on this device, in the background, and
        reads the prices shown. Your store sign-ins stay in this app’s browser
        on this device; thriftto never reads them.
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
          typeof result === "object" &&
          (attention || debug || states[provider] === "retry")
            ? result.diagnostic
            : undefined;
        const access = states[provider] ?? "login";
        const address = access === "address";
        const state = connectionLabel(provider, access);
        return (
          <View key={provider} style={s.row}>
            <Button
              accessibilityLabel={`${name}, ${state}. ${diagnostic ?? ""} ${on ? "Open store" : "Connect"}`}
              onPress={() =>
                open({
                  provider,
                  uri: address
                    ? (ADDRESS_PAGES[provider] ?? STORES[provider].start)
                    : attention && access === "retry"
                      ? attention.url
                      : STORES[provider].start,
                  mode: address
                    ? "address"
                    : access === "retry"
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

export function Results({
  connected,
  states,
  results,
  fix,
  hasProducts,
  reduced,
}: {
  reduced: boolean;
  connected: readonly Provider[];
  states: Connections;
  results: Partial<Record<Provider, StoreResult | "loading">>;
  fix: (provider: Provider, url: string, mode: "address" | "fix") => void;
  hasProducts: boolean;
}) {
  const providers = [
    ...connected,
    ...PROVIDERS.filter((provider) => !connected.includes(provider)),
  ];
  const searching = connected.some(
    (provider) => results[provider] === "loading",
  );
  const issues = providers.flatMap((provider) => {
    const result = results[provider];
    if (typeof result !== "object" || !("url" in result)) return [];
    const address =
      connectionState(result) === "address"
        ? connectionLabel(provider, "address")
        : undefined;
    return [
      {
        provider,
        address,
        url: address ? (ADDRESS_PAGES[provider] ?? result.url) : result.url,
        diagnostic: result.diagnostic,
        hint:
          result.status === "attention"
            ? (address ?? ATTENTION_TEXT[result.reason])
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
          const result = results[provider];
          const issue = issues.find((entry) => entry.provider === provider);
          const access = states[provider] ?? (on ? "connected" : "login");
          const state =
            result === "loading"
              ? STATUS_TEXT.loading
              : on && result?.status === "found"
                ? `${result.items.length} found`
                : on && result?.status === "no_results"
                  ? "No matches"
                  : connectionLabel(provider, access);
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
          return issue || !on ? (
            <Button
              key={provider}
              accessibilityLabel={
                issue?.address ?? (access === "retry" ? `Retry ${name}` : state)
              }
              style={[s.chip, s.issue]}
              onPress={() =>
                fix(
                  provider,
                  issue?.url ??
                    (access === "address"
                      ? ADDRESS_PAGES[provider]
                      : undefined) ??
                    STORES[provider].start,
                  issue?.address || access === "address" ? "address" : "fix",
                )
              }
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
  issue: { backgroundColor: scheme === "light" ? "#FCE8E6" : "#382925" },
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
