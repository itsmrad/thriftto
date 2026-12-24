/**
 * Uber's row among the fares, and Uber's own page behind it. thriftto reads nothing on that page
 * and presses nothing: it has no fare of Uber's, so nothing here is ever compared.
 *
 * The page is made only after the person's tap on the row and the warning. It is never made hidden,
 * by itself, or a second time.
 */
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { RideTrip } from "../../../../packages/capture/src/rides/answer.ts";
import { radius, space, type } from "../../tokens";
import { Button, palette as c, design, Icon } from "../../ui";
import { ARM_MS, COVERED, cover, LIFT_MS } from "../cover.ts";
import { placeLine } from "../places.ts";
import { Web, webProps } from "../web.ts";
import { uberOwn, uberStart } from "./addresses.ts";
import { UBER_ROW_ON } from "./switch.ts";

export const WARNING =
  "A tap on Uber's page can call a real driver, and Uber may send a request by itself after a countdown or a payment step.";
export const KEEPS =
  "Closing this page doesn't cancel a ride. If you booked, follow and cancel it at Uber.";
export const SHUT =
  "Something there leads outside Uber, so thriftto kept it shut.";
const GONE = {
  unreachable: "Couldn't load Uber's page. Check your connection.",
  stopped: "Uber's page stopped working, so thriftto closed it.",
  outside: "Uber's page went outside Uber, so thriftto closed it.",
};

/**
 * `row` goes among the fares, `page` in place of the whole Rides screen. Both are null while the
 * switch is off. The page belongs to the trip it was opened for.
 */
export function useUber(
  trip: RideTrip | undefined,
  active: boolean,
): { row: ReactNode; page: ReactNode } {
  const [opened, setOpened] = useState<RideTrip>();
  if (!UBER_ROW_ON) return { row: null, page: null };
  return {
    row: trip ? <UberRow key="uber" open={() => setOpened(trip)} /> : null,
    page: opened ? (
      <UberPage
        trip={opened}
        active={active}
        leave={() => setOpened(undefined)}
      />
    ) : null,
  };
}

function UberRow({ open }: { open: () => void }) {
  return (
    <Button
      accessibilityLabel="Uber. Price on Uber's page. Opens its page"
      onPress={open}
      style={s.row}
    >
      <Text style={s.name}>Uber</Text>
      <Text style={s.detail}>Price on Uber's page</Text>
    </Button>
  );
}

function UberPage({
  trip,
  active,
  leave,
}: {
  trip: RideTrip;
  /** Whether Rides is the tab on the screen. */
  active: boolean;
  leave: () => void;
}) {
  // The tap on the row asked for it, so it starts with the warning.
  const [state, dispatch] = useReducer(cover, COVERED, (covered) =>
    cover(covered, { type: "ask", at: Date.now(), allowed: true }),
  );
  const [armed, setArmed] = useState(false);
  const [page, setPage] = useState<"none" | "there" | keyof typeof GONE>(
    "none",
  );
  const [shut, setShut] = useState(false);
  const field = useRef<TextInput>(null);
  const { step } = state;
  const open =
    active && step === "open" && (page === "none" || page === "there");
  if (open && page === "none") setPage("there");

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
    if (step === "lifting") {
      const timer = setTimeout(() => dispatch({ type: "lifted" }), LIFT_MS);
      return () => clearTimeout(timer);
    }
    if (step === "asking") {
      const timer = setTimeout(() => setArmed(true), ARM_MS);
      return () => {
        clearTimeout(timer);
        setArmed(false);
      };
    }
  }, [step]);
  // A warning that wasn't confirmed leaves nothing behind.
  useEffect(() => {
    if (step === "covered" && page === "none") leave();
  });
  // An iPhone leaves the keys with a page that is only unseen: a field of ours takes them.
  const keys = design.ios && page === "there" && !open;
  useEffect(() => {
    if (!keys) return;
    field.current?.focus();
    field.current?.blur();
  }, [keys]);

  /** On the warning, Back closes only the warning. Else it takes the page away. */
  const back = () =>
    step === "asking" ? dispatch({ type: "cover" }) : leave();
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    if (!active) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => listener.remove();
  }, [active]);

  /** The page is taken away for good: another one needs the row and the warning again. */
  function gone(why: keyof typeof GONE) {
    dispatch({ type: "cover" });
    setPage(why);
  }

  return (
    <View style={s.fill}>
      <View style={s.header}>
        <Button accessibilityLabel="Back" onPress={back} style={s.back}>
          <Icon name="back" />
        </Button>
        <Text accessibilityRole="header" style={s.title}>
          Uber
        </Text>
      </View>
      <View style={s.bar}>
        <Text selectable style={s.address}>
          Pickup: {placeLine(trip.pickup)}
        </Text>
        <Text selectable style={s.address}>
          Drop: {placeLine(trip.drop)}
        </Text>
        {open && <Text style={s.detail}>{KEEPS}</Text>}
        {open && shut && (
          <Text accessibilityLiveRegion="polite" style={s.warn}>
            {SHUT}
          </Text>
        )}
      </View>
      {page === "there" && (
        <View
          style={open ? s.fill : s.unseen}
          pointerEvents={open ? "auto" : "none"}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        >
          <Web
            {...webProps(uberStart())}
            onShouldStartLoadWithRequest={({ url }) => {
              const own = uberOwn(url);
              if (!own) setShut(true);
              return own;
            }}
            // Android loads an address when the answer above is late, and never asks for a form's.
            onNavigationStateChange={({ url }) =>
              uberOwn(url) ? setShut(false) : gone("outside")
            }
            // No onHttpError: Uber's own check page comes as an error and is the person's to pass.
            onError={() => gone("unreachable")}
            onRenderProcessGone={() => gone("stopped")}
            onContentProcessDidTerminate={() => gone("stopped")}
          />
        </View>
      )}
      {keys && (
        <TextInput
          ref={field}
          accessibilityElementsHidden
          showSoftInputOnFocus={false}
          style={s.field}
        />
      )}
      {!open && (
        <ScrollView contentContainerStyle={s.card}>
          {step === "asking" ? (
            <>
              <Text accessibilityRole="header" style={s.title}>
                Open Uber's page?
              </Text>
              <Text style={s.warn}>{WARNING}</Text>
              <Text style={s.body}>
                You sign in, see the price and book there yourself. thriftto
                reads nothing on it. Your trip may not be filled in: you can
                copy the two addresses above.
              </Text>
              <Button
                accessibilityLabel="Yes, open Uber's page for my taps"
                disabled={!armed}
                onPress={() => dispatch({ type: "confirm", at: Date.now() })}
                style={s.primary}
              >
                <Text style={s.primaryText}>Yes, open it for my taps</Text>
              </Button>
              <Button
                accessibilityLabel="Not now"
                disabled={!armed}
                onPress={back}
                style={s.secondary}
              >
                <Text style={s.secondaryText}>Not now</Text>
              </Button>
            </>
          ) : step === "lifting" ? (
            <Text style={s.body}>Opening Uber's page…</Text>
          ) : page === "there" ? (
            <>
              <Text style={s.body}>
                Covered: nothing you tap reaches Uber's page. It is still open,
                and a countdown on it can still run.
              </Text>
              <Text style={s.body}>{KEEPS}</Text>
              <Button
                accessibilityLabel="Show Uber's page again"
                onPress={() =>
                  dispatch({ type: "ask", at: Date.now(), allowed: true })
                }
                style={s.primary}
              >
                <Text style={s.primaryText}>Show Uber's page again</Text>
              </Button>
            </>
          ) : (
            page !== "none" && (
              <>
                <Text style={s.body}>{GONE[page]}</Text>
                <Text style={s.body}>{KEEPS}</Text>
              </>
            )
          )}
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  // Android gives no key to a view that isn't displayed. An iPhone would close its page.
  unseen: design.ios
    ? { ...StyleSheet.absoluteFillObject, opacity: 0 }
    : { display: "none" },
  field: { position: "absolute", width: 1, height: 1, opacity: 0 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s,
    paddingVertical: space.m,
    borderRadius: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  name: { ...type.bodyStrong, color: c.ivory },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    backgroundColor: c.surface,
  },
  back: { borderRadius: radius.pill },
  title: { ...type.title, color: c.ivory },
  bar: {
    gap: space.xs,
    paddingHorizontal: space.l,
    paddingBottom: space.s,
    backgroundColor: c.surface,
  },
  address: { ...type.label, color: c.ivory },
  detail: { ...type.meta, color: c.muted },
  body: { ...type.body, color: c.ivory },
  warn: { ...type.bodyStrong, color: c.warning },
  card: { gap: space.m, padding: space.l },
  primary: {
    minHeight: 52,
    paddingHorizontal: space.l,
    borderRadius: radius.m,
    backgroundColor: c.green,
  },
  primaryText: { ...type.bodyStrong, color: c.onGreen },
  secondary: {
    minHeight: 52,
    paddingHorizontal: space.l,
    borderRadius: radius.m,
    backgroundColor: c.raised,
  },
  secondaryText: { ...type.bodyStrong, color: c.ivory },
});
