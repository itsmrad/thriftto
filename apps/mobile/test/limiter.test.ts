import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLimiter,
  LOST_READ_MS,
  PAGE_LIMIT,
  type Page,
  type PageKind,
  type PageSource,
  RIDE_PAGE_LIMIT,
} from "../engine/limiter.ts";

const S = {
  blinkit: { id: "blinkit", mode: "groceries", site: "blinkit" },
  zepto: { id: "zepto", mode: "groceries", site: "zepto" },
  instamart: { id: "instamart", mode: "groceries", site: "swiggy" },
  bigbasket: { id: "bigbasket", mode: "groceries", site: "bigbasket" },
  jiomart: { id: "jiomart", mode: "groceries", site: "jiomart" },
  now: { id: "amazon-now", mode: "groceries", site: "amazon" },
  amazon: { id: "amazon", mode: "shopping", site: "amazon" },
  minutes: { id: "flipkart-minutes", mode: "groceries", site: "flipkart" },
  uber: { id: "uber", mode: "rides", site: "uber" },
  ola: { id: "ola", mode: "rides", site: "ola" },
  rapido: { id: "rapido", mode: "rides", site: "rapido" },
  swiggy: { id: "swiggy", mode: "food", site: "swiggy" },
} as const satisfies Record<string, PageSource>;

const FIRST_SEED = Number(process.env.FIRST_SEED ?? 1);
const SEEDS = Number(process.env.SEEDS ?? 400);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function clock() {
  let time = 1_000_000;
  let next = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => time,
    timers: {
      set(fn: () => void, ms: number) {
        timers.set(++next, { at: time + ms, fn });
        return next;
      },
      clear: (handle: unknown) => void timers.delete(handle as number),
    },
    pending: () => timers.size,
    /** Someone sets the phone's clock back. Timers don't notice. */
    back(ms: number) {
      time -= ms;
      for (const timer of timers.values()) timer.at -= ms;
    },
    advance(ms: number) {
      const end = time + ms;
      for (;;) {
        const due = [...timers]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        time = due[1].at;
        due[1].fn();
      }
      time = end;
    },
  };
}

function disk(value: string | null = null) {
  return {
    value,
    async read() {
      return this.value;
    },
    async write(next: string) {
      this.value = next;
    },
  };
}

async function setup(storage = disk(), time = clock()) {
  const limiter = createLimiter({
    storage,
    now: time.now,
    timers: time.timers,
  });
  await flush();
  const log: string[] = [];
  const open = (
    name: string,
    source: PageSource,
    kind: "read" | "locked" | "user" = "read",
    inside?: Page,
  ) => {
    const owner = {
      start: () => void log.push(`+${name}`),
      stop: (again: boolean) =>
        void log.push(`${again ? "again" : "stop"} ${name}`),
      refused: () => void log.push(`refused ${name}`),
    };
    return inside ? inside.nested(owner) : limiter.acquire(source, kind, owner);
  };
  const take = () => log.splice(0).join(", ");
  return { limiter, open, take, time, storage };
}

test("three pages at most, and the next in line starts on each release", async () => {
  const { open, take, limiter } = await setup();
  const first = open("a", S.blinkit);
  open("b", S.zepto);
  open("c", S.bigbasket);
  open("d", S.jiomart);
  open("e", S.minutes);
  assert.equal(take(), "+a, +b, +c");
  first.release();
  first.release();
  first.release();
  assert.equal(take(), "+d");
  assert.equal(limiter.pages().filter((page) => page.mounted).length, 3);
  assert.deepEqual(limiter.pages().at(-1), {
    source: "flipkart-minutes",
    kind: "read",
    mounted: false,
  });
});

test("a held Instamart page counts, so two searches run beside it", async () => {
  const { open, take } = await setup();
  const listing = open("instamart", S.instamart);
  assert.equal(listing.become("held"), true);
  open("a", S.blinkit);
  open("b", S.zepto);
  open("c", S.bigbasket);
  assert.equal(take(), "+instamart, +a, +b");
  // The cart reuses the held page in place, and nothing may close it then.
  assert.equal(listing.become("locked"), true);
  open("user", S.jiomart, "user");
  assert.equal(take(), "again b, +user");
});

test("one background page per site, and an idle one makes room", async () => {
  const { open, take } = await setup();
  const now = open("now", S.now);
  open("amazon", S.amazon);
  open("a", S.blinkit);
  assert.equal(take(), "+now, +a");
  now.release();
  assert.equal(take(), "+amazon");
  const listing = open("listing", S.instamart);
  listing.become("held");
  open("cart", S.instamart, "locked");
  assert.equal(take(), "+listing, stop listing, +cart");
  assert.equal(listing.become("locked"), false);
  open("food", S.swiggy);
  assert.equal(take(), "");
});

test("idle pages alone never keep a search waiting", async () => {
  const { open, take } = await setup();
  for (const source of [S.instamart, S.blinkit, S.zepto])
    open(source.id, source).become("held");
  open("a", S.bigbasket);
  assert.equal(take(), "+instamart, +blinkit, +zepto, stop instamart, +a");
});

test("a user page starts at once: idle first, then the newest read, never a locked one", async () => {
  const { open, take } = await setup();
  const cart = open("cart", S.blinkit, "locked");
  const old = open("old", S.zepto);
  open("idle", S.instamart).become("held");
  take();
  const one = open("one", S.jiomart, "user");
  assert.equal(take(), "stop idle, +one");
  open("two", S.bigbasket, "user");
  assert.equal(take(), "again old, +two");
  open("three", S.minutes, "user");
  assert.equal(take(), "stop one, +three");
  assert.equal(one.become("held"), false);
  cart.release();
  assert.equal(take(), "+old");
  old.release();
});

test("locked pages always leave one slot, in every mode", async () => {
  const { open, take } = await setup();
  const carts = [S.blinkit, S.zepto, S.bigbasket].map((source) =>
    open(source.id, source, "locked"),
  );
  assert.equal(take(), "+blinkit, +zepto");
  const listing = open("listing", S.instamart);
  assert.equal(listing.become("locked"), false);
  open("user", S.jiomart, "user");
  assert.equal(take(), "+listing, again listing, +user");
  carts[0]?.release();
  assert.equal(take(), "+bigbasket");
});

test("a ride search gets a fourth page and other modes start nothing", async () => {
  const { open, take, limiter } = await setup();
  for (const source of [S.blinkit, S.zepto, S.bigbasket])
    open(source.id, source);
  take();
  const rides = [S.uber, S.ola, S.rapido].map((source) =>
    open(source.id, source),
  );
  open("jiomart", S.jiomart);
  assert.equal(take(), "+uber");
  assert.equal(limiter.pages().filter((page) => page.mounted).length, 4);
  assert.equal(rides[0]?.become("locked"), true);
  open("user", S.minutes, "user");
  assert.equal(take(), "again bigbasket, +user");
  for (const ride of rides) ride.release();
  assert.equal(take(), "+ola, +rapido");
  assert.equal(limiter.pages().filter((page) => page.mounted).length, 3);
});

test("held rides survive a user page and the end of a search", async () => {
  const { open, take } = await setup();
  const rides = [S.uber, S.ola, S.rapido].map((source) =>
    open(source.id, source),
  );
  for (const ride of rides) assert.equal(ride.become("locked"), true);
  take();
  // Three held rides are no search any more, but a user page can still make room.
  // Showing a held ride keeps it locked.
  assert.equal(rides[0]?.become("user"), true);
  open("one", S.blinkit, "user");
  open("two", S.zepto, "user");
  assert.equal(take(), "+one, stop one, +two");
});

test("other modes wait for a ride search, not for a ride", async () => {
  const { open, take, limiter } = await setup();
  const up = () => limiter.pages().filter((page) => page.mounted).length;
  const rides = [S.uber, S.ola, S.rapido].map((source) =>
    open(source.id, source),
  );
  for (const ride of rides) assert.equal(ride.become("searching"), true);
  open("a", S.blinkit);
  open("b", S.zepto);
  assert.equal(take(), "+uber, +ola, +rapido");
  open("user", S.jiomart, "user").release();
  assert.equal(take(), "+user");
  // One driver is found and the other two are cancelled.
  assert.equal(rides[0]?.become("locked"), true);
  rides[1]?.release();
  assert.equal(take(), "");
  rides[2]?.release();
  assert.equal(take(), "+a, +b");
  assert.equal(up(), 3);
  // The driver cancelled and the company looks again: what runs may finish, nothing new starts.
  assert.equal(rides[0]?.become("searching"), true);
  open("c", S.bigbasket);
  assert.equal(take(), "");
  rides[0]?.release();
  assert.equal(take(), "+c");
});

test("three rides that all found a driver keep the fourth slot for the rest", async () => {
  const { open, take, limiter } = await setup();
  const rides = [S.uber, S.ola, S.rapido].map((source) =>
    open(source.id, source),
  );
  for (const ride of rides) ride.become("searching");
  for (const ride of rides) assert.equal(ride.become("locked"), true);
  open("a", S.blinkit);
  open("b", S.zepto);
  assert.equal(take(), "+uber, +ola, +rapido, +a");
  open("user", S.jiomart, "user").release();
  assert.equal(take(), "again a, +user, +a");
  rides[0]?.release();
  assert.equal(limiter.pages().filter((page) => page.mounted).length, 3);
  assert.equal(take(), "");
  const cart = open("cart", S.instamart);
  assert.equal(cart.become("searching"), false);
});

test("closing an idle page that ends a ride search doesn't let one page too many in", async () => {
  const { open, take, limiter } = await setup();
  const fares = open("fares", S.uber);
  for (const source of [S.blinkit, S.zepto, S.bigbasket])
    open(source.id, source, "user");
  open("second", S.uber, "read", fares);
  open("ride", S.uber, "locked");
  assert.equal(take(), "+fares, +blinkit, +zepto, +bigbasket");
  assert.equal(fares.become("held"), true);
  assert.equal(take(), "stop second, stop fares");
  assert.equal(limiter.pages().filter((page) => page.mounted).length, 3);
});

test("a first run: an open Instamart page and other stores' setup beside it", async () => {
  const { open, take } = await setup();
  const visible = open("instamart", S.instamart, "user");
  open("a", S.blinkit);
  open("b", S.bigbasket);
  open("c", S.jiomart);
  assert.equal(take(), "+instamart, +a, +b");
  // Its own price check needs a second page while every slot is taken.
  const check = open("check", S.instamart, "read", visible);
  assert.equal(take(), "");
  assert.equal(check.become("held"), false);
  visible.release();
  assert.equal(take(), "stop check, +c");
});

test("pages that all need a second page don't wait for each other for ever", async () => {
  const { open, take } = await setup();
  const parents = [S.blinkit, S.zepto, S.bigbasket].map((source) =>
    open(source.id, source),
  );
  take();
  const children = parents.map((parent, index) =>
    open(`child${index}`, S.blinkit, "read", parent),
  );
  assert.equal(take(), "stop child2, again bigbasket, +child0");
  children[0]?.release();
  assert.equal(take(), "+child1");
  children[1]?.release();
  assert.equal(take(), "+bigbasket");
});

test("a user page can't turn into a second background page on its site", async () => {
  const { open, take } = await setup();
  const user = open("user", S.amazon, "user");
  const now = open("now", S.now);
  assert.equal(take(), "+user, +now");
  assert.equal(user.become("held"), false);
  now.release();
  assert.equal(user.become("held"), true);
});

test("a page the user is on can always be locked beside an idle or reading one on its site", async () => {
  for (const kind of ["locked", "searching"] as const)
    for (const idle of [false, true]) {
      const { open, take } = await setup();
      const fares = open("fares", S.uber);
      if (idle) fares.become("held");
      const user = open("user", S.uber, "user");
      assert.equal(user.become(kind), true);
      assert.equal(
        take(),
        `+fares, +user, ${idle ? "stop fares" : "again fares"}`,
      );
      for (const source of [S.blinkit, S.zepto, S.bigbasket])
        open(source.id, source, "user");
      assert.ok(!take().includes("stop user"));
      // A locked page on the site is never closed for another one.
      const second = open("second", S.uber, "user");
      assert.equal(second.become(kind), false);
    }
});

test("three rides can be held in any order, also without a search", async () => {
  for (const kind of ["locked", "searching"] as const) {
    const { open, take } = await setup();
    for (const source of [S.uber, S.ola])
      assert.equal(open(source.id, source, "user").become("locked"), true);
    const third = open("rapido", S.rapido, "user");
    assert.equal(third.become(kind), true);
    open("one", S.blinkit, "user");
    open("two", S.zepto, "user");
    assert.equal(take(), "+uber, +ola, +rapido, +one, stop one, +two");
  }
});

test("fares that wait for a held ride with the same company stop nobody", async () => {
  const { open, take } = await setup();
  const ride = open("ride", S.uber);
  ride.become("locked");
  open("fares", S.uber);
  open("a", S.zepto);
  open("cart", S.blinkit, "locked");
  assert.equal(take(), "+ride, +a, +cart");
  // Fares from another company are a search.
  const other = open("other", S.ola);
  open("b", S.bigbasket);
  assert.equal(take(), "+other");
  other.release();
  assert.equal(take(), "");
  ride.release();
  assert.equal(take(), "+fares");
});

test("reopening the ride screen during a held ride stops no other mode", async () => {
  const { open, take, time, limiter } = await setup();
  const rides = [S.uber, S.ola, S.rapido].map((source) =>
    open(source.id, source),
  );
  assert.equal(rides[0]?.become("searching"), true);
  assert.equal(rides[0]?.become("locked"), true);
  rides[1]?.release();
  rides[2]?.release();
  open("before", S.blinkit).release();
  take();
  open("fares", S.uber);
  open("other", S.ola).release();
  open("a", S.zepto);
  open("cart", S.bigbasket, "locked");
  assert.equal(take(), "+other, +a, +cart");
  time.advance(45 * 60_000);
  assert.deepEqual(
    limiter.pages().map(({ source, mounted }) => [source, mounted]),
    [
      ["uber", true],
      ["bigbasket", true],
      ["uber", false],
    ],
  );
});

test("a read put back in line during a pause is refused, not kept waiting", async () => {
  const { open, take, limiter, time } = await setup();
  for (const source of [S.blinkit, S.zepto, S.bigbasket])
    open(source.id, source);
  const fares = open("fares", S.uber);
  take();
  limiter.pause("bigbasket");
  assert.equal(fares.become("user"), true);
  time.advance(0);
  assert.equal(take(), "again bigbasket, refused bigbasket");
  assert.equal(limiter.pages().length, 3);
});

test("a page that becomes the user's is never the one that makes room", async () => {
  const { open, take } = await setup();
  open("a", S.blinkit, "locked");
  open("b", S.zepto, "locked");
  const fares = open("fares", S.uber);
  open("older", S.jiomart, "user");
  take();
  assert.equal(fares.become("user"), true);
  assert.equal(take(), "stop older");
  assert.equal(fares.become("held"), true);
});

test("a held ride that starts closes the user's oldest page, not the one just opened", async () => {
  const { open, take, limiter } = await setup();
  const fares = open("fares", S.uber);
  open("one", S.blinkit, "user");
  open("two", S.zepto, "user");
  limiter.set({ online: false });
  open("again", S.uber);
  open("ride", S.uber, "locked");
  take();
  assert.equal(fares.become("user"), true);
  limiter.set({ online: true });
  assert.equal(take(), "stop one, +ride");
});

test("a cart job knows when it waits for rides, and when only for other carts", async () => {
  const { open, take } = await setup();
  const rides = [S.uber, S.ola].map((source) => open(source.id, source));
  for (const ride of rides) ride.become("locked");
  const read = open("read", S.blinkit);
  assert.equal(read.behindRides(), true);
  const cart = open("cart", S.zepto, "locked");
  assert.equal(cart.behindRides(), true);
  assert.equal(rides[0]?.behindRides(), false);
  rides[0]?.release();
  assert.equal(take(), "+uber, +ola, +read, +cart");
  assert.equal(cart.behindRides(), false);
  rides[1]?.release();
  open("second", S.jiomart, "locked");
  const third = open("third", S.bigbasket, "locked");
  assert.equal(take(), "+second");
  assert.equal(third.behindRides(), false);
  read.release();
  // A ride search holds every waiting page back.
  open("fares", S.uber);
  assert.equal(third.behindRides(), true);
  third.release();
  assert.equal(third.behindRides(), false);
});

test("a start left over from an earlier turn never runs before the page it replaces has stopped", async () => {
  const { open, take, limiter } = await setup();
  const old = open("old", S.blinkit);
  limiter.set({ online: false });
  open("read", S.zepto);
  take();
  limiter.acquire(S.jiomart, "user", {
    start: () => {
      // The read gets a slot, loses it to a user page, and gets the old page's slot, all before it is told.
      limiter.set({ online: true });
      open("user", S.minutes, "user");
      old.become("held");
    },
    stop() {},
    refused() {},
  });
  assert.equal(take(), "+user, stop old, +read");
});

test("a background page doesn't start when an owner just paused its site or went offline", async () => {
  for (const offline of [false, true]) {
    const { open, take, limiter, time } = await setup();
    limiter.set({ online: false });
    limiter.acquire(S.blinkit, "read", {
      start: (page) => {
        if (offline) limiter.set({ online: false });
        else limiter.pause("zepto");
        // With a slot free for the user's page, nothing else pushes the read out.
        page.release();
        open("user", S.zepto, "user");
      },
      stop() {},
      refused() {},
    });
    open("read", S.zepto);
    open("cart", S.bigbasket, "locked");
    limiter.set({ online: true });
    time.advance(0);
    // The cart job was told first. After that only the user's page may start.
    assert.equal(
      take(),
      offline ? "+cart, +user" : "+cart, +user, refused read",
    );
    limiter.set({ online: true });
    assert.equal(take(), offline ? "+read" : "");
  }
});

test("asking again and again for a paused site can't freeze the app, and ends with the pause", async () => {
  for (const wait of [false, true]) {
    const { limiter, time, open, take } = await setup();
    for (const [step, most] of [
      [0, 6],
      [1, 11],
      [2, 40],
    ] as const) {
      const until = limiter.pause("zepto");
      let refused = 0;
      let started: number | undefined;
      const ask = () =>
        void limiter.acquire(S.zepto, "read", {
          start: (page) => {
            started = time.now();
            page.release();
          },
          stop() {},
          refused: () => {
            refused++;
            assert.ok(refused <= most, `${refused} refusals in step ${step}`);
            if (wait) void Promise.resolve().then(ask);
            else ask();
          },
        });
      ask();
      await flush();
      assert.equal(refused, 0);
      time.advance(0);
      await flush();
      // The first answer comes at once. A loop that goes on into the next pause keeps its longer wait.
      if (step === 0) assert.equal(refused, 1);
      while (started === undefined && time.now() < until) {
        time.advance(500);
        await flush();
      }
      assert.equal(started, until);
      assert.ok(refused > 3, `${refused} refusals in step ${step}`);
    }
    // Someone who waits a little hears at once each time.
    limiter.pause("zepto");
    for (let round = 0; round < 5; round++) {
      time.advance(60_000);
      open("patient", S.zepto);
      time.advance(0);
      assert.equal(take(), "refused patient");
    }
    // A good read helps whoever still waits for an answer.
    open("late", S.zepto);
    limiter.good("zepto");
    assert.equal(take(), "+late");
  }
});

test("a held ride that ends the search as it starts leaves three pages", async () => {
  const { open, take, limiter } = await setup();
  for (const source of [S.blinkit, S.zepto, S.bigbasket])
    open(source.id, source);
  limiter.set({ online: false });
  open("fares", S.uber);
  open("ride", S.uber, "locked");
  take();
  limiter.set({ online: true });
  assert.equal(take(), "again bigbasket, +ride");
  assert.equal(limiter.pages().filter((page) => page.mounted).length, 3);
});

test("a page about to be stopped can't be locked or get a second page", async () => {
  const { open, take, limiter } = await setup();
  open("a", S.blinkit);
  open("b", S.zepto);
  const read = open("read", S.bigbasket);
  take();
  let locked: boolean | undefined;
  limiter.acquire(S.jiomart, "user", {
    start: (page) => {
      page.release();
      locked = read.become("locked");
      open("child", S.bigbasket, "read", read);
    },
    stop() {},
    refused() {},
  });
  assert.equal(locked, false);
  assert.equal(take(), "again read, +read, stop child");
  assert.equal(read.become("locked"), true);
});

test("a read that waits for its own second page makes room for the user's", async () => {
  const { open, take } = await setup();
  open("ride", S.uber).become("locked");
  const user = open("user", S.instamart, "user");
  const read = open("read", S.blinkit);
  open("second", S.blinkit, "read", read);
  assert.equal(take(), "+ride, +user, +read");
  const check = open("check", S.instamart, "read", user);
  assert.equal(take(), "stop second, again read, +check");
  check.release();
  assert.equal(take(), "+read");
  open("second", S.blinkit, "read", read);
  assert.equal(take(), "");
});

test("a nested page ends with its parent, and needs a mounted one", async () => {
  const { open, take } = await setup();
  const parent = open("parent", S.blinkit);
  open("child", S.blinkit, "read", parent);
  assert.equal(take(), "+parent, +child");
  parent.release();
  assert.equal(take(), "stop child");
  open("late", S.blinkit, "read", parent);
  assert.equal(take(), "stop late");
  const other = open("other", S.blinkit);
  const child = open("child", S.blinkit, "read", other);
  open("deeper", S.blinkit, "read", child);
  assert.equal(take(), "+other, +child, stop deeper");
});

test("a pause refuses background pages of the whole site, not a user page or another site", async () => {
  const { open, take, limiter, time } = await setup();
  const now = open("now", S.now);
  open("amazon", S.amazon);
  take();
  const until = limiter.pause("amazon");
  assert.equal(until, time.now() + 60_000);
  assert.equal(take(), "");
  time.advance(0);
  assert.equal(take(), "refused amazon");
  now.release();
  open("again", S.now);
  open("a", S.blinkit);
  open("user", S.now, "user");
  time.advance(1_000);
  assert.equal(take(), "+a, +user, refused again");
  time.advance(60_000);
  open("later", S.amazon);
  assert.equal(take(), "+later");
});

test("pauses grow, don't grow twice for one refusal, and a good read resets them", async () => {
  const { limiter, time } = await setup();
  const pause = () => limiter.pause("zepto") - time.now();
  assert.equal(pause(), 60_000);
  assert.equal(pause(), 60_000);
  for (const ms of [5 * 60_000, 30 * 60_000, 30 * 60_000]) {
    time.advance(30 * 60_000);
    assert.equal(pause(), ms);
  }
  limiter.good("zepto");
  assert.equal(limiter.pausedUntil("zepto"), undefined);
  assert.equal(pause(), 60_000);
});

test("a pause and its step survive a restart, and nothing starts before they are read", async () => {
  const time = clock();
  const storage = disk();
  const before = await setup(storage, time);
  before.limiter.pause("swiggy");
  await flush();
  let answer = (_: string | null) => {};
  const slow = {
    ...storage,
    read: () =>
      new Promise<string | null>((resolve) => {
        answer = resolve;
      }),
  };
  const after = await setup(slow, time);
  after.open("instamart", S.instamart);
  after.open("a", S.blinkit);
  after.open("user", S.instamart, "user");
  assert.equal(after.take(), "+user");
  answer(storage.value);
  await flush();
  time.advance(0);
  assert.equal(after.take(), "+a, refused instamart");
  time.advance(60_000);
  assert.equal(after.limiter.pause("swiggy") - time.now(), 5 * 60_000);
});

test("a refusal before the saved pauses are read keeps them all", async () => {
  const time = clock();
  const saved = (step: number, minutes: number) => ({
    until: time.now() + minutes * 60_000,
    step,
  });
  const storage = disk(
    JSON.stringify({ swiggy: saved(2, 25), amazon: saved(2, 25) }),
  );
  const limiter = createLimiter({ storage, ...time });
  limiter.pause("swiggy");
  limiter.pause("zepto");
  await flush();
  for (const { pausedUntil } of [
    limiter,
    (await setup(disk(storage.value), time)).limiter,
  ]) {
    assert.equal(pausedUntil("swiggy"), time.now() + 25 * 60_000);
    assert.equal(pausedUntil("amazon"), time.now() + 25 * 60_000);
    assert.equal(pausedUntil("zepto"), time.now() + 60_000);
  }
});

test("a good read or a refusal before the saved pauses are read counts", async () => {
  const time = clock();
  const until = time.now() + 60_000;
  const storage = disk(
    JSON.stringify({
      zepto: { until: time.now() - 1, step: 1 },
      blinkit: { until, step: 1 },
      swiggy: { until, step: 0 },
    }),
  );
  const limiter = createLimiter({ storage, ...time });
  limiter.good("blinkit");
  limiter.pause("zepto");
  await flush();
  assert.equal(limiter.pausedUntil("blinkit"), undefined);
  assert.equal(limiter.pausedUntil("zepto"), time.now() + 60_000);
  assert.deepEqual(Object.keys(JSON.parse(storage.value ?? "")).sort(), [
    "swiggy",
    "zepto",
  ]);
  // The next refusal goes on from the saved step.
  time.advance(60_000);
  assert.equal(limiter.pause("zepto") - time.now(), 30 * 60_000);
});

test("a clock set back a day doesn't make a pause longer", async () => {
  const { open, take, limiter, time } = await setup();
  limiter.pause("zepto");
  time.back(86_400_000);
  open("early", S.zepto);
  time.advance(0);
  assert.equal(take(), "refused early");
  time.advance(60_000);
  open("a", S.zepto);
  assert.equal(take(), "+a");
});

test("damaged storage or a changed clock can't close a store", async () => {
  for (const value of [
    "{",
    "null",
    "[]",
    '{"zepto":null}',
    '{"zepto":{"until":"9999999999999","step":0}}',
    '{"zepto":{"until":9999999999999,"step":"length"}}',
    '{"zepto":{"until":9999999999999,"step":7}}',
  ]) {
    const { open, take } = await setup(disk(value));
    open("a", S.zepto);
    assert.equal(take(), "+a", value);
  }
  const { limiter, time } = await setup(
    disk('{"zepto":{"until":9999999999999,"step":0}}'),
  );
  assert.equal(limiter.pausedUntil("zepto"), time.now() + 60_000);
  const broken = createLimiter({
    storage: {
      read: () => Promise.reject(new Error("disk")),
      write: () => Promise.reject(new Error("disk")),
    },
  });
  let started = false;
  const page = broken.acquire(S.zepto, "read", {
    start: () => {
      started = true;
    },
    stop() {},
    refused() {},
  });
  await flush();
  assert.equal(started, true);
  page.release();
  broken.pause("zepto");
  await flush();
});

test("offline or in the background, loads wait and a user page still opens", async () => {
  for (const off of [{ online: false }, { active: false }]) {
    const { open, take, limiter } = await setup();
    const running = open("running", S.blinkit);
    limiter.set(off);
    open("a", S.zepto);
    open("user", S.bigbasket, "user");
    running.release();
    assert.equal(take(), "+running, +user");
    limiter.set({ online: true, active: true });
    assert.equal(take(), "+a");
  }
});

test("cancelling in line, or while the page is being started, never leaks a slot", async () => {
  const { open, take, limiter } = await setup();
  const running = [S.blinkit, S.zepto, S.bigbasket].map((source) =>
    open(source.id, source),
  );
  const next = open("next", S.jiomart);
  take();
  next.release();
  for (const page of running) page.release();
  assert.equal(take(), "");
  // Gives its page back inside start, as an unmounted screen would.
  let starts = 0;
  for (let index = 0; index < 5; index++)
    limiter.acquire(S.jiomart, "read", {
      start: (page) => {
        starts++;
        page.release();
      },
      stop: () => assert.fail("already released"),
      refused: () => assert.fail("not paused"),
    });
  assert.equal(starts, 5);
  assert.deepEqual(limiter.pages(), []);
});

test("an owner that throws loses its slot and nobody else's", async (t) => {
  const { open, take, limiter } = await setup();
  const error = t.mock.method(console, "error", () => {});
  limiter.acquire(S.blinkit, "read", {
    start: () => {
      throw new Error("mount");
    },
    stop() {},
    refused() {},
  });
  assert.equal(error.mock.callCount(), 1);
  open("a", S.blinkit);
  assert.equal(take(), "+a");
});

test("a read nobody released is closed in the end, a held ride is not", async () => {
  const { open, take, time, limiter } = await setup();
  open("lost", S.blinkit);
  open("ride", S.uber).become("locked");
  take();
  time.advance(LOST_READ_MS);
  assert.equal(take(), "stop lost");
  assert.deepEqual(
    limiter.pages().map((page) => page.source),
    ["uber"],
  );
  assert.equal(time.pending(), 0);
});

test("any order of events keeps the limit, loses no page and tells each owner once", async (t) => {
  // The limiter reports what an owner throws, so a failed check in one shows up here.
  const failed = t.mock.method(console, "error", () => {});
  for (let seed = FIRST_SEED; seed < FIRST_SEED + SEEDS; seed++) {
    let state = seed;
    const random = (size: number) => {
      state = (state * 48271) % 2147483647;
      return state % size;
    };
    const time = clock();
    const limiter = createLimiter({
      storage: disk(),
      now: time.now,
      timers: time.timers,
    });
    await flush();
    type Seen = {
      page?: Page;
      source: PageSource;
      status: "waiting" | "mounted" | "over";
      kind: PageKind;
      parent?: Seen;
    };
    const all: Seen[] = [];
    let online = true;
    // At the end owners only release, and everyone must get a turn.
    let settling = false;
    let tries = 200;
    const sources = Object.values(S);
    const isLocked = (seen: Seen) =>
      seen.kind === "locked" || seen.kind === "searching";
    const waitsForRide = (seen: Seen) =>
      seen.status === "waiting" &&
      seen.kind === "read" &&
      all.some(
        (ride) =>
          ride.source.mode === "rides" &&
          ride.source.site === seen.source.site &&
          ride.status === "mounted" &&
          ride.kind === "locked" &&
          ride !== seen.parent,
      );
    const check = () => {
      const up = all.filter((seen) => seen.status === "mounted");
      const riding = all.some(
        (seen) =>
          seen.source.mode === "rides" &&
          seen.status !== "over" &&
          (seen.kind === "read" || seen.kind === "searching") &&
          !waitsForRide(seen),
      );
      const locked = up.filter(isLocked).length;
      assert.ok(locked < RIDE_PAGE_LIMIT, `seed ${seed}: ${locked} locked`);
      assert.ok(
        up.length <=
          (riding || locked === PAGE_LIMIT ? RIDE_PAGE_LIMIT : PAGE_LIMIT),
        `seed ${seed}: ${up.length} pages`,
      );
      for (const one of up)
        for (const two of up)
          assert.ok(
            one === two ||
              one.source.site !== two.source.site ||
              one.kind === "user" ||
              two.kind === "user" ||
              one.parent === two ||
              two.parent === one,
            `seed ${seed}: two on ${one.source.site}`,
          );
    };
    const add = (
      source: PageSource,
      kind: "read" | "locked" | "user",
      parent?: Seen,
    ) => {
      const seen: Seen = {
        source,
        status: "waiting",
        kind,
        ...(parent && { parent }),
      };
      all.push(seen);
      const owner = {
        start: (page: Page) => {
          assert.equal(seen.status, "waiting", `seed ${seed}: started twice`);
          seen.status = "mounted";
          check();
          if (kind !== "user")
            assert.ok(
              online && !limiter.pausedUntil(source.site as "zepto"),
              `seed ${seed}: ${source.id} started during a pause or offline`,
            );
          // Some owners call straight back in.
          const what = settling ? 16 : random(16);
          if (what < 2) {
            seen.status = "over";
            page.release();
          } else if (what === 2) {
            const other = sources[random(sources.length)] as PageSource;
            limiter.pause(other.site as "zepto");
          } else if (what === 3) {
            online = false;
            limiter.set({ online });
          }
        },
        stop: (again: boolean) => {
          assert.notEqual(seen.status, "over", `seed ${seed}: stopped twice`);
          assert.ok(!isLocked(seen), `seed ${seed}: locked stopped`);
          seen.status = again ? "waiting" : "over";
        },
        refused: () => {
          assert.equal(seen.status, "waiting");
          seen.status = "over";
          if (!settling && random(4) === 0) add(source, "read");
        },
      };
      const page = parent?.page
        ? parent.page.nested(owner)
        : limiter.acquire(source, kind, owner);
      seen.page = page;
      if (kind === "user" && !parent)
        assert.notEqual(seen.status, "waiting", `seed ${seed}: user waits`);
    };
    for (let step = 0; step < 80; step++) {
      const source = sources[random(sources.length)] as PageSource;
      const seen = all[random(all.length || 1)];
      switch (random(9)) {
        case 0:
        case 1:
        case 2:
          add(source, "read");
          break;
        case 3:
          add(source, random(2) ? "locked" : "user");
          break;
        case 4:
          if (seen?.status === "mounted") add(seen.source, "read", seen);
          break;
        case 5:
        case 6:
          if (!seen) break;
          seen.status = "over";
          seen.page?.release();
          seen.page?.release();
          break;
        case 7: {
          const kind =
            (["held", "locked", "searching", "user"] as const)[random(4)] ??
            "held";
          if (!seen?.page) break;
          const before = seen.kind;
          seen.kind = isLocked(seen) && kind === "user" ? before : kind;
          if (!seen.page.become(kind)) seen.kind = before;
          else if (kind === "user")
            assert.equal(seen.status, "mounted", `seed ${seed}: user closed`);
          break;
        }
        default:
          if (random(3) === 0) limiter.pause(source.site as "zepto");
          else if (random(2)) {
            online = random(2) === 0;
            limiter.set({ online });
          } else time.advance(random(90_000));
      }
      check();
      assert.deepEqual(
        limiter.pages().filter((page) => page.mounted).length,
        all.filter((one) => one.status === "mounted").length,
        `seed ${seed}: step ${step} counts differ`,
      );
      assert.equal(
        limiter.pages().length,
        all.filter((one) => one.status !== "over").length,
        `seed ${seed}: step ${step} lost a page`,
      );
    }
    // Held rides go on for an hour. Whoever doesn't need their company or a locked slot still gets a turn.
    settling = true;
    online = true;
    limiter.set({ online });
    time.advance(60_000);
    const held = (seen: Seen) =>
      seen.source.mode === "rides" && seen.kind === "locked";
    for (;;) {
      const up = all.find((one) => one.status === "mounted" && !held(one));
      if (!up) {
        // Refusals can take a minute, and a pause that ends then lets a page start.
        if (
          all.every(
            (one) =>
              one.status !== "waiting" ||
              one.kind === "locked" ||
              waitsForRide(one),
          )
        )
          break;
        assert.ok(tries-- > 0, `seed ${seed}: a page waits for a ride`);
        time.advance(60_000);
        continue;
      }
      up.status = "over";
      up.page?.release();
    }
    // Once every page gives its slot back, every waiting one gets its turn.
    for (let round = 0; round < 400 && limiter.pages().length; round++) {
      const up = all.find((one) => one.status === "mounted");
      if (!up) {
        assert.ok(tries-- > 0, `seed ${seed}: pages wait for ever`);
        time.advance(60_000);
        continue;
      }
      up.status = "over";
      up.page?.release();
    }
    assert.deepEqual(limiter.pages(), [], `seed ${seed}`);
    time.advance(60_000);
    assert.equal(time.pending(), 0, `seed ${seed}: timers left`);
    assert.deepEqual(failed.mock.calls[0]?.arguments, undefined);
  }
});
