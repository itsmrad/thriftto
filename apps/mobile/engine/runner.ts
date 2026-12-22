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
/** iOS "not connected" and Android "host lookup failed". */
const OFFLINE_CODES = [-1009, -2];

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
 * `behind-rides`: nothing was pressed, because ride pages hold the slots. The same id may be used again
 * once one of them ends. Only the user ends a ride.
 */
export type CommandResult = "accepted" | "refused" | "unknown" | "behind-rides";

export type OpenPage = {
  /** Presses one of the page's named buttons, once per id. It is never repeated. */
  run: (command: { id: string; name: string }) => Promise<CommandResult>;
  /** Raises this same page for the user, or loads it again if it is gone. `false` hides it. */
  show: (visible?: boolean) => void;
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
  ask?: string | undefined;
  token: string;
  mountedAt: number;
  timer?: unknown;
  answered: boolean;
  closed: boolean;
  shown: boolean;
  locked: boolean;
  pressed: boolean;
  reloaded: boolean;
  seen: string[];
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

  const iso = () => new Date(now()).toISOString();

  function changed() {
    snapshot = mounted.map((run) => {
      const setup: PageSetup = {
        token: run.token,
        waitMs: Math.max(1_000, run.job.timeoutMs - 1_000),
        seen: run.seen,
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
    run.mountedAt = now();
    mounted.push(run);
    if (!run.shown && !run.answered)
      run.timer = timers.set(
        () => finish(run, { state: "timeout" }),
        run.job.timeoutMs,
      );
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
        } else if (run.answered) lose(run);
        else finish(run, { state: "timeout" });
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

  /** A page that already gave its result is gone, and nobody asked for that. */
  function lose(run: Run) {
    release(run);
    if (run.gone) tell(run.gone);
    advance();
  }

  function finish(run: Run, read: Read<unknown>) {
    if (run.answered || run.closed) return;
    run.answered = true;
    timers.clear(run.timer);
    if (read.state === "ok" || read.state === "empty")
      limiter.good(run.adapter.site);
    const useful = ["ok", "empty", "needs-user"].includes(read.state);
    const stays =
      run.key &&
      (run.shown ||
        run.locked ||
        (useful && run.job.keep !== "once" && run.slot?.become("held")));
    if (!stays) release(run);
    tell(() => run.on(read));
    advance();
  }

  function queue(run: Run) {
    if (!recovery) return acquire(run, "read");
    recovery.line.push(run);
    advance();
  }

  function advance() {
    if (!recovery) return;
    const { current, line } = recovery;
    if (current?.owner && !current.answered) return;
    recovery.current = line.shift();
    if (recovery.current) acquire(recovery.current, "read");
    else recovery = undefined;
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
    release(run);
    finish(run, { state: "changed", code: "page-crashed" });
    if (run.pressed && run.gone) tell(run.gone);
  }

  function crashAll() {
    const last = mounted.at(-1);
    const again = !!recovery;
    const waiting = [...queued];
    const dead = [...mounted];
    // Nothing may start while the dead pages give their slots back.
    recovery ??= { line: [] };
    const { line } = recovery;
    recovery.current = undefined;
    for (const run of waiting) release(run);
    const back: Run[] = [];
    const lost: Run[] = [];
    for (const run of dead) {
      if (run.shown || run.pressed || run.answered) lost.push(run);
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
        answered: false,
        closed: false,
        shown: false,
        locked: false,
        pressed: false,
        reloaded: false,
        seen: [],
        pending: new Map(),
      };
      if (onHost(job.url, adapter.hosts)) queue(run);
      else finish(run, { state: "changed", code: "wrong-address" });

      function become(kind: "held" | "locked" | "searching") {
        if (!run.key || !run.slot?.become(kind)) return false;
        run.locked = kind !== "held";
        // A locked page has no deadline: a ride can take long.
        if (run.locked) timers.clear(run.timer);
        notify();
        return true;
      }
      return {
        become,
        behindRides: () => !!run.slot?.behindRides(),
        async run({ id, name }) {
          // The caller may be inside one of our callbacks. Only after it has every page that must close
          // for this one been told, so nothing is pressed before that.
          await undefined;
          const { doc } = run;
          if (!doc || run.seen.includes(id)) return "refused";
          if (!run.locked && !become("locked"))
            return run.slot?.behindRides() ? "behind-rides" : "refused";
          run.seen = [...run.seen, id];
          run.pressed = true;
          return new Promise((resolve) => {
            const timer = timers.set(() => settle("unknown"), COMMAND_MS);
            const settle = (result: CommandResult) => {
              timers.clear(timer);
              run.pending.delete(id);
              resolve(result);
            };
            run.pending.set(id, { doc, settle });
            // A page that loads again must know this id too.
            changed();
            sendTo(run, { id, name });
          });
        },
        show(visible = true) {
          if (run.closed || visible === run.shown) return;
          if (!visible) {
            if (!run.locked && !run.slot?.become("held")) return lose(run);
            run.shown = false;
            return changed();
          }
          if (run.key && run.slot?.become("user")) {
            timers.clear(run.timer);
            run.shown = true;
            return changed();
          }
          release(run);
          if (recovery)
            recovery.line = recovery.line.filter((other) => other !== run);
          run.shown = true;
          run.reloaded = false;
          acquire(run, "user");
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
      if (url === "about:blank" || url === "about:srcdoc") return true;
      if (topFrame === false)
        return onHost(url, [...run.adapter.hosts, ...run.adapter.frames]);
      if (onHost(url, run.adapter.hosts)) return true;
      // An app link is only refused. Leaving for another site ends a read.
      if (/^https?:/i.test(url) && !run.shown)
        finish(run, { state: "changed", code: "other-site" });
      return false;
    },
    /** A new document, or on Android perhaps the same one at a new address. */
    started(key: string) {
      const run = byKey(key);
      if (!run) return;
      if (options.android) return identify(run);
      // iOS says it while the old document still runs, so that one isn't asked.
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
        } else if (message.doc !== run.doc) identify(run);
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
      if ("answer" in message && !run.answered) answer(run, message.answer);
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
      if (!OFFLINE_CODES.includes(code))
        return finish(run, { state: "changed", code: "load-failed" });
      limiter.set({ online: false });
      timers.set(() => limiter.set({ online: true }), OFFLINE_MS);
      finish(run, { state: "offline" });
    },
    crashed(key: string) {
      const run = byKey(key);
      if (!run) return;
      if (options.android) crashAll();
      else crashOne(run);
    },
    setActive: (active: boolean) => limiter.set({ active }),
  };
}

export type Engine = ReturnType<typeof createEngine>;
