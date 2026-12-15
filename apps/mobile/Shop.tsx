import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import {
  type ComponentType,
  createElement,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import {
  acceptCapture,
  applyEdit,
  confirmPin,
  type Dropped,
  ingestEndpoint,
  navigationDecision,
  PROVIDERS,
  type Provider,
  pageProvider,
  parseToken,
  type ReviewItem,
  removeItem,
  STORES,
  sendObservations,
  TOKEN_KEY,
  toJsonl,
} from "./capture";
import { captureScript } from "./capture.bundle";
import { detectPin } from "./location";
import { permit } from "./locationPermission";
import { sensitivePath } from "./paths";
import { Bar, Button, palette as c, design, Icon } from "./ui";

type BrowserProps = {
  ref?: Ref<WebView>;
  source: { uri: string };
  style?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  onShouldStartLoadWithRequest?: (request: {
    url: string;
    isTopFrame?: boolean;
  }) => boolean;
  onOpenWindow?: (event: { nativeEvent: { targetUrl: string } }) => void;
  onNavigationStateChange?: (nav: { url: string }) => void;
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
};

// Platform prop types intersect to never under exactOptionalPropertyTypes.
const Browser = WebView as unknown as ComponentType<BrowserProps>;

const device = {
  foreground: () => AppState.currentState !== "background",
  enabled: Location.hasServicesEnabledAsync,
  permit,
  position: () =>
    Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }),
  geocode: Location.reverseGeocodeAsync,
};

function Field({
  label,
  value,
  commit,
  numeric,
}: {
  label: string;
  value: string;
  commit: (text: string) => boolean;
  numeric?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <TextInput
      accessibilityLabel={label}
      value={draft}
      onChangeText={setDraft}
      onEndEditing={() => {
        if (draft !== value && !commit(draft)) setDraft(value);
      }}
      inputMode={numeric ? "decimal" : "text"}
      autoCorrect={false}
      autoCapitalize="none"
      keyboardAppearance="dark"
      placeholderTextColor={c.muted}
      selectionColor={c.mint}
      style={s.field}
    />
  );
}

export default function Shop({
  initialPin,
  reduced,
  close,
}: {
  initialPin: string;
  reduced: boolean;
  close: () => void;
}) {
  const web = useRef<WebView>(null);
  const generation = useRef(0);
  const cancelLookup = useRef<(() => void) | null>(null);
  const pending = useRef<
    | {
        gen: number;
        timer: ReturnType<typeof setTimeout>;
        provider: Provider;
      }
    | undefined
  >(undefined);
  const [store, setStore] = useState<Provider>("blinkit");
  const [uri, setUri] = useState(STORES.blinkit.start);
  const [pageUrl, setPageUrl] = useState(STORES.blinkit.start);
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [dropped, setDropped] = useState<Dropped[]>([]);
  const [review, setReview] = useState(false);
  const [pinDraft, setPinDraft] = useState(initialPin);
  const [pin, setPin] = useState<string>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [locating, setLocating] = useState(false);

  useEffect(
    () => () => {
      cancelLookup.current?.();
      if (pending.current) clearTimeout(pending.current.timer);
    },
    [],
  );
  useEffect(() => {
    void SecureStore.getItemAsync(TOKEN_KEY)
      .then((value) => {
        if (value && parseToken(value)) setTokenSaved(true);
      })
      .catch(() => setMessage("Couldn't read the saved token."));
  }, []);

  function choose(next: Provider) {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = undefined;
    generation.current += 1;
    setBusy(false);
    setStore(next);
    setUri(STORES[next].start);
    setPageUrl(STORES[next].start);
  }

  function requestClose() {
    if (items.length) {
      setDiscard(true);
      return;
    }
    cancelLookup.current?.();
    close();
  }

  function savePrices() {
    if (sensitivePath(pageUrl))
      return setMessage("Capture is off on cart, checkout and payment pages.");
    const provider = pageProvider(pageUrl);
    if (!provider || busy) {
      if (!provider) setMessage("Open a store page first.");
      return;
    }
    const gen = ++generation.current;
    setBusy(true);
    setMessage("");
    const timer = setTimeout(() => {
      if (generation.current !== gen) return;
      setBusy(false);
      setMessage("Couldn't read this page. Try again.");
    }, 8000);
    pending.current = { gen, timer, provider };
    web.current?.injectJavaScript(captureScript);
  }

  function onMessage(data: string) {
    const flight = pending.current;
    if (!flight || flight.gen !== generation.current) return;
    clearTimeout(flight.timer);
    pending.current = undefined;
    setBusy(false);
    const result = acceptCapture(data, flight.provider, new Date());
    if ("error" in result) {
      setMessage(result.error);
      return;
    }
    setDropped(result.dropped);
    if (result.items.length) {
      setItems((current) => [...current, ...result.items]);
    }
    if (!result.items.length && !result.dropped.length) {
      setMessage("No prices found on this page.");
      return;
    }
    setReview(true);
    setMessage(
      result.items.length
        ? `Saved ${result.items.length} ${result.items.length === 1 ? "price" : "prices"}.`
        : "Nothing from this page was saved.",
    );
  }

  function locate() {
    Keyboard.dismiss();
    if (cancelLookup.current) {
      cancelLookup.current();
      cancelLookup.current = null;
      setLocating(false);
      return;
    }
    setLocating(true);
    setMessage("Looking up your PIN…");
    cancelLookup.current = detectPin(device, (result) => {
      cancelLookup.current = null;
      setLocating(false);
      if ("error" in result) {
        setMessage(result.error);
        return;
      }
      setPinDraft(result.pin);
      setMessage(
        `Suggested PIN: ${result.pin}. Check it, then tap Use PIN to confirm.`,
      );
    });
  }

  function confirmDelivery() {
    const next = confirmPin(pinDraft);
    if (!next) {
      setPin(undefined);
      setMessage("Enter six digits, starting with 1–9.");
      return;
    }
    setPin(next);
    setPinDraft(next);
    setMessage(`Delivery PIN ${next} confirmed.`);
  }

  function commit(id: string, patch: Parameters<typeof applyEdit>[2]) {
    let ok = false;
    setItems((current) => {
      const next = applyEdit(current, id, patch);
      ok = Boolean(next);
      if (!next) return current;
      return next;
    });
    if (!ok) setMessage("That edit isn't a valid price or label.");
    return ok;
  }

  async function send() {
    if (!pin) return setMessage("Confirm a delivery PIN first.");
    if (!items.length) return setMessage("Save prices on a store page first.");
    const endpoint = ingestEndpoint();
    if (!endpoint) return setMessage("The ingest address is not allowed.");
    const typed = tokenDraft ? parseToken(tokenDraft) : undefined;
    if (tokenDraft && !typed) return setMessage("That token can't be used.");
    let token = typed;
    try {
      if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
      else
        token = parseToken((await SecureStore.getItemAsync(TOKEN_KEY)) ?? "");
    } catch {
      setMessage("Couldn't use the saved token.");
      return;
    }
    if (!token) return setMessage("Paste an ingest token first.");
    const body = toJsonl(items, pin);
    if (!body) return setMessage("Couldn't prepare prices to send.");
    setSending(true);
    try {
      await sendObservations(endpoint, token, body);
      setTokenDraft("");
      setTokenSaved(true);
      setMessage("Sent to thriftto.");
    } catch {
      setMessage("Couldn't send. You can still share the JSONL.");
    } finally {
      setSending(false);
    }
  }

  async function share() {
    if (!pin) return setMessage("Confirm a delivery PIN first.");
    const body = toJsonl(items, pin);
    if (!body) return setMessage("Save prices on a store page first.");
    try {
      await Share.share({ message: body, title: "thriftto prices" });
    } catch {
      setMessage("Couldn't share the prices.");
    }
  }

  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      onRequestClose={requestClose}
      statusBarTranslucent
    >
      <SafeAreaView style={s.root} edges={["top", "left", "right"]}>
        <StatusBar barStyle="light-content" />
        <Bar>
          <Button accessibilityLabel="Close shop" onPress={requestClose}>
            <Icon name="close" />
          </Button>
          <Text accessibilityRole="header" style={s.title}>
            Shop & capture
          </Text>
          <Button
            accessibilityLabel={`Review ${items.length} saved prices`}
            onPress={() => setReview(true)}
          >
            <Text style={s.action}>Review {items.length}</Text>
          </Button>
        </Bar>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.stores}
        >
          {PROVIDERS.map((provider) => (
            <Button
              key={provider}
              accessibilityLabel={STORES[provider].name}
              accessibilityState={{ selected: provider === store }}
              onPress={() => choose(provider)}
              style={[s.store, provider === store && s.storeOn]}
            >
              <Text
                style={[s.storeLabel, provider === store && s.storeOnLabel]}
              >
                {STORES[provider].name}
              </Text>
            </Button>
          ))}
        </ScrollView>
        <View style={s.webWrap}>
          {createElement(Browser, {
            key: store,
            ref: web,
            source: { uri },
            style: s.web,
            originWhitelist: ["https://*", "http://*"],
            sharedCookiesEnabled: true,
            setSupportMultipleWindows: false,
            javaScriptCanOpenWindowsAutomatically: false,
            allowsBackForwardNavigationGestures: true,
            onShouldStartLoadWithRequest: (request) => {
              const decision = navigationDecision(
                request.url,
                request.isTopFrame,
              );
              if (decision === "load") return true;
              if (decision === "external") {
                void Linking.openURL(request.url).catch(() =>
                  setMessage("Couldn't open that link outside the shop."),
                );
              }
              return false;
            },
            onOpenWindow: (event) => {
              const target = event.nativeEvent.targetUrl;
              const decision = navigationDecision(target, true);
              if (decision === "external") {
                void Linking.openURL(target).catch(() => undefined);
              } else if (decision === "load") {
                setUri(target);
                setPageUrl(target);
              }
            },
            onNavigationStateChange: (nav) => setPageUrl(nav.url),
            onMessage: (event) => onMessage(event.nativeEvent.data),
          })}
        </View>
        {message ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={s.banner}
          >
            {message}
          </Text>
        ) : null}
        <Button
          accessibilityLabel="Save prices on this page"
          onPress={savePrices}
          style={s.save}
        >
          <Text style={s.saveLabel}>
            {busy ? "Reading this page…" : "Save prices on this page"}
          </Text>
        </Button>
        <SafeAreaView edges={["bottom"]} />
        {review && (
          <KeyboardAvoidingView
            behavior={design.keyboard}
            style={[StyleSheet.absoluteFill, s.sheet]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={s.sheetContent}
            >
              <Bar>
                <Text accessibilityRole="header" style={s.title}>
                  Review prices
                </Text>
                <Button
                  accessibilityLabel="Back to the store"
                  onPress={() => setReview(false)}
                >
                  <Icon name="close" />
                </Button>
              </Bar>
              <Text style={s.note}>
                Your device’s geocoder may send your location to its provider.
                thriftto doesn’t save your location. The PIN is the one you
                confirm here, not one read from the store.
              </Text>
              <Button
                accessibilityLabel={
                  locating ? "Cancel lookup" : "Use current location"
                }
                onPress={locate}
                style={s.rowButton}
              >
                <Icon name="pin" color={c.mint} />
                <Text style={s.action}>
                  {locating ? "Cancel lookup" : "Use current location"}
                </Text>
              </Button>
              <View style={s.pinRow}>
                <TextInput
                  accessibilityLabel="Six-digit Indian PIN"
                  value={pinDraft}
                  onChangeText={setPinDraft}
                  inputMode="numeric"
                  keyboardAppearance="dark"
                  autoComplete="off"
                  autoCorrect={false}
                  placeholder="Indian PIN"
                  placeholderTextColor={c.muted}
                  selectionColor={c.mint}
                  style={s.field}
                />
                <Button
                  accessibilityLabel="Use PIN"
                  onPress={confirmDelivery}
                  style={s.usePin}
                >
                  <Text style={s.saveLabel}>Use PIN</Text>
                </Button>
              </View>
              <Text style={s.note}>
                {pin ? `Confirmed PIN ${pin}` : "PIN not confirmed yet."}
              </Text>
              {dropped.map((row) => (
                <Text key={row.id} accessibilityRole="alert" style={s.drop}>
                  {row.reason}
                </Text>
              ))}
              {items.map((item) => (
                <View key={item.id} style={s.card}>
                  <Text style={s.badge}>Needs SKU mapping</Text>
                  <Text style={s.note}>
                    {STORES[item.provider].name} · {item.storeId} ·{" "}
                    {item.priceInr}
                  </Text>
                  <Field
                    label={`Label for ${item.label}`}
                    value={item.label}
                    commit={(label) => commit(item.id, { label })}
                  />
                  <Field
                    label={`Variant for ${item.label}`}
                    value={item.variant}
                    commit={(variant) => commit(item.id, { variant })}
                  />
                  <Field
                    label={`Pack for ${item.label}`}
                    value={item.pack}
                    commit={(pack) => commit(item.id, { pack })}
                  />
                  <Field
                    label={`Selling price in rupees for ${item.label}`}
                    value={item.priceInr}
                    numeric
                    commit={(priceInr) => commit(item.id, { priceInr })}
                  />
                  <Bar>
                    <Button
                      accessibilityLabel={
                        item.available
                          ? `${item.label} is available`
                          : `${item.label} is unavailable`
                      }
                      onPress={() =>
                        commit(item.id, { available: !item.available })
                      }
                    >
                      <Text style={s.action}>
                        {item.available ? "In stock" : "Out of stock"}
                      </Text>
                    </Button>
                    <Button
                      accessibilityLabel={`Remove ${item.label}`}
                      onPress={() =>
                        setItems((current) => removeItem(current, item.id))
                      }
                    >
                      <Text style={s.drop}>Remove</Text>
                    </Button>
                  </Bar>
                </View>
              ))}
              <TextInput
                accessibilityLabel="Ingest token"
                value={tokenDraft}
                onChangeText={setTokenDraft}
                secureTextEntry
                autoComplete="off"
                autoCorrect={false}
                autoCapitalize="none"
                placeholder={
                  tokenSaved
                    ? "Token saved on this device"
                    : "Paste ingest token"
                }
                placeholderTextColor={c.muted}
                keyboardAppearance="dark"
                selectionColor={c.mint}
                style={s.field}
              />
              {message ? (
                <Text accessibilityRole="alert" style={s.banner}>
                  {message}
                </Text>
              ) : null}
              <Button
                accessibilityLabel="Send to thriftto"
                onPress={() => void send()}
                style={s.save}
              >
                <Text style={s.saveLabel}>
                  {sending ? "Sending…" : "Send to thriftto"}
                </Text>
              </Button>
              <Button
                accessibilityLabel="Share as JSONL"
                onPress={() => void share()}
                style={s.rowButton}
              >
                <Text style={s.action}>Share as JSONL</Text>
              </Button>
            </ScrollView>
          </KeyboardAvoidingView>
        )}
        {discard && (
          <View style={[StyleSheet.absoluteFill, s.confirm]}>
            <Text style={s.title}>Discard saved prices?</Text>
            <Button
              accessibilityLabel="Discard"
              onPress={close}
              style={s.rowButton}
            >
              <Text style={s.drop}>Discard</Text>
            </Button>
            <Button
              accessibilityLabel="Keep"
              onPress={() => setDiscard(false)}
              style={s.rowButton}
            >
              <Text style={s.action}>Keep</Text>
            </Button>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  title: {
    color: c.ivory,
    fontSize: design.title,
    letterSpacing: -0.5,
    fontWeight: "700",
    flexShrink: 1,
  },
  action: { color: c.mint, fontWeight: "600", fontSize: 15, flexShrink: 1 },
  stores: { gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  store: {
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: design.action,
    paddingHorizontal: 12,
  },
  storeOn: { borderColor: c.mint, backgroundColor: c.surface },
  storeLabel: { color: c.muted, fontWeight: "600" },
  storeOnLabel: { color: c.ivory },
  webWrap: { flex: 1 },
  web: { flex: 1, backgroundColor: "#fff" },
  banner: { color: c.ivory, paddingHorizontal: 16, paddingTop: 8 },
  save: {
    margin: 12,
    borderRadius: design.action,
    backgroundColor: c.mint,
    paddingHorizontal: 16,
  },
  saveLabel: { color: c.ink, fontWeight: "700" },
  sheet: { backgroundColor: c.ink },
  sheetContent: { padding: 16, gap: 8, paddingBottom: 32 },
  note: { color: c.muted, fontSize: 14 },
  rowButton: { gap: 8, alignSelf: "flex-start" },
  pinRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  field: {
    flex: 1,
    minHeight: design.target,
    color: c.ivory,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  usePin: {
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 14,
  },
  drop: { color: c.warning, paddingVertical: 4 },
  card: {
    gap: 8,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  badge: { color: c.mint, fontSize: 13, fontWeight: "700" },
  confirm: {
    backgroundColor: c.surface,
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
});
