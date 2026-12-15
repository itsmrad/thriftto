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
import { sensitivePath } from "./paths";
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
} from "./search";
import {
  Bar,
  Button,
  palette as c,
  design,
  Icon,
  Reveal,
  Skeleton,
  StoreMark,
} from "./ui";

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
        <Bar>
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
          {message ? (
            <Text accessibilityRole="alert" style={s.warn}>
              {message}
            </Text>
          ) : null}
        </View>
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
          onLoadStart: () => {
            loaded.current.add(job);
          },
          onShouldStartLoadWithRequest: (request) =>
            request.isTopFrame === false ||
            (job.kind === "cart"
              ? cartNavigation(request.url, loaded.current.has(job))
              : !sensitivePath(request.url) &&
                navigationDecision(request.url, true) === "load"),
          onMessage: (event) =>
            report(job.id, {
              type: "message",
              data: event.nativeEvent.data,
              url: event.nativeEvent.url,
            }),
          onHttpError: (event) => {
            if (event.nativeEvent.statusCode >= 400)
              report(job.id, { type: "error", url: event.nativeEvent.url });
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
        <Bar>
          <Text accessibilityRole="header" style={s.title}>
            Connect your stores
          </Text>
          <Button accessibilityLabel="Close store list" onPress={close}>
            <Icon name="close" />
          </Button>
        </Bar>
        <ScrollView contentContainerStyle={s.list}>
          <Text style={s.intro}>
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
            const state = attention
              ? STATUS_TEXT.attention
              : on
                ? "Connected"
                : "Not connected";
            return (
              <View key={provider} style={s.row}>
                <Button
                  accessibilityLabel={`${name}, ${state}. ${on ? "Open store" : "Connect"}`}
                  onPress={() =>
                    open({
                      provider,
                      uri: attention ? attention.url : STORES[provider].start,
                      mode: attention ? "fix" : "connect",
                    })
                  }
                  style={s.rowMain}
                >
                  <StoreMark provider={provider} />
                  <View style={s.grow}>
                    <Text style={s.name}>{name}</Text>
                    <Text
                      style={[s.note, on && s.bestText, attention && s.warn]}
                    >
                      {state}
                    </Text>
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
  reduced,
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
  reduced: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 340;
  return (
    <View style={s.results}>
      <Text accessibilityRole="header" style={s.title}>
        Your stores
      </Text>
      {connected.map((provider) => {
        const result = results[provider];
        const status = typeof result === "object" ? result.status : "loading";
        const name = STORES[provider].name;
        const detail =
          typeof result === "object" && result.status === "attention"
            ? `Needs attention · ${ATTENTION_TEXT[result.reason]}`
            : STATUS_TEXT[status];
        return (
          <View
            key={provider}
            accessible={!(typeof result === "object" && "url" in result)}
            accessibilityLabel={`${name}: ${detail}`}
            style={s.row}
          >
            <StoreMark provider={provider} />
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
              {status === "loading" && <Skeleton />}
            </View>
            {typeof result === "object" && "url" in result && (
              <Button
                accessibilityLabel={`Open ${name} to fix`}
                style={s.open}
                onPress={() => fix(provider, result.url)}
              >
                <Text style={s.action}>Open</Text>
                <Icon name="arrow" size={16} color={c.mint} />
              </Button>
            )}
          </View>
        );
      })}
      {connected.length > 0 &&
        connected.every((provider) => {
          const result = results[provider];
          return typeof result === "object" && result.status === "no_results";
        }) && (
          <Text accessibilityRole="alert" style={s.intro}>
            Try a shorter name or search without the pack size.
          </Text>
        )}
      {groups.map((group) => (
        <Reveal key={group.pack} reduced={reduced}>
          <View style={s.group}>
            <Text accessibilityRole="header" style={s.pack}>
              {group.pack}
            </Text>
            {group.items.map((item) => {
              const best = group.best.has(item.id);
              const off = discount(item);
              const name = STORES[item.provider].name;
              const priceText = price(Math.round(Number(item.priceInr) * 100));
              return (
                <View
                  key={item.id}
                  style={[s.offer, best && s.best, compact && s.stacked]}
                >
                  {item.imageUrl ? (
                    <Image
                      source={{ uri: item.imageUrl }}
                      style={s.image}
                      accessibilityIgnoresInvertColors
                    />
                  ) : (
                    <StoreMark provider={item.provider} />
                  )}
                  <View style={!compact && s.grow}>
                    <Text style={s.name}>{item.label}</Text>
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
                      {best && (
                        <View style={s.badge}>
                          <Icon name="check" size={14} color={c.ink} />
                          <Text style={s.badgeLabel}>Cheapest</Text>
                        </View>
                      )}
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
        </Reveal>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1 },
  spacer: { width: design.target },
  instructions: { paddingHorizontal: 20, paddingBottom: 12 },
  intro: { color: c.muted, fontSize: 15, lineHeight: 22, marginBottom: 10 },
  stacked: { flexDirection: "column" },
  open: { gap: 6 },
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
  list: { padding: 16, gap: 6 },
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
  results: { marginTop: 24, gap: 8 },
  group: { marginTop: 20, gap: 8 },
  pack: { color: c.ivory, fontSize: 18, fontWeight: "700" },
  offer: {
    flexDirection: "row",
    gap: 12,
    padding: 12,
    borderRadius: design.card,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  best: { borderColor: c.mint, backgroundColor: c.tinted },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: c.mint,
  },
  badgeLabel: { color: c.ink, fontSize: 13, fontWeight: "700" },
  image: { width: 64, height: 64, borderRadius: 12, backgroundColor: c.ink },
  prices: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  price: {
    color: c.ivory,
    fontSize: 24,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  mrp: { color: c.muted, textDecorationLine: "line-through" },
  bestText: { color: c.mint, fontWeight: "700" },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    marginTop: 12,
  },
  add: {
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 14,
  },
  addLabel: { color: c.ink, fontWeight: "700" },
});
