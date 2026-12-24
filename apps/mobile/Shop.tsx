import { fetch } from "expo/fetch";
import { randomUUID } from "expo-crypto";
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
import { bridge, canInspect, visibleDecision } from "./bridge";
import {
  acceptCapture,
  applyEdit,
  confirmPin,
  type Dropped,
  ingestEndpoint,
  notQuickReason,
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
  unsentObservations,
} from "./capture";
import { captureScript } from "./capture.bundle";
import { detectPin } from "./location";
import { permit } from "./locationPermission";
import { PinConfirmation } from "./SwitchPin";
import { ownPosition } from "./store-point";

import {
  Bar,
  Button,
  palette as c,
  confirmExternal,
  design,
  Icon,
  scheme,
} from "./ui";
import { hosted, WebView } from "./WebView";

type BrowserProps = {
  ref?: Ref<WebView>;
  source: { uri: string };
  injectedJavaScriptBeforeContentLoaded?: string;
  injectedJavaScriptBeforeContentLoadedForMainFrameOnly?: boolean;
  geolocationEnabled?: boolean;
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
  onLoadStart?: () => void;
  onError?: () => void;
  onLoad?: (event: { nativeEvent: { url: string } }) => void;
  onMessage?: (event: { nativeEvent: { data: string; url: string } }) => void;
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
      keyboardAppearance={scheme}
      placeholderTextColor={c.muted}
      selectionColor={c.selection}
      cursorColor={c.ivory}
      selectionHandleColor={c.ivory}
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
  const committed = useRef<string | undefined>(undefined);
  const cancelLookup = useRef<(() => void) | null>(null);
  const pending = useRef<
    | {
        channel: ReturnType<typeof bridge>;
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
  const [confirmSend, setConfirmSend] = useState(false);
  const [tokenDraft, setTokenDraft] = useState("");

  const [discard, setDiscard] = useState(false);
  const [locating, setLocating] = useState(false);

  useEffect(
    () => () => {
      cancelLookup.current?.();
      if (pending.current) clearTimeout(pending.current.timer);
    },
    [],
  );
  function invalidate() {
    const flight = pending.current;
    if (flight) {
      flight.channel.invalidate();
      clearTimeout(flight.timer);
      pending.current = undefined;
      setBusy(false);
    }
    committed.current = undefined;
  }
  function choose(next: Provider) {
    if (next === store) return;
    invalidate();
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
    if (committed.current !== pageUrl || !canInspect(pageUrl))
      return setMessage("Open a loaded product or search page to save prices.");
    const provider = pageProvider(pageUrl);
    if (!provider || busy) {
      if (!provider) setMessage("Open a store page first.");
      return;
    }
    const channel = bridge(randomUUID(), pageUrl);
    if (!channel.commit(pageUrl)) return;
    setBusy(true);
    setMessage("");
    const timer = setTimeout(() => {
      if (pending.current?.channel !== channel) return;
      channel.invalidate();
      pending.current = undefined;
      setBusy(false);
      setMessage("Couldn't read this page. Try again.");
    }, 8000);
    pending.current = { channel, timer, provider };
    web.current?.injectJavaScript(channel.script(captureScript));
  }

  function onMessage(raw: string, sender: string) {
    const flight = pending.current;
    if (!flight) return;
    const data = flight.channel.accept(sender, raw);
    if (data === undefined) return;
    clearTimeout(flight.timer);
    pending.current = undefined;
    setBusy(false);
    const result = acceptCapture(data, flight.provider, new Date());
    if ("error" in result) {
      setMessage(result.error);
      return;
    }
    // Only quick prices are saved here.
    const read = result.items.filter((item) => !item.later);
    setDropped([
      ...result.dropped,
      ...result.items
        .filter((item) => item.later)
        .map(({ id, label }) => ({ id, label, reason: notQuickReason(label) })),
    ]);
    if (read.length) {
      setItems((current) => [...current, ...read]);
    }
    if (!result.items.length && !result.dropped.length) {
      setMessage("No prices found on this page.");
      return;
    }
    setReview(true);
    setMessage(
      read.length
        ? `Saved ${read.length} ${read.length === 1 ? "price" : "prices"}.`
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
    if (sending) return;
    const token = typed;
    if (!token) return setMessage("Paste an ingest token first.");
    const body = toJsonl(items, pin);
    if (!body) return setMessage("Couldn't prepare prices to send.");
    setSending(true);
    try {
      const { accepted, rejected } = await sendObservations(
        endpoint,
        token,
        body,
        fetch,
      );
      setTokenDraft("");
      const unsent = unsentObservations(items, { accepted, rejected });
      const remaining = new Set(unsent.map((item) => item.id));
      setItems((current) =>
        current.filter(
          (item) => !items.includes(item) || remaining.has(item.id),
        ),
      );
      setMessage(
        `${accepted} accepted. ${unsent.length} unsent, kept for review.`,
      );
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
      // iOS stops hidden store pages behind a "fullScreen" screen.
      presentationStyle="overFullScreen"
      onRequestClose={requestClose}
      statusBarTranslucent
    >
      <SafeAreaView
        style={s.root}
        edges={["top", "left", "right"]}
        accessibilityViewIsModal
      >
        <StatusBar
          barStyle={scheme === "light" ? "dark-content" : "light-content"}
        />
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
            ...ownPosition(store),
            source: { uri },
            style: s.web,
            originWhitelist: ["*"],
            setSupportMultipleWindows: false,
            javaScriptCanOpenWindowsAutomatically: false,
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
              if (decision === "external") {
                confirmExternal(target);
              } else if (decision === "load" && hosted(target)) {
                setUri(target);
                setPageUrl(target);
              }
            },
            onLoadStart: invalidate,
            onError: () => {
              invalidate();
              setMessage("Couldn’t load the store. Close and retry.");
            },
            onLoad: ({ nativeEvent }) => {
              committed.current = nativeEvent.url;
              setPageUrl(nativeEvent.url);
            },
            onNavigationStateChange: (nav) => {
              if (nav.url !== committed.current) invalidate();
              setPageUrl(nav.url);
            },
            onMessage: (event) =>
              onMessage(event.nativeEvent.data, event.nativeEvent.url),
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
                  keyboardAppearance={scheme}
                  autoComplete="off"
                  autoCorrect={false}
                  placeholder="Indian PIN"
                  placeholderTextColor={c.muted}
                  selectionColor={c.selection}
                  cursorColor={c.ivory}
                  selectionHandleColor={c.ivory}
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
                placeholder="Token for this send only"
                placeholderTextColor={c.muted}
                keyboardAppearance={scheme}
                selectionColor={c.selection}
                cursorColor={c.ivory}
                selectionHandleColor={c.ivory}
                style={s.field}
              />
              {message ? (
                <Text accessibilityRole="alert" style={s.banner}>
                  {message}
                </Text>
              ) : null}
              <Text style={s.note}>
                Send the reviewed product details, prices, timestamps and PIN to
                thriftto once. Searches never upload automatically.
              </Text>
              <Button
                accessibilityLabel="Delete previously saved token"
                onPress={() => {
                  setTokenDraft("");
                  void SecureStore.deleteItemAsync(TOKEN_KEY).then(
                    () => setMessage("Saved token deleted."),
                    () => setMessage("Couldn’t delete the saved token."),
                  );
                }}
              >
                <Text style={s.action}>Delete saved token</Text>
              </Button>
              {confirmSend && pin ? (
                <PinConfirmation
                  pin={pin}
                  connected={[...new Set(items.map((item) => item.provider))]}
                  action="Confirm and send once"
                  onConfirm={() => {
                    setConfirmSend(false);
                    void send();
                  }}
                />
              ) : (
                <Button
                  disabled={sending}
                  accessibilityLabel="Send to thriftto"
                  onPress={() =>
                    pin
                      ? setConfirmSend(true)
                      : setMessage("Confirm a delivery PIN first.")
                  }
                  style={s.save}
                >
                  <Text style={s.saveLabel}>
                    {sending ? "Sending…" : "Send to thriftto"}
                  </Text>
                </Button>
              )}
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
