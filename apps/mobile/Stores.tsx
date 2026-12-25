import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  CryptoDigestAlgorithm,
  digestStringAsync,
  randomUUID,
} from "expo-crypto";
import * as Location from "expo-location";
import {
  type ComponentType,
  createElement,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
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
import { amazonPlacePage, samePlacePage } from "./amazon-press";
import {
  bridge,
  canInspect,
  checkoutDecision,
  checkRedirect,
  ELSEWHERE,
  leftSearch,
  minutesAddressSwitch,
  minutesLocationGate,
  minutesMapPage,
  nowDestinations,
  nowListing,
  openSignIn,
  openStoreControl,
  ownHost,
  pageDocument,
  renewable,
  STILL_LOADING,
  searchDestinations,
  signInRedirect,
  unpriced,
  visibleDecision,
} from "./bridge";
import { ConfirmArea } from "./ConfirmArea";
import {
  acceptCapture,
  COMPARED,
  OUTSIDE,
  PROVIDERS,
  type Provider,
  STORES,
} from "./capture";
import {
  captureDebugScript,
  captureScript,
  cartDebugScript,
  cartScript,
  coverScript,
  listingScript,
  locationDebugScript,
  locationScript,
} from "./capture.bundle";
import { CHECKOUT_PAGES, openCartDrawer, settleAdd } from "./cart";
import {
  asksUser,
  BY_HAND,
  comparedText,
  type Header,
  parseHeader,
  placeOf,
  userSets,
} from "./confirm-area";
import type { Area, Coordinates } from "./location";
import {
  logByYou,
  logInstamartBusy,
  logLeftSearch,
  logLeftSync,
  logLocationTrace,
} from "./location-trace";
import { closedMinutes } from "./minutes-hours";
import { mock } from "./mock-origin";
import { type PlaceWatch, PlaceWatchContext } from "./place-watch";
import {
  ADDRESS_PAGES,
  ATTENTION_TEXT,
  CONNECTED_KEY,
  type Connection,
  type Connections,
  connectionState,
  doneReads,
  emptyText,
  foundText,
  INSTAMART_BUSY,
  initialConnection,
  instamartRefused,
  type Job,
  type JobEvent,
  jobEnds,
  LATE_PAGE_MS,
  lateText,
  leftOut,
  openStoreCount,
  restoreConnections,
  STATUS_TEXT,
  type StoreResult,
  settleMs,
  setUpText,
  setupPage,
  startSearch,
  stopped,
  storeTimeout,
  takeLatePlace,
} from "./search";
import { accountPages, type Session } from "./session";
import { logSessionTrace } from "./session-trace";
import {
  anotherPlace,
  BY_YOU,
  byMapText,
  CHECKING,
  NONE_CONFIRMED,
  noneConfirmed,
  notCompared,
  UNCONFIRMED,
} from "./shopping";
import { ownPosition, storePoint } from "./store-point";
import { radius, space, type } from "./tokens";

import {
  Bar,
  Button,
  palette as c,
  confirmExternal,
  design,
  Icon,
  Sheet,
  Skeleton,
  StoreMark,
  scheme,
} from "./ui";
import { hosted, WebView } from "./WebView";

type NativeEvent<T> = { nativeEvent: T };
type WebProps = {
  ref?: Ref<WebView>;
  source: { uri: string };
  style?: object;
  containerStyle?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  injectedJavaScript?: string;
  injectedJavaScriptBeforeContentLoaded?: string;
  injectedJavaScriptBeforeContentLoadedForMainFrameOnly?: boolean;
  geolocationEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  webviewDebuggingEnabled?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  onLoad?: (event: NativeEvent<{ url: string; loading?: boolean }>) => void;
  onNavigationStateChange?: (nav: { url: string }) => void;
  onLoadStart?: (event: NativeEvent<{ url: string }>) => void;
  onShouldStartLoadWithRequest?: (request: {
    url: string;
    isTopFrame?: boolean;
    navigationType?: string;
  }) => boolean;
  onOpenWindow?: (event: NativeEvent<{ targetUrl: string }>) => void;
  onMessage?: (event: NativeEvent<{ data: string; url: string }>) => void;
  onHttpError?: (
    event: NativeEvent<{ statusCode: number; url: string }>,
  ) => void;
  onError?: (event: NativeEvent<{ url: string }>) => void;
  renderError?: () => null;
  onContentProcessDidTerminate?: () => void;
  onRenderProcessGone?: () => void;
};

// Platform prop types intersect to never under exactOptionalPropertyTypes.
const NativeWeb = WebView as unknown as ComponentType<WebProps>;
const Web = mock ? LocalWeb : NativeWeb;

function LocalWeb({ ref, ...props }: WebProps) {
  const inner = useRef<WebView>(null);
  const prefix = `${mock}/store/`;
  const uri = hosted(props.source.uri)
    ? prefix + encodeURIComponent(props.source.uri)
    : props.source.uri;
  const original = (url: string) => {
    if (url === uri) return props.source.uri;
    // Android messages name only the sender's origin.
    if (!design.ios && url === mock) return new URL(props.source.uri).origin;
    return "";
  };
  function script(code: string) {
    return `if(window.location.href===${JSON.stringify(uri)}){((location)=>{${code}\n})(new URL(${JSON.stringify(props.source.uri)}))}true;`;
  }
  useImperativeHandle(
    ref,
    () =>
      ({
        injectJavaScript: (code: string) =>
          inner.current?.injectJavaScript(script(code)),
      }) as WebView,
  );
  function event<T extends { url: string }>({ nativeEvent }: NativeEvent<T>) {
    return { nativeEvent: { ...nativeEvent, url: original(nativeEvent.url) } };
  }
  return createElement(NativeWeb, {
    ...props,
    ref: inner,
    source: { uri },
    injectedJavaScript: script(props.injectedJavaScript ?? ""),
    injectedJavaScriptBeforeContentLoaded: script(
      props.injectedJavaScriptBeforeContentLoaded ?? "",
    ),
    onShouldStartLoadWithRequest: (request) =>
      request.url === uri &&
      (props.onShouldStartLoadWithRequest?.({
        ...request,
        url: original(request.url),
      }) ??
        true),
    onNavigationStateChange: (nav) =>
      props.onNavigationStateChange?.({ url: original(nav.url) }),
    onLoadStart: (e) => props.onLoadStart?.(event(e)),
    onLoad: (e) => props.onLoad?.(event(e)),
    onMessage: (e) => props.onMessage?.(event(e)),
    onHttpError: (e) => props.onHttpError?.(event(e)),
    onError: (e) => props.onError?.(event(e)),
  });
}
/** The store in the user's own browser or its app, once they say yes. */
export function OpenOutside({
  provider = "instamart",
}: {
  provider?: Provider;
}) {
  const { name, start } = STORES[provider];
  return (
    <Button
      accessibilityLabel={`Open ${name} outside thriftto`}
      onPress={() => confirmExternal(start)}
    >
      <Text style={s.action}>Open {name} in your browser or app</Text>
    </Button>
  );
}
let instamartBlockedUntil = 0;
/** The end of that pause, so that closing the app doesn't end it. */
const PAUSE_KEY = "thriftto.instamartPause";
const PAUSE_MS = 60_000;
/** Every Instamart refusal, by status or by page, starts the pause here. */
function noteRefusal(provider: Provider, refused: boolean) {
  if (provider !== "instamart" || !refused) return false;
  instamartBlockedUntil = Date.now() + PAUSE_MS;
  void AsyncStorage.setItem(PAUSE_KEY, `${instamartBlockedUntil}`).catch(
    () => undefined,
  );
  return true;
}
/** When the last page of ours that asked JioMart for the cart went. */
let jiomartEnded = Number.NEGATIVE_INFINITY;
/**
 * How long JioMart's cart still has to wait. In the logs JioMart's page mostly didn't ask for the cart when another one
 * had been answered less than about 30 s before, and both carts opened that soon stayed empty.
 */
function jiomartCartWait() {
  const wait = 33_000;
  const left = jiomartEnded + wait - Date.now();
  // More than all of it is left only if the phone's clock was set back. Nobody knows the rest then, so nothing waits.
  return left > wait ? 0 : left;
}
const EMPTY = "about:blank";
/**
 * An address that is no web page, such as `intent:` or `data:`. Android doesn't say when a frame asks for it, and
 * reports the refused one as loaded. We never load it, so the page that is open stays: that ends nothing.
 */
const noPage = (url: string) =>
  !design.ios &&
  /^[a-z][a-z\d+.-]*:/i.test(url) &&
  !/^(?:https?|about):/i.test(url);
/**
 * Android ends a load only once every picture and frame is there, and its web view tells nothing before that. So the
 * page is asked, after each "load started", to say when it is drawn. Who answers is known by a one-time code and by
 * the page's own mark from `pageDocument`. Without an answer all waits for the end of the load.
 */
function drawnPage() {
  let code = "";
  return {
    /** Right after `identity.ask`, which marks the page. A page of another address has no mark, and says nothing. */
    ask(web: { injectJavaScript: (code: string) => void } | null) {
      code = randomUUID();
      web?.injectJavaScript(`(()=>{if(window!==top||!("__thrifttoDocument" in window))return;
        const say=()=>window.ReactNativeWebView.postMessage("thriftto-drawn:${code}:"+JSON.stringify([String(window.__thrifttoDocument),location.href]));
        if(document.readyState==="complete"||window.performance?.timing?.domContentLoadedEventStart)say();
        else window.addEventListener?.("DOMContentLoaded",say,{once:true});
      })();true;`);
    },
    /** The document that says so, and its address. */
    heard(data: string) {
      const prefix = `thriftto-drawn:${code}:`;
      if (!code || !data.startsWith(prefix)) return;
      try {
        const [page, url] = JSON.parse(data.slice(prefix.length));
        return { page: String(page), url: String(url) };
      } catch {}
    },
  };
}
/** What a page's HTTP status alone says: a refusal, or a check, which Instamart shows with a 405. */
function stopStatus(status: number): "blocked" | "captcha" | undefined {
  if (status === 405) return "captcha";
  return [401, 403, 429].includes(status) ? "blocked" : undefined;
}
export function instamartBusy() {
  return Date.now() < instamartBlockedUntil;
}
const shared = {
  originWhitelist: ["*"],
  setSupportMultipleWindows: false,
  javaScriptCanOpenWindowsAutomatically: false,
  webviewDebuggingEnabled: typeof __DEV__ !== "undefined" && __DEV__,
};

/** The user's own yes to what a store's page shows, by its digest. It is never the store's proof: the store stays in `unshown`. */
type Yes = {
  digest: string;
  salt: string;
  pin: string;
  held: boolean;
  /** The store's map proved it, not the user. Zepto's header is then too short to show that the user chose another place. */
  mapped?: boolean;
  /** The other PIN, city or state that the header named, if the user said yes to such a place. */
  shown?: string;
};
const digestOf = (provider: Provider, header: Header, salt: string) =>
  digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    `${salt}:${comparedText(provider, header)}`,
  );
/** Saved answers for this PIN, of stores whose page proved nothing. */
function savedYes(value: unknown, unshown: readonly unknown[], pin?: string) {
  return Object.fromEntries(
    PROVIDERS.flatMap((provider) => {
      const yes = (value as Partial<Record<Provider, Yes>> | null)?.[provider];
      return yes &&
        unshown.includes(provider) &&
        typeof yes.digest === "string" &&
        /^[0-9a-f]{64}$/.test(yes.digest) &&
        typeof yes.salt === "string" &&
        yes.salt &&
        yes.pin === pin
        ? [[provider, { ...yes, held: yes.held !== false }]]
        : [];
    }),
  ) as Partial<Record<Provider, Yes>>;
}

/** The same stores, each still to be set up. */
const toSetUp = (states: Connections | null | undefined): Connections =>
  Object.fromEntries(
    PROVIDERS.filter((provider) => states?.[provider]).map((provider) => [
      provider,
      initialConnection(provider),
    ]),
  );

/** The stores of a list saved for another area. */
function knownStores(raw: string | null | undefined) {
  try {
    return toSetUp(JSON.parse(raw ?? "null"));
  } catch {
    return {};
  }
}

/** The stores the user disconnected, from the saved list. */
function savedOff(raw: string | null | undefined): Provider[] {
  try {
    const { off } = JSON.parse(raw ?? "null") ?? {};
    return Array.isArray(off)
      ? PROVIDERS.filter((provider) => off.includes(provider))
      : [];
  } catch {
    return [];
  }
}

/** Saved data that is cut off, or no record at all. */
function damaged(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    return !value || typeof value !== "object" || Array.isArray(value);
  } catch {
    return true;
  }
}

export function useConnected(ready: boolean, area: Area | undefined) {
  const [sessions, setSessions] = useState<
    Partial<Record<Provider, Session | "price-gate">>
  >({});
  /** The last that Amazon's page said clearly: nobody is signed in. */
  const [amazonGuest, setAmazonGuest] = useState(false);
  function observe(
    provider: Provider,
    session: Session | "price-gate" | undefined | "recheck",
    /** The page was read, and its account proves neither. A page that only opens says nothing. */
    read = false,
  ) {
    if (
      provider === "amazon-now" &&
      (read || (session && !["recheck", "price-gate"].includes(session)))
    )
      setAmazonGuest(session === "guest");
    // Looking at the store again drops what was read, not what a price check asked for.
    if (session === "recheck")
      setSessions(({ [provider]: old, ...rest }) =>
        old === "price-gate" ? { ...rest, [provider]: old } : rest,
      );
    else if (session === "unclear")
      setSessions(({ [provider]: _, ...rest }) => rest);
    else if (session)
      setSessions((previous) => ({ ...previous, [provider]: session }));
    // A later check that didn't ask for a sign-in ends "Sign in required".
    else
      setSessions((previous) => {
        if (previous[provider] !== "price-gate") return previous;
        const { [provider]: _, ...rest } = previous;
        return rest;
      });
  }
  const [states, setStates] = useState<Connections>();
  /** Only a list that was read, or replaced on purpose, may be written. */
  const [list, setList] = useState<"read" | "unread">();
  /** The area changed before the list could be read. */
  const moved = useRef(false);
  const [firstRun, setFirstRun] = useState(false);
  /** The stores the user disconnected: nothing sets them up by itself. */
  const [off, setOff] = useState<Provider[]>([]);
  const scope = area?.scope;
  /** Not proven by the store's page. The user's yes changes only what counts. */
  const [unshown, setUnshown] = useState<Provider[]>([]);
  const [yes, keepYes] = useState<Partial<Record<Provider, Yes>>>({});
  /** The same at once: the search that a yes starts opens its page before the next render is done. */
  const yesNow = useRef(yes);
  const setYes = useCallback((change: (all: typeof yes) => typeof yes) => {
    yesNow.current = change(yesNow.current);
    keepYes(yesNow.current);
  }, []);
  /** The user's yes ended because the store shows something else now. */
  const [differs, setDiffers] = useState<Provider[]>([]);
  /** Their page showed another place: until it proves the user's own, or the user says yes to a newer one, no price of theirs counts anywhere. */
  const [elsewhere, setElsewhere] = useState<Provider[]>([]);
  /**
   * Stores that were connected before the app was closed. Each may have lost its place since, so none of them counts
   * until its page was read again. Only for this run: the saved list keeps what was proven before.
   */
  const [asleep, setAsleep] = useState<Provider[]>([]);
  /** Connected, or its place confirmed, since the app was opened. */
  const early = useRef(new Set<Provider>());
  const waking = useMemo(
    () => asleep.filter((p) => states?.[p] === "connected"),
    [asleep, states],
  );
  const byYou = useMemo(
    () =>
      unshown.filter(
        (p) =>
          yes[p] &&
          !yes[p].held &&
          !elsewhere.includes(p) &&
          !waking.includes(p),
      ),
    [unshown, yes, elsewhere, waking],
  );
  const notCounted = useMemo(
    () =>
      COMPARED.filter(
        (p) =>
          waking.includes(p) || (unshown.includes(p) && !byYou.includes(p)),
      ),
    [unshown, byYou, waking],
  );
  const awayNow = useMemo(
    () => [
      ...elsewhere.filter((p) => !waking.includes(p) && !OUTSIDE.includes(p)),
      ...OUTSIDE,
    ],
    [elsewhere, waking],
  );
  function markElsewhere(provider: Provider, on: boolean) {
    // Its proof is gone too, so without the mark it is still only unconfirmed.
    if (on)
      setUnshown((stores) =>
        stores.includes(provider) ? stores : [...stores, provider],
      );
    setElsewhere((stores) =>
      stores.includes(provider) === on
        ? stores
        : on
          ? [...stores, provider]
          : stores.filter((store) => store !== provider),
    );
  }
  function dropYes(provider: Provider) {
    setYes(({ [provider]: _, ...rest }) => rest);
    setDiffers((stores) => stores.filter((store) => store !== provider));
  }
  /** The yes counts again once exactly its header is read. */
  function holdYes(provider: Provider) {
    setYes((all) =>
      all[provider]
        ? { ...all, [provider]: { ...all[provider], held: true } }
        : all,
    );
  }
  useEffect(() => {
    if (!ready || list) return;
    let active = true;
    const read = () =>
      AsyncStorage.multiGet([
        CONNECTED_KEY,
        "thriftto.verifiedStores",
        "thriftto.connectedStores",
        PAUSE_KEY,
      ]);
    void read()
      .catch(read)
      .then(([current, verified, legacy, pause]) => {
        const until = Number(pause?.[1]);
        // A clock that was set back must not make it longer.
        if (until > instamartBlockedUntil && until <= Date.now() + PAUSE_MS)
          instamartBlockedUntil = until;
        if (!active) return;
        setList("read");
        setFirstRun(!current?.[1] && !verified?.[1] && !legacy?.[1]);
        const raw = current?.[1];
        setOff((previous) => [...new Set([...previous, ...savedOff(raw)])]);
        const saved: Connections =
          !scope || !raw
            ? {}
            : restoreConnections(
                raw ?? null,
                verified?.[1] ?? null,
                legacy?.[1] ?? null,
                scope,
              );
        if (moved.current) {
          moved.current = false;
          return setStates((previous) => ({
            ...knownStores(raw),
            ...previous,
          }));
        }
        // Left as it is until there is a store to save over it.
        if (raw && damaged(raw)) return;
        if (raw && Object.keys(saved).length) {
          const restored = JSON.parse(raw);
          if (restored?.scope !== scope)
            return setStates((previous) => previous ?? {});
          // The area's name alone confirmed Zepto and Minutes before rule 1, Blinkit and BigBasket before rule 2: once more.
          // Before rule 3 the PIN alone did at the stores where only the user's yes counts now: they are asked once.
          // A list that is broken, or gone though rule 1 writes it, leaves no store's warning known.
          // Without a place name no store's place was ever read, whatever an older version saved.
          const listed = Array.isArray(restored.unshown);
          const doubted: readonly string[] =
            !area?.locality ||
            (!listed && ("unshown" in restored || "placeRule" in restored))
              ? PROVIDERS
              : [
                  ...(listed ? restored.unshown : []),
                  ...(restored.placeRule === 3
                    ? []
                    : restored.placeRule === 2
                      ? BY_HAND
                      : restored.placeRule === 1
                        ? ["blinkit", "bigbasket", ...BY_HAND]
                        : [
                            "blinkit",
                            "bigbasket",
                            "zepto",
                            "flipkart-minutes",
                          ]),
                ];
          // Missing before there was such a mark. Broken, it may have named any store.
          const away: readonly string[] = Array.isArray(restored.elsewhere)
            ? restored.elsewhere
            : "elsewhere" in restored
              ? PROVIDERS
              : [];
          setUnshown((previous) => [
            ...previous,
            ...PROVIDERS.filter(
              (p) =>
                // Also a store that only waits for something, with a yes: without this mark the yes would be gone.
                (saved[p] === "connected" || restored.byYou?.[p]) &&
                (doubted.includes(p) || away.includes(p)) &&
                !previous.includes(p),
            ),
          ]);
          setElsewhere((previous) =>
            PROVIDERS.filter((p) => previous.includes(p) || away.includes(p)),
          );
          if (area?.locality && listed && [2, 3].includes(restored.placeRule))
            setYes((previous) => ({
              ...savedYes(restored.byYou, restored.unshown, area?.pin),
              ...previous,
            }));
        }
        // Also a store that was in doubt or showed another place: it is read again before anything is said against it.
        // Without a place name there is nothing to compare with.
        const counted = COMPARED.filter(
          (p) =>
            !!area?.locality &&
            saved[p] === "connected" &&
            !early.current.has(p),
        );
        setAsleep(counted);
        setStates((previous) => ({ ...saved, ...previous }));
      })
      .catch(() => active && setList("unread"));
    return () => {
      active = false;
    };
  }, [ready, scope, list, area?.pin, area?.locality, setYes]);
  useEffect(() => {
    if (ready && list === "read" && states)
      void AsyncStorage.setItem(
        CONNECTED_KEY,
        JSON.stringify({
          ...states,
          scope,
          unshown,
          placeRule: 3,
          ...(off.length && { off }),
          ...(Object.keys(yes).length && { byYou: yes }),
          // Only which stores, never what they showed.
          ...(elsewhere.length && { elsewhere }),
        }),
      ).catch(() => undefined);
  }, [ready, list, states, scope, unshown, yes, elsewhere, off]);
  const connected = useMemo(
    // The saved state of a store of OUTSIDE stays as it is, for the day it is back.
    () => COMPARED.filter((provider) => states?.[provider] === "connected"),
    [states],
  );
  function record(provider: Provider, state: Connection) {
    // What a store refuses, asks or doesn't answer is no other place: the yes waits until its header is read again.
    // At the others a yes outlasts only the closed hours, after which the setup reads the place.
    if (state !== "connected" && asksUser(provider)) holdYes(provider);
    else if (
      state !== "connected" &&
      ![state, states?.[provider]].some((s) => typeof s === "object")
    )
      dropYes(provider);
    setStates((previous) =>
      previous?.[provider] === state
        ? previous
        : { ...previous, [provider]: state },
    );
  }
  return {
    connected,
    sessions,
    amazonGuest,
    observe,
    firstRun,
    off,
    /** The stores whose prices don't count. */
    unshown: notCounted,
    /** The stores that count on a yes to their header only. */
    byYou,
    /** Those of `byYou` whose yes the store's map gave. */
    byMap: byYou.filter((p) => yes[p]?.mapped),
    /** Those of `unshown` that are only not read yet since the app was opened. Nothing is wrong with them. */
    waking,
    /** Those of `waking` that didn't count before either. */
    inDoubt: waking.filter(
      (p) => unshown.includes(p) && (!yes[p] || yes[p].held),
    ),
    /** Those of `waking` that counted before, with nothing against them since. */
    trusted: waking.filter(
      (p) =>
        !elsewhere.includes(p) &&
        (!unshown.includes(p) || (yes[p] && !yes[p].held)),
    ),
    /** The user said yes to their header, so the store itself can't prove it. */
    saidYes: PROVIDERS.filter((p) => yes[p]),
    /** The other place that the user has said yes to: there it is no other place. */
    yesTo: (provider: Provider) => yesNow.current[provider]?.shown,
    /** Its page was read after the start, or couldn't be, and didn't prove the place. */
    unproven: (provider: Provider) => {
      if (!waking.includes(provider)) return;
      setAsleep((stores) => stores.filter((p) => p !== provider));
      setUnshown((stores) =>
        stores.includes(provider) ? stores : [...stores, provider],
      );
    },
    /** Their prices count nowhere at all: their page showed another place, or they only open outside thriftto. */
    elsewhere: awayNow,
    differs,
    /** The user says yes to this header. `still` is asked last, as the digest takes a moment. */
    sayYes: async (
      provider: Provider,
      header: Header,
      still: () => boolean,
      mapped = false,
    ) => {
      if (!area) return false;
      const salt = randomUUID();
      const digest = await digestOf(provider, header, salt);
      if (!still()) return false;
      const place = placeOf(provider, header, area);
      dropYes(provider);
      markElsewhere(provider, false);
      // Its header was just read, so the yes needn't wait for that.
      early.current.add(provider);
      setAsleep((stores) => stores.filter((store) => store !== provider));
      setYes((all) => ({
        ...all,
        [provider]: {
          digest,
          salt,
          pin: area.pin,
          held: false,
          mapped,
          // Only what a price page would warn about. A road called after a city stands for no yes to that city.
          ...(place.says === "other" && place.sure && { shown: place.shown }),
        },
      }));
      logByYou(provider, true);
      return true;
    },
    takeBack: dropYes,
    /** The store wants a sign-in first. That is no other place, so the yes only waits. */
    hold: (provider: Provider) =>
      asksUser(provider) ? holdYes(provider) : dropYes(provider),
    /** The user opened the store's own page. */
    visited: (provider: Provider) => {
      // Minutes' header is the card's whole line, so a place chosen there since shows in it.
      if (yes[provider]?.mapped && provider !== "flipkart-minutes")
        dropYes(provider);
    },
    /** A page with the store's prices or basket surely shows another place. */
    away: (provider: Provider) => {
      dropYes(provider);
      markElsewhere(provider, true);
    },
    /** A header was read, or couldn't be: the yes stands only for exactly the same one. */
    heard: async (
      provider: Provider,
      header: Header | null,
      still: () => boolean,
    ) => {
      const place = placeOf(provider, header, area ?? { pin: "" });
      const { says } = place;
      // Whatever proves nothing leaves the mark as it is: only proof or the user's yes ends it.
      const mark = () => {
        if (area && place.says === "other" && place.sure)
          markElsewhere(provider, true);
      };
      const old = yes[provider];
      if (!old) {
        mark();
        return false;
      }
      // Nothing read, or no place in it, is no other place.
      if (!header || says === "nothing") {
        if (asksUser(provider)) holdYes(provider);
        else {
          dropYes(provider);
          logByYou(provider, false);
        }
        return false;
      }
      const same = (await digestOf(provider, header, old.salt)) === old.digest;
      if (!still()) return false;
      if (!same) {
        // The user has not seen this place, nor said yes to it.
        mark();
        dropYes(provider);
        setDiffers((stores) => [...stores, provider]);
        logByYou(provider, false);
      } else {
        // Read since the start, so the set-up that ends next holds nothing back for that.
        early.current.add(provider);
        setYes((all) =>
          all[provider]?.digest === old.digest
            ? { ...all, [provider]: { ...old, held: false } }
            : all,
        );
      }
      return same;
    },
    /** The user's own yes was given for exactly this header. It is only compared: nothing is kept or changed. */
    isYes: async (provider: Provider, header: Header) => {
      const old = yesNow.current[provider];
      return (
        !!old &&
        !old.mapped &&
        old.pin === area?.pin &&
        placeOf(provider, header, area).says !== "nothing" &&
        (await digestOf(provider, header, old.salt)) === old.digest &&
        yesNow.current[provider]?.digest === old.digest
      );
    },
    unread: list === "unread",
    readAgain: () => setList((now) => (now === "unread" ? undefined : now)),
    /** `forget` drops the stores too; otherwise each stays known but has to be set up for the new area. */
    reset: (forget = false) => {
      moved.current = !forget && list !== "read";
      setList(moved.current ? undefined : "read");
      setSessions({});
      setAmazonGuest(false);
      setUnshown([]);
      setYes(() => ({}));
      setDiffers([]);
      setElsewhere([]);
      setAsleep([]);
      if (forget) setOff([]);
      setStates((previous) => (forget ? {} : toSetUp(previous)));
    },
    states: states ?? {},
    record,
    /** `missing`: its page doesn't prove the place. `held`: a yes waits, too, until the header is read again. */
    connect: (provider: Provider, missing = false, held = false) => {
      setOff((stores) => stores.filter((store) => store !== provider));
      const wakes = waking.includes(provider) && !early.current.has(provider);
      early.current.add(provider);
      setAsleep((stores) => stores.filter((store) => store !== provider));
      if (!missing) {
        dropYes(provider);
        markElsewhere(provider, false);
      } else if (held || wakes) holdYes(provider);
      setUnshown((previous) =>
        missing && previous.includes(provider)
          ? previous
          : [
              ...previous.filter((p) => p !== provider),
              ...(missing ? [provider] : []),
            ],
      );
      record(provider, "connected");
    },
    disconnect: (provider: Provider) => {
      setOff((stores) =>
        stores.includes(provider) ? stores : [...stores, provider],
      );
      setSessions(({ [provider]: _, ...rest }) => rest);
      setUnshown((previous) => previous.filter((p) => p !== provider));
      dropYes(provider);
      markElsewhere(provider, false);
      setStates((previous) => {
        const { [provider]: _, ...rest } = previous ?? {};
        // Marked, so that the saved list doesn't bring it back once it is read.
        return list === "read"
          ? rest
          : ({ ...rest, [provider]: undefined } as Connections);
      });
    },
  };
}

export type Visible = {
  orderTitle?: string;
  provider: Provider;
  uri: string;
  mode: "connect" | "address" | "fix" | "buy" | "checkout" | "session";
  /** A sign-in the user chose: no page asked for it. */
  optional?: true;
  /** The set-up that follows the user's own choice of a place: when that was. */
  placed?: number;
  /** The user's "Done" on the store's page before this one led here. */
  afterDone?: true;
};
/** This long after the choice a store's location question may be answered. Then the tap is the user's. */
const PLACED_MS = 5 * 60_000;

const emptyPage = (result: StoreResult | "loading" | undefined) =>
  typeof result === "object" && result.status === "attention" && !!result.busy;
const wantsShare = (result?: StoreResult) =>
  result?.status === "attention" && !!result.share;
/** For an empty page: the place script gives up after a minute, a slow phone's a little later. */
const BLANK_MS = 90_000;
/** The bar has room for one short line; a screen reader gets the whole text. A failure has the strip at the bottom. */
type Notice = {
  text: string;
  short?: string;
  failed?: true;
  unsure?: true;
  /** Outlives the load of the page below it, until the user goes on there. */
  stays?: true;
};
const QUIET: Notice = { text: "" };
const UNLOADED: Notice = {
  text: "Couldn’t load the store. Close and retry.",
  short: "Couldn’t load. Close and retry.",
  failed: true,
};
const MINUTES_SIGN_IN = "https://www.flipkart.com/account/login";

export function connectionLabel(provider: Provider, state: Connection) {
  const name = STORES[provider].name;
  if (typeof state === "object")
    return `${name} is closed · opens ${state.opens}`;
  switch (state) {
    case "address":
      return `Set your delivery address on ${name}`;
    case "login":
      return `Sign in to ${name}`;
    case "retry":
      return "Retry";
    case "connected":
      return "Connected";
  }
}

/** The bar's title grows no further, so that "BigBasket" still fits beside a button on a 320-point phone. */
const BAR_TITLE_SCALE = 1.15;

export function StorePage({
  observe,
  session,
  openPage,
  displayArea,
  background = false,
  hurry = false,
  synced,
  answering,
  accepted,
  located,
  checkOnly = false,
  keepsOwn = false,
  movedAway,
  read,
  saidYes,
  isYes,
  hasPrices,
  limited,
  tried,
  pin,
  locality,
  reconcile,
  page,
  done,
  unverified,
  dropRefusal,
  close,
  reduced,
}: {
  displayArea?: Area | undefined;
  observe?: ReturnType<typeof useConnected>["observe"];
  session?: Session | "price-gate" | undefined;
  openPage?: (next: Visible) => void;
  background?: boolean;
  /** Another store waits: a set-up page that stays silent gives up its place early. */
  hurry?: boolean;
  /** The place was read: whether the page proved it. */
  synced?: (proven: boolean) => void;
  /** The page's own location question is about to be answered. */
  answering?: () => void;
  /** The store took the location; only its prices are left to check. */
  accepted?: (pinNotShown: boolean) => void;
  /** Set on a retry after that, to skip the location page. */
  located?: boolean | undefined;
  /** Only reads whether the store still shows the chosen place. It changes nothing there and searches nothing. */
  checkOnly?: boolean;
  /** A lost place is set again unseen. It may be the user's own choice, so a signed-in user's amazon.in is only read. */
  keepsOwn?: boolean;
  /** The store is changing its address by itself during the price check. */
  movedAway?: () => void;
  /** What the page shows as its place, when it doesn't prove it. Null: nothing clear. */
  read?: (header: Header | null, mapped?: boolean) => void;
  /** The user has said yes to what this store shows. The header of this visit still decides whether that counts. */
  saidYes?: boolean;
  /** Whether the user has said yes to exactly this header. */
  isYes?: (header: Header) => Promise<boolean>;
  /** The store is connected and its prices were read before. */
  hasPrices?: () => boolean;
  /** A page that checks no store met a refusal or a check. */
  limited?: (reason: "blocked" | "captcha") => void;
  /** A page the user asked for at this store started to load. */
  tried?: () => void;
  pin?: string | undefined;
  locality?: string | undefined;
  page: Visible;
  reconcile: (() => void) | undefined;
  /**
   * `moved`: the place was confirmed, but the store changed its address after that. `late`: its answer without quick
   * delivery. `known`: the header is the one the user said yes to, so there is nothing to ask.
   */
  done: (
    pinNotShown?: boolean,
    moved?: boolean,
    late?: StoreResult,
    known?: boolean,
  ) => void;
  unverified: (
    state: Connection,
    outcome: StoreResult,
    /** The location script answered this itself. */
    answer?: boolean,
  ) => void;
  /** Set while the store list still shows an earlier Instamart refusal. */
  dropRefusal?: (() => void) | undefined;
  close: () => void;
  reduced: boolean;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const large = fontScale > BAR_TITLE_SCALE;
  const [uri, setUri] = useState(page.uri);
  const addressUrl =
    page.provider === "amazon-now" && uri === "https://www.amazon.in/"
      ? uri
      : page.uri;
  const storefront = useRef<WebView>(null);
  /** From the last look at this page. It can hold a home address: it is only shown. */
  const header = useRef<Header | null>(null);
  /** Zepto and Minutes: that header was proven by the store's map. */
  const byMap = useRef(false);
  /** What Minutes' card said at the last "Confirm" on its map page. Like the header it is never logged or saved. */
  const card = useRef("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: it proved the place it was read for, and no other.
  useEffect(
    () => () => {
      card.current = "";
    },
    [pin, locality],
  );
  const opened = useRef(false);
  const [loaded, setLoaded] = useState(false);
  /** Android: whether a load has ended in the page that is open, and since the last "load started". */
  const loadEnded = useRef({ page: false, start: false });
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const [notice, setNotice] = useState(QUIET);
  const [knownSignedIn, setKnownSignedIn] = useState(false);
  /** The page shows an account and nothing to sign in with, so nothing says the user has to. */
  const [accountShown, setAccountShown] = useState(false);
  const verification = useRef<ReturnType<typeof startSearch> | undefined>(
    undefined,
  );
  /** The price check's own page showed another place, so the set-up confirms none. */
  const pricesAway = useRef(false);
  const watch = useContext(PlaceWatchContext);
  const priceWatch = useMemo(
    () => ({
      get current() {
        const outer = watch.current;
        return (
          outer && {
            ...outer,
            away: (provider: Provider) => {
              pricesAway.current = true;
              outer.away(provider);
            },
          }
        );
      },
    }),
    [watch],
  );
  useEffect(
    () => () => {
      verification.current?.cancel();
      // A header still being compared finds its page closed.
      channel.current = "";
    },
    [],
  );
  const name = STORES[page.provider].name;
  const signIn =
    page.mode === "buy" || page.mode === "checkout" ? undefined : page.provider;
  const chooseAddress =
    signIn && page.mode !== "address" && (ADDRESS_PAGES[signIn] || locality);
  /** The short line for a place the user picks on the store's page. */
  const pick = `Tap Done after picking ${locality?.split(",")[0]}`;
  /** Zepto and Minutes after Done: without new words the bar reads as before, and the tap seems to have done nothing. */
  const unread: Notice = {
    text: `Couldn’t confirm ${locality?.split(",")[0]} on ${name}. Choose it, close any window, tap Done.`,
    // Not `failed`: the strip it would take holds the sign-in offer.
    short: "Area not confirmed. Choose it, tap Done",
  };
  /** Only the user sets the place here. */
  const byUser = BY_HAND.includes(page.provider);
  const asks = asksUser(page.provider);
  const covered: Notice = {
    text: `Something on ${name} covers your area. Close it, then tap Done.`,
    short: `Close the window on ${name}, then tap Done`,
  };
  const unseen: Notice = {
    text: `We can’t read ${name}’s area, so its prices don’t count. Choose your area here and tap Done, or close this page and go on without ${name}.`,
    // In the strip, where all of it can be read: why, what to do and the way out.
    failed: true,
  };
  const saysUnread =
    page.provider === "zepto" || page.provider === "flipkart-minutes";
  /** Minutes' map page, where the user has to press the store's own button. */
  const onMap: Notice = {
    text: `Check the address, then tap Confirm on ${name}.`,
    short: "Check the address, then tap Confirm",
  };
  const guest =
    initialConnection(page.provider) === "address" && page.mode === "address";
  const accountOnly =
    page.mode === "session" && page.uri === accountPages[page.provider];
  const recheck = useEffectEvent(() => observe?.(page.provider, "recheck"));
  useEffect(() => {
    if (accountOnly) recheck();
  }, [accountOnly]);
  const sync =
    page.mode === "address" &&
    locality &&
    pin &&
    page.uri === (ADDRESS_PAGES[page.provider] ?? STORES[page.provider].start);
  const channel = useRef("");
  /** The one-time code of the slow look that follows the user's own pick. */
  const watching = useRef("");
  const restarted = useRef(false);
  const [identity] = useState(() => pageDocument(randomUUID));
  /** The place step has begun to set a place on this page. */
  const chose = useRef(false);
  const activeUrl = useRef(page.uri);
  /** Flipkart Minutes: how far thriftto's own steps came. "over": from here on the user picks. */
  const leg = useRef<"start" | "row" | "map" | "over">("start");
  /** Minutes' "Confirm" was pressed. There is no second time on this page, whatever comes after it. */
  const confirmed = useRef(false);
  /** Minutes came back to its window after "Confirm", and its own page was opened for that, once. */
  const wentHome = useRef(false);
  /** The script for a page that was only about to come: that page gets it again when it is there. */
  const early = useRef<(() => void) | undefined>(undefined);
  const [moves, setMoves] = useState(0);
  const ownAddress = useRef(page.uri);
  const [attempt, setAttempt] = useState(0);
  /** An account page that gave no answer is followed by one look at the next page. */
  const repeated = useRef(false);
  /** iOS reports the end of a load for a mere change of address too, but no start. */
  const freshLoad = useRef(false);
  // The user can sign out on the store's own page, so an answer read before it changed no longer counts.
  function dropSignIn() {
    if (page.mode !== "session") return;
    // A refusal stays on show with its Retry: nothing is read after it.
    if (!halted.current) setNotice(QUIET);
    observe?.(page.provider, "recheck");
  }
  // A store that sends the page to its sign-in form may only want the password again, so neither "Signed in" nor "Guest" is claimed.
  function noteSignIn(url: string) {
    // Not when the user opened the sign-in page themselves.
    const sent = url !== page.uri && signInRedirect(page.uri, url);
    if (sent) observe?.(page.provider, "recheck");
    return sent;
  }
  const pressed = useRef<string>(undefined);
  /** Amazon Now's way to amazon.in: it is always asked who is there first, as only a guest's PIN is set. */
  const askAccount = useRef(false);
  /** amazon.in's account control said that nobody is signed in. Not known is no guest. */
  const guestHeader = useRef(false);
  /** Amazon's page said in this look that nobody is signed in. */
  const guestSaid = useRef(false);
  /** What a signed-in user may have chosen themselves is left alone: they said "Done" on Now's home, or see `keepsOwn`. */
  const ownChoice = useRef(false);
  /** Back from amazon.in, which showed the PIN: Now's own page is read once, too. */
  const homeAgain = useRef(false);
  /** The user's "Done" on amazon.in goes for that look as well. */
  const doneThere = useRef(false);
  /** The sign-in page not loaded on that way. Android reports its load as ended all the same. */
  const notLoaded = useRef<string>(undefined);
  /** False after a check or a refusal: only the user's own retry goes there again. */
  function goToAmazon() {
    if (halted.current || homeAgain.current) return false;
    clearTimeout(silence.current);
    opened.current = false;
    ownChoice.current = saidDone.current || keepsOwn;
    guestHeader.current = false;
    observe?.(page.provider, "recheck");
    askAccount.current = true;
    setUri("https://www.amazon.in/");
    return true;
  }
  /** The address the page shows now: a store moves on by itself. */
  const shown = useRef(page.uri);
  /** The pages Minutes moves on to while its place is set. The map page is one only after our own press. */
  const minutesStep = (url: string) => {
    if (page.provider !== "flipkart-minutes") return false;
    if (minutesMapPage(url))
      return leg.current === "row" || leg.current === "map";
    const { origin, pathname, hash } = URL.parse(url) ?? {};
    const home = URL.parse(addressUrl);
    return (
      minutesLocationGate(url) ||
      // What stands behind the store's address after "Confirm" is the store's to say.
      (confirmed.current &&
        !hash &&
        origin === home?.origin &&
        pathname === home?.pathname)
    );
  };
  /** One of Minutes' own place pages. Who speaks there is told by the one-time code. */
  const minutesPage = (url: string) =>
    page.provider === "flipkart-minutes" &&
    (minutesMapPage(url) || samePlacePage(url, addressUrl) || minutesStep(url));
  const isLocationPage = (url: string) =>
    samePlacePage(url, addressUrl) || minutesStep(url);
  const [point, setPoint] = useState<Coordinates | null | undefined>(undefined);
  const lookup =
    sync &&
    !checkOnly &&
    (page.provider === "bigbasket" ||
      page.provider === "jiomart" ||
      page.provider === "instamart") &&
    displayArea;
  useEffect(() => {
    if (!lookup) return;
    let active = true;
    void storePoint(lookup, Location).then((position) => {
      if (active) setPoint(position ?? null);
    });
    return () => {
      active = false;
    };
  }, [lookup]);
  const [syncing, setSyncing] = useState(false);
  /** Instamart's page lives, but shows nothing of itself yet: it gets longer. */
  const [blank, setBlank] = useState(false);
  const settled = useRef(false);
  const wasRefused = useRef(!!dropRefusal);
  function fallback(
    state: Connection,
    timeout = false,
    answer = false,
    reason = timeout
      ? "no answer in time"
      : state === "retry"
        ? "no prices"
        : state === "login"
          ? "sent to sign-in"
          : answer
            ? "no place chosen"
            : "page address differs",
  ) {
    // A store's own page is only for looking: nothing that fails there is a store check.
    if (settled.current || verification.current || page.mode === "session")
      return;
    // After "Confirm" and before the header names the place, silence must not start a second round of presses.
    if (confirmed.current && leg.current === "map") {
      state = "address";
      timeout = false;
    }
    leg.current = "over";
    // Thriftto's own read is over: what comes now is the user's pick.
    watchPick();
    if (background) {
      settled.current = true;
      channel.current = "";
      logLeftSync(page.provider, reason);
    } else if (!pauses || !wasRefused.current) return;
    unverified(
      state,
      timeout || state === "retry"
        ? { status: "timed_out", url: page.uri }
        : {
            status: "attention",
            reason: state === "login" ? "login" : "location",
            url: page.uri,
          },
      answer,
    );
  }
  function refused(reason: "blocked" | "captcha" = "blocked") {
    settled.current = true;
    if (background)
      logLeftSync(
        page.provider,
        reason === "captcha" ? "wanted a check" : "refused",
      );
    unverified("address", { status: "attention", reason, url: page.uri });
  }
  const pauses =
    page.provider === "instamart" &&
    page.mode !== "buy" &&
    page.mode !== "checkout";
  const [busy, setBusy] = useState(() => pauses && instamartBusy());
  function pause() {
    wasRefused.current = true;
    opened.current = false;
    setLoaded(false);
    setNotice(QUIET);
    setBusy(true);
  }
  const refuse = useEffectEvent(refused);
  const remembered = useEffectEvent(() => {
    if (busy) logInstamartBusy(page.provider);
  });
  useEffect(() => remembered(), []);
  useEffect(() => {
    if (background && busy) refuse();
  }, [background, busy]);
  const onTimeout = useEffectEvent(fallback);
  useEffect(() => {
    if (!background) return;
    const timer = setTimeout(
      () => onTimeout("retry", false, false, "no answer in time"),
      blank ? LATE_PAGE_MS : 3 * storeTimeout(page.provider),
    );
    return () => clearTimeout(timer);
  }, [background, blank, page.provider]);
  const [hurried] = useState(hurry);
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A page that looks up its map point first hasn't started yet.
  const awaited =
    hurried && located === undefined && !(lookup && point === undefined);
  useEffect(() => {
    if (!awaited) return;
    silence.current = setTimeout(
      () => onTimeout("retry", false, false, "no answer in time"),
      storeTimeout(page.provider),
    );
    // Silence while the app is away says nothing about the store: then 3x, as before.
    const away = AppState.addEventListener("change", () =>
      clearTimeout(silence.current),
    );
    return () => {
      away.remove();
      clearTimeout(silence.current);
    };
  }, [awaited, page.provider]);
  /** A page the user opened to set the place or to sign in, and that doesn't finish loading. Only their tap loads it again. */
  const [late, setLate] = useState(false);
  /** The load that ended. Android may report a new start after it for a mere change of address, while the user signs in. */
  const came = useRef<number>(undefined);
  const signsIn = accountOnly || page.mode === "connect" || page.mode === "fix";
  const loading =
    !background && !loaded && !busy && !jobs.length && !notice.failed;
  useEffect(() => {
    if (loaded) came.current = attempt;
    if (!loading || !(sync || (signsIn && came.current !== attempt))) return;
    const timer = setTimeout(
      () => setLate(true),
      3 * storeTimeout(page.provider),
    );
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [loaded, loading, sync, signsIn, attempt, page.provider]);
  /** The page itself was refused or showed a check. */
  const halted = useRef(false);
  const waits = page.mode === "checkout" && page.provider === "jiomart";
  /** JioMart's cart isn't loaded yet, as that would be too soon. */
  const [waiting, setWaiting] = useState(waits);
  // A page dropped as the cart opens notes its time only after the cart's first render, so this decides, before anything
  // shows. Layout effects, as React runs every dropped one's clean-up before any new one.
  useLayoutEffect(() => {
    if (!waiting) return;
    let timer: ReturnType<typeof setTimeout>;
    // Another hidden page may have ended meanwhile.
    const look = () => {
      const left = jiomartCartWait();
      if (left > 0) timer = setTimeout(look, left);
      else setWaiting(false);
    };
    look();
    return () => clearTimeout(timer);
  }, [waiting]);
  /** Loads the store's page once more, from the start. */
  function reload() {
    setWaiting(waits && jiomartCartWait() > 0);
    halted.current = false;
    askAccount.current = guestHeader.current = false;
    homeAgain.current = ownChoice.current = doneThere.current = false;
    begun.current = {};
    settled.current = false;
    opened.current = false;
    restarted.current = false;
    // After "Confirm" the guard in `fallback` against a second round of presses stays.
    leg.current = confirmed.current ? "map" : "start";
    // The old page's one-time codes go with it.
    channel.current = watching.current = "";
    ownAddress.current = activeUrl.current = page.uri;
    setUri(page.uri);
    setNotice(QUIET);
    setRetry(false);
    setAskedAt(undefined);
    repeated.current = false;
    setLoaded(false);
    setAttempt(attempt + 1);
  }
  /** A refusal or a check: this store's setup ends here, and only the user's tap tries it again. */
  function stop(reason: "blocked" | "captcha") {
    halted.current = true;
    const busy = noteRefusal(page.provider, reason === "blocked");
    channel.current = "";
    // Buying, paying and an account page check no store: the app only has to stay away after this.
    if (
      page.mode === "buy" ||
      page.mode === "checkout" ||
      (page.mode === "session" && page.provider !== "instamart")
    ) {
      settled.current = true;
      // At checkout the page's trouble is already told, without an invitation to try again.
      if (busy && page.mode !== "checkout")
        setNotice({
          text: INSTAMART_BUSY,
          short: "Instamart doesn’t open here now",
          failed: true,
        });
      else if (accountOnly)
        setNotice({ text: ATTENTION_TEXT[reason], failed: true });
      return limited?.(reason);
    }
    refused(reason);
    if (background) return;
    verification.current?.cancel();
    verification.current = undefined;
    setSyncing(false);
    setRetry(true);
    setNotice({ text: ATTENTION_TEXT[reason], failed: true });
    if (busy && pauses) pause();
  }
  /** `done`: the user says the place is set, so prices may follow without proof of it. */
  const saidDone = useRef(false);
  /** After a "Done" on the page before: whether this page's header is the one of the user's yes. Only its first look tells. */
  const known = useRef<boolean>(undefined);
  /** The same for the header as it stood at the end of that look. It counts once it still stands a little later. */
  const first = useRef<Promise<boolean>>(undefined);
  /** The user picks on the store's own page: from here its header is read, slowly and without a press. */
  function watchPick() {
    const address = URL.parse(addressUrl);
    // Where only the user's yes counts, a header proves nothing by itself.
    if (background || byUser || !sync || halted.current || !address) return;
    watching.current = randomUUID();
    const target = {
      provider: page.provider,
      locality,
      pin,
      url: addressUrl,
      origin: address.origin,
      // Only where a place is chosen.
      paths: [
        address.pathname,
        ...(page.provider === "flipkart-minutes"
          ? ["/hyperlocal-preview-page"]
          : []),
      ],
      token: watching.current,
      watch: true,
      ...(card.current && { card: card.current }),
      ...(point && { hasPoint: true }),
    };
    storefront.current?.injectJavaScript(
      `(()=>{if(window!==top)return;const target=${JSON.stringify(target)};${locationScript}\n})();true;`,
    );
  }
  /** Reads who is signed in from the page that is open. Another page than the account's own is read once. */
  function readAccount(url: string) {
    if (url.split("#")[0] !== page.uri) {
      // A sign-in form may only want the password again, so it says nothing.
      if (
        repeated.current ||
        signInRedirect(page.uri, url) ||
        URL.parse(url)?.origin !== URL.parse(page.uri)?.origin
      )
        return;
      repeated.current = true;
    }
    activeUrl.current = url;
    syncLocation(true);
  }
  /** `moved`: the store is on its way to this page by itself, and it may not be there yet. */
  function syncLocation(check: boolean, done = false, moved = false) {
    if ((!sync && !accountOnly) || !storefront.current) return;
    header.current = null;
    guestHeader.current = guestSaid.current = false;
    byMap.current = false;
    saidDone.current = done;
    if (done) known.current = false;
    watching.current = "";
    channel.current = randomUUID();
    const map =
      page.provider === "flipkart-minutes" && minutesMapPage(activeUrl.current);
    const target = accountOnly
      ? {
          provider: page.provider,
          url: activeUrl.current,
          token: channel.current,
          accountOnly: true,
        }
      : {
          provider: page.provider,
          locality,
          pin,
          url: activeUrl.current,
          token: channel.current,
          ...(!isLocationPage(activeUrl.current) && { moved: true }),
          ...(point && { hasPoint: true }),
          ...(page.placed &&
            Date.now() - page.placed < PLACED_MS && { placed: true }),
          ...(pressed.current && { shared: pressed.current }),
          // A look after a restart presses nothing, so it needn't know who is there.
          ...(askAccount.current && !checkOnly && { askAccount: true }),
          ...(askAccount.current && ownChoice.current && { own: true }),
          check: check || checkOnly || byUser || (confirmed.current && !map),
          ...((checkOnly ||
            confirmed.current ||
            homeAgain.current ||
            (byUser && background)) && {
            waits: true,
          }),
          ...(byUser && { byUser: true }),
          ...(done && asks && { asks: true }),
          ...(confirmed.current && { confirmed: true }),
          // Not from a window the user opened after our steps were over.
          ...(confirmed.current &&
            !wentHome.current &&
            leg.current !== "over" && { goHome: true }),
          ...(map &&
            leg.current !== "over" &&
            !confirmed.current && { picked: true }),
          ...(leg.current !== "start" && { byHand: true }),
          ...(card.current && { card: card.current }),
          ...(done && { done: true }),
          ...(page.afterDone &&
            isYes &&
            known.current === undefined && { stands: true }),
        };
    if (!accountOnly) {
      setBlank(false);
      setSyncing(true);
      setNotice({
        text: `Checking ${locality} on ${name}…`,
        short: "Checking your area…",
      });
    }
    if (map && leg.current !== "over") leg.current = "map";
    // One document runs it once, however often it is sent there.
    const run = randomUUID();
    const once =
      page.provider === "flipkart-minutes"
        ? `if(window.__thrifttoRun===${JSON.stringify(run)})return;window.__thrifttoRun=${JSON.stringify(run)};`
        : "";
    const inject = () => {
      // Android gives a page a new code when it reports its start once more.
      target.token = channel.current;
      storefront.current?.injectJavaScript(
        `(()=>{if(window!==top||${done && asks && page.provider !== "amazon-now" ? `location.origin!==${JSON.stringify(URL.parse(target.url)?.origin)}` : amazonPlacePage(target.url) ? `location.href.split(/[?#]/)[0]!==${JSON.stringify(target.url.split(/[?#]/)[0])}` : `location.href!==${JSON.stringify(target.url)}`})return;${once}const target=${JSON.stringify(target)};${done && asks && page.provider !== "amazon-now" ? "target.url=location.href;" : ""}${design.ios ? "" : `${renewable}target.say=renewable(target.token,(token,state)=>window.ReactNativeWebView.postMessage("thriftto-location:"+token+":"+state));`}${typeof __DEV__ !== "undefined" && __DEV__ && isLocationPage(target.url) ? locationDebugScript : locationScript}\n})();true;`,
      );
    };
    early.current = moved ? inject : undefined;
    inject();
  }
  /** The page stayed empty. That is no work for the user, and the set-up doesn't load it again by itself. */
  function noHeader() {
    if (!background) return setNotice(UNLOADED);
    if (settled.current || verification.current) return;
    settled.current = true;
    logLeftSync(page.provider, "no header");
    unverified("retry", {
      status: "attention",
      reason: "error",
      url: page.uri,
      busy: true,
    });
  }
  const onBlank = useEffectEvent(noHeader);
  /** Time ran out after Done, but the header had been read: the user is asked about it. */
  const onHeader = useEffectEvent(() => {
    const { says } = placeOf(page.provider, header.current, {
      pin: pin ?? "",
      ...(locality && { locality }),
    });
    if (says !== "nothing") finish(true);
    return says !== "nothing";
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: each page Minutes moves on to gets its own time, and JioMart's steps after our row.
  useEffect(() => {
    if (!syncing) return;
    const timer = setTimeout(
      () => {
        channel.current = "";
        setSyncing(false);
        if (blank) return onBlank();
        if (saidDone.current && asks && onHeader()) return;
        setNotice(
          saidDone.current && asks
            ? unseen
            : saidDone.current && saysUnread
              ? unread
              : { text: `Finish location on ${name}` },
        );
        onTimeout("address", true);
      },
      blank
        ? BLANK_MS
        : page.provider === "bigbasket"
          ? 22000
          : storeTimeout(page.provider),
    );
    return () => clearTimeout(timer);
  }, [syncing, blank, name, page.provider, moves]);
  // However the first look ended, the "Done" on the page before is used up. Only a look that a reload cut off starts again.
  useEffect(() => {
    if (!syncing) return;
    return () => {
      if (opened.current) known.current ??= false;
    };
  }, [syncing]);
  const [checkoutLogin, setCheckoutLogin] = useState(false);
  const [shownHost, setShownHost] = useState("");
  /** At checkout: the store's cart is the page there, and not a later step, where a payment may be on its way. */
  const [atCart, setAtCart] = useState(true);
  /** At checkout: the page asked for has ended its first load, and is not gone since. Unlike `loaded`, its own later moves, which Android never ends, change nothing. */
  const [there, setThere] = useState(false);
  /** At checkout: the page there is an error, a refusal or a check, so it shows no cart. Only a good page's own load ends that. */
  const noCart = useRef(false);
  /** Android ends the load of a page that answered with an error only after it has told the error. */
  const itsOwnLoad = useRef(false);
  const doubt = `If you were paying, check your ${name} orders or your bank before you pay again.`;
  const standing: Notice = {
    text: doubt,
    failed: true,
    unsure: true,
    stays: true,
  };
  /** At checkout, whatever happened to a page: thriftto can't know whether a payment went through before it. */
  function warn(what: string, ownLoad = false) {
    itsOwnLoad.current = ownLoad;
    freshLoad.current = false;
    const text = `${what} ${doubt}`;
    setNotice((said) =>
      said.stays && !touched.current
        ? { ...standing, text }
        : { text, failed: true, unsure: true },
    );
  }
  /** At checkout: the page was ended or never loaded, so leaving it loses nothing. */
  const gone = useRef(false);
  /** Android tells a page that didn't load as end, error, and then its start: that one start is no new load. */
  const lateStart = useRef<string>(undefined);
  function ended() {
    gone.current = true;
    setLoaded(false);
    setThere(false);
    warn("Your phone closed this page.");
  }
  /** The open question about a payment app, and since when: a page that asks again gets no second one. */
  const asking = useRef<{ at: number }>(undefined);
  /** The same for the question before a payment page is left. */
  const leaving = useRef<{ at: number }>(undefined);
  const paying = page.mode === "checkout";
  useEffect(() => {
    if (!paying) return;
    // A question raised while the app goes behind another is lost without an answer, and must not block the next one.
    // One that stood there longer still stands on iOS. Android takes it away by itself for the next.
    const left = AppState.addEventListener("change", (state) => {
      for (const open of [asking, leaving]) {
        const at = open.current?.at ?? 0;
        if (state === "background" && (!design.ios || Date.now() - at < 1000))
          open.current = undefined;
      }
    });
    return () => left.remove();
  }, [paying]);
  /** At checkout: a page that isn't the store's was opened, or a payment app. */
  const [paid, setPaid] = useState(false);
  /** Whether a page at checkout isn't the store's: nothing it answers is the store's doing. */
  const paysAt = (url: string) => {
    const host = page.mode === "checkout" && URL.parse(url)?.hostname;
    return !!host && !ownHost(page.provider, host);
  };
  /** At checkout: the page isn't the store's, so the bar names its host. */
  const foreign = paying && !!shownHost && !ownHost(page.provider, shownHost);
  /** The user has touched the store's page that was asked for anew: where they go next is their own step. Unset until it is there. */
  const touched = useRef<boolean>(undefined);
  /** At checkout the bar follows the page that is there: `sure` unless the system may still give this one up. */
  function shows(url: string, sure: boolean) {
    // Another address, such as about:blank or an app link, doesn't tell whose page it is.
    const web = URL.parse(url);
    if (!web || !/^https?:$/.test(web.protocol)) return;
    const own = !paysAt(url);
    if (!own) setPaid(true);
    const cart = own && /^\/cart(\/bag)?\/?$/.test(web.pathname);
    // Back at the cart only once it is there: a start may be given up, and a later step still be the page.
    setAtCart((was) => cart && (sure || was));
    // Android ends no load when a sign-in comes back to the cart inside the page.
    if (cart && sure) setCheckoutLogin(false);
    if (touched.current) setNotice((said) => (said.stays ? QUIET : said));
    setShownHost((shown) =>
      !sure && own && shown && !ownHost(page.provider, shown)
        ? shown
        : web.hostname,
    );
  }
  /** The one way back from paying: the store's page, asked for anew. Going back a page could send a payment again. */
  function backToStore() {
    itsOwnLoad.current = false;
    touched.current = undefined;
    setThere(false);
    setShownHost("");
    reload();
    if (paid) setNotice(standing);
  }
  /** A payment page can't be opened again, so every way off it asks first. */
  function leave(go: () => void) {
    if (!foreign || gone.current) return go();
    // A tap twice brings one question. Later taps only get here once it is gone, however it went.
    if (Date.now() - (leaving.current?.at ?? 0) < 1000) return;
    const question = { at: Date.now() };
    leaving.current = question;
    const answered = () => {
      if (leaving.current === question) leaving.current = undefined;
    };
    Alert.alert(
      "Leave this payment?",
      `This page can’t be opened again. If you may have paid, check your ${name} orders or your bank first.`,
      [
        { text: "Stay", style: "cancel", onPress: answered },
        {
          text: "Leave",
          style: "destructive",
          onPress: () => {
            answered();
            go();
          },
        },
      ],
      { cancelable: true, onDismiss: answered },
    );
  }
  const [retry, setRetry] = useState(false);
  /** The page that asked Minutes' price check for a sign-in. */
  const [askedAt, setAskedAt] = useState<string>();
  function finish(pinNotShown = false) {
    if (
      verification.current ||
      // Android reports no end for a move without a load. The page that answered is there.
      (!loaded && !background && !confirmed.current) ||
      settled.current
    )
      return;
    if (chooseAddress) return done();
    if (checkOnly) {
      settled.current = true;
      return done(pinNotShown);
    }
    // Now may keep an address of the account: only for a guest amazon.in's header proves its place, too.
    if (
      sync &&
      page.provider === "amazon-now" &&
      !pinNotShown &&
      !guestHeader.current &&
      !samePlacePage(activeUrl.current, page.uri)
    ) {
      if (halted.current || homeAgain.current || ownChoice.current)
        pinNotShown = true;
      else {
        const again = restarted.current;
        // A guest's PIN is thriftto's to set and to prove, as ever.
        const said = saidDone.current && !guestSaid.current;
        // The web view may already stand under that address, where only a new one loads it.
        reload();
        restarted.current = again;
        homeAgain.current = opened.current = true;
        doneThere.current = said;
        return;
      }
    }
    if (sync) accepted?.(pinNotShown);
    if (sync) synced?.(!pinNotShown);
    // The user is asked first. Their yes is what has the store searched.
    if (
      sync &&
      !background &&
      saidDone.current &&
      pinNotShown &&
      (byUser ||
        (page.provider === "amazon-now" && !guestSaid.current) ||
        // The words on the map's card are a yes already.
        (page.provider === "flipkart-minutes" && !byMap.current))
    ) {
      settled.current = true;
      read?.(header.current, byMap.current);
      return known.current ? done(true, false, undefined, true) : done(true);
    }
    pricesAway.current = false;
    setRetry(false);
    setAskedAt(undefined);
    setNotice({ text: "Checking for prices…" });
    let moved = false;
    let late: StoreResult | undefined;
    verification.current = startSearch({
      query: "milk",
      ...(background && { timeoutMs: 2 * storeTimeout(page.provider) }),
      ...(page.provider === "instamart" && { patient: true }),
      ...(pin && { pin }),
      connected: [page.provider],
      mount: (active) => {
        // Nothing to clear for a set-up: the user's new one already did.
        if (!background && active.length) tried?.();
        setJobs(active);
      },
      moved: () => {
        moved = true;
        movedAway?.();
      },
      update: (provider, outcome) => {
        const state = connectionState(outcome);
        // The store was reached, only its place is wrong: the row says so, and nothing is loaded again for it.
        if (pricesAway.current && state === "retry" && !stopped(outcome)) {
          settled.current = true;
          // The header read at the user's Done is what they are asked about.
          if (!background && pinNotShown) read?.(header.current, byMap.current);
          return done(true);
        }
        observe?.(provider, state === "login" ? "price-gate" : outcome.session);
        // Silence says nothing about the place: one that was just proven, or is the user's by their yes, stays.
        // A store with prices read before stays anyway, and so do they. One too busy to answer isn't asked again.
        const kept =
          !!sync &&
          !background &&
          (!pinNotShown || saidYes) &&
          !hasPrices?.() &&
          (outcome.status === "timed_out" ||
            (outcome.status === "attention" &&
              outcome.reason === "error" &&
              !outcome.busy));
        if (kept || (state === "connected" && outcome.status !== "found"))
          late = outcome;
        if (state !== "connected" && !kept) {
          if (background)
            logLeftSync(
              page.provider,
              `prices: ${outcome.status === "attention" ? outcome.reason : outcome.status}`,
            );
          if (
            page.provider === "amazon-now" &&
            (stopped(outcome) ||
              (outcome.status === "attention" && outcome.busy))
          )
            halted.current = true;
          // Nothing the page does by itself after a check or a refusal checks it again.
          if (background || stopped(outcome)) settled.current = true;
          unverified(state, outcome);
          if (!background && instamartRefused(provider, outcome))
            return pause();
          setRetry(state === "retry" || state === "login");
          if (state === "login" && provider === "flipkart-minutes")
            setAskedAt("url" in outcome ? outcome.url : MINUTES_SIGN_IN);
          setNotice(
            outcome.status === "attention" &&
              (outcome.reason === "quickService" || stopped(outcome))
              ? { text: ATTENTION_TEXT[outcome.reason], failed: true }
              : state === "retry"
                ? {
                    text: "Couldn’t verify prices. Check the store and retry.",
                    failed: true,
                  }
                : { text: connectionLabel(provider, state) },
          );
        }
      },
      done: (items) => {
        verification.current = undefined;
        if (settled.current) return;
        if (
          late ||
          items.some(
            (item) =>
              item.provider === page.provider &&
              (!pin || item.pin === pin) &&
              Number(item.priceInr) > 0,
          )
        ) {
          settled.current = true;
          // On an open page the user may change the place until now.
          if (!background && pinNotShown)
            read?.(moved ? null : header.current, byMap.current);
          done(
            pinNotShown || moved,
            moved && !pinNotShown,
            late,
            ...(known.current && !moved ? ([true] as const) : []),
          );
        } else if (background) fallback("retry");
      },
    });
  }
  const resume = useEffectEvent(() => {
    if (located !== undefined && !busy) finish(located);
  });
  useEffect(() => resume(), []);
  /** How often Amazon Now's page began or ended a load in this set-up, and when it last did. */
  const begun = useRef<Record<string, { count: number; at: number }>>({});
  /** The page's last move to another place on itself, after "#": that loads nothing. */
  const inPage = useRef<string>(undefined);
  /** Whether that page has loaded itself again more than twice. Then the set-up ends, and only the user's tap starts another. */
  function endless(kind: "start" | "load", url: string) {
    if (page.provider !== "amazon-now" || !sync) return false;
    if (url === EMPTY) return true;
    // iOS also reports the end of a load when a page only changes its address. A real load has its start counted.
    if (design.ios && kind === "load") return false;
    if (url === inPage.current) return false;
    const key = `${kind} ${url.split(/[?#]/)[0]}`;
    const last = begun.current[key];
    const now = Date.now();
    // On the open page the user may choose a place again, which loads it too: that takes longer.
    const count =
      last && (background || now - last.at < 30_000) ? last.count + 1 : 1;
    begun.current[key] = { count, at: now };
    if (count <= 3 || halted.current || settled.current) return false;
    verification.current?.cancel();
    verification.current = undefined;
    channel.current = "";
    // An unanswered question about the page would hold back the next load.
    identity.ask(null, page.uri, undefined, undefined);
    setSyncing(false);
    if (background) fallback("address", false, false, "page kept loading");
    else {
      setUri(EMPTY);
      setRetry(true);
      setNotice({
        text: `Couldn’t finish location on ${name}. Tap Retry.`,
        failed: true,
      });
    }
    halted.current = true;
    return true;
  }
  /** Android can report one page's start twice, and a mere change of address as a start: that one is taken back. */
  function sameStart(url: string) {
    // It was never counted.
    if (url === inPage.current) return;
    const last = begun.current[`start ${url.split(/[?#]/)[0]}`];
    if (last) last.count--;
  }
  function beginLocation(url: string, moved = false) {
    clearTimeout(silence.current);
    // After a check, a refusal or a 503 nothing is read or pressed.
    if (halted.current) return;
    if (
      !sync ||
      !isLocationPage(url) ||
      verification.current ||
      settled.current
    )
      return;
    if (channel.current && samePlacePage(activeUrl.current, url)) {
      if (!moved) early.current?.();
      return;
    }
    // A press on a row leads to the map page once. There the store may still change the rest of the address.
    if (
      minutesMapPage(url) &&
      leg.current !== "row" &&
      !(leg.current === "map" && minutesMapPage(activeUrl.current))
    )
      return;
    activeUrl.current = url;
    if (moved) setMoves((count) => count + 1);
    syncLocation(
      opened.current && samePlacePage(url, addressUrl),
      doneThere.current,
      moved,
    );
    // Back in Minutes' window that "Done" is used up: the user may pick before this look ends.
    if (minutesLocationGate(url)) doneThere.current = false;
    opened.current = true;
  }
  const verificationPages = (
    <PlaceWatchContext value={priceWatch}>
      <HiddenPages
        jobs={jobs}
        report={verification.current?.event}
        guestNow={addressUrl !== page.uri && guestHeader.current}
      />
    </PlaceWatchContext>
  );
  /** Whether the open page may go there. An address for another app is asked about, and the page stays. */
  function opens(url: string, top?: boolean) {
    const decision =
      page.mode === "checkout"
        ? checkoutDecision(url, top, page.provider)
        : visibleDecision(url, top, page.provider, !signIn);
    // One question at a time.
    if (decision !== "load" && (asking.current || leaving.current))
      return false;
    if (typeof decision === "object") {
      // Neither system shows a question in the background.
      if (AppState.currentState === "background") return false;
      const question = { at: Date.now() };
      asking.current = question;
      confirmExternal(decision.url, decision.app, (opens) => {
        if (opens) setPaid(true);
        if (asking.current === question) asking.current = undefined;
      });
    } else if (decision === "external") confirmExternal(url);
    return decision === "load";
  }
  const browser = (
    <>
      {verificationPages}
      <View
        style={s.grow}
        {...(paying && {
          onTouchStart: () => {
            if (touched.current === false) touched.current = true;
          },
        })}
      >
        {createElement(Web, {
          ...shared,
          key: attempt,
          ref: storefront,
          setSupportMultipleWindows: background || signIn === "instamart",
          source: { uri },
          // A look at the place must not move it.
          ...ownPosition(page.provider, checkOnly ? undefined : displayArea),
          ...(page.mode === "session" && {
            onNavigationStateChange: ({ url }: { url: string }) => {
              // Not every change of address is a load, so this is watched too.
              if (url !== ownAddress.current) {
                ownAddress.current = url;
                // The old page may still be drawn: nothing is read before the next load.
                dropSignIn();
              }
            },
          }),
          // The library's error view would lie over the page before, which iOS keeps and the user can go on with.
          ...(page.mode === "checkout" &&
            design.ios && { renderError: () => null }),
          ...(page.mode === "checkout" && {
            onContentProcessDidTerminate: ended,
            onRenderProcessGone: ended,
          }),
          onLoadStart: function begin({ nativeEvent }, same?: boolean) {
            if (same) return sameStart(nativeEvent.url);
            freshLoad.current = true;
            // Android says so once the page is there. iOS before anything loads, and never says that a page stopped it.
            if (paying) shows(nativeEvent.url, !design.ios);
            if (!lateStart.current || lateStart.current !== nativeEvent.url)
              gone.current = false;
            lateStart.current = undefined;
            if (nativeEvent.url && !paysAt(nativeEvent.url)) {
              const { url } = nativeEvent;
              // Opened after all, by the user: its end counts.
              if (url === notLoaded.current) notLoaded.current = undefined;
              const step =
                url !== shown.current &&
                url.includes("#") &&
                url.split("#")[0] === shown.current.split("#")[0];
              inPage.current = step ? url : undefined;
              shown.current = url;
            }
            // Counted before the page says whether it is a new one: a page that loads itself again may never say.
            if (same === undefined && endless("start", nativeEvent.url)) return;
            if (sync && !design.ios && same === undefined) {
              // After a check or a refusal nothing is put into Amazon's page.
              const over = page.provider === "amazon-now" && halted.current;
              const from =
                !over &&
                samePlacePage(nativeEvent.url, activeUrl.current) &&
                channel.current;
              if (from) channel.current = randomUUID();
              const code = from ? { from, to: channel.current } : undefined;
              const decided = (is: boolean) => begin({ nativeEvent }, is);
              if (!code) setLoaded(false);
              loadEnded.current.start = false;
              identity.ask(
                over ? null : storefront.current,
                page.uri,
                code,
                code && decided,
                (is) => {
                  if (!is) loadEnded.current.page = loadEnded.current.start;
                  if (code || !is) return;
                  sameStart(nativeEvent.url);
                  // A mere change of address ends no load, so Done would stay off. A page still on its first load waits.
                  if (loadEnded.current.page) setLoaded(true);
                },
              );
              if (code) return;
            } else setLoaded(false);
            dropSignIn();
            // The reload cut the first look off: once more, but never in a loop, and in the setup not after a choice.
            const again =
              !restarted.current &&
              (page.provider === "zepto" || (background && !chose.current));
            if ((page.provider === "instamart" || again) && channel.current) {
              opened.current = false;
              restarted.current = true;
            }
            channel.current = "";
            setSyncing(false);
          },
          ...((sync || accountOnly) && {
            ...(background && {
              ...(design.ios && { sharedCookiesEnabled: false }),
              ...(addressUrl === page.uri && {
                injectedJavaScript: `if(window===top)window.ReactNativeWebView.postMessage("thriftto-location-ready");true;`,
              }),
            }),
            // A move without a load ends no load, so the next step can't wait for one.
            ...(sync &&
              page.provider === "flipkart-minutes" && {
                onNavigationStateChange: ({ url }: { url: string }) => {
                  // On the open page only thriftto's own steps go on by themselves.
                  if (
                    minutesStep(url) &&
                    (background || leg.current !== "over")
                  )
                    return beginLocation(url, true);
                  if (background || halted.current || verification.current)
                    return;
                  // The user's own way. Android tells of it only here.
                  if (minutesMapPage(url)) {
                    setNotice(onMap);
                    watchPick();
                  } else
                    setNotice((now) =>
                      now.text === onMap.text
                        ? {
                            text: `Choose ${locality} on ${name}, then tap Done.`,
                            short: pick,
                          }
                        : now,
                    );
                },
              }),
            onMessage: function hear({
              nativeEvent,
            }: NativeEvent<{ data: string; url: string }>) {
              if (identity.heard(nativeEvent.url, nativeEvent.data)) return;
              if (
                background &&
                nativeEvent.data === "thriftto-location-ready"
              ) {
                beginLocation(nativeEvent.url);
                return;
              }
              const look = `thriftto-location:${watching.current}:`;
              if (watching.current && nativeEvent.data.startsWith(look)) {
                const from = nativeEvent.url;
                if (
                  design.ios
                    ? !isLocationPage(from) &&
                      !minutesPage(from) &&
                      !doneReads(page.provider, from, addressUrl)
                    : URL.parse(from)?.origin !== URL.parse(addressUrl)?.origin
                )
                  return;
                const said = nativeEvent.data.slice(look.length);
                if (said.startsWith("card:")) {
                  card.current = said.slice(5);
                  return;
                }
                if (said.startsWith("place:")) {
                  header.current = parseHeader(said.slice(6));
                  return;
                }
                watching.current = channel.current = "";
                setSyncing(false);
                if (said === "captcha" || said === "blocked") return stop(said);
                if (halted.current) return;
                const mapped = said === "mapped";
                if (said !== "synced" && !mapped) return;
                byMap.current = mapped;
                settled.current = false;
                activeUrl.current = addressUrl;
                dropRefusal?.();
                return finish(mapped);
              }
              // Android names only the sender's origin; the one-time code below ties the reply to this page.
              if (
                !channel.current ||
                (!samePlacePage(nativeEvent.url, activeUrl.current) &&
                  // After such a move iOS still names Minutes' page before it.
                  !(design.ios && minutesPage(nativeEvent.url)) &&
                  (design.ios
                    ? // After a move without a load, iOS may still name the page as it was loaded.
                      !(
                        saidDone.current &&
                        doneReads(page.provider, nativeEvent.url, addressUrl)
                      )
                    : nativeEvent.url !== URL.parse(activeUrl.current)?.origin))
              )
                return;
              const prefix = `thriftto-location:${channel.current}:`;
              if (!nativeEvent.data.startsWith(prefix)) return;
              const state = nativeEvent.data.slice(prefix.length);
              if (state.startsWith("account:")) {
                logSessionTrace(page.provider, state.slice(8));
                return;
              }
              if (state.startsWith("session:"))
                guestSaid.current = state === "session:guest";
              if (state.startsWith("session:"))
                guestHeader.current =
                  state === "session:guest" &&
                  !samePlacePage(activeUrl.current, page.uri);
              if (state === "session:unclear") {
                // Elsewhere a guest may have only an account icon, which proves nothing.
                if (["zepto", "jiomart"].includes(page.provider))
                  setAccountShown(true);
                return observe?.(page.provider, "recheck", true);
              }
              if (state === "session:guest" || state === "session:signed-in") {
                setKnownSignedIn(state === "session:signed-in");
                setAccountShown(false);
                if (accountOnly)
                  setNotice({
                    text: state === "session:guest" ? "Guest" : "Signed in",
                  });
                observe?.(
                  page.provider,
                  state === "session:guest" ? "guest" : "signed-in",
                );
                return;
              }
              if (state === "captcha" || state === "blocked") {
                channel.current = "";
                setSyncing(false);
                return stop(state);
              }
              if (accountOnly || !sync) return;
              // The page that was read shows no header: the address page comes back.
              if (state === "away") {
                wentHome.current = true;
                setSyncing(false);
                return reload();
              }
              if (/^shared:-?\d{1,10}(\.-?\d{1,10}){0,11}$/.test(state)) {
                pressed.current = state.slice(7);
                answering?.();
                return;
              }
              if (state === "waiting") return setBlank(true);
              if (state.startsWith("place:")) {
                header.current = parseHeader(state.slice(6));
                return;
              }
              if (state === "choosing") {
                chose.current = true;
                if (leg.current === "start") leg.current = "row";
                // JioMart's map and then its header each take their time after our row.
                if (page.provider === "jiomart") setMoves((count) => count + 1);
                return;
              }
              if (state.startsWith("card:")) {
                card.current = state.slice(5);
                return;
              }
              if (state === "confirming") {
                confirmed.current = true;
                return;
              }
              if (state === "yours") {
                leg.current = "over";
                return;
              }
              if (state.startsWith("trace:")) {
                if (typeof __DEV__ !== "undefined" && __DEV__)
                  logLocationTrace(page.provider, state.slice(6));
                return;
              }
              // The user's "Done" was on the page before. Where they said yes to this very header, and it still stands
              // there a little later, it goes for this page. Anything else goes on as without it, at once.
              const still = state.startsWith("still:");
              if (page.afterDone && known.current === undefined && isYes) {
                const token = channel.current;
                const tell = (same: boolean) => {
                  if (channel.current !== token || known.current !== undefined)
                    return;
                  known.current = saidDone.current = same;
                  hear({
                    nativeEvent: { ...nativeEvent, data: `${prefix}unknown` },
                  });
                };
                if (state === "unknown" && header.current) {
                  first.current = isYes(header.current);
                  void first.current.then((same) => {
                    if (!same) tell(false);
                  });
                  return;
                }
                if (still) {
                  const now = parseHeader(state.slice(6));
                  void Promise.all([first.current, now && isYes(now)]).then(
                    ([was, is]) => {
                      if (now && channel.current === token)
                        header.current = now;
                      tell(!!was && !!is);
                    },
                  );
                  return;
                }
              }
              if (still) return;
              channel.current = "";
              setSyncing(false);
              if (state === "no-control" && goToAmazon()) return;
              if (
                state === "login" &&
                page.provider === "flipkart-minutes" &&
                minutesLocationGate(activeUrl.current)
              )
                observe?.(page.provider, "guest");
              // One "Done" is for one look: what the user picks after it waits for the next.
              if (byUser) doneThere.current = false;
              const closed =
                page.provider === "flipkart-minutes" &&
                closedMinutes(state, new Date());
              if (closed) {
                settled.current = true;
                if (background) logLeftSync(page.provider, "closed now");
                unverified(closed, closed);
                setNotice({
                  text: connectionLabel(page.provider, closed),
                  short: `Closed · opens ${closed.opens}`,
                });
                return;
              }
              if (state === "covered" || state === "unread") {
                watchPick();
                return setNotice(state === "covered" ? covered : unseen);
              }
              const says = placeOf(page.provider, header.current, {
                pin,
                locality,
              }).says;
              if (
                state === "unknown" &&
                saidDone.current &&
                asks &&
                // Minutes' page closes unconfirmed: the store list then says that its place can't be read.
                page.provider !== "flipkart-minutes" &&
                says === "nothing"
              ) {
                watchPick();
                return setNotice(unseen);
              }
              // An account's place is read on Now's own page, where its owner chooses it.
              if (
                state === "signed-in" &&
                !halted.current &&
                !homeAgain.current
              ) {
                const again = restarted.current;
                // Also a "Done" on Now's home that led here.
                const said =
                  !background && (saidDone.current || ownChoice.current);
                reload();
                restarted.current = again;
                homeAgain.current = opened.current = true;
                doneThere.current = said;
                return;
              }
              // The store's map named our place, and the header is what it said, or at Zepto a part of it.
              const mapped = state === "mapped";
              byMap.current = mapped;
              // On an open page the user can still change the place: there it is read when the page closes as done.
              if (background && state !== "synced")
                read?.(header.current, mapped);
              if (
                state === "synced" ||
                mapped ||
                // On amazon.in, only read: the place stays unconfirmed.
                state === "signed-in" ||
                // Now's own page doesn't show the PIN, and the user has seen it: their "Done" ends it, unconfirmed.
                (state === "manual" && homeAgain.current && saidDone.current) ||
                (state === "unknown" &&
                  addressUrl === page.uri &&
                  // On the open page the user first gets the chance to set the place.
                  (saidDone.current ||
                    page.provider === "instamart" ||
                    // Prices prove no place. Without one to read there is nothing the user could say yes to, or see is wrong.
                    (background &&
                      (!homeAgain.current || !guestSaid.current) &&
                      says !== "nothing")))
              ) {
                dropRefusal?.();
                leg.current = "over";
                finish(state !== "synced");
                return;
              }
              if (state === "no-header") return noHeader();
              if (background && state === "tap-share") {
                settled.current = true;
                logLeftSync(page.provider, "wants a tap on Share location");
                return unverified(
                  "address",
                  {
                    status: "attention",
                    reason: "location",
                    url: page.uri,
                    share: true,
                  },
                  true,
                );
              }
              fallback(state === "login" ? "login" : "address", false, true);
              // We know no field for a PIN there.
              const onNowHome = amazonPlacePage(activeUrl.current) === "home";
              if (!background)
                setNotice(
                  state === "login"
                    ? { text: "Sign in to set location" }
                    : page.provider === "amazon-now"
                      ? {
                          // Amazon takes a PIN, no name of an area. With that done, only an address on Now's own page helps.
                          text: homeAgain.current
                            ? `${name} doesn’t show PIN ${pin} yet. Choose an address with that PIN here, then tap Done.`
                            : onNowHome
                              ? `Finish location on ${name}. Choose an address with PIN ${pin} here, then tap Done.`
                              : `Finish location on ${name}. Set PIN ${pin} as your delivery location on Amazon, then tap Done.`,
                          short:
                            homeAgain.current || onNowHome
                              ? `Choose an address in ${pin}, then Done`
                              : `Set PIN ${pin}, then tap Done`,
                        }
                      : state === "tap-share"
                        ? {
                            text: `Tap “Share location” on ${name} to use ${locality}, then tap Done.`,
                            short: "Tap “Share location”, then Done",
                          }
                        : saidDone.current && saysUnread
                          ? unread
                          : page.provider === "flipkart-minutes" &&
                              minutesMapPage(activeUrl.current)
                            ? onMap
                            : page.provider === "flipkart-minutes"
                              ? {
                                  text: `Set your area or pick a saved address on ${name}, then tap Done. It should be in ${locality}.`,
                                  short: "Set your area, then tap Done",
                                }
                              : {
                                  text:
                                    page.provider === "instamart"
                                      ? `Finish location on ${name}. Search for ${locality} by name in ${name}’s location search, pick it and tap Done.`
                                      : `Finish location on ${name}. Choose ${locality} and tap Done.`,
                                  short: pick,
                                },
                );
            },
          }),
          onError: (event) => {
            if (background) {
              fallback("retry", false, false, "page didn't load");
              return;
            }
            if (page.mode === "checkout") {
              // iOS keeps the page before: leaving that one may still lose a payment.
              if (!design.ios) {
                gone.current = true;
                lateStart.current = event.nativeEvent.url;
                setThere(false);
              }
              setLoaded(false);
              // iOS names the page before, which is the one still seen.
              shows(event.nativeEvent.url, true);
              return warn(
                design.ios && there
                  ? "The next page didn’t load."
                  : "This page didn’t load.",
              );
            }
            verification.current?.cancel();
            verification.current = undefined;
            setJobs([]);
            setLoaded(false);
            setNotice(UNLOADED);
            fallback("retry");
          },
          onHttpError: ({ nativeEvent }) => {
            clearTimeout(silence.current);
            if (paying) {
              warn("This page has a problem.", !design.ios);
              noCart.current = true;
              setThere(false);
            }
            // Only the main page reports here, wherever on the store it is.
            if (settled.current || paysAt(nativeEvent.url)) return;
            const reason = stopStatus(nativeEvent.statusCode);
            if (reason) {
              // A checkout or an account page may answer a guest so: it goes on, and after a checkout the app stays away.
              if (
                (paying || accountOnly) &&
                [401, 405].includes(nativeEvent.statusCode)
              )
                return paying ? limited?.(reason) : undefined;
              if (reason === "blocked")
                logInstamartBusy(page.provider, nativeEvent.statusCode);
              return stop(reason);
            }
            // A store too busy to answer isn't asked again by the set-up itself.
            if (nativeEvent.statusCode !== 503) return;
            if (page.provider === "amazon-now") halted.current = true;
            if (!background) return;
            settled.current = true;
            channel.current = "";
            unverified("retry", {
              status: "attention",
              reason: "error",
              url: page.uri,
              busy: true,
            });
          },
          onLoad: function load(event) {
            if (event.nativeEvent.url === notLoaded.current) {
              notLoaded.current = undefined;
              return;
            }
            if (paying) {
              // Android ends a load that was refused too, under the address that never opened.
              if (!/^(?:https?|about):/i.test(event.nativeEvent.url)) return;
              if (!design.ios) gone.current = false;
              // iOS says so for a mere change of address too, without a start.
              if (itsOwnLoad.current) freshLoad.current = false;
              itsOwnLoad.current = false;
              // The page is there only once all of it is: on iOS its own moves end a load too.
              if (!(design.ios && event.nativeEvent.loading)) {
                touched.current ??= false;
                const { url } = event.nativeEvent;
                // A step to another place on the page that failed loads nothing.
                if (freshLoad.current && url !== inPage.current)
                  noCart.current = false;
                if (checkRedirect(url) && !paysAt(url)) {
                  if (!noCart.current)
                    warn(`${name} wants to check you first.`);
                  noCart.current = true;
                }
                setThere(!noCart.current);
              }
              if (freshLoad.current)
                setNotice((said) =>
                  said.stays ? standing : said.unsure ? QUIET : said,
                );
              // While iOS is still loading, the address may be that of a page that never comes.
              if (design.ios)
                shows(event.nativeEvent.url, !event.nativeEvent.loading);
            }
            if (paysAt(event.nativeEvent.url)) {
              setCheckoutLogin(false);
              return setLoaded(true);
            }
            if (noPage(event.nativeEvent.url)) return setLoaded(true);
            shown.current = event.nativeEvent.url;
            if (identity.wait(() => load(event))) return;
            loadEnded.current = { page: true, start: true };
            if (endless("load", shown.current)) return setLoaded(true);
            noteSignIn(event.nativeEvent.url);
            // Done must work after a refusal: the user's tap is what tries again.
            if (settled.current || halted.current) return setLoaded(true);
            if (checkRedirect(event.nativeEvent.url)) {
              stop("captcha");
              return setLoaded(true);
            }
            if (
              (background || (sync && dropRefusal)) &&
              !isLocationPage(event.nativeEvent.url)
            ) {
              fallback(
                signInRedirect(page.uri, event.nativeEvent.url)
                  ? "login"
                  : "address",
              );
              if (background) return;
            }
            setLoaded(true);
            if (accountOnly) {
              if (freshLoad.current) readAccount(event.nativeEvent.url);
              freshLoad.current = false;
              return;
            }
            if (
              sync &&
              isLocationPage(event.nativeEvent.url) &&
              (!channel.current || early.current) &&
              !verification.current
            ) {
              beginLocation(event.nativeEvent.url);
            } else if (sync && !isLocationPage(event.nativeEvent.url)) {
              const readable = doneReads(
                page.provider,
                event.nativeEvent.url,
                addressUrl,
              );
              // A read still running was for the page before, and answers nothing now.
              if (readable) {
                channel.current = "";
                setSyncing(false);
                watchPick();
              }
              setNotice(
                readable
                  ? {
                      text: `Choose ${locality} on ${name}, then tap Done.`,
                      short: pick,
                    }
                  : {
                      text: `Finish location on ${name}, then return to the store home page.`,
                      short: "Set your area, then open the home page",
                    },
              );
            } else if (
              guest &&
              !opened.current &&
              event.nativeEvent.url === STORES[page.provider].start
            ) {
              opened.current = true;
              storefront.current?.injectJavaScript(
                openStoreControl(page.provider, coverScript),
              );
            }
            if (page.mode === "checkout")
              setCheckoutLogin(signInRedirect(page.uri, event.nativeEvent.url));
            if (page.mode !== "checkout" || opened.current) return;
            const script = openCartDrawer(
              page.provider,
              event.nativeEvent.url,
              coverScript,
            );
            if (!script) return;
            opened.current = true;
            storefront.current?.injectJavaScript(script);
          },
          style: s.web,
          // After a payment page a swipe could ask for it again.
          allowsBackForwardNavigationGestures: !paid,
          onShouldStartLoadWithRequest: (request) => {
            // After the halt nothing of the store loads any more.
            if (uri === EMPTY) return request.url === EMPTY;
            if (
              sync &&
              page.provider === "amazon-now" &&
              request.isTopFrame !== false &&
              addressUrl === page.uri &&
              signInRedirect(page.uri, request.url) &&
              goToAmazon()
            ) {
              if (!design.ios) notLoaded.current = request.url;
              return false;
            }
            if (background) {
              if (request.isTopFrame === false) return false;
              if (noPage(request.url)) return false;
              if (isLocationPage(request.url)) return true;
              if (checkRedirect(request.url)) stop("captcha");
              else fallback(noteSignIn(request.url) ? "login" : "address");
              return false;
            }
            // iOS asks before it sends a form once more, whether the user or the page goes back. Android never sends it
            // on the way back. A known limit: it does when a payment page loads itself again, and doesn't ask us.
            if (paying && request.navigationType === "formresubmit") {
              warn(
                "Going back could send your payment again, so it was stopped.",
              );
              return false;
            }
            return opens(request.url, request.isTopFrame);
          },
          onOpenWindow: (event) => {
            if (background) return;
            const target = event.nativeEvent.targetUrl;
            // Android opens it in the same page and never asks. iOS gives only an address: a form's data and the store's
            // hold on the window are gone, so no payment can end there. An empty window would be filled later.
            if (
              page.mode === "checkout" &&
              (paysAt(target) || !hosted(target)) &&
              /^(?:$|https:|about:|blob:|data:)/i.test(target ?? "")
            )
              return Alert.alert(
                "This can’t open here",
                "It opens in its own window, which thriftto can’t show on iPhone yet. If you haven’t paid yet, choose another way to pay on this page.",
              );
            if (opens(target, true) && hosted(target)) setUri(target);
          },
        })}
      </View>
    </>
  );
  const locating = lookup && point === undefined;
  // A set-up, an add page and the cart itself ask for it, too. One closed while it waits or looks up its point never did.
  const unasked = useRef(waiting);
  unasked.current = waiting || !!locating;
  useLayoutEffect(
    () => () => {
      if (page.provider === "jiomart" && !unasked.current)
        jiomartEnded = Date.now();
    },
    [page.provider],
  );
  // The page the user asked for starts to load, which a pause or a lookup holds back.
  const starts = !background && !busy && !locating && !waiting;
  const started = useEffectEvent(() => tried?.());
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt is a new load.
  useEffect(() => {
    if (starts) started();
  }, [starts, attempt]);
  // JioMart's cart was seen to stay empty at its first opening and to be right when opened anew: see
  // `jiomartCartWait` for the likely reason. That isn't proven, so this way out stays.
  // Only the user can tell: at checkout thriftto reads nothing, so nothing is opened anew by itself.
  const again =
    paying &&
    page.provider === "jiomart" &&
    atCart &&
    !paid &&
    !checkoutLogin &&
    !notice.failed &&
    !busy &&
    !waiting;
  const hint: Notice =
    page.mode === "session" || page.mode === "buy" || paid || waiting
      ? QUIET
      : page.mode === "checkout"
        ? checkoutLogin
          ? page.provider === "bigbasket"
            ? {
                text: "Sign in on BigBasket to view your basket.",
                short: "Sign in to view your basket",
              }
            : {
                text: `You'll sign in on ${name} to check out.`,
                short: "Sign in to check out",
              }
          : {
              text: `Check your ${name} cart, choose payment and pay on ${name}.${page.provider === "blinkit" || page.provider === "amazon-now" ? " If the cart stays closed, tap the store’s cart button." : page.provider === "jiomart" ? " If JioMart asks you to sign in, do that first." : ""}${again && there ? " If the page stays empty, tap “Open JioMart’s cart again”." : ""}`,
              short:
                page.provider === "blinkit" || page.provider === "amazon-now"
                  ? "Cart closed? Tap the cart button"
                  : again && there
                    ? "Page blank? Tap below"
                    : "Check your cart, then pay",
            }
        : chooseAddress
          ? {
              text: `${page.optional ? "Signing in is optional" : page.mode === "fix" ? "Finish the store check" : `Sign in to ${name} to see prices`}. Tap Done to choose your delivery location.`,
              short: page.optional
                ? "Sign-in is optional, then tap Done"
                : page.mode === "fix"
                  ? "Finish the check, then tap Done"
                  : "Sign in, then tap Done",
            }
          : {
              text: `${page.mode === "address" ? `Set your delivery location on ${name}${pin ? ` to PIN ${pin}` : ""}` : page.mode === "connect" ? `Sign in to ${name} to see prices` : `Fix what ${name} is asking for`}. Tap Done to check prices with a milk search.`,
              short:
                page.mode === "address"
                  ? "Tap Done when your address is set"
                  : page.mode === "connect"
                    ? "Sign in, then tap Done"
                    : "Finish the check, then tap Done",
            };
  // The cart's own button already stands at the bottom, and there is only ever one, unless a payment is in doubt.
  const inStrip = late || (notice.failed && (notice.unsure || !reconcile));
  const line =
    busy || inStrip
      ? QUIET
      : notice.text
        ? notice
        : foreign
          ? { text: `For your ${name} order` }
          : hint;
  const signInOffer = askedAt ? (
    <Button
      accessibilityLabel="Sign in to Flipkart for Minutes prices"
      style={s.stripButton}
      onPress={() =>
        openPage?.({
          provider: page.provider,
          uri: askedAt,
          mode: "connect",
        })
      }
    >
      <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={s.action}>
        Sign in to Flipkart
      </Text>
    </Button>
  ) : guest &&
    // Amazon Now's script can't press anything on the addresses its place is set at.
    page.provider !== "amazon-now" &&
    !knownSignedIn &&
    session !== "signed-in" &&
    (page.provider === "flipkart-minutes"
      ? !settled.current && !jobs.length
      : !accountShown) ? (
    <Button
      disabled={!loaded || !!jobs.length || syncing}
      accessibilityLabel={
        page.provider === "flipkart-minutes"
          ? "Sign in to Flipkart for your saved addresses, optional"
          : `Sign in on ${name} for saved addresses and faster checkout`
      }
      style={s.stripButton}
      onPress={() => {
        // Minutes' page has no sign-in button of its own; "Done" there leads back.
        if (page.provider === "flipkart-minutes")
          return openPage?.({
            provider: page.provider,
            uri: MINUTES_SIGN_IN,
            mode: "connect",
            optional: true,
          });
        setNotice({
          text: `Sign in on ${name}’s page, then set your delivery location. If nothing opens, tap its account icon.`,
          short: "Sign in, then set your address",
        });
        storefront.current?.injectJavaScript(
          openSignIn(page.provider, coverScript),
        );
      }}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        maxFontSizeMultiplier={1.2}
        style={s.action}
      >
        {page.provider === "flipkart-minutes"
          ? "Sign in for saved addresses"
          : "Sign in for saved addresses and faster checkout"}
      </Text>
    </Button>
  ) : null;
  const strip =
    busy || (reconcile && !foreign && !notice.unsure) ? null : foreign ||
      notice.unsure ? (
      <View style={notice.unsure && s.doubt}>
        {notice.unsure && (
          <Text
            accessibilityLiveRegion="polite"
            maxFontSizeMultiplier={1.2}
            style={[s.hint, s.doubted, s.warn]}
          >
            {notice.text}
          </Text>
        )}
        {(foreign || notice.text !== doubt) && (
          <Button
            accessibilityLabel={`Back to ${name}`}
            style={s.stripButton}
            onPress={() => leave(backToStore)}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={s.action}
            >
              Back to {name}
            </Text>
          </Button>
        )}
      </View>
    ) : inStrip ? (
      <View style={s.strip}>
        <Text
          accessibilityLiveRegion="polite"
          numberOfLines={5}
          maxFontSizeMultiplier={1.2}
          style={[s.failure, s.warn]}
        >
          {late ? `${name}’s page is taking too long. Tap Retry.` : notice.text}
        </Text>
        {accountOnly && (
          <Button
            accessibilityLabel="Retry"
            style={s.stripButton}
            onPress={reload}
          >
            <Text maxFontSizeMultiplier={1.2} style={s.action}>
              Retry
            </Text>
          </Button>
        )}
        {/* A store may name no area only because nobody is signed in there. */}
        {!late && notice.text === unseen.text && signInOffer}
      </View>
    ) : (
      signInOffer
    );
  if (background && busy) return null;
  if (background && located !== undefined) return verificationPages;
  if (background && locating) return null;
  if (background && jobs.length) return verificationPages;
  if (background)
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[s.hidden, { width, height }]}
      >
        {browser}
      </View>
    );
  return (
    <Modal
      animationType={reduced ? "none" : "slide"}
      // iOS stops hidden store pages behind a "fullScreen" screen.
      presentationStyle="overFullScreen"
      // Android's back on a payment page leads back to the store. The X still closes it all.
      onRequestClose={() => leave(foreign ? backToStore : close)}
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
          <Button
            accessibilityLabel={`Close ${name}`}
            onPress={() => leave(close)}
          >
            <Icon name="close" />
          </Button>
          <View style={s.heading}>
            <Text
              accessibilityRole="header"
              // Another site's address stays whole: its end says whose page it is.
              numberOfLines={large && !foreign ? 2 : undefined}
              maxFontSizeMultiplier={BAR_TITLE_SCALE}
              style={s.title}
            >
              {foreign
                ? shownHost
                : page.mode === "buy"
                  ? `Buy on ${name}`
                  : page.mode === "checkout"
                    ? (page.orderTitle ?? `Pay on ${name}`)
                    : name}
            </Text>
            {!!line.text && (
              <Text
                // Never shrunk to fit: Android goes down to 6 points, and lower still at large text.
                numberOfLines={line.failed ? 2 : 1}
                maxFontSizeMultiplier={1.2}
                accessibilityLabel={line.text}
                accessibilityLiveRegion={notice.text ? "polite" : "none"}
                style={[s.hint, line.failed && s.warn]}
              >
                {line.short ?? line.text}
              </Text>
            )}
          </View>
          {busy ? (
            <Button
              accessibilityLabel="Retry Instamart"
              style={s.done}
              onPress={() => {
                halted.current = settled.current = false;
                setBusy(instamartBusy());
              }}
            >
              <Text maxFontSizeMultiplier={1.5} style={s.doneLabel}>
                Retry
              </Text>
            </Button>
          ) : page.mode === "checkout" && page.provider === "bigbasket" ? (
            <Button
              accessibilityLabel="Open BigBasket basket outside thriftto"
              onPress={() => confirmExternal(CHECKOUT_PAGES.bigbasket.url)}
            >
              <Text maxFontSizeMultiplier={1.2} style={s.action}>
                {large ? "Open\nexternally" : "Open externally"}
              </Text>
            </Button>
          ) : page.mode === "buy" ||
            page.mode === "checkout" ||
            page.mode === "session" ? (
            <View style={s.spacer} />
          ) : (
            <Button
              accessibilityLabel={
                late
                  ? `Retry ${name}`
                  : retry
                    ? `Retry ${name} sign-in check`
                    : `Done with ${name}`
              }
              disabled={!late && (!loaded || !!jobs.length || syncing)}
              // A price alone never confirms the area.
              onPress={() => {
                // Reading a refused page again would only repeat the refusal.
                if (late || halted.current) return reload();
                settled.current = false;
                if (!sync) return finish(!!pin);
                const url = shown.current;
                // Before "Confirm" there is nothing to read, and the pin has to stay.
                if (page.provider === "flipkart-minutes" && minutesMapPage(url))
                  return setNotice(onMap);
                // Minutes' window has no header. Its own page is only read, as after our own "Confirm".
                if (minutesLocationGate(url)) {
                  confirmed.current = wentHome.current = true;
                  reload();
                  // One "Done" is enough: the header there is what the user is asked about.
                  doneThere.current = byUser;
                  return;
                }
                // Another site, or a sign-in, payment or cart page: the address page comes back.
                if (
                  !isLocationPage(url) &&
                  !doneReads(page.provider, url, addressUrl)
                )
                  return reload();
                activeUrl.current = url;
                syncLocation(true, true);
              }}
              style={s.done}
            >
              {/* Leaves the title and hint beside it room for whole words. */}
              <Text maxFontSizeMultiplier={1.5} style={s.doneLabel}>
                {late || retry ? "Retry" : "Done"}
              </Text>
            </Button>
          )}
        </Bar>
        {busy ? (
          <View style={s.instructions}>
            <Text accessibilityLiveRegion="polite" style={[s.note, s.warn]}>
              {INSTAMART_BUSY}.
            </Text>
            <OpenOutside />
          </View>
        ) : locating || waiting ? (
          <View style={[s.grow, s.instructions]}>
            <Text accessibilityLiveRegion="polite" style={s.note}>
              {waiting
                ? "JioMart’s cart opens by itself in up to half a minute."
                : "Checking…"}
            </Text>
          </View>
        ) : (
          browser
        )}
        {/* Around its content: Android gives an empty one no height, and the phone's home bar crossed the strip. */}
        <SafeAreaView edges={["bottom"]} style={(strip || again) && s.foot}>
          {strip}
          {again && (
            <Button
              accessibilityLabel="Open JioMart’s cart again"
              disabled={!there}
              onPress={backToStore}
              style={s.stripButton}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
                style={s.action}
              >
                Open JioMart’s cart again
              </Text>
            </Button>
          )}
          {reconcile && !foreign && (
            <Button
              accessibilityLabel={`I checked my cart on ${name}`}
              accessibilityHint={there ? undefined : `${name} isn’t loaded`}
              disabled={!there}
              onPress={reconcile}
              style={[s.done, s.stripButton]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                maxFontSizeMultiplier={1.2}
                style={s.doneLabel}
              >
                {there
                  ? `I checked my cart on ${name}`
                  : `${name} isn’t loaded`}
              </Text>
            </Button>
          )}
        </SafeAreaView>
      </SafeAreaView>
    </Modal>
  );
}

const identities = new WeakMap<Job, string>();
function jobIdentity(job: Job) {
  let id = identities.get(job);
  if (!id) {
    id = randomUUID();
    identities.set(job, id);
  }
  return id;
}

type Report = (id: string, event: JobEvent) => void;
export type ListingAdd = (job: Job, report: Report) => (() => void) | undefined;
/** Tells the page the user's place, so that it can say whether its own header surely shows another one. */
const placed = (
  provider: Provider,
  area: PlaceWatch["area"],
  code: string,
  yes?: string,
) =>
  area
    ? `(()=>{const target=${JSON.stringify({ provider, pin: area.pin, locality: area.locality ?? "", ...(yes && { yes }) })};${code}})();`
    : code;
/** A search page says this when its document begins, long before it can be read. */
const ALIVE = "thriftto-alive";
const searchScript = (job: Job) =>
  `window.__thrifttoSettle=${settleMs(job.provider)};window.__thrifttoEnds=${jobEnds(job)};${(typeof __DEV__ !== "undefined" && __DEV__ && captureDebugScript) || captureScript}`;
function HiddenPage({
  job,
  report,
  guestNow,
}: {
  job: Job;
  report: Report;
  guestNow: boolean;
}) {
  const [guest, setGuest] = useState(guestNow);
  const [busy] = useState(
    () => job.provider === "instamart" && instamartBusy(),
  );
  const refuse = useEffectEvent(() => {
    logInstamartBusy(job.provider);
    report(job.id, { type: "error", reason: "blocked", url: job.url });
  });
  useEffect(() => {
    if (busy) refuse();
  }, [busy]);
  const guestSearch =
    guest &&
    job.kind === "search" &&
    job.provider === "amazon-now" &&
    job.storefrontQuery
      ? nowListing(job.storefrontQuery)
      : undefined;
  const [switching, setSwitching] = useState<string>();
  const [returned, setReturned] = useState(false);
  const loads = useRef(0);
  /** The switch met a refusal or a check, so the search page isn't loaded again. */
  const turnedBack = useRef(false);
  function turnBack(reason: "blocked" | "captcha") {
    turnedBack.current = true;
    report(job.id, { type: "error", url: job.url, reason });
  }
  if (busy) return null;
  if (switching)
    return createElement(Web, {
      ...shared,
      ...ownPosition(job.provider),
      source: { uri: switching },
      style: StyleSheet.absoluteFill,
      onShouldStartLoadWithRequest: (request) => {
        if (request.isTopFrame === false) return false;
        if (noPage(request.url)) return false;
        if (checkRedirect(request.url)) turnBack("captcha");
        return (
          request.url === switching ||
          request.url === job.url ||
          request.url === ADDRESS_PAGES["flipkart-minutes"]
        );
      },
      onHttpError: ({ nativeEvent }) => {
        const reason = stopStatus(nativeEvent.statusCode);
        if (reason) turnBack(reason);
      },
      onLoad: ({ nativeEvent }) => {
        if (turnedBack.current || noPage(nativeEvent.url)) return;
        report(job.id, { type: "loading", url: job.url, switched: true });
        setReturned(true);
        setSwitching(undefined);
      },
      onError: () =>
        report(job.id, { type: "error", url: job.url, reason: "location" }),
    });
  return (
    <JobPage
      key={guestSearch}
      guestSearch={guestSearch}
      job={job}
      starts={(by) => {
        loads.current += by;
      }}
      report={(id, event) => {
        if (
          !guestSearch &&
          // From the results page it would be a third load, and the same page again.
          loads.current < 2 &&
          job.kind === "search" &&
          job.provider === "amazon-now" &&
          job.storefrontQuery &&
          // Sent to sign-in, or asked by a sheet over the page.
          (event.type === "error"
            ? event.reason === "login"
            : event.type === "message" && event.data.includes('"sheet":true'))
        ) {
          report(id, { type: "loading", url: job.url, switched: true });
          setGuest(true);
          return;
        }
        report(id, event);
      }}
      switchAddress={
        returned
          ? undefined
          : (url) => {
              report(job.id, { type: "loading", url: job.url, moved: true });
              setSwitching(url);
            }
      }
    />
  );
}
function JobPage({
  job,
  guestSearch,
  starts,
  report,
  switchAddress,
}: {
  job: Job;
  guestSearch: string | undefined;
  /** A page began to load, or that start was the same page once more. */
  starts: (by: 1 | -1) => void;
  report: Report;
  switchAddress: ((url: string) => void) | undefined;
}) {
  const web = useRef<WebView>(null);
  const [initial] = useState(job);
  const diagnostic = useMemo(
    () =>
      typeof __DEV__ !== "undefined" && __DEV__ && job.kind === "cart"
        ? (
            require("./cart-diagnostic") as typeof import("./cart-diagnostic")
          ).cartDiagnostic(job.provider, (line) => console.log(line))
        : undefined,
    [job],
  );
  useEffect(() => () => diagnostic?.finish("uncertain"), [diagnostic]);
  const receipt = useMemo(
    () => (job.kind === "cart" ? randomUUID() : undefined),
    [job],
  );
  /** Not made from the receipt: a page that saw this one must not know the other. */
  const beforeTap = useMemo(
    () => (job.kind === "cart" ? `untapped:${randomUUID()}:` : undefined),
    [job],
  );
  const watch = useContext(PlaceWatchContext);
  const { channel, atDocumentEnd, area, yes } = useMemo(() => {
    const area = watch.current?.area;
    const yes = watch.current?.yes?.(job.provider);
    const channel = bridge(
      jobIdentity(job),
      job.url,
      job.kind === "cart" ? job.productId : undefined,
      job.kind === "search" && job.provider === "amazon-now"
        ? job.storefrontQuery
        : undefined,
    );
    const atDocumentEnd =
      design.ios && job.kind === "search" && channel.commit(job.url)
        ? channel.script(placed(job.provider, area, searchScript(job), yes))
        : undefined;
    return { channel, atDocumentEnd, area, yes };
  }, [job, watch]);
  const started = useRef<string | undefined>(undefined);
  const injectedCart = useRef(false);
  const [identity] = useState(() => pageDocument(randomUUID));
  const [drawn] = useState(drawnPage);
  /** Android: the page that got the early reader when it was drawn. */
  const early = useRef<{ page: string; url: string }>(undefined);
  const injected = useRef<typeof channel>(undefined);
  const reloaded = useRef(false);
  const canReload = (url: string) =>
    (!!atDocumentEnd ||
      (design.ios &&
        job.kind === "cart" &&
        job.searchOnly &&
        !injectedCart.current)) &&
    (job.provider === "instamart" ||
      (job.provider === "zepto" && job.kind === "search")) &&
    initial === job &&
    !reloaded.current &&
    started.current === job.url &&
    url === job.url;
  /** Development only: how the page left its search was written down. */
  const left = useRef(false);
  function reject(url?: string) {
    if (
      job.kind === "search" &&
      job.provider === "flipkart-minutes" &&
      url &&
      minutesAddressSwitch(url, job.url)
    ) {
      channel.invalidate();
      if (switchAddress) return switchAddress(url);
      return report(job.id, {
        type: "error",
        reason: "location",
        url: job.url,
      });
    }
    diagnostic?.finish("uncertain", "navigation");
    channel.invalidate();
    const location =
      job.kind === "search" &&
      !!url &&
      ((job.provider === "flipkart-minutes" && minutesLocationGate(url)) ||
        (url !== job.url && url === ADDRESS_PAGES[job.provider]));
    const reason =
      url && checkRedirect(url)
        ? "captcha"
        : location
          ? "location"
          : job.kind === "search" && url && signInRedirect(job.url, url)
            ? "login"
            : "navigation";
    if (
      typeof __DEV__ !== "undefined" &&
      __DEV__ &&
      job.kind === "search" &&
      reason === "navigation" &&
      !left.current
    ) {
      left.current = true;
      const word = job.storefrontQuery;
      logLeftSearch(
        job.provider,
        leftSearch(
          word ? nowDestinations(word) : searchDestinations(job.url),
          word ?? URL.parse(job.url)?.searchParams.values().next().value ?? "",
          url,
        ),
      );
    }
    report(job.id, { type: "error", reason, url: job.url });
  }
  useEffect(() => () => channel.invalidate(), [channel]);
  useLayoutEffect(
    () => () => {
      if (job.provider === "jiomart") jiomartEnded = Date.now();
    },
    [job.provider],
  );
  function inject(url: string) {
    if (identity.wait(() => inject(url))) return;
    // An add runs once, also where the page writes its address in another way.
    if (
      atDocumentEnd ||
      (injectedCart.current && (url === job.url || channel.allows(url)))
    )
      return;
    // Android: this document already has the script.
    if (!design.ios && injected.current === channel) return;
    // Android: a page was left for this search's next one before its load had ended.
    if (early.current && started.current !== url) return;
    // The early reader's page is committed already. Closed: its prices were the answer.
    if (early.current) {
      if (!channel.script("")) return;
    } else if (!started.current || !channel.commit(url)) return reject(url);
    const code =
      job.kind === "cart"
        ? `window.__thrifttoCart=${JSON.stringify(job)};window.__thrifttoConfirmed=()=>window.ReactNativeWebView.postMessage(${JSON.stringify(receipt)});window.__thrifttoUntapped=${JSON.stringify(beforeTap)};${diagnostic && cartDebugScript ? cartDebugScript : cartScript}`
        : searchScript(job);
    injectedCart.current = job.kind === "cart";
    injected.current = channel;
    // Said before the script goes in: until then nothing on the page can have been tapped.
    if (job.kind === "cart")
      report(job.id, {
        type: "loading",
        url: job.url,
        switched: true,
        alive: true,
      });
    web.current?.injectJavaScript(
      // The early reader stops for the usual one.
      (early.current ? "window.__thrifttoLoaded=true;" : "") +
        channel.script(placed(job.provider, area, code, yes)),
    );
  }
  /**
   * Android: a reader that only looks, and answers with prices or not at all. It has no time limit and presses
   * nothing. At the end of the load the usual script takes its place, with its whole time, as if this one never was.
   */
  function readEarly(ready: { page: string; url: string }) {
    if (
      job.kind !== "search" ||
      injected.current === channel ||
      early.current?.page === ready.page ||
      started.current !== ready.url ||
      // An add goes into Instamart's kept results page, and must find it loaded.
      job.provider === "instamart" ||
      // Amazon's home shows no prices: there the search is typed, and only into a page that has loaded.
      (job.provider === "amazon-now" &&
        !URL.parse(ready.url)?.searchParams.has("searchKeyword")) ||
      // As on an iPhone, for every address of this search.
      (!channel.script("") && !channel.commit(job.url))
    )
      return;
    early.current = ready;
    web.current?.injectJavaScript(
      `if(String(window.__thrifttoDocument)===${JSON.stringify(ready.page)})${channel.script(placed(job.provider, area, `window.__thrifttoEarly=true;${searchScript(job)}`, yes))}`,
    );
  }
  const injectListing = useEffectEvent(() => inject(job.url));
  useEffect(() => {
    if (initial !== job) injectListing();
  }, [initial, job]);
  if (
    !(
      canInspect(job.url) ||
      (job.kind === "search" &&
        job.provider === "amazon-now" &&
        job.storefrontQuery &&
        job.url === ADDRESS_PAGES["amazon-now"])
    )
  )
    return null;
  const listed =
    (job.kind === "search" || (job.provider === "bigbasket" && job.label)) &&
    ["blinkit", "zepto", "bigbasket", "jiomart"].includes(job.provider);
  /** An add at these stores, too, gets its longer time from the moment its page begins, long before the load has ended. */
  const begins =
    job.kind === "search" || ["bigbasket", "jiomart"].includes(job.provider);
  const failed = () => {
    diagnostic?.finish("uncertain", "load_error");
    channel.invalidate();
    report(job.id, { type: "error", url: job.url });
  };
  const position = ownPosition(job.provider);
  return createElement(Web, {
    ...shared,
    ...position,
    ref: web,
    ...(begins && {
      injectedJavaScriptBeforeContentLoaded:
        position.injectedJavaScriptBeforeContentLoaded +
        `if(window===top)window.ReactNativeWebView?.postMessage(${JSON.stringify(ALIVE)});` +
        (listed
          ? `(()=>{if(window!==top||!${JSON.stringify(searchDestinations(job.url))}.includes(location.href))return;const store=${JSON.stringify(job.provider)};${listingScript}})();`
          : "") +
        "true;",
    }),
    ...(atDocumentEnd && { injectedJavaScript: atDocumentEnd }),
    ...((atDocumentEnd || (design.ios && initial !== job)) && {
      sharedCookiesEnabled: false,
    }),
    source: { uri: guestSearch ?? initial.url },
    containerStyle:
      initial.kind === "search" &&
      ["blinkit", "instamart", "flipkart-minutes"].includes(job.provider)
        ? s.lazyListing
        : StyleSheet.absoluteFill,
    style: StyleSheet.absoluteFill,
    onLoadStart: function begin({ nativeEvent }, same?: boolean) {
      if (same) {
        started.current = nativeEvent.url;
        return starts(-1);
      }
      if (same === undefined) starts(1);
      if (same === false) injected.current = undefined;
      else if (!design.ios && channel.allows(nativeEvent.url)) {
        const decided = started.current
          ? (is: boolean) => begin({ nativeEvent }, is)
          : undefined;
        const code = channel.renew(randomUUID());
        identity.ask(web.current, job.url, code, decided);
        if (job.kind === "search") drawn.ask(web.current);
        if (decided) return;
      }
      if (canReload(nativeEvent.url) && channel.allows(nativeEvent.url)) {
        reloaded.current = true;
        if (job.kind === "search")
          report(job.id, { type: "loading", url: job.url });
        return;
      }
      if (
        !channel.allows(nativeEvent.url) ||
        (started.current &&
          (started.current !== job.url || nativeEvent.url === job.url) &&
          !(
            job.kind === "search" &&
            job.provider === "amazon-now" &&
            nativeEvent.url !== started.current &&
            nativeEvent.url !== job.url
          ))
      )
        return reject(nativeEvent.url);
      started.current = nativeEvent.url;
      if (job.kind === "search")
        report(job.id, { type: "loading", url: job.url });
    },
    onNavigationStateChange: (nav) => {
      if (!noPage(nav.url) && !channel.allows(nav.url)) reject(nav.url);
    },
    onShouldStartLoadWithRequest: (request) => {
      if (request.isTopFrame === false) return false;
      if (noPage(request.url)) return false;
      if (
        channel.allows(request.url) &&
        (!started.current ||
          canReload(request.url) ||
          (job.kind === "search" &&
            started.current === job.url &&
            request.url !== job.url) ||
          (job.kind === "search" &&
            job.provider === "amazon-now" &&
            request.url !== started.current &&
            request.url !== job.url))
      )
        return true;
      reject(request.url);
      return false;
    },
    onOpenWindow: () => reject(),
    onLoad: ({ nativeEvent }) => {
      if (!noPage(nativeEvent.url)) inject(nativeEvent.url);
    },
    onMessage: ({ nativeEvent }) => {
      if (identity.heard(nativeEvent.url, nativeEvent.data)) return;
      const ready = drawn.heard(nativeEvent.data);
      if (ready) return readEarly(ready);
      if (!started.current) return;
      if (nativeEvent.data === ALIVE) {
        const origin = URL.parse(job.url)?.origin;
        if (begins && URL.parse(nativeEvent.url)?.origin === origin)
          report(job.id, { type: "loading", url: job.url, alive: true });
        return;
      }
      const answer = channel.accept(
        nativeEvent.url,
        nativeEvent.data,
        diagnostic?.trace,
      );
      const away = answer?.startsWith(ELSEWHERE) || undefined;
      const untapped =
        (beforeTap && answer?.startsWith(beforeTap)) || undefined;
      const data =
        away && answer
          ? unpriced(answer.slice(ELSEWHERE.length))
          : untapped && beforeTap
            ? answer?.slice(beforeTap.length)
            : answer;
      // Not for a page of the area before.
      const now = watch.current;
      if (
        away &&
        now?.area?.pin === area?.pin &&
        now?.area?.locality === area?.locality
      )
        now?.away(job.provider);
      if (job.kind === "cart" && receipt && data === receipt) {
        diagnostic?.finish("added");
        report(job.id, {
          type: "message",
          url: job.url,
          readback: true,
          data: JSON.stringify({
            type: "thriftto-cart",
            status: "added",
            added: job.quantity,
            priceInr: job.priceInr,
          }),
        });
        return;
      }
      if (diagnostic && data !== undefined) {
        try {
          const result = JSON.parse(data);
          if (
            result?.type === "thriftto-cart" &&
            result.status !== "progress"
          ) {
            diagnostic.finish(
              result.reason === "not_confirmed" ? "not_confirmed" : "uncertain",
              result.reason,
            );
          }
        } catch {}
      }
      if (data === undefined) return;
      if (job.provider === "zepto" && !data.startsWith(STILL_LOADING))
        reloaded.current = true;
      const event: JobEvent = {
        type: "message",
        data,
        url: job.url,
        ...(away && { away }),
        ...(untapped && { untapped }),
        ...(job.kind === "search" && {
          listingUrl: design.ios ? nativeEvent.url : started.current,
        }),
      };
      if (data.includes('"blocked"')) {
        const capture = acceptCapture(data, job.provider, new Date());
        const add = settleAdd(job, event);
        noteRefusal(
          job.provider,
          job.kind === "search"
            ? "page" in capture && capture.page === "blocked"
            : add?.status === "attention" && add.reason === "blocked",
        );
      }
      report(job.id, event);
    },
    onHttpError: ({ nativeEvent }) => {
      if (!channel.allows(nativeEvent.url) || nativeEvent.statusCode < 400)
        return;
      const reason = stopStatus(nativeEvent.statusCode);
      if (noteRefusal(job.provider, reason === "blocked"))
        logInstamartBusy(job.provider, nativeEvent.statusCode);
      diagnostic?.finish("uncertain", "http_error");
      channel.invalidate();
      report(job.id, {
        type: "error",
        url: job.url,
        statusCode: nativeEvent.statusCode,
        ...(reason && { reason }),
      });
    },
    onError: failed,
    // The system ended the page: it can't say so itself, and no answer comes any more.
    ...(job.kind === "search" && {
      onContentProcessDidTerminate: failed,
      onRenderProcessGone: failed,
    }),
  });
}

export function HiddenPages({
  jobs,
  report,
  guestNow = false,
  listingAdd,
  retainListing,
}: {
  jobs: readonly Job[];
  report: Report | undefined;
  guestNow?: boolean;
  listingAdd?: React.RefObject<ListingAdd | undefined>;
  retainListing?: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const [held, hold] = useState<{
    search: Job;
    url: string;
    cart?: { job: Job; report: Report };
  }>();
  useEffect(() => {
    if (!held || !listingAdd || held.cart) return;
    if (!retainListing) {
      hold(undefined);
      return;
    }
    const release = () => hold(undefined);
    const timer = setTimeout(release, 60_000);
    listingAdd.current = (job, report) => {
      if (
        job.provider !== "instamart" ||
        job.kind !== "cart" ||
        !job.searchOnly ||
        job.url !== held.url
      )
        return;
      listingAdd.current = undefined;
      clearTimeout(timer);
      hold({ ...held, cart: { job, report } });
      // Until the add ends, this page is the one beside the two that work.
      const leave = takeLatePlace(() => {});
      return () => {
        leave?.();
        release();
      };
    };
    return () => {
      clearTimeout(timer);
      listingAdd.current = undefined;
    };
  }, [held, listingAdd, retainListing]);
  const pages = report ? [...jobs] : [];
  if (held && (retainListing || held.cart) && !pages.includes(held.search))
    pages.push(held.search);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[s.hidden, { width, height }]}
    >
      {pages.map((job) => {
        const retained = job === held?.search;
        const cart = retained ? held.cart : undefined;
        return (
          <HiddenPage
            key={jobIdentity(job)}
            job={cart?.job ?? job}
            report={
              cart?.report ??
              ((id, event) => {
                if (retained) {
                  if (event.type === "error") hold(undefined);
                  return;
                }
                if (
                  listingAdd &&
                  job.provider === "instamart" &&
                  job.kind === "search" &&
                  event.type === "message" &&
                  !event.data.startsWith(STILL_LOADING)
                )
                  hold({
                    search: job,
                    url:
                      event.listingUrl &&
                      searchDestinations(job.url).includes(event.listingUrl)
                        ? event.listingUrl
                        : job.url,
                  });
                report?.(id, event);
              })
            }
            guestNow={guestNow}
          />
        );
      })}
    </View>
  );
}

export function ConnectStores({
  sessions = {},
  syncAll,
  pending = [],
  unshown: uncounted = [],
  waking = [],
  byYou = [],
  byMap = [],
  differs = [],
  elsewhere = [],
  looking = [],
  places = {},
  look,
  ask,
  confirmArea,
  takeBack,
  synced = [],
  area,
  editLocation,
  after,
  connected,
  count = connected.length,
  states,
  ends = {},
  results,
  open,
  disconnect,
  debug,
  setDebug,
  close,
  reduced,
}: {
  syncAll: () => void;
  sessions: ReturnType<typeof useConnected>["sessions"];
  pending?: readonly Provider[];
  unshown?: readonly Provider[];
  /** Those of `unshown` that are only not read yet since the app was opened. */
  waking?: readonly Provider[];
  byYou?: readonly Provider[];
  byMap?: readonly Provider[];
  differs?: readonly Provider[];
  elsewhere?: readonly Provider[];
  /** Their place is being read again. */
  looking?: readonly Provider[];
  places?: Partial<Record<Provider, Header | null>>;
  look: (provider: Provider) => void;
  /** The list was opened for this store: it comes first, with the question about its place. */
  ask?: Provider | undefined;
  confirmArea: (provider: Provider) => void;
  takeBack: (provider: Provider) => void;
  /** Their place was confirmed since the last sync, and nothing spoke against it. */
  synced?: readonly Provider[];
  area?: Area | undefined;
  editLocation: () => void;
  after?: Provider | undefined;
  connected: readonly Provider[];
  /** How many of them have their place confirmed. */
  count?: number;
  states: Connections;
  /** How a set-up ended without the store's place. */
  ends?: Partial<Record<Provider, StoreResult>>;
  results: Partial<Record<Provider, StoreResult | "loading">>;
  open: (page: Visible) => void;
  disconnect: (provider: Provider) => void;
  debug: boolean;
  setDebug: (on: boolean) => void;
  close: () => void;
  reduced: boolean;
}) {
  // Beside the mark and the actions, large text leaves a column narrower than a word.
  const large = useWindowDimensions().fontScale > 1.4;
  const remaining = COMPARED.filter(
    (provider) =>
      !connected.includes(provider) && typeof states[provider] !== "object",
  );
  /** By the store's proof or the user's yes. A failed price check, or a check at a later search, takes nothing from that. */
  const isSet = (provider: Provider) =>
    connected.includes(provider)
      ? !uncounted.includes(provider)
      : synced.includes(provider) &&
        (states[provider] === "retry" || sessions[provider] === "price-gate");
  /** The store itself proved it. */
  const isSynced = (provider: Provider) =>
    isSet(provider) && (!byYou.includes(provider) || byMap.includes(provider));
  const placed = COMPARED.filter(isSet);
  // Every set-up leaves a state. What a store's own page said is no set-up.
  const unplaced = COMPARED.filter(
    (provider) =>
      states[provider] &&
      typeof states[provider] !== "object" &&
      !placed.includes(provider),
  );
  const tried = placed.length + unplaced.length;
  // Not read yet since the start: no claim about the place, and no warning either.
  const unshown = uncounted.filter((provider) => !waking.includes(provider));
  const [asking, setAsking] = useState<Provider>();
  // Once, as the list opens: a row that comes back later loads nothing by itself.
  const [toAsk, setToAsk] = useState(ask);
  useEffect(() => setToAsk(undefined), []);
  const next =
    remaining.find(
      (provider) =>
        !after || PROVIDERS.indexOf(provider) > PROVIDERS.indexOf(after),
    ) ?? remaining[0];
  const accessFor = (provider: Provider) =>
    states[provider] ?? initialConnection(provider);
  const ownPage = (provider: Provider): Visible => ({
    provider,
    uri: accountPages?.[provider] ?? STORES[provider].start,
    mode: "session",
  });
  // Disconnect only changes our own list, so it says so and offers the store's page.
  function confirmDisconnect(provider: Provider) {
    const name = STORES[provider].name;
    // These two share their sign-in with a shop of the same company.
    const owner =
      provider === "amazon-now"
        ? "Amazon"
        : provider === "flipkart-minutes"
          ? "Flipkart"
          : name;
    const account = owner === name ? name : `your ${owner} account`;
    // shortcut: iPhone pages copy cookies back from a list the app never prunes, so a sign-out may not last. Fix with a native sign-out.
    const caveat = design.ios
      ? " On iPhone that sign-out may not last inside thriftto, so open the page again later to check."
      : "";
    Alert.alert(
      `Disconnect ${name}?`,
      `thriftto stops comparing ${name}. You may still be signed in to ${account} on this phone, and it may remember your address. To sign out, use ${owner}’s own page.${caveat}`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Disconnect", onPress: () => disconnect(provider) },
        {
          text: `Disconnect and open ${account}`,
          onPress: () => {
            disconnect(provider);
            open(ownPage(provider));
          },
        },
      ],
    );
  }
  function setup(provider: Provider) {
    const access = accessFor(provider);
    const result = results[provider];
    // Minutes asked for this sign-in: open the page that asked, never Flipkart's front page.
    // With that page not at hand, its sign-in form: the address page has no way to sign in.
    // A search can ask while the store stays connected.
    if (
      provider === "flipkart-minutes" &&
      (access === "login" ||
        (typeof result === "object" && connectionState(result) === "login"))
    )
      return open({
        provider,
        uri:
          typeof result === "object" && "url" in result
            ? result.url
            : MINUTES_SIGN_IN,
        mode: "connect",
      });
    if (instamartRefused(provider, result))
      return open(setupPage(provider, "address"));
    if (
      access === "retry" &&
      typeof result === "object" &&
      "url" in result &&
      // Its place was never read.
      !(provider === "instamart" && emptyPage(result))
    )
      return open({ provider, uri: result.url, mode: "fix" });
    open(setupPage(provider, access));
  }
  return (
    <Sheet
      title="Connect your stores"
      closeLabel="Close store list"
      close={close}
      reduced={reduced}
    >
      <Text style={s.intro}>
        Prices are read from the store pages on your phone. We never see your
        password and never pay.
      </Text>
      <Text style={s.note} accessibilityLiveRegion="polite">
        {pending.length
          ? `Syncing locations · ${COMPARED.length - pending.length} of ${COMPARED.length}`
          : area?.locality && !waking.length
            ? `Location set on ${placed.length} of ${tried} ${unplaced.length || tried > connected.length ? "stores" : "connected stores"}${unplaced.length ? `. Not set: ${unplaced.map((provider) => STORES[provider].name).join(", ")}` : ""}`
            : `${count} of ${openStoreCount(states)} connected`}
      </Text>
      <Button
        style={s.row}
        accessibilityLabel={
          area?.locality
            ? `Edit default delivery location, ${area.locality}, PIN ${area.pin}`
            : "Edit default delivery location"
        }
        onPress={editLocation}
      >
        <Icon name="pin" color={c.mint} />
        <Text style={s.action}>
          {area?.locality
            ? [area.label, area.unit, area.locality, area.pin]
                .filter(Boolean)
                .join(" · ")
            : "Set default delivery location"}
        </Text>
      </Button>
      {area?.locality && !pending.length && (
        <Button
          accessibilityLabel="Sync location to all stores"
          onPress={syncAll}
        >
          <Text style={s.action}>Sync to stores</Text>
        </Button>
      )}
      <Button
        style={s.done}
        accessibilityLabel={
          !pending.length && next
            ? `Connect next: ${STORES[next].name}`
            : "Start comparing"
        }
        onPress={() => (!pending.length && next ? setup(next) : close())}
      >
        <Text style={s.doneLabel}>
          {!pending.length && next
            ? `Connect next · ${STORES[next].name}`
            : "Start comparing"}
        </Text>
      </Button>
      {[...new Set([...(ask ? [ask] : []), ...COMPARED])].map((provider) => {
        const on = connected.includes(provider);
        const result = results[provider];
        const attention =
          typeof result === "object" &&
          (result.status === "attention" || result.status === "timed_out") &&
          // That is about the results on screen, not about the store.
          !leftOut(result)
            ? result
            : undefined;
        const name = STORES[provider].name;
        const access = on ? "connected" : accessFor(provider);
        const session = sessions[provider];
        const accountPage = accountPages?.[provider];
        const account =
          session === "signed-in"
            ? "Signed in"
            : session === "guest"
              ? "Guest"
              : session === "price-gate" &&
                  (!on || (attention && connectionState(attention) === "login"))
                ? "Sign in required for prices"
                : !on &&
                    access === "address" &&
                    !result &&
                    (provider === "flipkart-minutes" ||
                      provider === "amazon-now")
                  ? "Status unknown"
                  : "Sign-in status unknown";
        const late = on ? lateText(provider, result) : undefined;
        // A failed search never reads "Connected", and a check or a refusal shows either way.
        const failed = !late && (on || stopped(result)) ? attention : undefined;
        /** Its place waits for the user's word, so it isn't called connected yet. */
        const waits = on && userSets(provider) && unshown.includes(provider);
        const state = pending.includes(provider)
          ? "Syncing…"
          : failed
            ? failed.status === "timed_out"
              ? "Didn’t load. Open to check"
              : instamartRefused(provider, failed)
                ? "Didn’t load"
                : ATTENTION_TEXT[failed.reason]
            : typeof access === "object"
              ? connectionLabel(provider, access)
              : (late ??
                {
                  address: "Set location",
                  login: "Sign in",
                  retry: "Retry",
                  connected: waits ? "Check your area" : "Connected",
                }[access]);
        const confirmable =
          on &&
          !pending.includes(provider) &&
          (byYou.includes(provider) || (unshown.includes(provider) && !failed));
        return (
          <View key={provider} style={s.row}>
            <Button
              disabled={pending.includes(provider)}
              accessibilityLabel={`${name}, ${state}${session ? `. ${account}` : ""}${on && unshown.includes(provider) ? `. ${UNCONFIRMED}` : on && byYou.includes(provider) ? `. ${byMap.includes(provider) ? byMapText(provider) : BY_YOU}` : ""}`}
              accessibilityValue={session ? undefined : { text: account }}
              onPress={() => setup(provider)}
              style={[s.rowMain, large && s.stacked]}
            >
              <StoreMark provider={provider} />
              <View style={!large && s.grow}>
                <Text style={s.name}>{name}</Text>
                <Text style={s.note}>{account}</Text>
                <Text
                  style={[
                    s.badge,
                    on && !failed && !late && !waits && s.bestText,
                    (access === "retry" || failed) && s.warn,
                  ]}
                >
                  {state}
                </Text>
                {area?.locality &&
                  typeof access !== "object" &&
                  !pending.includes(provider) &&
                  !waking.includes(provider) &&
                  (!confirmable || instamartRefused(provider, result)) && (
                    <Text style={s.note}>
                      {instamartRefused(provider, result)
                        ? INSTAMART_BUSY
                        : on && unshown.includes(provider)
                          ? UNCONFIRMED
                          : isSynced(provider)
                            ? `Location synced · ${area.locality}`
                            : session === "price-gate"
                              ? UNCONFIRMED
                              : access === "login"
                                ? "Sign in to set location"
                                : access === "address" &&
                                    wantsShare(ends[provider])
                                  ? `Tap “Share location” on ${name}, then Done`
                                  : access === "retry" &&
                                      emptyPage(ends[provider])
                                    ? "Its page didn’t load. Tap to try again"
                                    : BY_HAND.includes(provider)
                                      ? `Set your area on ${name} once`
                                      : `Finish location on ${name}`}
                    </Text>
                  )}
              </View>
              <Icon name="arrow" color={c.muted} size={18} />
            </Button>
            {confirmable && (
              <ConfirmArea
                provider={provider}
                area={area}
                header={places[provider]}
                byYou={byYou.includes(provider)}
                byMap={byMap.includes(provider)}
                differs={differs.includes(provider)}
                elsewhere={elsewhere.includes(provider)}
                looking={looking.includes(provider)}
                asking={asking === provider}
                asks={toAsk === provider}
                ask={() => {
                  setAsking(provider);
                  if (places[provider] === undefined) look(provider);
                }}
                confirm={() => {
                  setAsking(undefined);
                  confirmArea(provider);
                }}
                takeBack={() => takeBack(provider)}
                open={() => open(setupPage(provider, "address"))}
                editLocation={editLocation}
              />
            )}
            {pending.includes(provider) ? null : instamartRefused(
                provider,
                result,
              ) ? (
              <OpenOutside />
            ) : (
              <Button
                accessibilityLabel={
                  accountPage
                    ? `Check sign-in on ${name}`
                    : `Open ${name}’s page`
                }
                onPress={() => open(ownPage(provider))}
              >
                <Text style={s.action}>
                  {accountPage ? "Check sign-in" : `Open ${name}’s page`}
                </Text>
              </Button>
            )}
            {on && (
              <Button
                accessibilityLabel={`Disconnect ${name}`}
                onPress={() => confirmDisconnect(provider)}
              >
                <Text style={s.action}>Disconnect</Text>
              </Button>
            )}
          </View>
        );
      })}
      {OUTSIDE.map((provider) => (
        <View key={provider} style={s.row}>
          <OpenOutside provider={provider} />
        </View>
      ))}
      {typeof __DEV__ !== "undefined" && __DEV__ && (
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
      )}
    </Sheet>
  );
}

export function Results({
  connected,
  pending = [],
  unshown = [],
  elsewhere = [],
  checking = [],
  states,
  results,
  setUps = {},
  late,
  fix,
  ask,
  hasProducts,
  reduced,
}: {
  reduced: boolean;
  /** This store's page is slow: it stays open while the others go on. */
  late?: Provider | undefined;
  connected: readonly Provider[];
  /** Stores whose location is still being set: nothing is known about them yet. */
  pending?: readonly Provider[];
  unshown?: readonly Provider[];
  elsewhere?: readonly Provider[];
  /** They answered, and only their place is still read. */
  checking?: readonly Provider[];
  states: Connections;
  results: Partial<Record<Provider, StoreResult | "loading">>;
  /** What a set-up's price check said of a store that this search didn't ask. */
  setUps?: Partial<Record<Provider, StoreResult>>;
  fix: (provider: Provider, url: string, mode: "address" | "fix") => void;
  /** Opens the store list with the question about this store's place. */
  ask: (provider: Provider) => void;
  hasProducts: boolean;
}) {
  const providers = [
    ...connected,
    ...COMPARED.filter((provider) => !connected.includes(provider)),
  ];
  const away = connected.filter((provider) => elsewhere.includes(provider));
  const others = connected.filter((provider) => !away.includes(provider));
  const none = noneConfirmed(others, unshown);
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / fontScale < 340;
  // A store to check needs more than one line, which a sideways strip would cut off.
  const sideways =
    hasProducts && !connected.some((provider) => unshown.includes(provider));
  const searching = connected.some(
    (provider) => results[provider] === "loading",
  );
  // Only a store confirmed on the user's place can say that it has nothing there.
  const noMatches = others.some((provider) => {
    const result = results[provider];
    return (
      !unshown.includes(provider) &&
      typeof result === "object" &&
      result.status === "no_results" &&
      !result.says &&
      !result.others
    );
  });
  const skipped = providers.filter(
    (provider) =>
      !connected.includes(provider) &&
      !pending.includes(provider) &&
      !results[provider] &&
      typeof states[provider] !== "object",
  ).length;
  const issues = providers.flatMap((provider) => {
    const result = results[provider];
    if (typeof result !== "object" || !("url" in result)) return [];
    const blocked = instamartRefused(provider, result);
    const address = blocked
      ? INSTAMART_BUSY
      : connectionState(result) === "address"
        ? connectionLabel(provider, "address")
        : undefined;
    return [
      {
        provider,
        address,
        /** Nothing to do at the store: the search needs other words. */
        otherWords: result.status === "attention" && result.reason === "noList",
        url: blocked
          ? STORES[provider].start
          : address
            ? (ADDRESS_PAGES[provider] ?? result.url)
            : result.url,
        hint:
          result.status === "attention"
            ? (address ?? ATTENTION_TEXT[result.reason])
            : STATUS_TEXT.timed_out,
      },
    ];
  });
  const accessOf = (provider: Provider) => {
    const on = connected.includes(provider);
    return states[provider] ?? (on ? "connected" : initialConnection(provider));
  };
  const openStore = (provider: Provider) => {
    const on = connected.includes(provider);
    const issue = issues.find((entry) => entry.provider === provider);
    const access = accessOf(provider);
    if (typeof access === "object") return;
    const retrySetup = !on && !issue && access === "retry";
    const address =
      issue?.address ||
      access === "address" ||
      retrySetup ||
      (!issue && away.includes(provider));
    fix(
      provider,
      issue?.url ??
        (provider === "flipkart-minutes" && access === "login" && !address
          ? MINUTES_SIGN_IN
          : undefined) ??
        (address || access === "login" ? ADDRESS_PAGES[provider] : undefined) ??
        STORES[provider].start,
      address ? "address" : "fix",
    );
  };
  const needsUser = providers.filter((provider) => {
    const access = accessOf(provider);
    if (typeof access === "object") return false;
    if (!connected.includes(provider) && pending.includes(provider))
      return false;
    return (
      issues.some(
        (entry) => entry.provider === provider && !entry.otherWords,
      ) ||
      away.includes(provider) ||
      !connected.includes(provider)
    );
  });
  const firstNeed = needsUser[0];
  const secondNeed = needsUser[1];
  const attention = !firstNeed
    ? undefined
    : needsUser.length === 1
      ? `${STORES[firstNeed].name} needs attention`
      : needsUser.length === 2 && secondNeed
        ? `${STORES[firstNeed].name} and ${STORES[secondNeed].name} need attention`
        : `${needsUser.length} stores need attention`;
  /** Connected stores without a price, and why. The strip runs off the screen, so what it says is said here, too. */
  const without = others.flatMap((provider) => {
    const result = results[provider];
    const { name } = STORES[provider];
    const why = !result
      ? unshown.includes(provider)
        ? undefined
        : setUpText(provider, setUps[provider])
      : sideways && result !== "loading" && result.status === "no_results"
        ? emptyText(result)
        : undefined;
    return why ? [why.includes(name) ? why : `${name}: ${why}`] : [];
  });
  const heldSlot = useRef(false);
  if (!hasProducts) heldSlot.current = false;
  else if (searching) heldSlot.current = true;
  const reserveAttention =
    hasProducts && (Boolean(attention) || searching || heldSlot.current);
  const details = issues.map(({ provider, hint }) => (
    <View key={provider} style={s.detail}>
      <Text style={[s.note, s.warn]}>
        {hint === INSTAMART_BUSY ? hint : `${STORES[provider].name}: ${hint}`}.
      </Text>
      {hint === INSTAMART_BUSY && <OpenOutside />}
    </View>
  ));
  return (
    <View style={hasProducts ? s.compactResults : s.results}>
      <Text accessibilityRole="header" style={hasProducts ? s.name : s.title}>
        Your stores
      </Text>
      {late && <Text style={s.note}>Still loading: {STORES[late].name}</Text>}
      {none && <Text style={s.note}>{NONE_CONFIRMED}</Text>}
      {!hasProducts && skipped > 0 && (
        <Text style={s.note}>
          {skipped} {skipped === 1 ? "store needs" : "stores need"} setup. Tap a
          highlighted store to fix it.
        </Text>
      )}
      <ScrollView
        horizontal={sideways}
        contentContainerStyle={[s.chips, !sideways && s.wrap]}
      >
        {providers.map((provider) => {
          const name = STORES[provider].name;
          const on = connected.includes(provider);
          const result = results[provider];
          const issue = issues.find((entry) => entry.provider === provider);
          const access = accessOf(provider);
          if (typeof access === "object")
            return (
              <View key={provider} style={s.chip}>
                <StoreMark small provider={provider} />
                <Text style={s.chipText}>
                  {connectionLabel(provider, access)}
                </Text>
              </View>
            );
          if (!on && pending.includes(provider))
            return (
              <View
                key={provider}
                accessible
                accessibilityLabel={`${name}: Syncing…`}
                style={s.chip}
              >
                <StoreMark small provider={provider} />
                <Text style={s.chipText}>{name} · Syncing…</Text>
              </View>
            );
          const retrySetup = !on && !issue && access === "retry";
          const moved =
            away.includes(provider) && !issue && result !== "loading";
          const unreadable =
            typeof result === "object" &&
            result.status === "attention" &&
            result.reason === "unreadable";
          const state =
            result === "loading"
              ? checking.includes(provider)
                ? CHECKING
                : provider === late
                  ? "Loading prices"
                  : STATUS_TEXT.loading
              : moved
                ? anotherPlace(provider)
                : issue && (on || stopped(result))
                  ? (issue.address ??
                    (result?.status === "timed_out"
                      ? `${name} didn’t load. Open to check`
                      : unreadable
                        ? `${name}: ${narrow ? "Couldn’t read" : "Couldn’t read results"}`
                        : `${name}: ${issue.hint}`))
                  : on && result?.status === "found"
                    ? foundText(result)
                    : on && result?.status === "no_results"
                      ? emptyText(result)
                      : retrySetup
                        ? `${name}: Couldn’t verify prices. Retry`
                        : // The same words as in the store list.
                          on && userSets(provider) && unshown.includes(provider)
                          ? "Check your area"
                          : connectionLabel(provider, access);
          const uncertain = on && unshown.includes(provider);
          // Minutes asked for a sign-in: few enough words for a small phone, the whole sentence aloud.
          const asked =
            provider === "flipkart-minutes" &&
            (on
              ? typeof result === "object" &&
                connectionState(result) === "login"
              : access === "login");
          const label = asked
            ? "Sign in to Flipkart for Minutes prices"
            : unreadable
              ? `${name}: couldn’t read this store’s results. Opens ${name}.`
              : issue?.otherWords
                ? `${name} showed no list for these words. Try other words, or open ${name}.`
                : (issue?.address ??
                  (access === "retry" && !retrySetup
                    ? `Retry ${name}${issue && stopped(result) ? `. ${issue.hint}` : ""}`
                    : state));
          const check = away.includes(provider)
            ? `${moved ? "Change it" : "Check"} in ${name}`
            : `Check ${name}’s place`;
          const content = (
            <>
              <StoreMark small provider={provider} />
              {result === "loading" && !reduced && (
                <ActivityIndicator size="small" color={c.mint} />
              )}
              <Text
                style={[
                  s.chipText,
                  (issue || !on) && s.warn,
                  typeof result === "object" &&
                    result.status === "found" &&
                    !moved &&
                    s.bestText,
                ]}
              >
                {asked
                  ? "Sign in to Flipkart"
                  : retrySetup
                    ? `${name} · Prices unverified`
                    : !on && !stopped(result) && access === "address"
                      ? `${name} · Set location`
                      : on && !issue && result && result !== "loading"
                        ? // Only the mark tells the store otherwise.
                          state.startsWith(name)
                          ? state
                          : `${name} · ${state}`
                        : state}
              </Text>
              {uncertain && !none && !moved && (
                <Text style={s.note}>{UNCONFIRMED}</Text>
              )}
              {uncertain && !issue && <Text style={s.action}>{check}</Text>}
              {(issue || !on) && (
                <Icon name="arrow" size={16} color={c.warning} />
              )}
            </>
          );
          return issue || !on ? (
            <Button
              key={provider}
              accessibilityLabel={
                uncertain
                  ? `${label}${unreadable && !asked ? "" : "."} ${UNCONFIRMED}`
                  : label
              }
              style={[s.chip, s.issue, asked && s.signIn, uncertain && s.wrap]}
              onPress={() => openStore(provider)}
            >
              {content}
            </Button>
          ) : uncertain ? (
            <Button
              key={provider}
              accessibilityLabel={`${moved ? state : `${name}: ${state}. ${UNCONFIRMED}`}. ${check}`}
              style={[s.chip, s.wrap]}
              onPress={() =>
                away.includes(provider)
                  ? fix(
                      provider,
                      ADDRESS_PAGES[provider] ?? STORES[provider].start,
                      "address",
                    )
                  : ask(provider)
              }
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
      {reserveAttention &&
        (attention && firstNeed ? (
          <Button
            accessibilityLabel={attention}
            style={s.attention}
            onPress={() => openStore(firstNeed)}
          >
            <Text style={[s.note, s.warn, s.grow]}>{attention}</Text>
            <Icon name="next" size={16} color={c.warning} />
          </Button>
        ) : (
          <View style={s.attention} />
        ))}
      {without.length > 0 && <Text style={s.note}>{without.join(". ")}.</Text>}
      {details}
      {searching && !hasProducts ? (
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
        !hasProducts && (
          <View style={s.empty}>
            <Icon name="search" size={30} color={c.mint} />
            {!issues.length && noMatches && (
              <Text accessibilityRole="header" style={s.name}>
                No matches yet
              </Text>
            )}
            <Text style={s.note}>
              {issues.some(({ otherWords }) => !otherWords)
                ? "Open a highlighted store above, then search again."
                : connected.length
                  ? "Try a shorter name or leave out the pack size."
                  : "Connect a store to start comparing prices."}
            </Text>
            {!!away.length && <Text style={s.note}>{notCompared(away)}</Text>}
          </View>
        )
      )}
    </View>
  );
}

const s = StyleSheet.create({
  detail: {
    backgroundColor: c.surface,
    padding: 14,
    borderRadius: design.offer,
  },
  root: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1 },
  spacer: { width: design.target },
  instructions: { paddingHorizontal: 20, paddingBottom: 12 },
  heading: { flex: 1, alignItems: "center" },
  hint: { color: c.muted, fontSize: 12, lineHeight: 16 },
  foot: { borderColor: c.border, borderTopWidth: StyleSheet.hairlineWidth },
  strip: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
  },
  doubt: { paddingTop: 8 },
  doubted: { fontSize: 14, lineHeight: 18, paddingHorizontal: 20 },
  stripButton: { height: 44, minHeight: 44 },
  failure: { flex: 1, fontSize: 14, lineHeight: 18 },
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
  lazyListing: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 4600,
  },
  note: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 2 },
  warn: { color: c.warning },
  action: { color: c.mint, fontWeight: "600", fontSize: 15, flexShrink: 1 },
  row: {
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: design.card,
    backgroundColor: c.surface,
  },
  badge: {
    ...type.label,
    color: c.ivory,
    alignSelf: "flex-start",
    marginTop: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.s,
    borderRadius: radius.pill,
    backgroundColor: c.raised,
  },
  rowMain: {
    flexGrow: 1,
    flexBasis: 175,
    gap: 12,
    justifyContent: "flex-start",
  },
  stacked: {
    flexBasis: "100%",
    flexDirection: "column",
    alignItems: "flex-start",
  },
  name: { color: c.ivory, fontWeight: "600", fontSize: design.body },
  results: { marginTop: 24, gap: 12 },
  compactResults: { marginTop: space.s, gap: space.s },
  chips: { flexDirection: "row", alignItems: "center", gap: 8 },
  wrap: { flexWrap: "wrap" },
  attention: {
    minHeight: design.target,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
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
  issue: { backgroundColor: scheme === "light" ? "#FCE8E6" : "#382925" },
  signIn: { borderRadius: 12 },
  chipText: { fontSize: 14, fontWeight: "600", color: c.muted, flexShrink: 1 },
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
  offer: {
    padding: 16,
    gap: 10,
    borderRadius: design.offer,
    backgroundColor: c.ink,
    borderWidth: 1,
    borderColor: "transparent",
  },
  bestText: { color: c.mint, fontWeight: "700" },
});
