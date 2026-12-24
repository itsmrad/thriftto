/**
 * Uber's own website in the phone's browser sheet: a second way beside the page in OwnPage, for
 * what a web view can't do. thriftto can't cover the sheet or see anything of it, so all that can
 * be said is said before it opens. One tap and one warning open one sheet, and nothing opens again
 * by itself.
 */
import {
  getCustomTabsSupportingBrowsersAsync,
  openBrowserAsync,
} from "expo-web-browser";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { RideTrip } from "../../../../packages/capture/src/rides/answer.ts";
import { radius, space, type } from "../../tokens";
import { Button, palette as c, design, Icon } from "../../ui";
import { ARM_MS, COVERED, cover, LIFT_MS } from "../cover.ts";
import { placeLine } from "../places.ts";
import { type Site, sites } from "./sites.ts";

/** Its row exists only while the phone's own switch is true. The two are judged apart. */
export const SHEET_IPHONE: boolean = false;
export const SHEET_ANDROID: boolean = false;

const uber = sites().find(({ id }) => id === "uber");

const FAILED = "Couldn't open Uber's page in this phone's browser.";
const AFTER =
  "If you booked, your ride goes on at Uber. Follow and cancel it there.";

/** `page` goes in place of the whole Rides screen, as the one of `useOwnPage` does. */
export function useUberSheet(
  trip: RideTrip | undefined,
  active: boolean,
): { row: ReactNode; page: ReactNode } {
  const [asked, setAsked] = useState<RideTrip>();
  const [note, setNote] = useState("");
  /** A sheet was asked for and the phone hasn't answered: an iPhone would lay a second one on it. */
  const [busy, setBusy] = useState(false);
  if (!(design.ios ? SHEET_IPHONE : SHEET_ANDROID) || !uber)
    return { row: null, page: null };
  async function open(url: string) {
    setAsked(undefined);
    setBusy(true);
    // An iPhone answers only once its sheet is closed. Until then this lies under it.
    setNote(design.ios ? AFTER : "");
    setNote((await show(url)) ? AFTER : FAILED);
    setBusy(false);
  }
  return {
    row: trip ? (
      <>
        <Button
          accessibilityLabel="Uber. Price on Uber's page. Opens it in your phone's browser"
          disabled={busy}
          onPress={() => setAsked(trip)}
          style={s.row}
        >
          <Text style={s.name}>Uber</Text>
          <Text style={s.detail}>Price on Uber's page, in your browser</Text>
        </Button>
        {!!note && (
          <Text accessibilityLiveRegion="polite" style={s.warn}>
            {note}
          </Text>
        )}
      </>
    ) : null,
    page: asked ? (
      <Warning
        site={uber}
        trip={asked}
        active={active}
        leave={() => setAsked(undefined)}
        open={() => void open(uber.start(asked))}
      />
    ) : null,
  };
}

/** Whether a sheet was opened. Android says so at once, and never that it was closed. */
async function show(url: string) {
  try {
    if (design.ios) return (await openBrowserAsync(url)).type !== "locked";
    // Without a browser's name the phone may give the address to Uber's app.
    const { preferredBrowserPackage: browserPackage } =
      await getCustomTabsSupportingBrowsersAsync();
    if (!browserPackage) return false;
    await openBrowserAsync(url, { browserPackage });
    return true;
  } catch {
    return false;
  }
}

function Warning({
  site,
  trip,
  active,
  leave,
  open,
}: {
  site: Site;
  trip: RideTrip;
  /** Whether Rides is the tab on the screen. */
  active: boolean;
  leave: () => void;
  /** Opens the sheet. The warning goes with it. */
  open: () => void;
}) {
  const [{ step }, dispatch] = useReducer(cover, COVERED, (covered) =>
    cover(covered, { type: "ask", at: Date.now(), allowed: true }),
  );
  const [armed, setArmed] = useState(false);
  const latest = useRef({ leave, open });
  latest.current = { leave, open };

  useEffect(() => {
    if (step === "covered") latest.current.leave();
    if (step === "open") latest.current.open();
    if (step === "asking") {
      const timer = setTimeout(() => setArmed(true), ARM_MS);
      return () => clearTimeout(timer);
    }
    if (step === "lifting") {
      const timer = setTimeout(() => dispatch({ type: "lifted" }), LIFT_MS);
      return () => clearTimeout(timer);
    }
  }, [step]);
  // Whoever goes elsewhere before the sheet is there gets none when they come back.
  useEffect(() => {
    if (!active) return dispatch({ type: "cover" });
    const subscriptions = [
      AppState.addEventListener("change", (next) => {
        if (next === "background") dispatch({ type: "cover" });
      }),
      BackHandler.addEventListener("hardwareBackPress", () => {
        dispatch({ type: "cover" });
        return true;
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [active]);

  const back = () => dispatch({ type: "cover" });
  return (
    <View style={s.fill}>
      <View style={s.header}>
        <Button accessibilityLabel="Back" onPress={back} style={s.back}>
          <Icon name="back" />
        </Button>
        <Text accessibilityRole="header" style={s.title}>
          {step === "asking" ? "Open Uber's page?" : "Uber"}
        </Text>
      </View>
      {step === "asking" ? (
        <>
          <ScrollView style={s.fill} contentContainerStyle={s.words}>
            <Text style={s.warn}>This can call a real driver.</Text>
            {site.warning && <Text style={s.warn}>{site.warning}</Text>}
            <Text style={s.warn}>
              Uber's own price, fees and rules apply. To cancel, use its page.
            </Text>
            <Text style={s.warn}>
              {design.ios
                ? "thriftto can't cover Uber's page. Close it before you put your phone away: a tap on it can request or cancel a ride."
                : "Uber's app may open instead."}
            </Text>
            <Text style={s.warn}>
              You may have to sign in again. Closing the page doesn't cancel a
              ride.
            </Text>
            <Text style={s.body}>
              Your trip isn't filled in there. Copy what you need first:
            </Text>
            <Text selectable style={s.body}>
              Pickup: {placeLine(trip.pickup)}
            </Text>
            <Text selectable style={s.body}>
              Drop: {placeLine(trip.drop)}
            </Text>
          </ScrollView>
          {/* Outside the scrolling words, so the largest text doesn't push them off the screen. */}
          <View style={s.buttons}>
            <Button
              accessibilityLabel="Yes, open Uber's page in my browser"
              disabled={!armed}
              onPress={() => dispatch({ type: "confirm", at: Date.now() })}
              style={s.primary}
            >
              <Text style={s.primaryText}>Yes, open it</Text>
            </Button>
            <Button
              accessibilityLabel="Not now"
              disabled={!armed}
              onPress={back}
              style={s.secondary}
            >
              <Text style={s.name}>Not now</Text>
            </Button>
          </View>
        </>
      ) : (
        <View style={s.words}>
          <Text style={s.body}>Opening Uber's page in your browser…</Text>
        </View>
      )}
    </View>
  );
}

const button = {
  minHeight: 52,
  paddingHorizontal: space.l,
  borderRadius: radius.m,
};
const s = StyleSheet.create({
  fill: { flex: 1 },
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
  name: { ...type.bodyStrong, color: c.ivory, flexShrink: 1 },
  detail: { ...type.meta, color: c.muted, flexShrink: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
    backgroundColor: c.surface,
  },
  back: { borderRadius: radius.pill },
  title: { ...type.title, color: c.ivory, flexShrink: 1 },
  words: { gap: space.m, padding: space.l },
  body: { ...type.body, color: c.ivory },
  warn: { ...type.bodyStrong, color: c.warning },
  buttons: { gap: space.s, padding: space.l, paddingTop: space.s },
  primary: { ...button, backgroundColor: c.green },
  primaryText: {
    ...type.bodyStrong,
    color: c.onGreen,
    flexShrink: 1,
    textAlign: "center",
    paddingVertical: space.s,
  },
  secondary: { ...button, backgroundColor: c.raised },
});
