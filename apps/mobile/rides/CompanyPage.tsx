/**
 * A company's own page inside thriftto, covered. While covered the page takes no touch and a
 * window of ours lies over it, which also takes every key. While another tab is shown there is no
 * window, and the page stays but isn't shown. thriftto presses nothing on the page.
 */
import { useEffect, useReducer, useState } from "react";
import { AppState, Modal, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { RideTrip } from "../../../packages/capture/src/rides/answer.ts";
import { radius, space, type } from "../tokens";
import { Button, palette as c, design, Icon } from "../ui";
import { mayUncover } from "./build.ts";
import { ARM_MS, COVERED, cover, LIFT_MS } from "./cover.ts";
import { httpStatus, type Status, WORDS } from "./fares.ts";
import { rests } from "./loads.ts";
import { loads } from "./memory.ts";
import { placeLine } from "./places.ts";
import { Web, webProps } from "./web.ts";
import { useWindow } from "./window.ts";

function Header({ name, leave }: { name: string; leave: () => void }) {
  return (
    <View style={s.header}>
      <Button accessibilityLabel="Back to fares" onPress={leave} style={s.back}>
        <Icon name="back" />
      </Button>
      <View style={s.grow}>
        <Text accessibilityRole="header" style={s.title}>
          {name}
        </Text>
        <Text style={s.detail}>Its own page, with your trip</Text>
      </View>
    </View>
  );
}

export function CompanyPage({
  id,
  name,
  url,
  trip,
  active,
  leave,
}: {
  id: string;
  name: string;
  url: string;
  trip: RideTrip;
  /** Whether Rides is the tab on the screen. */
  active: boolean;
  leave: () => void;
}) {
  const [state, dispatch] = useReducer(cover, COVERED);
  const [load, setLoad] = useState<
    "asking" | "yes" | "unreachable" | "broken" | keyof typeof WORDS
  >("asking");
  const [armed, setArmed] = useState(false);
  const allowed = mayUncover(url);
  const open = active && state.step === "open";
  /** The page is made and shown only while our window is over it, or open. */
  const { there, onShow } = useWindow(active && !open);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") dispatch({ type: "cover" });
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!active) dispatch({ type: "cover" });
  }, [active]);
  useEffect(() => {
    if (!there || load !== "asking") return;
    let here = true;
    loads.take(id).then((stop) => {
      if (here) setLoad(stop?.state ?? "yes");
    });
    return () => {
      here = false;
    };
  }, [there, load, id]);
  useEffect(() => {
    if (state.step === "lifting") {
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
  }, [state.step]);

  /**
   * The page didn't load or is gone. It is covered and taken away, so none of the web view's own
   * words show. A refusal ends the asking; else the person may try again.
   */
  function fail(status: Status) {
    void loads.ended(id, status);
    dispatch({ type: "cover" });
    setLoad(
      rests(status) ?? (status.state === "offline" ? "unreachable" : "broken"),
    );
  }
  const stopped = () => fail({ state: "changed", code: "stopped" });
  const covered = `Covered: nothing you tap reaches ${name}'s page.`;
  const failed = {
    unreachable: `Couldn't reach ${name}'s page. Check your connection.`,
    broken: `${name}'s page isn't working right now.`,
  };
  const words = { ...WORDS, ...failed, asking: covered, yes: covered };

  return (
    <View style={s.fill}>
      <Header name={name} leave={leave} />
      {open && (
        <View style={s.openBar}>
          <Text style={[s.openText, s.grow]}>
            Open: your taps reach {name}'s page.
          </Text>
          <Button
            accessibilityLabel="Cover the page again"
            onPress={() => dispatch({ type: "cover" })}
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
              if (!mayUncover(nav.url)) dispatch({ type: "cover" });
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
          onRequestClose={leave}
        >
          <SafeAreaView style={s.fill}>
            <Header name={name} leave={leave} />
            <View style={s.shade} />
            <View style={s.card}>
              {state.step === "asking" ? (
                <>
                  <Text accessibilityRole="header" style={s.title}>
                    Book on {name}'s page?
                  </Text>
                  <Text style={s.body}>From {placeLine(trip.pickup)}</Text>
                  <Text style={s.body}>To {placeLine(trip.drop)}</Text>
                  <Text style={s.warn}>This can call a real driver.</Text>
                  <Button
                    accessibilityLabel={`Yes, let my taps reach ${name}'s page`}
                    disabled={!armed}
                    onPress={() =>
                      dispatch({ type: "confirm", at: Date.now() })
                    }
                    style={s.primary}
                  >
                    <Text style={s.primaryText}>Yes, open it for my taps</Text>
                  </Button>
                  <Button
                    accessibilityLabel="Keep the page covered"
                    disabled={!armed}
                    onPress={() => dispatch({ type: "cover" })}
                    style={s.secondary}
                  >
                    <Text style={s.quietText}>Keep it covered</Text>
                  </Button>
                </>
              ) : state.step === "lifting" ? (
                <Text style={s.body}>Opening {name}'s page…</Text>
              ) : (
                <>
                  <Text style={s.body}>{words[load]}</Text>
                  {/* One tap, one load, counted like any other. */}
                  {load in failed && (
                    <Button
                      accessibilityLabel="Try again"
                      onPress={() => setLoad("asking")}
                      style={s.secondary}
                    >
                      <Text style={s.quietText}>Try again</Text>
                    </Button>
                  )}
                  {!allowed ? (
                    <Text style={s.detail}>
                      Booking here is switched off in this version of thriftto.
                    </Text>
                  ) : (
                    load === "yes" && (
                      <Button
                        accessibilityLabel={`Book on ${name}'s page`}
                        onPress={() =>
                          dispatch({ type: "ask", at: Date.now(), allowed })
                        }
                        style={s.primary}
                      >
                        <Text style={s.primaryText}>Book on {name}'s page</Text>
                      </Button>
                    )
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
  card: {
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
