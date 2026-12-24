import { fetch } from "expo/fetch";
import * as Location from "expo-location";
import {
  type ComponentType,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  type Area,
  type Coordinates,
  indianPin,
  indiaPoint,
  sameDeliveryArea,
} from "./location";
import { permit } from "./locationPermission";
import {
  geocode,
  mapAgent,
  mapMessage,
  mapOrigin,
  type Place,
} from "./map-geo";
import { mapPage } from "./map-page";
import { radius, space, type } from "./tokens";
import { Button, palette as c, design, Icon, Skeleton, scheme } from "./ui";
import { WebView } from "./WebView";

const MapWeb = WebView as unknown as ComponentType<{
  ref: Ref<WebView>;
  source: { html: string; baseUrl: string };
  originWhitelist: string[];
  applicationNameForUserAgent: string;
  geolocationEnabled: boolean;
  allowFileAccess: boolean;
  javaScriptCanOpenWindowsAutomatically: boolean;
  setSupportMultipleWindows: boolean;
  onOpenWindow: () => void;
  onLoad: () => void;
  onError: () => void;
  onShouldStartLoadWithRequest: (event: { url: string }) => boolean;
  onMessage: (event: { nativeEvent: { data: string; url: string } }) => void;
}>;

export function MapPicker({
  area,
  select,
  manual,
  close,
  reduced,
}: {
  area: Area | undefined;
  select: (area: Area) => void;
  manual: () => void;
  close: () => void;
  reduced: boolean;
}) {
  const web = useRef<WebView>(null);
  const [source] = useState(() => ({
    html: mapPage(area?.point, scheme, reduced),
    baseUrl: mapOrigin,
  }));
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [choices, setChoices] = useState<Place[]>([]);
  const [label, setLabel] = useState(area?.label ?? "");
  const [pin, setPin] = useState(area?.point ? area.pin : "");
  const [locality, setLocality] = useState(
    area?.point ? (area.locality ?? "") : "",
  );
  const [point, setPoint] = useState(area?.point);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const gps = useRef(0);
  const pending = useRef<Coordinates | undefined>(undefined);
  const searching = query.trim().length >= 3;
  // On the small map that large text leaves, the button would grow up over the search box.
  const large = useWindowDimensions().fontScale > 1.4;

  useEffect(
    () => () => {
      gps.current++;
    },
    [],
  );
  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        const found = await geocode(query, controller.signal, fetch, submitted);
        if (controller.signal.aborted) return;
        setChoices(found);
        setMessage(
          found.length
            ? ""
            : submitted
              ? "No match in India. Try a different area or enter it manually."
              : "No suggestions. Press Search to try another lookup.",
        );
      },
      submitted ? 0 : 400,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, submitted, searching]);

  const selection = useRef<Place | undefined>(undefined);
  function move(target: Coordinates, place?: Place) {
    selection.current = place;
    Keyboard.dismiss();
    setQuery("");
    setChoices([]);
    setSubmitted(false);
    setMessage("");
    setPoint(undefined);
    setLocality("");
    setPin("");
    setBusy(true);
    pending.current = target;
    if (ready) center(target);
  }

  function center(target: Coordinates) {
    pending.current = undefined;
    web.current?.injectJavaScript(
      `window.movePin(${target.latitude},${target.longitude});true;`,
    );
  }

  useEffect(() => {
    if (!busy) return;
    if (!point) {
      const timeout = setTimeout(() => {
        pending.current = undefined;
        setBusy(false);
        setMessage("Map unavailable. Enter your address manually.");
      }, 12000);
      return () => clearTimeout(timeout);
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const [found] = await geocode(
        point,
        controller.signal,
        fetch,
        false,
        selection.current,
      );
      if (controller.signal.aborted) return;
      setBusy(false);
      setLocality(found?.locality ?? "");
      setPin(found?.pin ?? "");
      setMessage(
        !found
          ? "Couldn’t identify an Indian area here. Move the pin or enter it manually."
          : !found.pin
            ? "Enter the six-digit delivery PIN."
            : "",
      );
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [point, busy]);

  async function locate() {
    Keyboard.dismiss();
    change("");
    const id = ++gps.current;
    setLocating(true);
    setMessage("");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!(await permit())) {
        if (id === gps.current)
          setMessage(
            "Location permission denied. Search or move the map instead.",
          );
        return;
      }
      if (id !== gps.current) return;
      const position = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
          mayShowUserSettingsDialog: false,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error()), 15000);
        }),
      ]);
      const current = indiaPoint(position.coords);
      if (!current) throw Error();
      if (id === gps.current) move(current);
    } catch {
      if (id === gps.current)
        setMessage(
          "Location unavailable. Search for an area in India or enter it manually.",
        );
    } finally {
      clearTimeout(timer);
      if (id === gps.current) setLocating(false);
    }
  }

  const valid =
    !!point &&
    !!locality &&
    indianPin.test(pin) &&
    !busy &&
    !locating &&
    !query;
  function confirm() {
    if (!valid || !point) return;
    const next = { point, locality, pin };
    select({
      ...next,
      ...(label.trim() && { label: label.trim() }),
      ...(area?.unit && sameDeliveryArea(area, next) && { unit: area.unit }),
    });
  }
  function change(text: string) {
    gps.current++;
    setLocating(false);
    setQuery(text);
    setChoices([]);
    setSubmitted(false);
    setMessage("");
  }
  const locateButton = !searching && (
    <Button
      accessibilityLabel="Use current location"
      disabled={locating}
      onPress={locate}
      style={[s.locate, !large && s.floating]}
    >
      <Icon name="pin" size={18} color={c.green} />
      <Text style={[s.link, s.shrink]}>
        {locating ? "Locating…" : "Use current location"}
      </Text>
    </Button>
  );
  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      // iOS stops hidden store pages behind a "fullScreen" screen.
      presentationStyle="overFullScreen"
      onRequestClose={close}
    >
      <SafeAreaView
        style={s.root}
        accessibilityViewIsModal
        onAccessibilityEscape={close}
      >
        <KeyboardAvoidingView behavior={design.keyboard} style={s.grow}>
          <View style={s.header}>
            <Text accessibilityRole="header" style={s.title}>
              Set delivery location
            </Text>
            <Button accessibilityLabel="Close delivery map" onPress={close}>
              <Icon name="close" />
            </Button>
          </View>
          <View style={s.search}>
            <Icon name="search" color={c.muted} size={20} />
            <TextInput
              selectionColor={c.selection}
              cursorColor={c.ivory}
              selectionHandleColor={c.ivory}
              accessibilityLabel="Search for an area or city"
              style={s.input}
              placeholderTextColor={c.placeholder}
              placeholder="Search for an area or city"
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="search"
              maxLength={80}
              value={query}
              onChangeText={change}
              onSubmitEditing={() => setSubmitted(true)}
            />
            {!!query && (
              <Button
                accessibilityLabel="Clear area search"
                onPress={() => change("")}
              >
                <Icon name="close" size={18} />
              </Button>
            )}
          </View>
          <View style={s.map}>
            <MapWeb
              ref={web}
              source={source}
              originWhitelist={["*"]}
              applicationNameForUserAgent={mapAgent}
              geolocationEnabled={false}
              allowFileAccess={false}
              javaScriptCanOpenWindowsAutomatically={false}
              setSupportMultipleWindows
              onOpenWindow={() => {}}
              onShouldStartLoadWithRequest={({ url }) =>
                url === mapOrigin || url === "about:blank"
              }
              onLoad={() => {
                setReady(true);
                if (pending.current) center(pending.current);
              }}
              onError={() => {
                setBusy(false);
                setMessage("Map unavailable. Enter your address manually.");
              }}
              onMessage={({ nativeEvent }) => {
                const next = mapMessage(nativeEvent.url, nativeEvent.data);
                if (!next) return;
                change("");
                setPoint(next);
                setPin("");
                setLocality("");
                setBusy(true);
              }}
            />
            {searching && (
              <ScrollView
                style={s.suggestions}
                keyboardShouldPersistTaps="handled"
              >
                {choices.map((place) => {
                  const text = [place.locality, place.pin]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <Button
                      key={text}
                      accessibilityLabel={text}
                      style={s.choice}
                      onPress={() => move(place.point, place)}
                    >
                      <Icon name="pin" size={18} />
                      <Text style={s.place}>{text}</Text>
                    </Button>
                  );
                })}
                {!choices.length &&
                  (message ? (
                    <Text accessibilityLiveRegion="polite" style={s.hint}>
                      {message}
                    </Text>
                  ) : (
                    <Skeleton />
                  ))}
              </ScrollView>
            )}
            {!large && locateButton}
          </View>
          <ScrollView
            style={s.card}
            contentContainerStyle={s.content}
            keyboardShouldPersistTaps="handled"
          >
            {large && locateButton}
            {busy ? (
              <View accessibilityLabel="Looking up delivery area" accessible>
                <Skeleton />
              </View>
            ) : (
              <Text accessibilityLiveRegion="polite" style={s.address}>
                {locality
                  ? `Deliver to: ${locality} ${pin}`.trim()
                  : "Move the map to set your pin"}
              </Text>
            )}
            {!!message && !searching && (
              <Text accessibilityLiveRegion="polite" style={s.warning}>
                {message}
              </Text>
            )}
            <View style={s.fields}>
              <TextInput
                selectionColor={c.selection}
                cursorColor={c.ivory}
                selectionHandleColor={c.ivory}
                style={s.field}
                placeholder="Delivery PIN"
                accessibilityLabel="Delivery PIN"
                placeholderTextColor={c.placeholder}
                keyboardType="number-pad"
                maxLength={6}
                value={pin}
                editable={!busy}
                onChangeText={setPin}
              />
              <TextInput
                selectionColor={c.selection}
                cursorColor={c.ivory}
                selectionHandleColor={c.ivory}
                style={s.field}
                placeholder="Label (optional)"
                placeholderTextColor={c.placeholder}
                accessibilityLabel="Location label"
                maxLength={80}
                value={label}
                onChangeText={setLabel}
              />
            </View>
            <Text style={s.hint}>
              Photon or Nominatim looks up searches and pin positions. Your
              confirmed location is saved on this device and shared with stores.
            </Text>
            <Button
              style={s.confirm}
              accessibilityLabel="Confirm location"
              disabled={!valid}
              onPress={confirm}
            >
              <Text style={s.confirmText}>Confirm location</Text>
            </Button>
            <Button
              accessibilityLabel="Enter address manually"
              onPress={manual}
            >
              <Text style={s.link}>Enter address manually</Text>
            </Button>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.surface },
  grow: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.l,
    paddingVertical: space.xs,
  },
  title: { ...type.heading, color: c.ivory, flex: 1 },
  search: {
    marginHorizontal: space.l,
    marginBottom: space.m,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.m,
    gap: space.s,
    backgroundColor: c.raised,
    borderRadius: radius.l,
  },
  input: { ...type.body, flex: 1, minHeight: design.target, color: c.ivory },
  map: { flex: 1, backgroundColor: c.raised, minHeight: 100 },
  suggestions: {
    position: "absolute",
    top: 0,
    left: space.l,
    right: space.l,
    maxHeight: "75%",
    padding: space.s,
    borderRadius: radius.l,
    backgroundColor: c.surface,
    boxShadow: design.shadow,
  },
  choice: {
    flexDirection: "row",
    gap: space.s,
    justifyContent: "flex-start",
    paddingHorizontal: space.s,
    paddingVertical: space.s,
  },
  place: { ...type.bodyStrong, flexShrink: 1, color: c.ivory },
  locate: { flexDirection: "row", gap: space.s },
  floating: {
    position: "absolute",
    alignSelf: "center",
    bottom: space.xl,
    paddingHorizontal: space.l,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    boxShadow: design.shadow,
  },
  card: { flexGrow: 0, maxHeight: "49%", backgroundColor: c.surface },
  content: {
    gap: space.s,
    paddingTop: space.l,
    paddingHorizontal: space.l,
    paddingBottom: space.xs,
  },
  address: { ...type.title, color: c.ivory },
  fields: { flexDirection: "row", gap: space.s },
  field: {
    ...type.body,
    flex: 1,
    minHeight: design.target,
    paddingHorizontal: space.m,
    borderRadius: radius.m,
    backgroundColor: c.raised,
    color: c.ivory,
  },
  hint: { ...type.caption, color: c.muted },
  warning: { ...type.meta, color: c.warning },
  confirm: { backgroundColor: c.green, borderRadius: design.action },
  confirmText: { ...design.buttonText, color: c.onGreen },
  shrink: { flexShrink: 1 },
  link: { ...type.bodyStrong, color: c.green },
});
