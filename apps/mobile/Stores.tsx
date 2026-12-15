import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  type ComponentType,
  createElement,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Image,
  Linking,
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
  navigationDecision,
  PROVIDERS,
  type Provider,
  type ReviewItem,
  STORES,
} from "./capture";
import { captureScript, cartScript } from "./capture.bundle";
import { cartNavigation } from "./cart";

import { price } from "./products";
import {
  ATTENTION_TEXT,
  CONNECTED_KEY,
  type Job,
  type JobEvent,
  type PackGroup,
  parseConnected,
  SETTLE_MS,
  STATUS_TEXT,
  type StoreResult,
  searchNavigation,
} from "./search";
import { Button, palette as c, Icon } from "./ui";

type NativeEvent<T> = { nativeEvent: T };
type WebProps = {
  source: { uri: string };
  style?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  injectedJavaScript?: string;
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
  originWhitelist: ["https://*", "http://*"],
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
    const list = PROVIDERS.filter((provider) => next.includes(provider));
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
  provider: Provider;
  uri: string;
  mode: "connect" | "fix" | "buy" | "checkout";
};

export function StorePage({
  page,
  done,
  close,
  reduced,
}: {
  page: Visible;
  done: () => void;
  close: () => void;
  reduced: boolean;
}) {
  const [uri, setUri] = useState(page.uri);
  const [message, setMessage] = useState("");
  const name = STORES[page.provider].name;
  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      statusBarTranslucent
    >
      <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
        <StatusBar barStyle="light-content" />
        <View style={s.header}>
          <Button accessibilityLabel={`Close ${name}`} onPress={close}>
            <Icon name="close" />
          </Button>
          <Text accessibilityRole="header" style={s.title}>
            {page.mode === "buy"
              ? `Buy on ${name}`
              : page.mode === "checkout"
                ? `Pay on ${name}`
                : name}
          </Text>
          {page.mode === "buy" || page.mode === "checkout" ? (
            <View style={s.spacer} />
          ) : (
            <Button onPress={done} style={s.done}>
              <Text style={s.doneLabel}>Done</Text>
            </Button>
          )}
        </View>
        {page.mode !== "buy" && (
          <Text style={s.note}>
            {page.mode === "connect"
              ? `Sign in and set your delivery location on ${name}, then tap Done.`
              : page.mode === "checkout"
                ? `Check your ${name} cart, choose payment and pay on ${name}. thriftto doesn’t see this page.`
                : `Fix what ${name} is asking for, then tap Done and try again.`}
          </Text>
        )}
        {message ? (
          <Text accessibilityRole="alert" style={s.note}>
            {message}
          </Text>
        ) : null}
        <View style={s.grow}>
          {createElement(Web, {
            ...shared,
            source: { uri },
            style: s.web,
            allowsBackForwardNavigationGestures: true,
            onShouldStartLoadWithRequest: (request) => {
              const decision = navigationDecision(
                request.url,
                request.isTopFrame,
              );
              if (decision === "load") return true;
              if (decision === "external")
                void Linking.openURL(request.url).catch(() =>
                  setMessage("Couldn't open that link."),
                );
              return false;
            },
            onOpenWindow: (event) => {
              const target = event.nativeEvent.targetUrl;
              const decision = navigationDecision(target, true);
              if (decision === "load") setUri(target);
              else if (decision === "external")
                void Linking.openURL(target).catch(() => undefined);
            },
          })}
        </View>
        <SafeAreaView edges={["bottom"]} />
      </SafeAreaView>
    </Modal>
  );
}

export function HiddenPages({
  jobs,
  report,
}: {
  jobs: readonly Job[];
  report: (id: string, event: JobEvent) => void;
}) {
  const { width, height } = useWindowDimensions();
  const loaded = useRef(new WeakSet<Job>());
  const search = `window.__thrifttoSettle=${SETTLE_MS};${captureScript}`;
  const script = (job: Job) =>
    job.kind === "cart"
      ? `window.__thrifttoCart=${JSON.stringify({
          productId: job.productId,
          searchOnly: job.searchOnly,
          quantity: job.quantity,
          priceInr: job.priceInr,
        })};${cartScript}`
      : search;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[s.hidden, { width, height }]}
    >
      {jobs.map((job) =>
        createElement(Web, {
          ...shared,
          key: job.id,
          source: { uri: job.url },
          style: StyleSheet.absoluteFill,
          injectedJavaScript: script(job),
          onLoadStart: ({ nativeEvent }) => {
            loaded.current.add(job);
            if (job.kind === "search")
              report(job.id, { type: "loading", url: nativeEvent.url });
          },
          onShouldStartLoadWithRequest: (request) => {
            if (request.isTopFrame === false) return true;
            if (job.kind === "cart")
              return job.searchOnly
                ? !loaded.current.has(job) && request.url === job.url
                : cartNavigation(request.url, loaded.current.has(job));
            if (searchNavigation(job.provider, request.url)) return true;
            report(job.id, {
              type: "error",
              url: request.url,
              reason: "navigation",
            });
            return false;
          },
          onMessage: (event) =>
            report(job.id, {
              type: "message",
              data: event.nativeEvent.data,
              url: event.nativeEvent.url,
            }),
          onHttpError: (event) => {
            if (event.nativeEvent.statusCode >= 400)
              report(job.id, {
                type: "error",
                url: event.nativeEvent.url,
                ...([403, 429].includes(event.nativeEvent.statusCode)
                  ? { reason: "blocked" as const }
                  : {}),
              });
          },
          onError: (event) =>
            report(job.id, { type: "error", url: event.nativeEvent.url }),
        }),
      )}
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
    <Modal
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      statusBarTranslucent
    >
      <SafeAreaView style={s.root} edges={["top", "left", "right", "bottom"]}>
        <StatusBar barStyle="light-content" />
        <View style={s.header}>
          <Text accessibilityRole="header" style={s.title}>
            Connect your stores
          </Text>
          <Button accessibilityLabel="Close store list" onPress={close}>
            <Icon name="close" />
          </Button>
        </View>
        <ScrollView contentContainerStyle={s.list}>
          <Text style={s.note}>
            Sign in once on each store. When you search, thriftto opens each
            connected store’s search page once on this device, in the
            background, and reads the prices shown. Your store sign-ins stay in
            this app’s browser on this device; thriftto never reads them.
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
            const state = attention
              ? STATUS_TEXT.attention
              : on
                ? "Connected"
                : "Not connected";
            return (
              <View key={provider} style={s.row}>
                <Button
                  accessibilityLabel={`${name}, ${state}. ${diagnostic ?? ""} ${on ? "Open store" : "Connect"}`}
                  onPress={() =>
                    open({
                      provider,
                      uri: attention ? attention.url : STORES[provider].start,
                      mode: attention ? "fix" : "connect",
                    })
                  }
                  style={s.rowMain}
                >
                  <View style={s.grow}>
                    <Text style={s.name}>{name}</Text>
                    <Text style={[s.note, attention && s.warn]}>{state}</Text>
                    {diagnostic && <Text style={s.note}>{diagnostic}</Text>}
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
              accessibilityLabel="Manual capture (debug)"
              value={debug}
              onValueChange={setDebug}
              trackColor={{ true: c.mint, false: c.border }}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function discount(item: ReviewItem) {
  if (!item.mrpInr) return undefined;
  const mrp = Number(item.mrpInr);
  const off = Math.floor(((mrp - Number(item.priceInr)) / mrp) * 100);
  return off > 0 ? off : undefined;
}

export function Results({
  connected,
  results,
  groups,
  fix,
  buy,
  add,
}: {
  connected: readonly Provider[];
  results: Partial<Record<Provider, StoreResult | "loading">>;
  groups: PackGroup[];
  fix: (provider: Provider, url: string) => void;
  buy: (item: ReviewItem) => void;
  add: (item: ReviewItem) => void;
}) {
  return (
    <View style={s.results}>
      <Text accessibilityRole="header" style={s.name}>
        Your stores
      </Text>
      {connected.map((provider) => {
        const result = results[provider];
        const status = typeof result === "object" ? result.status : "loading";
        const name = STORES[provider].name;
        const detail =
          typeof result === "object" && result.status === "attention"
            ? ATTENTION_TEXT[result.reason]
            : STATUS_TEXT[status];
        return (
          <View
            key={provider}
            accessible={!(typeof result === "object" && "url" in result)}
            accessibilityLabel={`${name}: ${detail}`}
            style={s.status}
          >
            <View style={s.grow}>
              <Text style={s.name}>{name}</Text>
              <Text
                style={[
                  s.note,
                  (status === "attention" || status === "timed_out") && s.warn,
                ]}
              >
                {detail}
              </Text>
              {typeof result === "object" &&
                "url" in result &&
                result.diagnostic && (
                  <Text style={s.note}>{result.diagnostic}</Text>
                )}
            </View>
            {typeof result === "object" && "url" in result && (
              <Button
                accessibilityLabel={`Open ${name} to fix`}
                onPress={() => fix(provider, result.url)}
              >
                <Text style={s.action}>Open {name}</Text>
              </Button>
            )}
          </View>
        );
      })}
      {groups.map((group) => (
        <View key={group.pack} style={s.group}>
          <Text accessibilityRole="header" style={s.pack}>
            {group.pack}
          </Text>
          {group.items.map((item) => {
            const best = group.best.has(item.id);
            const off = discount(item);
            const name = STORES[item.provider].name;
            const priceText = price(Math.round(Number(item.priceInr) * 100));
            return (
              <View key={item.id} style={[s.offer, best && s.best]}>
                {item.imageUrl ? (
                  <Image
                    source={{ uri: item.imageUrl }}
                    style={s.image}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <View style={s.image} />
                )}
                <View style={s.grow}>
                  <Text style={s.name} numberOfLines={2}>
                    {item.label}
                  </Text>
                  <Text style={s.note}>
                    {name} · {item.pack} ·{" "}
                    {item.available ? "In stock" : "Out of stock"}
                  </Text>
                  <View style={s.prices}>
                    <Text style={[s.price, best && s.bestText]}>
                      {priceText}
                    </Text>
                    {item.mrpInr && (
                      <Text style={s.mrp}>
                        {price(Math.round(Number(item.mrpInr) * 100))}
                      </Text>
                    )}
                    {off && <Text style={s.note}>{off}% off</Text>}
                    {best && <Text style={s.bestText}>Cheapest</Text>}
                  </View>
                  <View style={s.actions}>
                    <Button
                      accessibilityLabel={`Add ${item.label} from ${name} to your thriftto cart`}
                      onPress={() => add(item)}
                      style={s.add}
                    >
                      <Text style={s.addLabel}>Add to cart</Text>
                    </Button>
                    <Button
                      accessibilityLabel={`Buy ${item.label} on ${name}`}
                      onPress={() => buy(item)}
                    >
                      <Text style={s.action}>Buy on {name}</Text>
                    </Button>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1 },
  spacer: { width: 44 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 12,
  },
  title: { color: c.ivory, fontSize: 20, fontWeight: "700", flexShrink: 1 },
  done: { backgroundColor: c.mint, borderRadius: 22, paddingHorizontal: 16 },
  doneLabel: { color: c.ink, fontWeight: "700" },
  web: { flex: 1, backgroundColor: "#fff" },
  hidden: { position: "absolute", left: 0, top: 0, opacity: 0 },
  list: { padding: 16, gap: 4 },
  note: { color: c.muted, fontSize: 14, paddingHorizontal: 0, marginTop: 2 },
  warn: { color: "#F0B4A8" },
  action: { color: c.mint, fontWeight: "600", fontSize: 15 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  rowMain: { flex: 1, gap: 8, justifyContent: "flex-start" },
  name: { color: c.ivory, fontWeight: "600", fontSize: 16 },
  results: { marginTop: 24, gap: 4 },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  group: { marginTop: 20, gap: 8 },
  pack: { color: c.ivory, fontSize: 18, fontWeight: "700" },
  offer: {
    flexDirection: "row",
    gap: 12,
    padding: 12,
    borderRadius: 18,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  best: { borderColor: c.mint },
  image: { width: 64, height: 64, borderRadius: 12, backgroundColor: c.ink },
  prices: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  price: { color: c.ivory, fontSize: 18, fontWeight: "700" },
  mrp: { color: c.muted, textDecorationLine: "line-through" },
  bestText: { color: c.mint, fontWeight: "700" },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    marginTop: 4,
  },
  add: { backgroundColor: c.mint, borderRadius: 22, paddingHorizontal: 14 },
  addLabel: { color: c.ink, fontWeight: "700" },
});
