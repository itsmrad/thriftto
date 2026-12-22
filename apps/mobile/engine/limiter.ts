// For callers: a second page from `nested` is always a `read`, also under a cart job or a held ride. A user
// page or the 150 s timer can close it, and under a held ride it counts as a ride search while it is there, so
// keep it short. `become("held")` can close the page in the same call, for example when that ends a ride
// search: `stop` counts, not the `true`. Text a page gives, such as `opensAt`, is a store's own words: show
// it, but never act on it.

// shortcut: relative type import, until the app's package.json lists @thriftto/core.
import type { Adapter, Site } from "../../../packages/core/src/source.ts";

/** Every mounted store page counts: searching, idle, or on screen. */
export const PAGE_LIMIT = 3;
/** Only while a ride search runs. Other modes then start nothing. */
export const RIDE_PAGE_LIMIT = 4;
export const PAUSES_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;
/** Who asks a paused site again at once hears `refused` after this, then after twice as long, up to a minute. */
export const REFUSE_AGAIN_MS = 1_000;
/** Backstop for a read whose owner never released it. Owners have shorter deadlines. */
export const LOST_READ_MS = 150_000;

export type PageSource = Pick<Adapter, "id" | "mode" | "site">;

/**
 * - `read`: works in the background. It may be stopped for a page the user opens, and starts again later.
 * - `held`: finished and idle, kept for reuse. It is the first to go.
 * - `locked`: a running cart job or a held ride. It is never stopped.
 * - `searching`: a ride page that asked for a driver. It is never stopped, and it counts as a ride search.
 * - `user`: opened by the user. It starts at once, whatever the limit or a pause says.
 */
export type PageKind = "read" | "held" | "locked" | "searching" | "user";

export type PageOwner = {
  /** Mount the page now. Start its deadline here, not when it began to wait. */
  start: (page: Page) => void;
  /** Unmount the page now. With `again` it waits in line and `start` follows. */
  stop: (again: boolean) => void;
  /**
   * The site refused us lately. Nothing is mounted or waiting. This always comes in a later turn, so
   * asking again from inside it can't freeze the app. Whoever does hears back ever later.
   */
  refused: (retryAt: number) => void;
};

export type Page = {
  /** Gives the slot back, or leaves the line. Safe to call at any time, any number of times. */
  release: () => void;
  /**
   * Changes a mounted page in place. False: refused, so don't press anything or keep the page.
   * `locked` and `searching` close an idle or reading page on the same site first. They are refused
   * beside a locked one there, and when every slot but one is locked: tell the user, and start nothing.
   * Called inside a callback, that other page hears its `stop` only after the callback: press nothing until then.
   * A locked or searching page asked to be `user` stays as it is, which protects it more: true. With
   * `unlock` it does become `user`, in one step, so nothing can close it in between.
   */
  become: (kind: Exclude<PageKind, "read">, unlock?: boolean) => boolean;
  /** It isn't mounted: it waits for a slot, for its site, for the network or for the app to be in front. */
  waiting: () => boolean;
  /** It waits for ride pages. Once mounted: it can't be locked now, because of them. */
  behindRides: () => boolean;
  /** A second page this one needs, on the same site. It ends with this page and can't have its own. */
  nested: (owner: PageOwner) => Page;
};

type Ticket = {
  page: Page;
  source: PageSource;
  kind: PageKind;
  owner: PageOwner;
  order: number;
  parent?: Ticket;
  told?: boolean;
  /** Marks one mount, so a start queued for an earlier one is void. */
  turn?: object;
  quit?: boolean;
  timer?: unknown;
};

type Pause = { until: number; step: number };

function parsePauses(raw: string | null) {
  const pauses = new Map<string, Pause>();
  const value: unknown = JSON.parse(raw ?? "{}");
  if (!value || typeof value !== "object") return pauses;
  for (const [site, pause] of Object.entries(value)) {
    const { until, step } = (pause ?? {}) as Partial<Pause>;
    if (
      typeof step === "number" &&
      PAUSES_MS[step] &&
      typeof until === "number"
    )
      pauses.set(site, { until, step });
  }
  return pauses;
}

export function createLimiter(options: {
  storage: {
    read: () => Promise<string | null>;
    write: (value: string) => Promise<unknown>;
  };
  now?: () => number;
  timers?: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  };
}) {
  const now = options.now ?? Date.now;
  const timers = options.timers ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const mounted: Ticket[] = [];
  const waiting: Ticket[] = [];
  /** Asked for a paused site, and not told yet. */
  const refusing: Ticket[] = [];
  const answers = new Map<
    string,
    { next: number; gap: number; timer?: unknown }
  >();
  const calls: (() => void)[] = [];
  const pauses = new Map<string, Pause>();
  /** Good reads from before the saved pauses were there. They end those too. */
  const early = new Set<string>();
  let orders = 0;
  let calling = false;
  let loaded = false;
  let online = true;
  let active = true;

  const isRide = (ticket: Ticket) => ticket.source.mode === "rides";
  const isLocked = ({ kind }: Ticket) =>
    kind === "locked" || kind === "searching";
  /**
   * Fares being read, or a driver being looked for. A held ride alone is no search,
   * and neither are fares that wait for a held ride with the same company.
   */
  const searching = () =>
    mounted.some(
      (ticket) =>
        isRide(ticket) &&
        (ticket.kind === "read" || ticket.kind === "searching"),
    ) ||
    waiting.some(
      (ticket) =>
        isRide(ticket) &&
        ticket.kind === "read" &&
        rivalOf(ticket)?.kind !== "locked",
    );

  /** Three locked pages can outlive a ride search. The fourth slot then stays, so a user page can make room. */
  const limit = () =>
    searching()
      ? RIDE_PAGE_LIMIT
      : Math.max(PAGE_LIMIT, mounted.filter(isLocked).length + 1);

  /** One slot always stays free of locked pages. Three rides may be held, each with its own company. */
  function mayLock(ticket: Ticket) {
    if (isLocked(ticket) && mounted.includes(ticket)) return true;
    const locked = mounted.filter(isLocked);
    return (
      locked.length <
        (isRide(ticket) || searching() ? RIDE_PAGE_LIMIT : PAGE_LIMIT) - 1 &&
      (isRide(ticket) ||
        locked.filter((other) => !isRide(other)).length < PAGE_LIMIT - 1)
    );
  }

  function remove(ticket: Ticket) {
    for (const list of [mounted, waiting, refusing]) {
      const index = list.indexOf(ticket);
      if (index >= 0) list.splice(index, 1);
    }
    timers.clear(ticket.timer);
    for (const child of [...mounted, ...waiting, ...refusing])
      if (child.parent === ticket) stop(child, false);
  }

  function stop(ticket: Ticket, again: boolean) {
    const told = ticket.told;
    ticket.told = false;
    remove(ticket);
    if (again) waiting.push(ticket);
    // A waiting page that is dropped with its parent must hear it too.
    if (told || !again)
      calls.push(() => {
        if (!ticket.quit) ticket.owner.stop(again);
      });
  }

  /** A read goes back in line. An idle page or an older user page is over. */
  const evict = (ticket: Ticket) => stop(ticket, ticket.kind === "read");

  function watch(ticket: Ticket) {
    timers.clear(ticket.timer);
    if (ticket.kind !== "read") return;
    ticket.timer = timers.set(() => {
      stop(ticket, false);
      settle();
    }, LOST_READ_MS);
  }

  function mount(ticket: Ticket) {
    const index = waiting.indexOf(ticket);
    if (index >= 0) waiting.splice(index, 1);
    mounted.push(ticket);
    watch(ticket);
    // The others close first, so there is never one page too many. A held ride that starts can end
    // the search by it, when only fares from the same company were waiting.
    trim(ticket);
    const turn = {};
    ticket.turn = turn;
    calls.push(() => {
      if (ticket.turn !== turn || !mounted.includes(ticket)) return;
      // An owner told just before this one may have paused the site or gone offline.
      if (
        ticket.kind !== "user" &&
        (!mayStart() || pausedUntil(ticket.source.site))
      ) {
        stop(ticket, true);
        settle();
        return;
      }
      ticket.told = true;
      try {
        ticket.owner.start(ticket.page);
      } catch (error) {
        ticket.page.release();
        throw error;
      }
    });
  }

  /** Brings the count back to the limit after a page started or a ride search ended. */
  function trim(keep?: Ticket) {
    while (mounted.length > limit()) {
      const others = mounted.filter((ticket) => ticket !== keep);
      const victim =
        others.find((ticket) => ticket.kind === "held") ??
        others.findLast((ticket) => ticket.kind === "read") ??
        others
          .filter((ticket) => ticket.kind === "user")
          .sort((a, b) => a.order - b.order)[0];
      if (!victim) return;
      evict(victim);
    }
  }

  /** The page that closes for `ticket` when every slot is taken, if one should. */
  function giveWay(ticket: Ticket) {
    const reads = mounted.filter((other) => other.kind === "read");
    const held = mounted.find(
      (other) => other.kind === "held" && other !== ticket.parent,
    );
    if (held && (ticket.parent || !reads.length)) return held;
    // Reads that all wait for their own second page would wait for ever. The newest one starts over.
    const stalled = reads.filter((read) =>
      waiting.some((other) => other.parent === read),
    );
    if (!ticket.parent || !stalled.length || stalled.length < reads.length)
      return;
    const newest = stalled.reduce((a, b) => (a.order > b.order ? a : b));
    return newest === ticket.parent ? undefined : newest;
  }

  /** Another background page on the same site. There may be only one, besides a page's own nested one. */
  const rivalOf = (ticket: Ticket) =>
    mounted.find(
      (other) =>
        other !== ticket &&
        other.source.site === ticket.source.site &&
        other.kind !== "user" &&
        other !== ticket.parent &&
        other.parent !== ticket,
    );

  /** Takes one step towards starting the next page. False: nothing can start now. */
  function startNext() {
    const rank = ({ parent, kind }: Ticket) =>
      parent ? 0 : kind === "locked" ? 1 : 2;
    waiting.sort((a, b) => rank(a) - rank(b) || a.order - b.order);
    for (const ticket of waiting) {
      if (searching() && !isRide(ticket)) continue;
      if (ticket.kind === "locked" && !mayLock(ticket)) continue;
      const rival = rivalOf(ticket);
      if (rival && rival.kind !== "held") continue;
      const full = mounted.length >= limit();
      const gone = rival ?? (full ? giveWay(ticket) : undefined);
      if (full && !gone) continue;
      // Closing a page can end a ride search and lower the limit, so decide again after it.
      if (gone) evict(gone);
      else mount(ticket);
      return true;
    }
    return false;
  }

  // shortcut: a clock set forward ends a pause early, until phones give a time that survives a restart.
  function pausedUntil(site: string) {
    const pause = pauses.get(site);
    if (!pause) return;
    // A clock set back must not close a store for longer than its pause.
    const longest = now() + (PAUSES_MS[pause.step] as number);
    pause.until = Math.min(pause.until, longest);
    return pause.until > now() ? pause.until : undefined;
  }

  const mayStart = () => loaded && online && active;

  /** Nobody waits in line for a paused site, also not a read that was just put back. */
  function refuse() {
    let refused = false;
    for (const ticket of loaded ? [...waiting] : []) {
      const { site } = ticket.source;
      const until = pausedUntil(site);
      if (!until) continue;
      refused = true;
      remove(ticket);
      refusing.push(ticket);
      const answer = answers.get(site) ?? { next: 0, gap: 0 };
      answers.set(site, answer);
      if (answer.timer) continue;
      const early = answer.next - now();
      const wait = early > 0 ? Math.min(early, answer.gap, until - now()) : 0;
      answer.gap =
        early > 0 ? Math.min(answer.gap * 2, PAUSES_MS[0]) : REFUSE_AGAIN_MS;
      answer.timer = timers.set(() => tellRefused(site), wait);
    }
    return refused;
  }

  /** Everyone who asked for this site hears it at once. If the pause is over, they get in line instead. */
  function tellRefused(site: string) {
    const answer = answers.get(site);
    if (!answer?.timer) return;
    timers.clear(answer.timer);
    answer.timer = undefined;
    answer.next = now() + answer.gap;
    const until = pausedUntil(site);
    for (const ticket of refusing.filter(
      ({ source }) => source.site === site,
    )) {
      remove(ticket);
      if (!until) waiting.push(ticket);
      else
        calls.push(() => {
          if (!ticket.quit) ticket.owner.refused(until);
        });
    }
    settle();
  }

  /** All state changes come first and owners hear about them after, so an owner may call back in. */
  function settle() {
    // Each step can change the limit or put a read back in line, so all three run until nothing changes.
    do trim();
    while (refuse() || (mayStart() && startNext()));
    if (calling) return;
    calling = true;
    for (let call = calls.shift(); call; call = calls.shift())
      try {
        call();
      } catch (error) {
        // One broken owner must not stop the others.
        console.error("Page owner failed", error);
      }
    calling = false;
  }

  function request(
    source: PageSource,
    kind: PageKind,
    owner: PageOwner,
    parent?: Ticket,
  ) {
    const ticket: Ticket = {
      source,
      kind,
      owner,
      order: orders++,
      ...(parent && { parent }),
      page: {
        release() {
          if (ticket.quit) return;
          ticket.quit = true;
          remove(ticket);
          settle();
        },
        become(next, unlock = false) {
          // A nested page ends with its parent, so it can't promise to stay.
          // An owner still to be told `stop` and then `start` has nothing to keep.
          if (!mounted.includes(ticket) || !ticket.told || ticket.parent)
            return false;
          // A cart job or ride the user looks at stays locked.
          if (isLocked(ticket) && next === "user" && !unlock) return true;
          if (next === "searching" && !isRide(ticket)) return false;
          const locks = next === "locked" || next === "searching";
          if (locks && !mayLock(ticket)) return false;
          const rival = next === "user" ? undefined : rivalOf(ticket);
          if (rival && (!locks || isLocked(rival))) return false;
          if (rival) evict(rival);
          ticket.kind = next;
          // Now it is the user's newest page, so an older one makes room first.
          if (next === "user") ticket.order = orders++;
          watch(ticket);
          settle();
          return true;
        },
        waiting: () => waiting.includes(ticket),
        behindRides() {
          if (isRide(ticket)) return false;
          const up = mounted.includes(ticket);
          if (!up && !waiting.includes(ticket)) return false;
          if (!up && searching()) return true;
          const locked = mounted.filter(isLocked);
          return (
            (up || ticket.kind === "locked") &&
            !mayLock(ticket) &&
            locked.some(isRide) &&
            locked.filter((other) => !isRide(other)).length < PAGE_LIMIT - 1
          );
        },
        nested: (inner) => request(source, "read", inner, ticket),
      },
    };
    if (parent && (parent.parent || !parent.told || !mounted.includes(parent)))
      stop(ticket, false);
    else if (kind === "user") mount(ticket);
    else waiting.push(ticket);
    settle();
    return ticket.page;
  }

  function save() {
    saving = saving
      .then(() =>
        options.storage.write(JSON.stringify(Object.fromEntries(pauses))),
      )
      .catch(() => {});
  }

  // Saves wait for this, so an early refusal can't wipe the pauses still being read.
  let saving: Promise<unknown> = options.storage
    .read()
    .then((raw) => {
      for (const [site, saved] of parsePauses(raw)) {
        if (early.has(site)) continue;
        const { until, step } = pauses.get(site) ?? saved;
        pauses.set(site, {
          until: Math.max(until, saved.until),
          step: Math.max(step, saved.step),
        });
      }
    })
    .catch(() => {})
    .then(() => {
      loaded = true;
      settle();
    });

  return {
    /** `held` and `searching` come later, with the page's `become`. */
    acquire: (
      source: PageSource,
      kind: "read" | "locked" | "user",
      owner: PageOwner,
    ) => request(source, kind, owner),
    /** Only for a real refusal: 403, 429 or a bot check. Never for a changed page or a timeout. */
    pause(site: Site) {
      const running = pausedUntil(site);
      if (running) return running;
      const last = pauses.get(site)?.step ?? -1;
      const step = Math.min(last + 1, PAUSES_MS.length - 1);
      const until = now() + (PAUSES_MS[step] as number);
      pauses.set(site, { until, step });
      save();
      settle();
      return until;
    },
    /** A good read ends the pause and starts the next one at the shortest step. */
    good(site: Site) {
      if (!loaded) early.add(site);
      if (pauses.delete(site) || !loaded) save();
      tellRefused(site);
    },
    pausedUntil: (site: Site) => pausedUntil(site),
    /** Offline or in the background, nothing starts except a page the user opens. */
    set(state: { online?: boolean; active?: boolean }) {
      online = state.online ?? online;
      active = state.active ?? active;
      settle();
    },
    /** Mounted pages in the order they started, then waiting ones. */
    pages: () => [
      ...mounted.map(({ source, kind }) => ({
        source: source.id,
        kind,
        mounted: true,
      })),
      ...[...waiting, ...refusing].map(({ source, kind }) => ({
        source: source.id,
        kind,
        mounted: false,
      })),
    ],
  };
}

export type Limiter = ReturnType<typeof createLimiter>;
