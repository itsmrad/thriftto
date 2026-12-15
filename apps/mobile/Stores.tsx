import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  type ComponentType,
  createElement,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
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
import { cartNavigation, paise } from "./cart";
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
import {
  Bar,
  Button,
  palette as c,
  design,
  Icon,
  Reveal,
  Sheet,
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
          onLoadStart: ({ nativeEvent }) => {
            loaded.current.add(job);
            if (job.kind === "search")
              report(job.id, { type: "loading", url: nativeEvent.url });
          },
          onShouldStartLoadWithRequest: (request) => {
            if (request.isTopFrame === false) return true;
            if (job.kind === "cart")
              return cartNavigation(request.url, loaded.current.has(job));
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

function discount(item: ReviewItem) {
  if (!item.mrpInr) return undefined;
  const mrp = Number(item.mrpInr);
  const off = Math.floor(((mrp - Number(item.priceInr)) / mrp) * 100);
  return off > 0 ? off : undefined;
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
            ? ATTENTION_TEXT[result.reason]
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
          const state = chipState(on, result);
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
      {groups.map((group) => (
        <Reveal key={group.pack} reduced={reduced}>
          <Comparison group={group} buy={buy} add={add} />
        </Reveal>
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
        !groups.length && (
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

function Comparison({
  group,
  buy,
  add,
}: {
  group: PackGroup;
  buy: (item: ReviewItem) => void;
  add: (item: ReviewItem) => void;
}) {
  const first = group.items[0];
  if (!first) return null;
  const sameProduct = group.items.every((item) => item.label === first.label);
  const highest = group.items.reduce(
    (max, item) => (item.available ? Math.max(max, paise(item.priceInr)) : max),
    0,
  );
  const savings = highest - paise(first.priceInr);
  return (
    <View style={s.comparison}>
      <View style={s.product}>
        {sameProduct && first.imageUrl ? (
          <Image
            source={{ uri: first.imageUrl }}
            style={s.image}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        ) : (
          <Icon name="bag" color={c.mint} size={34} />
        )}
        <View style={s.grow}>
          <Text accessibilityRole="header" style={s.pack}>
            {group.pack}
          </Text>
          <Text style={s.productName}>
            {sameProduct ? first.label : "Compare this pack"}
          </Text>
        </View>
      </View>
      {group.items.map((item) => {
        const best = group.best.has(item.id);
        const off = discount(item);
        const name = STORES[item.provider].name;
        return (
          <View key={item.id} style={[s.offer, best && s.best]}>
            <View style={s.merchant}>
              <StoreMark provider={item.provider} />
              <View style={s.storeInfo}>
                <Text style={s.name}>{name}</Text>
                <Text style={s.note}>
                  {item.available ? "In stock" : "Out of stock"}
                </Text>
              </View>
              {best && (
                <View style={s.badge}>
                  <Icon name="check" size={15} color={c.ink} />
                  <Text style={s.badgeLabel}>Cheapest</Text>
                </View>
              )}
            </View>
            {!sameProduct && (
              <View style={s.merchant}>
                {item.imageUrl && (
                  <Image
                    source={{ uri: item.imageUrl }}
                    style={s.image}
                    resizeMode="contain"
                    accessibilityIgnoresInvertColors
                  />
                )}
                <Text style={[s.name, s.grow]}>{item.label}</Text>
              </View>
            )}
            <View style={s.prices}>
              <Text style={[s.price, best && s.bestText]}>
                {price(paise(item.priceInr))}
              </Text>
              {off && item.mrpInr && (
                <>
                  <Text style={s.mrp}>{price(paise(item.mrpInr))}</Text>
                  <Text style={s.discount}>{off}% off</Text>
                </>
              )}
            </View>
            {best && savings > 0 && (
              <Text style={s.saving}>
                Save {price(savings)} vs the most expensive
                {sameProduct ? "" : " in this pack size"}
              </Text>
            )}
            <View style={s.actions}>
              <Button
                accessibilityLabel={`Add ${item.label} from ${name} to your thriftto cart`}
                onPress={() => add(item)}
                style={[s.add, best && s.primary]}
              >
                <Text style={[s.addLabel, best && s.primaryText]}>
                  Add to cart
                </Text>
              </Button>
              <Button
                accessibilityLabel={`Buy ${item.label} on ${name}`}
                onPress={() => buy(item)}
                style={s.buy}
              >
                <Text style={s.action}>Buy on {name}</Text>
                <Icon name="arrow" size={16} color={c.mint} />
              </Button>
            </View>
          </View>
        );
      })}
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
  pack: {
    color: c.mint,
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  productName: {
    color: c.ivory,
    fontSize: 21,
    letterSpacing: -0.5,
    fontWeight: "700",
  },
  offer: {
    padding: 16,
    gap: 10,
    borderRadius: design.offer,
    backgroundColor: c.ink,
    borderWidth: 1,
    borderColor: "transparent",
  },
  best: { borderColor: "#73B997", backgroundColor: c.tinted },
  merchant: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
  },
  storeInfo: { flexGrow: 1, flexBasis: 96 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: design.chip,
    backgroundColor: c.mint,
  },
  badgeLabel: { color: c.ink, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  prices: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: 10,
  },
  price: {
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -1,
    color: c.ivory,
    fontVariant: ["tabular-nums"],
  },
  mrp: {
    fontSize: 16,
    color: c.muted,
    textDecorationLine: "line-through",
    fontVariant: ["tabular-nums"],
  },
  bestText: { color: c.mint, fontWeight: "700" },
  discount: { color: c.mint, fontWeight: "700", fontSize: 15 },
  saving: {
    fontSize: 15,
    color: c.mint,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  add: { paddingHorizontal: 14, flexGrow: 1, backgroundColor: c.tinted },
  buy: { flexGrow: 1, gap: 6 },
  primary: { backgroundColor: c.mint },
  addLabel: { ...design.buttonText, color: c.mint },
  primaryText: { color: c.ink },
});
