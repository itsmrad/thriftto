/**
 * A ride company's own website inside thriftto, for the person's own account and own taps, and the
 * row that opens it. It works as in a browser: thriftto adds no script to it, reads nothing on it
 * and changes nothing. On an iPhone the web view library has a script of its own there, which
 * reports the page's address changes and reads no content. It has no fare of theirs, so nothing
 * here is ever compared.
 *
 * The page is made only after the tap on the row and the warning. It is never made hidden, by
 * itself, loaded again or sent again.
 */
import {
  type ComponentRef,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  Alert,
  AppState,
  BackHandler,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { RideTrip } from "../../../../packages/capture/src/rides/answer.ts";
import { radius, space, type } from "../../tokens";
import { Button, palette as c, design, Icon } from "../../ui";
import { opens } from "../addresses.ts";
import { ARM_MS, COVERED, cover, LIFT_MS } from "../cover.ts";
import { placeLine } from "../places.ts";
import { Web, webProps } from "../web.ts";
import { type Site, sites } from "./sites.ts";

const FAILED = "That didn't load. Check your connection.";

/**
 * `rows`: by company, for its place among the fares; nothing while its switch is off. `page` goes
 * in place of the whole Rides screen and belongs to the trip it was opened for.
 */
export function useOwnPage(
  trip: RideTrip | undefined,
  active: boolean,
): { rows: Record<string, ReactNode>; page: ReactNode } {
  const [opened, setOpened] = useState<{ site: Site; trip: RideTrip }>();
  const rows: Record<string, ReactNode> = {};
  if (trip)
    for (const site of sites())
      if (site.on)
        rows[site.id] = (
          <Row
            key={site.id}
            name={site.name}
            open={() => setOpened({ site, trip })}
          />
        );
  return {
    rows,
    page: opened ? (
      <OwnPage {...opened} active={active} leave={() => setOpened(undefined)} />
    ) : null,
  };
}

function Row({ name, open }: { name: string; open: () => void }) {
  return (
    <Button
      accessibilityLabel={`${name}. Price on ${name}'s page. Opens its page`}
      onPress={open}
      style={s.row}
    >
      <Text style={s.name}>{name}</Text>
      <Text style={s.detail}>Price on {name}'s page</Text>
    </Button>
  );
}

function OwnPage({
  site,
  trip,
  active,
  leave,
}: {
  site: Site;
  trip: RideTrip;
  /** Whether Rides is the tab on the screen. */
  active: boolean;
  leave: () => void;
}) {
  const { name } = site;
  // The tap on the row asked for it, so it starts with the warning.
  const [state, dispatch] = useReducer(cover, COVERED, (covered) =>
    cover(covered, { type: "ask", at: Date.now(), allowed: true }),
  );
  const [armed, setArmed] = useState(false);
  const [page, setPage] = useState<
    "none" | "there" | "stopped" | "unreachable"
  >("none");
  /** Why something on the page didn't open. */
  const [notice, setNotice] = useState("");
  /** A window the page opened, such as its help: it lies over the page, which stays as it is. */
  const [extra, setExtra] = useState<{ n: number; url: string }>();
  const loaded = useRef(false);
  const asking = useRef(false);
  /** When the page, the warning or the lifting was last covered, by whatever. */
  const stepped = useRef(0);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const { step } = state;
  const open = active && step === "open";
  if (open && page === "none") setPage("there");

  useEffect(() => {
    // An iPhone is only "inactive" under a system question, a notice or the Control Centre.
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") dispatch({ type: "cover" });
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
  useLayoutEffect(() => {
    if (step === "covered") return;
    return () => {
      stepped.current = Date.now();
    };
  }, [step]);
  // A warning that wasn't confirmed leaves nothing behind.
  useEffect(() => {
    if (step === "covered" && page === "none") leave();
  });
  // An iPhone leaves the keys with a page that is only unseen: a field of ours takes them.
  useEffect(() => {
    if (open && !extra) return;
    field.current?.focus();
    field.current?.blur();
  }, [open, extra]);

  const close = () => setExtra(undefined);
  /**
   * Back, and the arrow, closes the page's extra window, then covers the page, or closes the
   * warning. Only from the covered page it takes the page away, and not with the second half of a
   * double one: a ride may be running, and the words that say so just came. No other button of ours closes the
   * window: one over the page would leave the second half of a double tap to the page.
   */
  function back() {
    if (step === "covered") {
      if (Date.now() - stepped.current >= ARM_MS) leave();
    } else if (open && extra) close();
    else dispatch({ type: "cover" });
  }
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

  /**
   * The extra window ended by itself. The page stays, but covered: a finger that was on the window
   * would tap what stands under it.
   */
  function lost() {
    dispatch({ type: "cover" });
    close();
    setNotice(FAILED);
  }
  /** The page is taken away for good: another one needs the row and the warning again. */
  function gone(why: "stopped" | "unreachable") {
    dispatch({ type: "cover" });
    close();
    setPage(why);
  }
  /** Gives another app the address the page asked for. The page stays as it is. */
  function hand({ url, pays }: { url: string; pays?: string }) {
    const go = () =>
      void Linking.openURL(url).catch(() =>
        setNotice(
          `Couldn't open ${pays ?? "that"}. It may not be on this phone. ${name}'s page is still open.`,
        ),
      );
    if (!pays) return go();
    if (asking.current) return;
    asking.current = true;
    const answered = () => {
      asking.current = false;
    };
    Alert.alert(
      "Leave thriftto?",
      `Open ${pays} to pay?`,
      [
        { text: "Cancel", style: "cancel", onPress: answered },
        {
          text: "Open",
          onPress: () => {
            answered();
            go();
          },
        },
      ],
      { onDismiss: answered },
    );
  }
  function mayLoad(request: { url: string; isTopFrame?: boolean }) {
    const what = opens(request.url, request.isTopFrame);
    const app = site.app.test(request.url);
    if (what === "load" && !app) return true;
    if (typeof what === "string")
      setNotice(
        `${app ? `That opens ${name}'s app.` : "That can't open here."} thriftto stays on ${name}'s website.`,
      );
    else if (open) hand(what);
    else
      setNotice(
        `${name}'s page wanted to open another app while it was covered.`,
      );
    return false;
  }

  function openWindow(url: string) {
    // The page would write into it later, and no window of ours is tied to the page.
    if (!url || url.startsWith("about:"))
      setNotice(
        `${name} needs a window of its own for that, which can't open here. Choose another way to pay.`,
      );
    else if (mayLoad({ url, isTopFrame: true }))
      setExtra((last) => ({ n: (last?.n ?? 0) + 1, url }));
  }
  /** What holds for the page and for a window it opened. */
  const browser = {
    // On Android each question for the place would put a system screen over the app, which covers the
    // page, and the answer is always no. The later location patch may turn it on.
    geolocationEnabled: design.ios,
    setSupportMultipleWindows: true,
    onShouldStartLoadWithRequest: mayLoad,
    onOpenWindow: ({ nativeEvent }: { nativeEvent: { targetUrl?: string } }) =>
      openWindow(nativeEvent.targetUrl ?? ""),
    onLoadStart: () => setNotice(""),
    // The library's own words would lie over a page that is still there.
    renderError: () => null,
  };

  const addresses = site.copy && (
    <>
      <Text selectable style={s.address}>
        Pickup: {placeLine(trip.pickup)}
      </Text>
      <Text selectable style={s.address}>
        Drop: {placeLine(trip.drop)}
      </Text>
    </>
  );
  const keeps = `Closing this page doesn't cancel a ride. If you booked, follow and cancel it at ${name}.`;
  const check = `Check at ${name} before you book again.`;

  return (
    <View style={s.fill}>
      <View style={s.header}>
        <Button
          accessibilityLabel={
            open && extra
              ? `Close this window and go back to ${name}'s page`
              : "Back"
          }
          onPress={back}
          style={s.back}
        >
          <Icon name="back" />
        </Button>
        <Text accessibilityRole="header" style={s.title}>
          {name}
        </Text>
      </View>
      {open && (addresses || notice) && (
        // At the largest text the page keeps most of the screen.
        <ScrollView style={s.bar}>
          {addresses}
          {!!notice && (
            <Text accessibilityLiveRegion="polite" style={s.warn}>
              {notice}
            </Text>
          )}
        </ScrollView>
      )}
      {page === "there" && (
        <Shown shown={open && !extra}>
          <Web
            {...webProps(site.start(trip))}
            {...browser}
            {...{
              onLoad: () => {
                loaded.current = true;
              },
            }}
            // No onHttpError: a check page comes as an error and is the person's to pass.
            onError={() =>
              // An iPhone keeps the page before, and the person can go on with it.
              design.ios && loaded.current
                ? setNotice(FAILED)
                : gone("unreachable")
            }
            onRenderProcessGone={() => gone("stopped")}
            onContentProcessDidTerminate={() => gone("stopped")}
          />
        </Shown>
      )}
      {page === "there" && extra && (
        <Shown shown={open}>
          <Web
            key={extra.n}
            {...webProps(extra.url)}
            {...browser}
            onError={lost}
            onRenderProcessGone={lost}
            onContentProcessDidTerminate={lost}
          />
        </Shown>
      )}
      {design.ios && page === "there" && (
        <TextInput
          ref={field}
          accessibilityElementsHidden
          showSoftInputOnFocus={false}
          style={s.field}
        />
      )}
      {!open && (
        <ScrollView style={s.fill} contentContainerStyle={s.words}>
          {step === "asking" ? (
            <>
              {/* First, as large text pushes the rest out of sight until it is scrolled. */}
              <Text style={s.warn}>This can call a real driver.</Text>
              <Text accessibilityRole="header" style={s.title}>
                {page === "there" ? "Go on on" : "Open"} {name}'s page?
              </Text>
              {site.warning && <Text style={s.warn}>{site.warning}</Text>}
              <Text style={s.warn}>
                {name}'s own price, fees and rules apply. To cancel, use its
                page.
              </Text>
              <Text style={s.body}>
                It is {name}'s website and your own account there. thriftto
                reads nothing on it.
              </Text>
              {addresses && (
                <Text style={s.body}>
                  Your trip may not be filled in there. These stay above the
                  page to copy:
                </Text>
              )}
              {addresses}
            </>
          ) : step === "lifting" ? (
            <Text style={s.body}>Opening {name}'s page…</Text>
          ) : page === "there" ? (
            <>
              <Text style={s.body}>
                {name}'s page is covered: nothing you tap reaches it. It is
                still open, and what was started there can go on. Back closes
                it.
              </Text>
              <Text style={s.body}>{keeps}</Text>
            </>
          ) : page === "stopped" ? (
            <Text style={s.body}>
              {name}'s page stopped working. Your ride may still be running.{" "}
              {check}
            </Text>
          ) : (
            page === "unreachable" && (
              <Text style={s.body}>
                Couldn't load {name}'s page. Check your connection. If you
                booked, your ride may still be running. {check}
              </Text>
            )
          )}
        </ScrollView>
      )}
      {/* Outside the scrolling words, so the largest text doesn't push them off the screen. */}
      {step === "asking" && (
        <View style={s.buttons}>
          <Button
            accessibilityLabel={`Yes, open ${name}'s page for my taps`}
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
            <Text style={s.secondaryText}>Not now</Text>
          </Button>
        </View>
      )}
      {step === "covered" && page === "there" && (
        <View style={s.buttons}>
          <Button
            accessibilityLabel={`Go on on ${name}'s page`}
            onPress={() =>
              dispatch({ type: "ask", at: Date.now(), allowed: true })
            }
            style={s.primary}
          >
            <Text style={s.primaryText}>Go on on {name}'s page</Text>
          </Button>
        </View>
      )}
    </View>
  );
}

/** Unseen, a page goes on, but no finger, key or screen reader gets to it. */
function Shown({ shown, children }: { shown: boolean; children: ReactNode }) {
  return (
    <View
      style={shown ? s.fill : s.unseen}
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
    >
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  // Android gives no key to a view that isn't displayed. An iPhone would close its page.
  unseen: design.ios
    ? { position: "absolute", inset: 0, opacity: 0 }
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
  name: { ...type.bodyStrong, color: c.ivory, flexShrink: 1 },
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
    flexGrow: 0,
    maxHeight: "30%",
    paddingHorizontal: space.l,
    backgroundColor: c.surface,
  },
  address: { ...type.label, color: c.ivory },
  detail: { ...type.meta, color: c.muted, flexShrink: 1 },
  body: { ...type.body, color: c.ivory },
  warn: { ...type.bodyStrong, color: c.warning },
  words: { gap: space.m, padding: space.l },
  buttons: { gap: space.s, padding: space.l, paddingTop: space.s },
  primary: {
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
  secondaryText: { ...type.bodyStrong, color: c.ivory, flexShrink: 1 },
});
