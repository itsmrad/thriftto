import type {
  Adapter,
  PageAnswer,
  PageRequest,
  Read,
  SourceId,
} from "../../../packages/core/src/source.ts";
import type { Limiter, Page, PageOwner } from "./limiter.ts";
import type { PageSetup, PlaceHint } from "./page.ts";

const MAX_MESSAGE = 2_000_000;
/** After this a press without an answer is unknown. It is never sent again. */
export const COMMAND_MS = 10_000;
/** After a load failed without a network, the next one waits this long. */
export const OFFLINE_MS = 5_000;
/** The first time it may be that one address alone, so others are tried this soon. */
export const DOUBT_MS = 1_000;
/** iOS "not connected". */
const NOT_CONNECTED = -1009;
/** Android "host not found": no network, or only this address is dead or blocked. */
const NOT_FOUND = -2;

export type PageJob<T> = PageRequest & {
  /** Usually `pageAnswerSchema(...)` from core. An answer that doesn't fit is `changed`. */
  answer: {
    safeParse: (
      value: unknown,
    ) => { success: true; data: PageAnswer<T> } | { success: false };
  };
  /** The confirmed delivery place, for sources that have one. */
  place?: PlaceHint & { confirmedAt: number };
};

/**
 * - `accepted`: the page took the command. That is not yet an order: read the page to know.
 * - `refused`: nothing was pressed, always, and this id never will be. The app isn't in front, or the page
 *   isn't the one that gave the result any more. Close it, open it again, and let the user confirm what
 *   the fresh read says. That press needs a new id.
 * - `unknown`: it may have been pressed, also when the app left the screen meanwhile. Never press again;
 *   look at the page or the orders.
 * - `behind-rides`: nothing was pressed, because ride pages hold the slots. The same id may be used again
 *   once one of them ends. Only the user ends a ride.
 */
export type CommandResult = "accepted" | "refused" | "unknown" | "behind-rides";

export type OpenPage = {
  /** Presses one of the page's named buttons, once per id. The same id again gives the same result again. */
  run: (command: { id: string; name: string }) => Promise<CommandResult>;
  /**
   * Raises this same page for the user, or loads it again if it is gone. `false` hides it.
   * The page that was on screen before is hidden. With `paying` this one may go to the adapter's `pay`
   * hosts, until it is hidden.
   */
  show: (visible?: boolean, paying?: boolean) => void;
  /** Rides: `searching` while a driver is looked for, `locked` once one is found. */
  become: (kind: "held" | "locked" | "searching") => boolean;
  /**
   * It waits for ride pages, or couldn't press anything because of them. Say so on the screen, and
   * offer to end the ride search. `subscribe` tells when to ask again.
   */
  behindRides: () => boolean;
  close: () => void;
};

/** One mounted WebView. A new key is a new view; everything else changes in place. */
export type HostPage = {
  key: string;
  url: string;
  script: string;
  shown: boolean;
  source: SourceId;
  /** Where the page really is. The bar must show it. */
  host: string;
  /** It stands on a site that isn't the source's. Nobody may see or touch it. */
  left: boolean;
};

type Run = {
  job: PageJob<unknown>;
  adapter: Adapter;
  on: (read: Read<unknown>) => void;
  gone: (() => void) | undefined;
  slot?: Page | undefined;
  owner?: PageOwner | undefined;
  key?: string | undefined;
  /** The document we listen to, once it has answered `ask`. */
  doc?: string | undefined;
  /** The document whose answer the caller has. Only that one may be pressed. */
  read?: string | undefined;
  ask?: string | undefined;
  token: string;
  mountedAt: number;
  /** When the page itself must have answered, a second before our deadline. */
  until: number;
  timer?: unknown;
  answered: boolean;
  closed: boolean;
  shown: boolean;
  paying: boolean;
  /** The address of the last load, and the one before it in this view. */
  at: string;
  from?: string | undefined;
  /** When we last let a load go ahead. */
  allowedAt: number;
  locked: boolean;
  pressed: boolean;
  reloaded: boolean;
  /** Every press, by id. */
  results: Map<string, Promise<CommandResult>>;
  pending: Map<
    string,
    { doc: string; settle: (result: CommandResult) => void }
  >;
};

/** The `navigationDecision` rules, with the adapter's own hosts. */
function onHost(url: string, hosts: readonly string[]) {
  const parsed = URL.parse(url);
  return (
    parsed?.protocol === "https:" &&
    !parsed.username &&
    !parsed.password &&
    !parsed.port &&
    hosts.includes(parsed.hostname)
  );
}

/** Hosts this page itself may show now. */
const ownHosts = ({ adapter, shown, paying }: Run) =>
  shown && paying ? [...adapter.hosts, ...(adapter.pay ?? [])] : adapter.hosts;

const hrefOf = (url: string) => URL.parse(url)?.href ?? url;

/**
 * iOS says "started" while the page that is being left can still speak, for as long as the new one loads.
 * That page counts again only if it moved by itself to the address we were told. A download or an empty
 * reply looks the same as a slow load, so nobody counts then.
 */
const isLeaving = (run: Run, hello: Record<string, unknown>) =>
  hello.moved
    ? hello.at !== run.at
    : Number(hello.born) < run.allowedAt || hello.at === run.from;

const isBlank = (url: string) =>
  url === "about:blank" || url === "about:srcdoc";

export function createEngine(options: {
  limiter: Limiter;
  adapter: (source: SourceId) => Adapter | undefined;
  script: (source: SourceId) => string | undefined;
  /** Unguessable: it marks which messages belong to which view. */
  id: () => string;
  /**
   * Android has one process for all pages, so they crash together. It also reports
   * "load started" when a page only changes its own address.
   */
  android: boolean;
  now?: () => number;
  timers?: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  };
}) {
  const { limiter } = options;
  const now = options.now ?? Date.now;
  const timers = options.timers ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  /** In mount order. React must never see two pages swap places. */
  const mounted: Run[] = [];
  const queued = new Set<Run>();
  const injectors = new Map<string, (code: string) => void>();
  const listeners = new Set<() => void>();
  let snapshot: readonly HostPage[] = [];
  /** After all pages crashed: reads come back one at a time. */
  let recovery: { line: Run[]; current?: Run | undefined } | undefined;
  /** While the dead pages are taken down, nothing may start or end the recovery. */
  let crashing = false;

  /** The one page on screen, if it still is. */
  let front: Run | undefined;

  /** The app is in front. */
  let active = true;

  /** Runs while a failed load says there is no network. */
  let offline: unknown;
  /** An address wasn't found, and no page has spoken since. */
  let doubt = false;

  const iso = () => new Date(now()).toISOString();

  function changed() {
    snapshot = mounted.map((run) => {
      const setup: PageSetup = {
        token: run.token,
        until: run.until,
        seen: [...run.results.keys()],
        context: {
          place: run.job.place
            ? { pin: run.job.place.pin, storeId: run.job.place.storeId }
            : null,
          loadedAfterPlace:
            !run.job.place || run.mountedAt >= run.job.place.confirmedAt,
        },
      };
      return {
        key: run.key as string,
        url: run.job.url,
        script: `(()=>{if(window!==top||!${JSON.stringify(run.adapter.hosts)}.includes(location.hostname))return;((thrifttoPage)=>{${options.script(run.job.source)}})(${JSON.stringify(setup)});})();true;`,
        shown: run.shown,
        source: run.job.source,
        host: URL.parse(run.at)?.host ?? "",
        left: !onHost(run.at, ownHosts(run)),
      };
    });
    notify();
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  const sendTo = (run: Run, detail: object) =>
    injectors.get(run.key ?? "")?.(
      `window.dispatchEvent(new CustomEvent(${JSON.stringify(`thriftto-run-${run.token}`)},{detail:${JSON.stringify(detail)}}));true;`,
    );

  /** Only the document that is there now can answer this. A late message of an earlier one can't. */
  function identify(run: Run) {
    run.doc = undefined;
    run.ask = options.id();
    sendTo(run, { ask: run.ask });
  }

  function setOnline(online: boolean, ms = OFFLINE_MS) {
    timers.clear(offline);
    offline = online ? undefined : timers.set(() => setOnline(true), ms);
    limiter.set({ online });
    advance();
  }

  /** A page nobody looks at and that isn't locked must answer in time. */
  function deadline(run: Run) {
    timers.clear(run.timer);
    run.until = now() + run.job.timeoutMs - 1_000;
    if (!run.shown && !run.locked && !run.answered)
      run.timer = timers.set(
        () => finish(run, { state: "timeout" }),
        run.job.timeoutMs,
      );
  }

  function tell(fn: () => void) {
    try {
      fn();
    } catch (error) {
      // One broken screen must not stop the other sources.
      console.error("Page caller failed", error);
    }
  }

  function unmount(run: Run) {
    timers.clear(run.timer);
    for (const { settle } of [...run.pending.values()]) settle("unknown");
    run.doc = undefined;
    run.ask = undefined;
    if (!run.key) return;
    injectors.delete(run.key);
    run.key = undefined;
    mounted.splice(mounted.indexOf(run), 1);
    changed();
  }

  /** Takes the page down and gives its slot back. */
  function release(run: Run) {
    unmount(run);
    queued.delete(run);
    run.owner = undefined;
    run.locked = false;
    run.shown = false;
    run.paying = false;
    const slot = run.slot;
    run.slot = undefined;
    slot?.release();
    notify();
  }

  function mount(run: Run) {
    unmount(run);
    queued.delete(run);
    run.key = options.id();
    run.token = options.id();
    run.at = hrefOf(run.job.url);
    run.from = undefined;
    run.allowedAt = 0;
    run.mountedAt = now();
    mounted.push(run);
    deadline(run);
    changed();
  }

  function acquire(run: Run, kind: "read" | "user") {
    const owner: PageOwner = {
      start(slot) {
        if (run.owner !== owner) return;
        run.slot = slot;
        mount(run);
      },
      stop(again) {
        if (run.owner !== owner) return;
        if (again) {
          unmount(run);
          queued.add(run);
        } else lose(run);
      },
      refused(retryAt) {
        if (run.owner !== owner) return;
        finish(run, {
          state: "blocked",
          retryAt: new Date(retryAt).toISOString(),
        });
      },
    };
    run.owner = owner;
    queued.add(run);
    const slot = limiter.acquire(run.adapter, kind, owner);
    if (run.owner === owner) run.slot = slot;
    else slot.release();
    notify();
  }

  /** A page that was kept, shown or pressed is gone, and nobody asked for that. */
  function lose(run: Run) {
    release(run);
    finish(run, { state: "timeout" });
    if (run.gone && !run.closed) tell(run.gone);
    advance();
  }

  function finish(run: Run, read: Read<unknown>) {
    if (run.answered || run.closed) return;
    run.answered = true;
    timers.clear(run.timer);
    if (read.state === "ok" || read.state === "empty")
      limiter.good(run.adapter.site);
    // Keeping the page can close it in the same call. The caller hears the result first.
    const { gone } = run;
    run.gone = undefined;
    const useful = ["ok", "empty", "needs-user"].includes(read.state);
    const stays =
      run.key &&
      (run.shown ||
        run.locked ||
        (useful && run.job.keep !== "once" && run.slot?.become("held")));
    run.gone = gone;
    const lost = stays && !run.key;
    if (!stays) release(run);
    tell(() => run.on(read));
    if (lost && gone && !run.closed) tell(gone);
    advance();
  }

  function hide(run: Run) {
    if (!run.locked && !run.slot?.become("held")) return lose(run);
    if (!run.key) return;
    run.shown = false;
    run.paying = false;
    deadline(run);
    changed();
  }

  function queue(run: Run) {
    if (!recovery) return acquire(run, "read");
    recovery.line.push(run);
    advance();
  }

  function advance() {
    if (!recovery || crashing) return;
    const { current, line } = recovery;
    // A page the user looks at, or a ride, can take for ever. The other stores don't wait for it, and
    // also not for a read that waits behind it. Offline or in the background, everyone waits, so that
    // the pages still come back one at a time.
    const stuck =
      active && offline === undefined && current?.slot?.waiting() === true;
    if (
      current?.owner &&
      !current.answered &&
      !current.shown &&
      !current.locked &&
      !stuck
    )
      return;
    recovery.current = line.shift();
    if (!recovery.current) recovery = undefined;
    else {
      acquire(recovery.current, "read");
      advance();
    }
  }

  /** One page's process ended. A read loads once more, a page that pressed something never does. */
  function crashOne(run: Run) {
    if (!run.pressed && !run.reloaded && (run.shown || !run.answered)) {
      run.reloaded = true;
      return mount(run);
    }
    fail(run);
  }

  function fail(run: Run) {
    if (run.answered) return lose(run);
    const kept = run.pressed || run.locked;
    release(run);
    finish(run, { state: "changed", code: "page-crashed" });
    if (kept && run.gone && !run.closed) tell(run.gone);
  }

  function crashAll() {
    const last = mounted.at(-1);
    const again = !!recovery;
    const waiting = [...queued];
    recovery ??= { line: [] };
    const { line } = recovery;
    recovery.current = undefined;
    crashing = true;
    for (const run of waiting) release(run);
    // A ride search can end by that, and with it the fourth slot. Whoever lost it has heard so already.
    const dead = [...mounted];
    const back: Run[] = [];
    const lost: Run[] = [];
    for (const run of dead) {
      // A read put back in line would no longer be locked, and its owner wouldn't know.
      if (run.shown || run.pressed || run.answered || run.locked)
        lost.push(run);
      else if (again && run === last) lost.push(run);
      else {
        release(run);
        back.push(run);
      }
    }
    // The newest page is the likeliest cause, so it comes last.
    const first = back.filter((run) => run !== last);
    recovery.line = [
      ...first,
      ...waiting,
      ...line,
      ...back.filter((run) => run === last),
    ];
    for (const run of lost)
      if (run.shown) crashOne(run);
      else fail(run);
    crashing = false;
    advance();
  }

  function parse(data: string): Record<string, unknown> | undefined {
    if (data.length > MAX_MESSAGE) return;
    try {
      const value: unknown = JSON.parse(data);
      return value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : undefined;
    } catch {
      return;
    }
  }

  function answer(run: Run, value: unknown) {
    const parsed = run.job.answer.safeParse(value);
    if (!parsed.success)
      return finish(run, { state: "changed", code: "bad-answer" });
    const said = parsed.data;
    if (said.state === "blocked")
      return finish(run, { state: "blocked", retryAt: refuse(run) });
    if (said.state === "needs-user" && said.why === "check") refuse(run);
    finish(
      run,
      said.state === "ok" || said.state === "empty"
        ? { ...said, at: iso() }
        : said,
    );
  }

  const refuse = (run: Run) =>
    new Date(limiter.pause(run.adapter.site)).toISOString();

  const byKey = (key: string) => mounted.find((run) => run.key === key);

  return {
    open<T>(
      job: PageJob<T>,
      on: (read: Read<T>) => void,
      /** A page that was kept or pressed has ended by itself. */
      gone?: () => void,
    ): OpenPage {
      const adapter = options.adapter(job.source);
      if (!adapter || !options.script(job.source)) {
        tell(() => on({ state: "off" }));
        return {
          run: async () => "refused",
          show() {},
          become: () => false,
          behindRides: () => false,
          close() {},
        };
      }
      const run: Run = {
        job,
        adapter,
        on: on as (read: Read<unknown>) => void,
        gone,
        token: "",
        mountedAt: 0,
        until: 0,
        answered: false,
        closed: false,
        shown: false,
        paying: false,
        at: job.url,
        allowedAt: 0,
        locked: false,
        pressed: false,
        reloaded: false,
        results: new Map(),
        pending: new Map(),
      };
      if (onHost(job.url, adapter.hosts)) queue(run);
      else finish(run, { state: "changed", code: "wrong-address" });

      function become(kind: "held" | "locked" | "searching") {
        if (!run.key) return false;
        // A page the user looks at goes back to being the user's, or a background page could close it.
        const done =
          kind === "held" && run.shown
            ? run.slot?.become("user", true)
            : run.slot?.become(kind);
        if (!done) return false;
        // Letting go can close this very page in the same call. Its owner has heard `gone` by now.
        if (!run.key) return true;
        run.locked = kind !== "held";
        deadline(run);
        changed();
        advance();
        return true;
      }
      /** A tap that was refused must not press later, when the user has moved on. */
      function refuseId(id: string) {
        const refused = Promise.resolve<CommandResult>("refused");
        run.results.set(id, refused);
        return refused;
      }
      return {
        become,
        behindRides: () => !!run.slot?.behindRides(),
        async run({ id, name }) {
          // The caller may be inside one of our callbacks. Only after it has every page that must close
          // for this one been told, so nothing is pressed before that.
          await undefined;
          const before = run.results.get(id);
          if (before) return before;
          const { doc } = run;
          if (!active || !doc || doc !== run.read) return refuseId(id);
          if (!run.locked && !become("locked"))
            return run.slot?.behindRides() ? "behind-rides" : refuseId(id);
          run.pressed = true;
          const result = new Promise<CommandResult>((resolve) => {
            const timer = timers.set(() => settle("unknown"), COMMAND_MS);
            const settle = (result: CommandResult) => {
              timers.clear(timer);
              run.pending.delete(id);
              resolve(result);
            };
            run.pending.set(id, { doc, settle });
          });
          run.results.set(id, result);
          // A page that loads again must know this id too.
          changed();
          sendTo(run, { id, name, doc });
          return result;
        },
        show(visible = true, paying = false) {
          if (run.closed || !onHost(job.url, adapter.hosts)) return;
          if (visible === run.shown) {
            if (visible && paying !== run.paying) {
              run.paying = paying;
              changed();
            }
            return;
          }
          if (!visible) return hide(run);
          if (front?.shown) hide(front);
          // Whoever heard that its page is gone may have closed this one.
          if (run.closed) return;
          front = run;
          if (run.key && run.slot?.become("user")) {
            run.shown = true;
            run.paying = paying;
            deadline(run);
            changed();
            return advance();
          }
          release(run);
          if (recovery)
            recovery.line = recovery.line.filter((other) => other !== run);
          run.shown = true;
          run.paying = paying;
          run.reloaded = false;
          acquire(run, "user");
          advance();
        },
        close() {
          if (run.closed) return;
          run.closed = true;
          release(run);
          if (recovery)
            recovery.line = recovery.line.filter((other) => other !== run);
          advance();
        },
      };
    },

    /** For the host: the pages to mount, and what happens in them. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    pages: () => snapshot,
    attach(key: string, inject: (code: string) => void) {
      if (byKey(key)) injectors.set(key, inject);
    },
    allow(key: string, url: string, topFrame: boolean | undefined) {
      const run = byKey(key);
      if (!run) return false;
      if (isBlank(url)) return true;
      if (topFrame === false)
        return onHost(url, [...run.adapter.hosts, ...run.adapter.frames]);
      if (onHost(url, ownHosts(run))) {
        run.allowedAt = now();
        return true;
      }
      // An app link is only refused. Leaving for another site ends a read.
      if (/^https?:/i.test(url) && !run.shown)
        finish(run, { state: "changed", code: "other-site" });
      return false;
    },
    /**
     * A new document, or on Android perhaps the same one at a new address. Android also loads addresses
     * that `allow` refused too late or never saw (a form that is sent), so this one counts.
     */
    started(key: string, url: string) {
      const run = byKey(key);
      if (!run) return;
      // A blank page can be written by the one before it, so it changes nothing about where we are.
      if (!isBlank(url) && hrefOf(url) !== run.at) {
        run.from = run.at;
        run.at = hrefOf(url);
        changed();
      }
      if (!onHost(run.at, run.adapter.hosts)) {
        // Another site gets no question from us, and can't answer or be pressed.
        run.doc = undefined;
        run.ask = undefined;
        if (!run.shown) finish(run, { state: "changed", code: "other-site" });
        return;
      }
      // Without a deadline of ours, each new page gets the full time.
      if ((run.shown || run.locked) && !run.answered) {
        deadline(run);
        changed();
      }
      if (options.android) return identify(run);
      // iOS says it while the old document still runs. Whoever is there next says hello.
      run.doc = undefined;
      run.ask = undefined;
    },
    message(key: string, sender: string, data: string) {
      const run = byKey(key);
      // Android gives only the sender's origin, iOS its full address.
      if (!run || !onHost(sender, run.adapter.hosts)) return;
      const message = parse(data);
      if (
        message?.type !== "thriftto-page" ||
        message.token !== run.token ||
        typeof message.doc !== "string"
      )
        return;
      if ("hello" in message) {
        if (run.ask && message.hello === run.ask) {
          run.doc = message.doc;
          run.ask = undefined;
          // A page that speaks came over the network.
          doubt = false;
          if (offline !== undefined) setOnline(true);
        } else if (
          message.hello === true &&
          message.doc !== run.doc &&
          (options.android || !isLeaving(run, message))
        )
          // Only a real hello. Asking again for a late answer would go round for ever.
          identify(run);
        return;
      }
      if (typeof message.command === "string") {
        // The page may have moved on since, but this is still what it did.
        const press = run.pending.get(message.command);
        if (
          press?.doc === message.doc &&
          (message.result === "accepted" || message.result === "refused")
        )
          press.settle(message.result);
        return;
      }
      if (message.doc !== run.doc) return;
      if ("answer" in message && !run.answered) {
        run.read = message.doc;
        answer(run, message.answer);
      }
    },
    httpError(key: string, url: string, status: number) {
      const run = byKey(key);
      if (!run || status < 400 || !onHost(url, run.adapter.hosts)) return;
      if (status === 403 || status === 429)
        finish(run, { state: "blocked", retryAt: refuse(run) });
      else finish(run, { state: "changed", code: `http-${status}` });
    },
    loadError(key: string, code: number) {
      const run = byKey(key);
      if (!run) return;
      const others = mounted.some((other) => other !== run && other.doc);
      if (code !== NOT_CONNECTED && (code !== NOT_FOUND || others))
        return finish(run, { state: "changed", code: "load-failed" });
      setOnline(false, code === NOT_FOUND && !doubt ? DOUBT_MS : OFFLINE_MS);
      doubt = true;
      finish(run, { state: "offline" });
    },
    crashed(key: string) {
      const run = byKey(key);
      if (!run) return;
      if (options.android) crashAll();
      else crashOne(run);
    },
    /** Only true while the app is in front. Behind a system sheet or in the app switcher it is not. */
    setActive(next: boolean) {
      active = next;
      // Nobody saw what became of a press on its way, and it may still arrive.
      if (!active)
        for (const run of mounted)
          for (const { settle } of [...run.pending.values()]) settle("unknown");
      limiter.set({ active });
      advance();
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
