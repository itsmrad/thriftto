// Runs inside a store page, bundled into every page script. Types only from other packages.
import type { PageAnswer } from "../../../packages/core/src/source.ts";

/** How long an answer must stay the same before it counts, as long as grocery search waits today. */
const SETTLE_MS = 1_200;
const LOOK_MS = 200;

export type PlaceHint = { pin: string | null; storeId: string | null };
export type PageContext = {
  /** The confirmed delivery place this page is read for, if the source has one. */
  place: PlaceHint | null;
  /** The page was loaded after that place was confirmed. */
  loadedAfterPlace: boolean;
};

/** What the engine hands to a page script, as an argument around its code. */
export type PageSetup = {
  token: string;
  /** When a page that isn't understood must say so, just before the engine's own deadline. */
  until: number;
  seen: string[];
  context: PageContext;
};
declare const thrifttoPage: PageSetup;

/**
 * Data the page was served with can belong to the place that was set before.
 * It counts only when it names the right place, or came after the place was confirmed.
 */
export function embeddedCounts(
  { place, loadedAfterPlace }: PageContext,
  found: Partial<PlaceHint> = {},
) {
  if (!place) return true;
  const pairs = [
    [found.pin, place.pin],
    [found.storeId, place.storeId],
  ].filter(([seen, wanted]) => seen && wanted);
  if (pairs.length) return pairs.every(([seen, wanted]) => seen === wanted);
  return loadedAfterPlace;
}

/**
 * Asks `read` again and again until its answer settles, then posts it once.
 * `commands` are the buttons this page may press, each with a one-time id.
 */
export function answerPage<T>(
  read: (context: PageContext) => PageAnswer<T>,
  commands: Record<string, () => void> = {},
) {
  const { token, until, seen, context } = thrifttoPage;
  // Android can inject the script twice into one document. Two listeners would press twice.
  const mark = `thriftto-page-${token}`;
  if (mark in window) return;
  Object.defineProperty(window, mark, { value: true });
  const born = Date.now();
  const doc = `${born}-${Math.random()}`;
  const send = (message: object) =>
    (
      window as unknown as {
        ReactNativeWebView: { postMessage: (data: string) => void };
      }
    ).ReactNativeWebView.postMessage(
      JSON.stringify({ type: "thriftto-page", token, doc, ...message }),
    );
  // `moved`: this same document is at another address now, or came back.
  const hello = (moved: boolean) =>
    send({ hello: true, moved, born, at: location.href });
  const used = new Set(seen);
  let final: object | undefined;
  const finish = (answer: PageAnswer<T>) => {
    final = { answer };
    send(final);
  };
  window.addEventListener(`thriftto-run-${token}`, (event) => {
    const {
      id,
      name,
      ask,
      doc: wanted,
    } = (
      event as CustomEvent<{
        id: string;
        name: string;
        ask?: string;
        doc?: string;
      }>
    ).detail;
    if (ask) {
      send({ hello: ask });
      // The engine may have ignored the answer while it didn't know who spoke.
      if (final) send(final);
      return;
    }
    // Meant for the page that was here before.
    if (wanted !== doc) return;
    if (used.has(id) || !Object.hasOwn(commands, name))
      return send({ command: id, result: "refused" });
    used.add(id);
    // Said before the press, so a page that moves on at once has still answered.
    send({ command: id, result: "accepted" });
    commands[name]?.();
  });
  hello(false);
  // iOS can bring a page back as it was, without running this script again.
  window.addEventListener("pageshow", ({ persisted }) => {
    if (persisted) hello(true);
  });
  // iOS can say "load started" for a jump inside this page. The engine then waits for a word from it.
  for (const moved of ["hashchange", "popstate"])
    window.addEventListener(moved, () => hello(true));

  const started = Date.now();
  let last = "";
  let since = started;
  const look = () => {
    let answer: PageAnswer<T>;
    try {
      answer = read(context);
    } catch {
      answer = { state: "changed", code: "reader-failed" };
    }
    const now = Date.now();
    const text = JSON.stringify(answer);
    if (text !== last) {
      last = text;
      since = now;
    }
    const late = now >= Math.max(until, started + SETTLE_MS);
    const settled = now - since >= SETTLE_MS;
    // A page that isn't understood yet may still be loading.
    if (settled && (answer.state !== "changed" || late)) return finish(answer);
    if (late)
      return finish(
        answer.state === "changed"
          ? answer
          : { state: "changed", code: "never-settled" },
      );
    setTimeout(look, LOOK_MS);
  };
  look();
}
