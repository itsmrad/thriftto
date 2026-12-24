import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState } from "react-native";
import { PROVIDERS, type Provider } from "./capture";

export const SETUP_KEY = "thriftto.setup";
/** Away this long, the phone may have stopped a store's page halfway. */
const AWAY_MS = 10_000;

/** The set-up's stores. `cut`: the app was closed or left during its try. `retried`: it gets no more second tries. */
type Setup = { waiting: Provider[]; cut: Provider[]; retried: Provider[] };

/**
 * The set-up if the app were closed or left now, with these stores' pages `open`: each of them gets one new try.
 * A store that was cut off in that new try is left alone.
 */
export function interrupted(
  { waiting, cut, retried }: Setup,
  open: readonly Provider[],
): Setup {
  const left = waiting.filter((p) => !(open.includes(p) && cut.includes(p)));
  const tried = left.filter((p) => open.includes(p) || cut.includes(p));
  return {
    waiting: left,
    cut: tried,
    retried: left.filter((p) => tried.includes(p) || retried.includes(p)),
  };
}

/** The saved set-up of this place. One of another place, or a damaged one, is none. */
function parse(raw: string | null, scope?: string): Setup | undefined {
  try {
    const saved = JSON.parse(raw ?? "null");
    if (!scope || saved?.scope !== scope) return;
    const stores = (list: Provider[]) =>
      [...new Set(list)].filter((p) => PROVIDERS.includes(p));
    return {
      waiting: stores(saved.waiting),
      cut: stores(saved.cut),
      retried: stores(saved.retried),
    };
  } catch {}
}

/**
 * Lets a set-up go on after the app was closed or left. Only store names and the place's code are saved.
 * `goOn` takes over the stores to go on with; `closed`: they come from before the app was opened.
 */
export function useSavedSetup(
  ready: boolean,
  scope: string | undefined,
  { waiting, retried }: Omit<Setup, "cut">,
  open: readonly Provider[],
  goOn: (next: Setup, closed: boolean) => boolean,
  /** The user is back after the phone may have stopped the pages. */
  back?: () => void,
) {
  const [cut, setCut] = useState<Provider[]>([]);
  // A store that left the set-up starts afresh if it joins it again, as Minutes does when it opens.
  if (cut.some((p) => !waiting.includes(p)))
    setCut(cut.filter((p) => waiting.includes(p)));
  const [read, setRead] = useState(false);
  const take = useEffectEvent((next: Setup, closed: boolean) => {
    if (goOn(next, closed)) setCut(next.cut);
  });
  const restore = useEffectEvent((raw: string | null) => {
    const saved = parse(raw, scope);
    if (saved?.waiting.length) take(saved, true);
    setRead(true);
  });
  useEffect(() => {
    if (!ready || read) return;
    let active = true;
    AsyncStorage.getItem(SETUP_KEY)
      .catch(() => null)
      .then((raw) => active && restore(raw));
    return () => {
      active = false;
    };
  }, [ready, read]);

  const next = interrupted({ waiting, cut, retried }, open);
  const record =
    scope && next.waiting.length ? JSON.stringify({ scope, ...next }) : "";
  useEffect(() => {
    // The old record is read before anything takes its place.
    if (!read) return;
    void (
      record
        ? AsyncStorage.setItem(SETUP_KEY, record)
        : AsyncStorage.removeItem(SETUP_KEY)
    ).catch(() => undefined);
  }, [read, record]);

  const since = useRef<number>(undefined);
  const gone = () =>
    since.current !== undefined && Date.now() - since.current >= AWAY_MS;
  const change = useEffectEvent((state: string) => {
    if (state === "background") since.current ??= Date.now();
    if (state !== "active") return;
    if (gone()) {
      if (open.length) take(next, false);
      back?.();
    }
    since.current = undefined;
  });
  useEffect(() => {
    const listener = AppState.addEventListener("change", change);
    return () => listener.remove();
  }, []);
  return { cut, setCut, gone };
}
