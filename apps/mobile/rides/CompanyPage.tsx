/**
 * A company's own page inside thriftto, covered. While covered the page takes no touch and a
 * window of ours lies over it, which also takes every key. While another tab is shown there is no
 * window, and the page stays but isn't shown. thriftto presses nothing on the page.
 *
 * A confirmation is for one address. When the page moves on, also without a load, the cover comes
 * back as soon as the web view says so. What the person tapped before that has reached the page.
 */
import {
  type ComponentRef,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  AppState,
  BackHandler,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { RideTrip } from "../../../packages/capture/src/rides/answer.ts";
import { radius, space, type } from "../tokens";
import { Button, palette as c, design, Icon } from "../ui";
import { mayUncover } from "./build.ts";
import { ARM_MS, address, COVERED, cover, LIFT_MS } from "./cover.ts";
import {
  CHECK,
  fareText,
  httpStatus,
  type Row,
  readAt,
  type Status,
  WORDS,
} from "./fares.ts";
import { rests } from "./loads.ts";
import { loads, running } from "./memory.ts";
import { placeLine } from "./places.ts";
import { Web, webProps } from "./web.ts";
import { useWindow } from "./window.ts";

/**
 * Companies whose page took the person's taps since the app started, so a ride may be running.
 * It outlives the page: the person may go back to the fares and open it again.
 */
const opened = new Set<string>();

/** Words that don't scroll grow to twice their size at most, so the buttons stay on a small screen. */
const GROWS = 2;

function Header({
  name,
  label,
  trip,
  back,
}: {
  name: string;
  label: string;
  trip: RideTrip | undefined;
  back: () => void;
}) {
  return (
    <View style={s.header}>
      <Button accessibilityLabel={label} onPress={back} style={s.back}>
        <Icon name="back" />
      </Button>
      <View style={s.grow}>
        <Text
          maxFontSizeMultiplier={GROWS}
          accessibilityRole="header"
          style={s.title}
        >
          {name}
        </Text>
        <Text maxFontSizeMultiplier={GROWS} style={s.detail}>
          {trip ? "Its own page, with your trip" : "Its own page"}
        </Text>
      </View>
    </View>
  );
}

export function CompanyPage({
  id,
  name,
  url,
  trip,
  row,
  why = "book",
  active,
  leave,
}: {
  id: string;
  name: string;
  url: string;
  /** Absent when the person comes back to a ride: `url` is then the company's start page. */
  trip?: RideTrip | undefined;
  /** The fare the person tapped, if they came from one. */
  row?: Row | undefined;
  /** What the person opens the page for. The cover and its warnings are the same. */
  why?: "book" | "sign in";
  /** Whether Rides is the tab on the screen. */
  active: boolean;
  leave: () => void;
}) {
  const [state, dispatch] = useReducer(cover, COVERED);
  const [load, setLoad] = useState<
    "asking" | "yes" | "unreachable" | "broken" | keyof typeof WORDS
  >("asking");
  const [armed, setArmed] = useState(false);
  /** Where the page says it is. */
  const [at, setAt] = useState(url);
  /** "first": the taps reached only the page's first address, where a move is mostly a sign-in. */
  const [ride, setRide] = useState<"none" | "first" | "maybe" | "said">(
    // The second also after the app was closed.
    opened.has(id) || running.list().includes(id) ? "maybe" : "none",
  );
  const taken = useRef<ReturnType<typeof loads.take>>(undefined);
  /** When the cover last came back over the open page, or Back closed the question. */
  const stepped = useRef(0);
  /** When "Did you book" came up, or "No" was last tapped too soon. */
  const asked = useRef(0);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const allowed = mayUncover(url);
  const known = address(at) !== undefined && mayUncover(at);
  const moved = address(at) !== address(url);
  const open = active && known && state.step === "open";
  /** The page is made and shown only while our window is over it, or open. */
  const { there, onShow } = useWindow(active && !open);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") dispatch({ type: "cover" });
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!active || !known) dispatch({ type: "cover" });
  }, [active, known]);
  useEffect(() => {
    if (!there || load !== "asking") return;
    let here = true;
    // Kept through a tab change: a load that was counted but not made is still to be made.
    taken.current ??= loads.take(id);
    taken.current.then((stop) => {
      if (!here) return;
      taken.current = undefined;
      setLoad(stop?.state ?? "yes");
    });
    return () => {
      here = false;
    };
  }, [there, load, id]);
  useEffect(() => {
    if (state.step === "lifting") {
      // Begun before a tap can reach the page, and never waited for.
      void running.note(id);
      const timer = setTimeout(() => dispatch({ type: "lifted" }), LIFT_MS);
      return () => clearTimeout(timer);
    }
    if (state.step === "asking") {
      const timer = setTimeout(() => setArmed(true), ARM_MS);
      return () => {
        clearTimeout(timer);
        setArmed(false);
      };
    }
  }, [state.step, id]);
  useEffect(() => {
    if (state.step !== "open") return;
    opened.add(id);
    setRide((now) =>
      now === "said" || now === "maybe" ? now : moved ? "maybe" : "first",
    );
  }, [state.step, id, moved]);
  useLayoutEffect(() => {
    if (!open) return;
    return () => {
      stepped.current = Date.now();
    };
  }, [open]);
  // An iPhone leaves the keys with the page's own field, also when the page is covered or behind
  // another tab. A field of ours takes them and lets go, so nothing of ours runs on the page.
  useEffect(() => {
    if (!open) return;
    return () => {
      field.current?.focus();
      field.current?.blur();
    };
  }, [open]);

  /**
   * The page didn't load or is gone. It is covered and taken away, so none of the web view's own
   * words show. A refusal ends the asking; else the person may try again.
   */
  function fail(status: Status) {
    void loads.ended(id, status);
    dispatch({ type: "cover" });
    setAt(url);
    const next =
      rests(status) ?? (status.state === "offline" ? "unreachable" : "broken");
    // The first error stands: a refusal stays one when the connection drops right after it.
    setLoad((now) => (now === "yes" ? next : now));
  }
  const stopped = () => fail({ state: "changed", code: "stopped" });
  const covered = `Covered: nothing you tap reaches ${name}'s page.`;
  const failed = {
    unreachable: `Couldn't reach ${name}'s page. Check your connection.`,
    broken: `${name}'s page isn't working right now.`,
  };
  const words = { ...WORDS, ...failed, asking: covered, yes: covered };
  const maybe = `Your ride may still be running. Check in ${name} before you book again.`;
  const again = ride !== "none";
  const purpose = `${why === "book" ? "Book" : "Sign in"} on ${name}'s page`;
  const asks =
    load === "yes" &&
    known &&
    (ride === "maybe" || (ride === "first" && !moved));
  useLayoutEffect(() => {
    if (asks && there && state.step === "covered") asked.current = Date.now();
  }, [asks, there, state.step]);
  /** The question can come up under a finger: "No" counts only after a pause without a tap on it. */
  function no() {
    const early = Date.now() - asked.current < ARM_MS;
    asked.current = Date.now();
    if (early) return;
    opened.delete(id);
    void running.forget(id);
    setRide("none");
  }
  const keep = () => dispatch({ type: "cover" });
  /**
   * Back covers the page first, as a ride may be running on it. The next Back leaves it, but not
   * the second half of a double one.
   */
  function back() {
    if (state.step !== "covered") {
      stepped.current = Date.now();
      keep();
    } else if (Date.now() - stepped.current >= ARM_MS) leave();
  }
  const latest = useRef(back);
  useLayoutEffect(() => {
    latest.current = back;
  });
  /** Android's Back comes to the app itself while no window of ours is there to take it. */
  const bare = active && !there;
  useEffect(() => {
    if (!bare) return;
    const key = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => key.remove();
  }, [bare]);
  const backTo = {
    covered: trip ? "Back to fares" : "Back to Rides",
    asking: "Close the question",
    lifting: "Close the question",
    open: "Back to the covered page",
  }[state.step];

  return (
    <View style={s.fill}>
      <Header name={name} label={backTo} trip={trip} back={back} />
      {design.ios && (
        <TextInput
          ref={field}
          showSoftInputOnFocus={false}
          caretHidden
          accessibilityElementsHidden
          pointerEvents="none"
          style={s.field}
        />
      )}
      {open && (
        <View style={s.openBar}>
          <Text style={[s.openText, s.grow]}>
            Open: your taps reach {name}'s page.
          </Text>
          <Button
            accessibilityLabel="Cover the page again"
            onPress={keep}
            style={s.quiet}
          >
            <Text style={s.quietText}>Cover</Text>
          </Button>
        </View>
      )}
      <View
        style={[s.fill, !open && !there && s.unseen]}
        pointerEvents={open ? "auto" : "none"}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      >
        {load === "yes" && (
          <Web
            {...webProps(url)}
            onNavigationStateChange={(nav) => {
              const next = address(nav.url);
              if (next === undefined || next !== address(at))
                dispatch({ type: "cover" });
              setAt(nav.url);
            }}
            // Only a status is seen: a checking page that comes as an ordinary one isn't noticed,
            // as nothing of ours runs on this page.
            onHttpError={({ nativeEvent }) =>
              fail(httpStatus(nativeEvent.statusCode))
            }
            onError={() => fail({ state: "offline" })}
            onRenderProcessGone={stopped}
            onContentProcessDidTerminate={stopped}
          />
        )}
      </View>
      {active && !open && (
        <Modal
          transparent
          statusBarTranslucent
          navigationBarTranslucent
          animationType="none"
          onShow={onShow}
          onRequestClose={back}
        >
          <SafeAreaView style={s.fill}>
            <Header name={name} label={backTo} trip={trip} back={back} />
            <View style={s.shade} />
            <View style={s.card}>
              {state.step === "asking" ? (
                <>
                  <ScrollView style={s.words} contentContainerStyle={s.lines}>
                    {/* First, as large text pushes the rest out of sight until it is scrolled. */}
                    <Text style={s.warn}>This can call a real driver.</Text>
                    <Text
                      maxFontSizeMultiplier={GROWS}
                      accessibilityRole="header"
                      style={s.title}
                    >
                      {again ? `Open ${name}'s page again` : purpose}?
                    </Text>
                    <Text style={s.body}>
                      {name}'s own price, fees and rules apply. To cancel, use
                      its page.
                    </Text>
                    {/* A start page may have the person's last trip filled in. */}
                    {(moved || !trip) && (
                      <Text style={s.warn}>
                        One tap on Book now requests a real ride.
                      </Text>
                    )}
                    {again && <Text style={s.warn}>{maybe}</Text>}
                    <Text style={s.body}>
                      thriftto can't tell you about your driver in the
                      background. Keep it open, or look at the page again.
                    </Text>
                    {trip && (
                      <>
                        <Text style={s.body}>
                          From {placeLine(trip.pickup)}
                        </Text>
                        <Text style={s.body}>To {placeLine(trip.drop)}</Text>
                      </>
                    )}
                    {row && (
                      <Text style={s.body}>
                        {[
                          row.fare.vehicle,
                          row.fare.fare
                            ? fareText(row.fare.fare)
                            : "Fare not read",
                          readAt(row.at),
                          row.check && CHECK,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    )}
                  </ScrollView>
                  <Button
                    accessibilityLabel={`Yes, let my taps reach ${name}'s page`}
                    disabled={!armed}
                    onPress={() =>
                      dispatch({ type: "confirm", at: Date.now() })
                    }
                    style={s.primary}
                  >
                    <Text maxFontSizeMultiplier={GROWS} style={s.primaryText}>
                      Yes, open it for my taps
                    </Text>
                  </Button>
                  <Button
                    accessibilityLabel="Keep the page covered"
                    disabled={!armed}
                    onPress={keep}
                    style={s.secondary}
                  >
                    <Text maxFontSizeMultiplier={GROWS} style={s.quietText}>
                      Keep it covered
                    </Text>
                  </Button>
                </>
              ) : state.step === "lifting" ? (
                <Text style={s.body}>Opening {name}'s page…</Text>
              ) : (
                <>
                  <ScrollView style={s.words} contentContainerStyle={s.lines}>
                    {again && load === "yes" && (
                      <Text style={s.body}>
                        Your ride at {name} may still be running
                      </Text>
                    )}
                    {asks && (
                      <>
                        <Text accessibilityRole="header" style={s.title}>
                          Did you book on {name}?
                        </Text>
                        <Text style={s.body}>
                          Its page was open for your taps.
                        </Text>
                      </>
                    )}
                    {ride === "said" && load === "yes" && (
                      <Text style={s.body}>
                        thriftto can't see your ride. Follow it, or cancel it,
                        on {name}'s page.
                      </Text>
                    )}
                    {again && load === "yes" && known && !asks && moved && (
                      <Text style={s.body}>{name}'s page has moved on.</Text>
                    )}
                    <Text style={s.body}>{words[load]}</Text>
                    {again && load !== "yes" && load !== "asking" && (
                      <Text style={s.warn}>
                        {maybe} Open {name}'s app to follow or cancel your ride.
                      </Text>
                    )}
                    {!allowed && (
                      <Text style={s.detail}>
                        Booking here is switched off in this version of
                        thriftto.
                      </Text>
                    )}
                    {allowed && load === "yes" && !known && (
                      <Text style={s.warn}>
                        thriftto can't tell which page this is, so it stays
                        covered.
                      </Text>
                    )}
                  </ScrollView>
                  {asks && (
                    <>
                      <Button
                        accessibilityLabel="Yes, I booked"
                        onPress={() => setRide("said")}
                        style={s.primary}
                      >
                        <Text
                          maxFontSizeMultiplier={GROWS}
                          style={s.primaryText}
                        >
                          Yes, I booked
                        </Text>
                      </Button>
                      <Button
                        accessibilityLabel="No, I didn't"
                        onPress={no}
                        style={s.secondary}
                      >
                        <Text maxFontSizeMultiplier={GROWS} style={s.quietText}>
                          No, I didn't
                        </Text>
                      </Button>
                    </>
                  )}
                  {/* One tap, one load, counted like any other. */}
                  {load in failed && (
                    <Button
                      accessibilityLabel="Try again"
                      onPress={() => setLoad("asking")}
                      style={s.secondary}
                    >
                      <Text maxFontSizeMultiplier={GROWS} style={s.quietText}>
                        Try again
                      </Text>
                    </Button>
                  )}
                  {allowed && load === "yes" && known && (
                    <Button
                      accessibilityLabel={
                        again ? `${purpose}: open ${name}'s page` : purpose
                      }
                      onPress={() =>
                        dispatch({ type: "ask", at: Date.now(), allowed })
                      }
                      style={asks ? s.secondary : s.primary}
                    >
                      <Text
                        maxFontSizeMultiplier={GROWS}
                        style={asks ? s.quietText : s.primaryText}
                      >
                        {again ? `Open ${name}'s page` : purpose}
                      </Text>
                    </Button>
                  )}
                </>
              )}
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  // Android gives no key to a view that isn't displayed. An iPhone would close its page.
  unseen: design.ios ? { opacity: 0 } : { display: "none" },
  field: { position: "absolute", width: 1, height: 1, opacity: 0 },
  grow: { flex: 1, minWidth: 0 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    backgroundColor: c.ink,
  },
  back: { borderRadius: radius.pill },
  title: { ...type.title, color: c.ivory },
  detail: { ...type.meta, color: c.muted },
  body: { ...type.body, color: c.ivory },
  warn: { ...type.bodyStrong, color: c.warning },
  shade: { flex: 1, backgroundColor: "#00000040" },
  // The words give way, not the buttons.
  words: { flexGrow: 0, flexShrink: 1 },
  lines: { gap: space.s },
  card: {
    flexShrink: 1,
    gap: space.s,
    padding: space.l,
    borderTopLeftRadius: radius.l,
    borderTopRightRadius: radius.l,
    backgroundColor: c.surface,
  },
  openBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    backgroundColor: c.tinted,
  },
  openText: { ...type.label, color: c.ivory },
  primary: {
    marginTop: space.s,
    minHeight: 52,
    paddingHorizontal: space.l,
    borderRadius: radius.m,
    backgroundColor: c.green,
  },
  primaryText: {
    ...type.bodyStrong,
    color: c.onGreen,
    flexShrink: 1,
    textAlign: "center",
    paddingVertical: space.s,
  },
  secondary: {
    minHeight: 52,
    paddingHorizontal: space.l,
    borderRadius: radius.m,
    backgroundColor: c.raised,
  },
  quiet: { paddingHorizontal: space.m },
  quietText: { ...type.bodyStrong, color: c.ivory, textAlign: "center" },
});
