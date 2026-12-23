import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Ability,
  type Company,
  coverOf,
  type Event,
  faresById,
  initial,
  isSettled,
  load,
  RIDE_COMPANIES,
  type RidePage,
  type Rules,
  reduce,
  rulesFor,
  type State,
  type Step,
  samePlace,
  type Trip,
  unknownElsewhere,
} from "../dist/rides.js";

const on: Ability = { on: true, checkedOn: "2026-12-23" };
const off: Ability = { on: false, checkedOn: null };
const allOn = (): Rules => {
  const one = {
    fares: on,
    signIn: on,
    request: on,
    status: on,
    cancel: on,
    loginUnsupported: null,
    signInUrl: "https://example.test/sign-in",
    needsSignIn: true,
  };
  return { uber: one, ola: one, rapido: one };
};
const at = (seconds: number) =>
  new Date(Date.UTC(2026, 11, 23, 1, 0, seconds)).toISOString();
const trip: Trip = {
  from: { name: "Example Park", city: "Pune", state: "Maharashtra" },
  to: { name: "Sample Station", city: "Pune", state: "Maharashtra" },
};

const fare = { kind: "exact", paise: 12_000, at: at(0) } as const;
/** Time since app start. The app started 100 s before `at(0)`. */
const steadyAt = (seconds: number) => (100 + seconds) * 1000;
/** For answers without a set time: each is newer than the one before. */
let tick = 0;

const confirm = (
  company: Company,
  rideId: string,
  asked: string[] = [],
): Event => ({
  type: "confirm",
  company,
  rideId,
  trip,
  vehicle: "auto",
  fare,
  asked,
  at: at(0),
});
const cancel = (company: Company, rideId: string, seconds = 2): Event => ({
  type: "cancel",
  company,
  rideId,
  at: at(seconds),
});
const step = (
  type: "ready" | "busy" | "no-ride",
  company: Company,
  rideId: string,
): Event => ({ type, company, rideId });
const saved = (
  company: Company,
  rideId: string,
  ok = true,
  seconds = 0,
): Event => ({
  type: "saved",
  company,
  rideId,
  ok,
  steady: steadyAt(seconds),
});
const press = (
  company: Company,
  rideId: string,
  answer: "accepted" | "refused" = "accepted",
): Event => ({ type: "press", company, rideId, answer });
const shows = (
  company: Company,
  rideId: string,
  ride: RidePage["ride"] | "empty" | "blocked",
  seconds?: number,
  paused = false,
): Event => ({
  type: "answer",
  company,
  rideId,
  answer:
    ride === "empty" || ride === "blocked"
      ? { state: ride }
      : { state: "ok", data: { ride } },
  at: at(seconds ?? 1),
  steady: seconds === undefined ? steadyAt(1) + ++tick : steadyAt(seconds),
  paused,
});
const signIn = (company: Company, signInId = "s"): Event[] => [
  { type: "sign-in", company, signInId },
  { type: "sign-in-shown", company, signInId },
  { type: "sign-in-result", company, signInId, outcome: "signed-in" },
  { type: "fares-page", company, signInId, confirmed: true },
];

function run(state: State, ...events: Event[]) {
  for (const event of events) state = reduce(state, event).state;
  return state;
}
const types = (state: State, event: Event) =>
  reduce(state, event).effects.map((effect) =>
    effect.type === "become" ? `become ${effect.kind}` : effect.type,
  );

function nameOf(state: State, company: Company = "ola") {
  const slot = state.pages[company];
  if (!slot) return "idle";
  if (slot.page !== "ride") return slot.page;
  const { ride } = slot;
  if (ride.state === "not-sent") return ride.waiting ? "waiting" : "not-sent";
  if (ride.state === "sending") return ride.step;
  if (ride.state === "unknown")
    return ride.noRideTwice ? "unknown-none" : "unknown";
  if (ride.state === "cancelling") return ride.open ? "cancelling" : "left";
  return ride.state;
}

const O = "ola";
const signedIn = (state: State) =>
  run(state, ...RIDE_COMPANIES.flatMap((company) => signIn(company)));
const fresh = signedIn(initial(allOn()));
const waiting = run(fresh, confirm(O, "a"));
const saving = run(waiting, step("ready", O, "a"));
const pressed = run(saving, saved(O, "a"));
const taken = run(pressed, press(O, "a"));
const searching = run(taken, shows(O, "a", "searching"));
const assigned = run(searching, shows(O, "a", "assigned"));
const cancelling = run(assigned, cancel(O, "a"));
const left = run(cancelling, { type: "left", company: O });
const unknown = run(taken, { type: "lost", company: O });
const toSignIn = run(fresh, ...signIn(O).slice(0, 1));
const signingIn = run(toSignIn, ...signIn(O).slice(1, 2));

const SAMPLES: Record<string, State> = {
  idle: fresh,
  "to-sign-in": toSignIn,
  "signing-in": signingIn,
  "to-fares": run(signingIn, ...signIn(O).slice(2, 3)),
  waiting,
  "not-sent": run(waiting, step("busy", O, "a")),
  saving,
  pressed,
  taken,
  unknown,
  "unknown-none": run(
    unknown,
    shows(O, "a", "empty", 10),
    shows(O, "a", "empty", 25),
  ),
  searching,
  assigned,
  cancelling,
  left,
  "cancel-failed": run(left, shows(O, "a", "searching")),
  cancelled: run(searching, shows(O, "a", "cancelled")),
  "no-driver": run(searching, shows(O, "a", "no-driver")),
  completed: run(assigned, shows(O, "a", "completed")),
  "no-ride": run(waiting, step("no-ride", O, "a")),
};

function result(
  outcome: "signed-in" | "needs-sign-in" | "failed" | "unknown",
): Event {
  return { type: "sign-in-result", company: O, signInId: "s", outcome };
}

const EVENTS: Record<string, Event> = {
  rules: { type: "rules", rules: allOn() },
  "sign-in": { type: "sign-in", company: O, signInId: "s" },
  "sign-in shown": { type: "sign-in-shown", company: O, signInId: "s" },
  "signed-in": result("signed-in"),
  "needs-sign-in": result("needs-sign-in"),
  "sign-in failed": result("failed"),
  "sign-in unknown": result("unknown"),
  "fares ok": {
    type: "fares-page",
    company: O,
    signInId: "s",
    confirmed: true,
  },
  "fares not": {
    type: "fares-page",
    company: O,
    signInId: "s",
    confirmed: false,
  },
  "signed-out": { type: "signed-out", company: O },
  confirm: confirm(O, "b"),
  ready: step("ready", O, "a"),
  busy: step("busy", O, "a"),
  saved: saved(O, "a"),
  "save failed": saved(O, "a", false),
  accepted: press(O, "a"),
  refused: press(O, "a", "refused"),
  searching: shows(O, "a", "searching", 60),
  assigned: shows(O, "a", "assigned", 60),
  cancelled: shows(O, "a", "cancelled", 60),
  "no-driver": shows(O, "a", "no-driver", 60),
  completed: shows(O, "a", "completed", 60),
  empty: shows(O, "a", "empty", 60),
  blocked: shows(O, "a", "blocked", 60),
  lost: { type: "lost", company: O },
  cancel: cancel(O, "a"),
  "cancel on an old read": cancel(O, "a", 60),
  left: { type: "left", company: O },
  "no-ride": step("no-ride", O, "a"),
};

/** Answers of a page that may hold a ride we sent. */
const followed = {
  searching: "searching",
  assigned: "assigned",
  cancelled: "cancelled",
  "no-driver": "no-driver",
  completed: "completed",
  empty: "unknown",
  blocked: "unknown",
  lost: "unknown",
};
/** Not seen searching or assigned here: "it ended" is only "no ride". */
const afterPress = {
  ...followed,
  cancelled: "unknown",
  "no-driver": "unknown",
  completed: "unknown",
};
const startAgain = { confirm: "waiting", "sign-in": "to-sign-in" };
const beforePress = { searching: "unknown", assigned: "unknown" };
const leaveSignIn = { lost: "idle", left: "idle" };
const signInEnds = {
  ...leaveSignIn,
  "signed-in": "to-fares",
  "sign-in failed": "idle",
  "sign-in unknown": "idle",
};

/** Everything not listed leaves the state as it is. */
const TABLE: Record<string, Record<string, string>> = {
  idle: startAgain,
  "to-sign-in": { ...signInEnds, "sign-in shown": "signing-in" },
  "signing-in": signInEnds,
  "to-fares": { ...leaveSignIn, "fares ok": "idle", "fares not": "idle" },
  waiting: {
    ...beforePress,
    ready: "saving",
    busy: "not-sent",
    lost: "not-sent",
    "no-ride": "no-ride",
  },
  "not-sent": { ...startAgain, ...beforePress, "no-ride": "no-ride" },
  saving: {
    ...beforePress,
    saved: "pressed",
    "save failed": "not-sent",
    lost: "not-sent",
  },
  pressed: { ...afterPress, accepted: "taken", refused: "not-sent" },
  taken: afterPress,
  unknown: { ...afterPress, lost: "unknown" },
  // Any answer that isn't "no ride" starts the two reads again.
  "unknown-none": {
    ...followed,
    cancelled: "unknown-none",
    "no-driver": "unknown-none",
    completed: "unknown-none",
    empty: "unknown-none",
    blocked: "unknown",
    "no-ride": "no-ride",
  },
  searching: { ...followed, cancel: "cancelling" },
  assigned: { ...followed, cancel: "cancelling" },
  cancelling: {
    ...followed,
    searching: "cancelling",
    assigned: "cancelling",
    left: "left",
  },
  left: {
    ...followed,
    searching: "cancel-failed",
    assigned: "cancel-failed",
  },
  "cancel-failed": {
    ...followed,
    searching: "cancel-failed",
    assigned: "cancel-failed",
    cancel: "cancelling",
  },
  cancelled: startAgain,
  "no-driver": startAgain,
  completed: startAgain,
  // A live answer after the user's "no ride" wins.
  "no-ride": { ...startAgain, searching: "unknown", assigned: "unknown" },
};

const COVERS: Record<string, string> = {
  cancelling: "confirmed-ride",
  "signing-in": "signing-in",
};

test("every state with every event", () => {
  assert.deepEqual(Object.keys(SAMPLES), Object.keys(TABLE));
  for (const [name, state] of Object.entries(SAMPLES)) {
    assert.equal(nameOf(state), name);
    for (const [eventName, event] of Object.entries(EVENTS)) {
      const { state: next, effects } = reduce(state, event);
      const label = `${name} + ${eventName}`;
      assert.equal(nameOf(next), TABLE[name]?.[eventName] ?? name, label);
      assert.equal(
        effects.some((effect) => effect.type === "press"),
        label === "saving + saved",
        label,
      );
      assert.equal(
        coverOf(next, O).cover,
        COVERS[nameOf(next)] ?? "covered",
        label,
      );
      assert.deepEqual(JSON.parse(JSON.stringify(next)), next, label);
    }
  }
});

test("every state reaches an end", () => {
  const ended = (state: State) => {
    const slot = state.pages[O];
    return !slot || (slot.page === "ride" && isSettled(slot.ride.state));
  };
  const events = [...Object.values(EVENTS), shows(O, "a", "empty", 120)];
  for (const [name, start] of Object.entries(SAMPLES)) {
    let edge = [start];
    const seen = new Set<string>();
    while (!edge.some(ended)) {
      assert.ok(edge.length, `${name} has no way to an end`);
      edge = edge
        .flatMap((state) => events.map((event) => run(state, event)))
        .filter((state) => {
          const key = JSON.stringify(state);
          return !seen.has(key) && seen.add(key);
        });
    }
  }
});

test("rule 1: saved before the press, and a kill after it gives unknown", () => {
  assert.deepEqual(types(waiting, step("ready", O, "a")), ["save"]);
  const { effects } = reduce(waiting, step("ready", O, "a"));
  assert.ok(effects[0]?.type === "save");
  assert.deepEqual(effects[0].ack, { company: O, rideId: "a" });
  assert.deepEqual(types(saving, saved(O, "a")), ["press"]);
  assert.deepEqual(types(saving, saved(O, "a", false)), [
    "become held",
    "save",
  ]);
  assert.equal(nameOf(load(effects[0].raw, allOn(), at(100)).state), "unknown");
  for (const [name, state] of Object.entries(SAMPLES)) {
    const slot = state.pages[O];
    if (slot?.page !== "ride" || isSettled(slot.ride.state)) continue;
    if (slot.ride.state === "not-sent") continue;
    const before = reduce(fresh, confirm(O, "z")).state;
    assert.equal(nameOf(before), "waiting");
    const raw = diskOf(name);
    const again = load(raw, allOn(), at(100));
    assert.equal(nameOf(again.state), "unknown", name);
    assert.ok(again.effects.every((effect) => effect.type !== "press"));
  }
});

/** What the last save wrote on the way to a sample. */
function diskOf(name: string) {
  const target = JSON.stringify(SAMPLES[name]);
  let state = fresh;
  let raw = "";
  const path: Event[] = [
    confirm(O, "a"),
    step("ready", O, "a"),
    saved(O, "a"),
    press(O, "a"),
    ...{
      saving: [],
      pressed: [],
      taken: [],
      unknown: [{ type: "lost", company: O } as Event],
      "unknown-none": [
        { type: "lost", company: O } as Event,
        shows(O, "a", "empty", 10),
        shows(O, "a", "empty", 25),
      ],
      searching: [shows(O, "a", "searching")],
      assigned: [shows(O, "a", "searching"), shows(O, "a", "assigned")],
      cancelling: [shows(O, "a", "assigned"), cancel(O, "a")],
      left: [
        shows(O, "a", "assigned"),
        cancel(O, "a"),
        { type: "left", company: O } as Event,
      ],
      "cancel-failed": [
        shows(O, "a", "assigned"),
        cancel(O, "a"),
        { type: "left", company: O } as Event,
        shows(O, "a", "searching"),
      ],
    }[name as "saving"],
  ];
  for (const event of path) {
    const next = reduce(state, event);
    state = next.state;
    for (const effect of next.effects)
      if (effect.type === "save") raw = effect.raw;
    if (JSON.stringify(state) === target) break;
  }
  assert.ok(raw, `${name} ${target.length}`);
  return raw;
}

test("a confirmation that couldn't be saved as written is refused", () => {
  const good = confirm(O, "a") as Extract<Event, { type: "confirm" }>;
  for (const bad of [
    { ...good, rideId: "" },
    { ...good, vehicle: " auto" },
    { ...good, trip: { ...trip, from: { ...trip.from, city: "" } } },
    { ...good, trip: { ...trip, from: { ...trip.from, pin: "411001" } } },
  ])
    assert.deepEqual(types(fresh, bad), ["ignored"]);
});

test("rule 2: the engine says no, nothing is pressed", () => {
  assert.deepEqual(types(fresh, confirm(O, "a")), ["become searching"]);
  assert.deepEqual(types(waiting, step("busy", O, "a")), []);
  assert.equal(nameOf(run(waiting, step("busy", O, "a"))), "not-sent");
});

test("rule 3: one press per id; refused means nothing was pressed", () => {
  for (const again of [step("ready", O, "a"), saved(O, "a")])
    assert.deepEqual(types(pressed, again), []);
  const refused = run(pressed, press(O, "a", "refused"));
  assert.equal(nameOf(refused), "not-sent");
  assert.deepEqual(types(pressed, press(O, "a", "refused")), [
    "become held",
    "save",
  ]);
  assert.equal(nameOf(run(refused, confirm(O, "a"))), "not-sent");
  assert.equal(nameOf(run(refused, confirm(O, "b"))), "waiting");
  // Accepted is "taken": a later "refused" for the same id changes nothing.
  assert.equal(nameOf(run(taken, press(O, "a", "refused"))), "taken");
  // Two companies never share an id.
  assert.deepEqual(types(waiting, confirm("uber", "a")), ["ignored"]);
  // A second tap while the first is under way is not carried out.
  assert.deepEqual(types(waiting, confirm(O, "b")), ["ignored"]);
});

test("rule 4: unknown is never pressed again or asked a second time", () => {
  assert.deepEqual(types(unknown, confirm(O, "b")), ["ignored"]);
  assert.deepEqual(types(unknown, saved(O, "a")), []);
  assert.deepEqual(types(unknown, cancel(O, "a")), ["show", "read"]);
  const once = run(unknown, shows(O, "a", "empty", 10));
  for (const early of [once, run(once, shows(O, "a", "empty", 24))])
    assert.equal(nameOf(run(early, step("no-ride", O, "a"))), "unknown");
  const none = SAMPLES["unknown-none"] as State;
  assert.equal(nameOf(none), "unknown-none");
  assert.deepEqual(types(none, step("no-ride", O, "a")), ["release", "save"]);
});

test("rule 5: lock only when the site isn't paused; release only when over", () => {
  const assignedAnswer = shows(O, "a", "assigned");
  assert.deepEqual(types(searching, assignedAnswer), ["become locked", "save"]);
  assert.deepEqual(types(searching, shows(O, "a", "assigned", 2, true)), [
    "save",
  ]);
  assert.deepEqual(types(assigned, shows(O, "a", "searching")), [
    "become searching",
    "save",
  ]);
  for (const end of ["cancelled", "no-driver", "completed"] as const)
    assert.deepEqual(types(assigned, shows(O, "a", end)), ["release", "save"]);
  // A late answer for an earlier ride says nothing about this one.
  assert.deepEqual(types(searching, shows(O, "old", "completed")), []);
});

test("rule 6: only the user cancels, and only the page says cancelled", () => {
  assert.deepEqual(types(assigned, cancel(O, "a")), ["show", "save"]);
  assert.deepEqual(coverOf(cancelling, O), {
    cover: "confirmed-ride",
    rideId: "a",
  });
  assert.deepEqual(types(cancelling, { type: "left", company: O }), ["read"]);
  assert.equal(nameOf(left), "left");
  // Nothing read since the user left, or not for a while: shown, but covered.
  for (const [state, event] of [
    [left, cancel(O, "a")],
    [assigned, cancel(O, "a", 60)],
    [unknown, cancel(O, "a")],
  ] as const) {
    assert.deepEqual(types(state, event), ["show", "read"]);
    assert.equal(coverOf(run(state, event), O).cover, "covered");
  }
  // A ride that was already on the page before our press is never opened.
  const theirs = run(saving, shows(O, "a", "searching"));
  const seen = run(theirs, shows(O, "a", "searching"));
  assert.equal(nameOf(seen), "searching");
  assert.deepEqual(types(seen, cancel(O, "a")), ["show", "read"]);
  assert.equal(coverOf(run(seen, cancel(O, "a")), O).cover, "covered");
});

test("rule 7: the same page may answer again", () => {
  const later = run(
    searching,
    shows(O, "a", "assigned"),
    shows(O, "a", "searching"),
    shows(O, "a", "assigned"),
  );
  assert.equal(nameOf(later), "assigned");
});

test("rule 8: an unknown ride is asked about before another company", () => {
  assert.deepEqual(unknownElsewhere(unknown, "rapido"), ["a"]);
  assert.deepEqual(types(unknown, confirm("rapido", "r")), ["ignored"]);
  assert.deepEqual(types(unknown, confirm("rapido", "r", ["a"])), [
    "become searching",
  ]);
  // It turns unknown between the confirmation and the press: no press.
  const both = run(taken, confirm("rapido", "r"), step("ready", "rapido", "r"));
  const late = run(both, { type: "lost", company: O });
  assert.deepEqual(types(late, saved("rapido", "r")), ["become held", "save"]);
});

test("rule 9: switching off stops new requests, not a live ride", () => {
  const none = allOn();
  none.ola = { ...none.ola, request: off, status: off, cancel: off };
  const stopped: Event = { type: "rules", rules: none };
  assert.deepEqual(types(run(fresh, stopped), confirm(O, "a")), ["ignored"]);
  assert.deepEqual(types(run(saving, stopped), saved(O, "a")), [
    "become held",
    "save",
  ]);
  assert.deepEqual(types(run(assigned, stopped), cancel(O, "a")), [
    "show",
    "save",
  ]);
});

test("everything is off until a dated check", () => {
  for (const platform of ["ios", "android"] as const) {
    const state = initial(rulesFor(platform));
    for (const company of RIDE_COMPANIES) {
      assert.deepEqual(types(state, confirm(company, "a")), ["ignored"]);
      assert.deepEqual(
        types(state, { type: "sign-in", company, signInId: "s" }),
        [],
      );
    }
  }
  const unsupported = allOn();
  unsupported.ola = { ...unsupported.ola, loginUnsupported: "2026-12-23" };
  const state = initial(unsupported);
  assert.deepEqual(
    types(state, { type: "sign-in", company: O, signInId: "s" }),
    [],
  );
});

test("sign-in: open with no ride, then covered until the fares page", () => {
  assert.deepEqual(
    types(fresh, { type: "sign-in", company: O, signInId: "s" }),
    ["open-sign-in"],
  );
  assert.equal(coverOf(toSignIn, O).cover, "covered");
  assert.equal(coverOf(signingIn, O).cover, "signing-in");
  const back = SAMPLES["to-fares"] as State;
  assert.equal(coverOf(back, O).cover, "covered");
  assert.deepEqual(types(back, EVENTS["fares ok"] as Event), []);
  assert.deepEqual(types(back, EVENTS["fares not"] as Event), ["close"]);
  assert.deepEqual(types(back, { type: "lost", company: O }), ["close"]);
  for (const state of [searching, unknown, saving])
    assert.deepEqual(
      types(state, { type: "sign-in", company: O, signInId: "s" }),
      [],
    );
});

const orders = (lists: Event[][]): Event[][] =>
  lists.every((list) => !list.length)
    ? [[]]
    : lists.flatMap((list, index) => {
        const [first, ...rest] = list;
        return first
          ? orders(lists.with(index, rest)).map((tail) => [first, ...tail])
          : [];
      });
const ride = (company: Company): Event[] => [
  confirm(company, company),
  step("ready", company, company),
  saved(company, company),
  press(company, company),
  shows(company, company, "assigned"),
];

/** Small fixed-seed generator, so a failure repeats. */
function random(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % n;
  };
}

test("two and three rides in any order", () => {
  const check = (events: Event[], companies: Company[]) => {
    let state = fresh;
    let presses = 0;
    for (const event of events) {
      const next = reduce(state, event);
      state = next.state;
      for (const { type } of next.effects) {
        assert.ok(!["show", "close", "release"].includes(type));
        if (type === "press") presses++;
      }
    }
    assert.equal(presses, companies.length);
    for (const company of companies)
      assert.equal(nameOf(state, company), "assigned");
  };
  for (const events of orders([ride("ola"), ride("uber")]))
    check(events, ["ola", "uber"]);
  const pick = random(3);
  for (let i = 0; i < 500; i++) {
    const lists = RIDE_COMPANIES.map(ride);
    const events: Event[] = [];
    while (lists.some((list) => list.length)) {
      const next = lists[pick(3)]?.shift();
      if (next) events.push(next);
    }
    check(events, [...RIDE_COMPANIES]);
  }
});

type Status = RidePage["ride"];
const isLiveStatus = (status: Status) =>
  status === "searching" || status === "assigned";
/** What the walk knows about one confirmed id, apart from the state. */
type Truth = {
  company: Company;
  fare: unknown;
  /** The steady time of the press. Null: not in this run of the app. */
  pressedAt: number | null;
  /** The newest steady time of an answer. */
  heard: number;
  /** Steady times of "no ride" reads in a row. */
  none: number[];
  sighted: boolean;
  /** Sent, or maybe sent, and not yet refused, ended or given up by the user. */
  open: boolean;
  givenUp: boolean;
};

/** Every unsettled ride the state holds. */
const openRides = (state: State, company: Company) => {
  const slot = state.pages[company];
  return [
    ...(slot?.page === "ride" ? [slot.ride] : []),
    ...state.older.filter((other) => other.company === company),
  ].filter((ride) => !isSettled(ride.state));
};

// The walk keeps its own truth of which ride exists, hands answers over late, twice and about the
// wrong ride, and jumps the phone's clock both ways.
test("random events and restarts never break the promises", () => {
  const reached = new Set<string>();
  for (let seed = 1; seed <= 6000; seed++) {
    const pick = random(seed);
    let state = fresh;
    let disk: string | null = null;
    let ids = 0;
    /** Ids from before a restart come back only if the app loaded them. */
    let old = 0;
    let steady = 100_000;
    let signIns = 0;
    const truth = new Map<string, Truth>();
    const signedInNow = new Set<Company>(RIDE_COMPANIES);
    const signing: Partial<Record<Company, string>> = {};
    /** The company's own side: the ride its page shows, and one it has not listed yet. */
    const site: Partial<Record<Company, { id: string; status: Status }>> = {};
    const slow: Partial<Record<Company, string>> = {};
    /** Reads under way or already delivered: they may arrive late, or again. */
    let reads: Extract<Event, { type: "answer" }>[] = [];
    const trail: string[] = [];
    const read = (company: Company, rideId: string): Event => {
      const shown = site[company];
      const kind = pick(12);
      const event: Extract<Event, { type: "answer" }> = {
        type: "answer",
        company,
        rideId,
        answer:
          kind === 0
            ? { state: "blocked" }
            : kind === 1 && !pick(3)
              ? { state: "needs-user", why: "sign-in" }
              : shown
                ? { state: "ok", data: { ride: shown.status } }
                : { state: "empty" },
        // The phone's clock jumps both ways.
        at: at(pick(7200) - 3600),
        // Now and then a time that can't be compared.
        steady: pick(40) ? ++steady : Number.NaN,
        paused: !pick(3),
      };
      reads.push(event);
      if (reads.length > 12) reads.shift();
      return event;
    };
    for (let i = 0; i < 160; i++) {
      steady += pick(6000);
      const company = RIDE_COMPANIES[pick(3)] as Company;
      const slot = state.pages[company];
      const held = [
        ...(slot?.page === "ride" ? [slot.ride.id] : []),
        ...state.older
          .filter((other) => other.company === company)
          .map((other) => other.id),
      ];
      const id = held[pick(held.length)] ?? "none";
      const main = slot?.page === "ride" ? slot.ride.id : "none";
      const signInId = pick(5) ? (signing[company] ?? "0") : `${pick(9)}`;
      const book = (asked: string[], rideId: string): Event => ({
        ...(confirm(company, rideId, asked) as Extract<
          Event,
          { type: "confirm" }
        >),
        fare: { kind: "exact", paise: 1 + pick(90_000), at: at(0) },
      });
      // The company's page moves on by itself.
      const listed = site[company];
      if (listed && isLiveStatus(listed.status) && !pick(9))
        listed.status = (
          [
            "searching",
            "assigned",
            "cancelled",
            "completed",
            "no-driver",
          ] as const
        )[pick(5)] as Status;
      const waiting = slow[company];
      if (waiting && !pick(5)) {
        if (!site[company] || !isLiveStatus(site[company].status))
          site[company] = { id: waiting, status: "searching" };
        delete slow[company];
      }
      const lose: Event | null = [
        () => ({ type: "lost", company }) as Event,
        () => ({ type: "left", company }) as Event,
        () => ({ type: "signed-out", company }) as Event,
      ][pick(12)]?.() as Event | null;
      const event: Event | null =
        lose ??
        ([
          () => book(unknownElsewhere(state, company), `${++ids}`),
          () => book([], state.used[pick(state.used.length)] ?? `${++ids}`),
          () => book([], `${old + 1 + pick(ids - old + 1)}`),
          () => step("ready", company, main),
          () => step("ready", company, main),
          () => step("busy", company, main),
          () => ({ ...saved(company, main), steady: ++steady }) as Event,
          () => ({ ...saved(company, main), steady: ++steady }) as Event,
          () => ({ ...saved(company, main, false), steady }) as Event,
          () => press(company, main),
          () => press(company, main, "refused"),
          () => read(company, id),
          () => read(company, id),
          () => read(company, id),
          () => read(company, id),
          () => read(company, id),
          () => read(company, id),
          () => reads[pick(reads.length)] ?? read(company, id),
          () => reads[pick(reads.length)] ?? read(company, id),
          () => reads[pick(reads.length)] ?? read(company, id),
          () => read(company, `${pick(ids + 1)}`),
          () => cancel(company, id, pick(60)),
          () => step("no-ride", company, id),
          () => step("no-ride", company, id),
          () => step("no-ride", company, id),
          () =>
            ({
              type: "sign-in",
              company,
              signInId: `${++signIns}`,
            }) as Event,
          () => ({ type: "sign-in-shown", company, signInId }) as Event,
          () =>
            ({
              type: "sign-in-result",
              company,
              signInId,
              outcome: (["signed-in", "signed-in", "failed"] as const)[pick(3)],
            }) as Event,
          () =>
            ({
              type: "fares-page",
              company,
              signInId,
              confirmed: !!pick(2),
            }) as Event,
          () => (pick(3) ? read(company, id) : null),
        ][pick(30)]?.() as Event | null);
      trail.push(
        event
          ? `${event.type} ${"company" in event ? event.company : ""} ${"rideId" in event ? event.rideId : ""} ${event.type === "answer" ? `${event.answer.state === "ok" ? event.answer.data.ride : event.answer.state}@${event.steady}` : ""}`
          : "restart",
      );
      const why = () => `seed ${seed}: ${trail.slice(-14).join("; ")}`;
      const before: State = state;
      const next: Step = event
        ? reduce(state, event)
        : load(disk, allOn(), at(i));
      state = next.state;

      if (!event) {
        // Reads die with the app, and its timer starts again.
        reads = [];
        steady = 0;
        old = ++ids;
        signedInNow.clear();
        for (const known of truth.values()) {
          known.pressedAt = null;
          known.heard = -1;
          known.none = [];
        }
      }
      // The walk's own account of this event.
      if (event?.type === "signed-out") signedInNow.delete(event.company);
      if (
        event?.type === "sign-in" &&
        next.effects.some(({ type }) => type === "open-sign-in")
      ) {
        signedInNow.delete(event.company);
        signing[event.company] = event.signInId;
      }
      if (event?.type === "sign-in-result" && event.outcome === "signed-in") {
        const was = before.pages[event.company];
        if (
          was &&
          was.page !== "ride" &&
          was.page !== "to-fares" &&
          event.signInId === signing[event.company]
        )
          signedInNow.add(event.company);
      }
      if (event?.type === "lost")
        for (const known of truth.values())
          if (known.company === event.company) known.none = [];
      if (event?.type === "answer") {
        const { answer } = event;
        if (answer.state === "needs-user" && answer.why === "sign-in")
          signedInNow.delete(event.company);
        const known = truth.get(event.rideId);
        const holds = [
          before.pages[event.company],
          ...before.older
            .filter((other) => other.company === event.company)
            .map((ride) => ({ page: "ride" as const, ride })),
        ].some((one) => one?.page === "ride" && one.ride.id === event.rideId);
        if (known && known.company === event.company && holds) {
          const shown = answer.state === "ok" ? answer.data.ride : undefined;
          const live = !!shown && isLiveStatus(shown);
          const newer = event.steady > known.heard;
          if (newer) known.heard = event.steady;
          if (live && known.givenUp) {
            // The user's "no ride" loses, however late this is.
            known.open = true;
            known.givenUp = false;
            known.sighted = false;
          } else if (live && newer && known.open) known.sighted = true;
          if (newer && !live && (shown || answer.state === "empty"))
            known.none.push(event.steady);
          else known.none = [];
        }
      }

      for (const effect of next.effects) {
        if (effect.type === "save") disk = effect.raw;
        if (effect.type === "press") {
          assert.ok(event?.type === "saved", why());
          assert.ok(!truth.get(effect.rideId)?.open, why());
          assert.ok(signedInNow.has(effect.company), why());
          assert.ok(disk?.includes(`"id":"${effect.rideId}"`), why());
          // No second request while a ride of this company may be live.
          for (const [other, known] of truth)
            if (known.company === effect.company)
              assert.ok(!known.open, `${other} open; ${why()}`);
          const known = truth.get(effect.rideId);
          assert.ok(known && known.pressedAt === null, why());
          assert.deepEqual(effect.fare, known.fare, why());
          known.pressedAt = event.steady;
          known.heard = event.steady;
          known.none = [];
          known.open = true;
          // A company with a live ride takes no second one.
          const free = !isLiveStatus(
            site[effect.company]?.status ?? "completed",
          );
          if (free && pick(3)) slow[effect.company] = effect.rideId;
          if (free && pick(2)) {
            site[effect.company] = { id: effect.rideId, status: "searching" };
            delete slow[effect.company];
          }
        }
        if (effect.type === "show") assert.equal(event?.type, "cancel", why());
        if (effect.type === "close")
          assert.notEqual(before.pages[effect.company]?.page, "ride", why());
        if (effect.type === "release")
          assert.equal(openRides(state, effect.company).length, 0, why());
        // `held` is the first page to close, so never for a ride that may be live.
        if (effect.type === "become" && effect.kind === "held")
          assert.ok(
            openRides(state, effect.company).every(
              (ride) => ride.state === "not-sent",
            ),
            why(),
          );
        if (effect.type === "become" && effect.kind === "locked")
          assert.ok(event?.type === "answer" && !event.paused, why());
      }
      // A confirmation that was taken up.
      if (event?.type === "confirm") {
        const now = state.pages[event.company];
        if (
          now?.page === "ride" &&
          now.ride.id === event.rideId &&
          now !== before.pages[event.company]
        ) {
          assert.ok(!truth.has(event.rideId), why());
          truth.set(event.rideId, {
            company: event.company,
            fare: event.fare,
            pressedAt: null,
            heard: -1,
            none: [],
            sighted: false,
            open: false,
            givenUp: false,
          });
        }
      }
      for (const [rideId, known] of truth) {
        const slot = state.pages[known.company];
        const found = [
          ...(slot?.page === "ride" ? [slot.ride] : []),
          ...state.older,
        ].find((one) => one.id === rideId);
        if (
          event?.type === "press" &&
          event.rideId === rideId &&
          event.answer === "refused" &&
          found?.state === "not-sent"
        )
          known.open = false;
        if (found && isSettled(found.state)) {
          if (event?.type === "no-ride" && event.rideId === rideId) {
            // Two reads with no ride, after the press, newer than all, 15 s apart.
            const [first, last] = [known.none[0], known.none.at(-1)];
            if (known.open)
              assert.ok(
                first !== undefined &&
                  last !== undefined &&
                  last - first >= 15_000,
                why(),
              );
            known.givenUp = true;
          } else if (known.open) {
            // "It ended" is believed only for a ride that was seen, and never one shown live.
            assert.ok(known.sighted, why());
            const shown = site[known.company];
            assert.ok(
              !(shown?.id === rideId && isLiveStatus(shown.status)),
              why(),
            );
          }
          known.open = false;
        }
        // A ride that may be live is never forgotten: it is in the state and on disk.
        if (known.open) {
          assert.ok(
            found && found.state !== "not-sent" && !isSettled(found.state),
            `${rideId} lost; ${why()}`,
          );
          assert.ok(disk?.includes(`"id":"${rideId}"`), why());
        }
      }
      for (const company of RIDE_COMPANIES) {
        const now = state.pages[company];
        const current = now?.page === "ride" ? now.ride : undefined;
        const older = openRides(state, company).filter(
          (ride) => ride !== current,
        );
        if (older.length) {
          // The page holds a possibly live ride, so nothing new can start.
          assert.ok(current && !isSettled(current.state), why());
          assert.notEqual(current.state, "not-sent", why());
          reached.add("two rides");
        }
        if (current?.state === "cancelling") {
          const was = before.pages[company];
          if (was?.page !== "ride" || was.ride.state !== "cancelling")
            assert.equal(event?.type, "cancel", why());
        }
        const cover = coverOf(state, company);
        if (cover.cover === "signing-in")
          assert.equal(now?.page, "signing-in", why());
        if (cover.cover === "confirmed-ride")
          assert.ok(truth.get(cover.rideId)?.pressedAt !== undefined, why());
        reached.add(nameOf(state, company));
      }
    }
  }
  // The walk has to get everywhere, or it proves little.
  assert.deepEqual(
    [...reached].sort(),
    [...Object.keys(SAMPLES), "two rides"].sort(),
  );
});

test("saved data: only the six fields, and never a settled ride", () => {
  const { effects } = reduce(assigned, shows(O, "a", "assigned", 9));
  const save = effects.find((effect) => effect.type === "save");
  assert.ok(save?.type === "save");
  assert.deepEqual(JSON.parse(save.raw), {
    v: 1,
    rides: [
      {
        id: "a",
        company: O,
        trip,
        vehicle: "auto",
        state: "assigned",
        checkedAt: at(9),
      },
    ],
  });
  assert.deepEqual(load(null, allOn(), at(0)), {
    state: initial(allOn()),
    effects: [],
  });
  const again = load(save.raw, allOn(), at(50));
  assert.equal(nameOf(again.state), "unknown");
  assert.deepEqual(
    again.effects.map((effect) => effect.type),
    ["read", "become", "save"],
  );
});

test("older and broken saved data never clears an unsettled ride", () => {
  const entry = {
    id: "a",
    company: O,
    trip,
    vehicle: "auto",
    state: "cancelled",
    checkedAt: at(0),
  };
  const names = (raw: string) => {
    const { state } = load(raw, allOn(), at(0));
    return RIDE_COMPANIES.map((company) => nameOf(state, company));
  };
  const v1 = (...rides: unknown[]) => JSON.stringify({ v: 1, rides });
  assert.deepEqual(names(v1()), ["idle", "idle", "idle"]);
  const only = ["idle", "unknown", "idle"];
  const all = ["unknown", "unknown", "unknown"];
  // An ended state name, which we never write.
  assert.deepEqual(names(v1(entry)), only);
  // A state name we don't have, and an entry with a field we never write.
  assert.deepEqual(names(v1({ ...entry, state: "send-unknown" })), only);
  assert.deepEqual(names(v1({ ...entry, fare: 12000 })), only);
  assert.deepEqual(names(v1({ company: O })), only);
  assert.deepEqual(names(v1({ ...entry, company: "other" })), all);
  assert.deepEqual(names(v1(null)), all);
  for (const raw of ["", "{", "null", "[]", '{"rides":[]}', '{"v":0}'])
    assert.deepEqual(names(raw), all, raw);
  const { state, effects } = load("{", allOn(), at(0));
  assert.ok(effects.every((effect) => effect.type !== "press"));
  assert.deepEqual(types(signedIn(state), confirm(O, "b")), ["ignored"]);
  // It can still end, and what it saves loads the same way.
  const gone = run(
    state,
    shows(O, "lost-ola", "empty", 10),
    shows(O, "lost-ola", "empty", 25),
    step("no-ride", O, "lost-ola"),
  );
  assert.equal(nameOf(gone), "no-ride");
  const save = effects.find((effect) => effect.type === "save");
  assert.ok(save?.type === "save");
  assert.deepEqual(names(save.raw), all);
});

test("a place matches only with name, city and state", () => {
  const ours = trip.from;
  assert.ok(samePlace(ours, { ...ours, name: " example  PARK " }));
  for (const part of ["name", "city"] as const)
    assert.ok(!samePlace(ours, { ...ours, [part]: "Other" }));
  assert.ok(!samePlace(ours, { ...ours, state: "Bihar" }));
  const bare = { ...ours, state: null };
  assert.ok(!samePlace(ours, bare));
  assert.ok(!samePlace(bare, ours));
  assert.ok(!samePlace(bare, bare));
});

test("two cards that look the same give no fare for either", () => {
  const fare = { kind: "exact", paise: 100, at: at(0) } as const;
  const cards = faresById([
    { id: "auto", fare },
    { id: "bike", fare },
    { id: "bike", fare: { ...fare, paise: 200 } },
  ]);
  assert.deepEqual(cards, {
    auto: fare,
    bike: { kind: "none", why: "same-cards" },
  });
});

const effectsOf = (state: State, event: Event) => reduce(state, event).effects;
const pressesIn = (state: State, ...events: Event[]) => {
  let presses = 0;
  for (const event of events) {
    const next = reduce(state, event);
    state = next.state;
    presses += next.effects.filter(({ type }) => type === "press").length;
  }
  return presses;
};
/** What the app would have on disk after these events. */
function disk(state: State, ...events: Event[]) {
  let raw = "";
  for (const event of events) {
    const next = reduce(state, event);
    state = next.state;
    for (const effect of next.effects)
      if (effect.type === "save") raw = effect.raw;
  }
  return raw;
}
const toPress = [confirm(O, "a"), step("ready", O, "a"), saved(O, "a")];
const restart = (raw: string) => signedIn(load(raw, allOn(), at(100)).state);
const noRide = step("no-ride", O, "a");
const empty = (seconds: number) => shows(O, "a", "empty", seconds);

test("finding 1: an older ended ride on the page never ends the new one", () => {
  for (const end of ["completed", "cancelled", "no-driver"] as const) {
    const read = () => shows(O, "a", end);
    for (const state of [
      run(taken, read(), read()),
      run(pressed, { type: "lost", company: O }, read()),
      run(restart(disk(fresh, ...toPress)), read()),
    ]) {
      assert.equal(nameOf(state), "unknown", end);
      assert.equal(pressesIn(state, confirm(O, "b")), 0);
      assert.equal(nameOf(run(state, confirm(O, "b"))), "unknown");
    }
    // Never seen here, it ends like a "no ride" read: two, 15 s apart, and the user.
    const twice = run(taken, shows(O, "a", end, 10), shows(O, "a", end, 26));
    assert.equal(nameOf(twice), "unknown-none", end);
    assert.equal(nameOf(run(twice, noRide)), "no-ride");
  }
});

test("finding 1: that a ride was seen survives a restart", () => {
  const seen = [confirm(O, "a"), ...toPress.slice(1), press(O, "a")];
  for (const more of [
    [shows(O, "a", "searching")],
    [shows(O, "a", "assigned"), { type: "lost", company: O } as Event],
    [shows(O, "a", "searching"), shows(O, "a", "empty", 5)],
  ]) {
    const again = restart(disk(fresh, ...seen, ...more));
    assert.equal(nameOf(again), "unknown");
    assert.equal(nameOf(run(again, shows(O, "a", "cancelled"))), "cancelled");
    // Also through a second restart.
    const raw = disk(fresh, ...seen, ...more);
    const saved2 = load(raw, allOn(), at(100)).effects.at(-1);
    assert.ok(saved2?.type === "save");
    assert.equal(
      nameOf(run(restart(saved2.raw), shows(O, "a", "completed"))),
      "completed",
    );
  }
  // Rebuilt from broken data: we can't tell which ride an ended answer is about.
  const rebuilt = load("{", allOn(), at(0)).state;
  const read = run(rebuilt, shows(O, "lost-ola", "completed"));
  assert.equal(nameOf(read), "unknown");
});

test("finding 2: the press carries exactly the confirmed fare", () => {
  const range = { kind: "range", from: 9_000, to: 11_000, at: at(0) } as const;
  for (const agreed of [fare, range]) {
    const event = { ...confirm(O, "a"), fare: agreed } as Event;
    const state = run(fresh, event, step("ready", O, "a"));
    const found = effectsOf(state, saved(O, "a")).find(
      (effect) => effect.type === "press",
    );
    assert.deepEqual(found && "fare" in found && found.fare, agreed);
    // Held in memory until the press, and never saved.
    assert.ok(!disk(fresh, event, step("ready", O, "a")).includes("paise"));
    assert.ok(!disk(fresh, event, step("ready", O, "a")).includes("range"));
    // Dropped once it is handed over.
    assert.ok(
      !JSON.stringify(run(state, saved(O, "a")).pages).includes("paise"),
    );
  }
  for (const bad of [
    undefined,
    { kind: "none", why: "missing" },
    { kind: "exact", paise: 0, at: at(0) },
    { kind: "exact", paise: 1.5, at: at(0) },
    { kind: "range", from: 200, to: 100, at: at(0) },
    { ...fare, about: true },
  ]) {
    const event = { ...confirm(O, "a"), fare: bad } as unknown as Event;
    assert.equal(nameOf(run(fresh, event)), "idle", JSON.stringify(bad));
  }
});

test("finding 3: only answers after the press and newer than the rest count", () => {
  // From before the booking.
  const early = run(taken, empty(-5), empty(10), noRide);
  assert.equal(nameOf(early), "unknown");
  // A live read between the two "no ride" reads.
  const between = run(
    taken,
    shows(O, "a", "searching", 20),
    empty(10),
    empty(26),
    noRide,
  );
  assert.notEqual(nameOf(between), "no-ride");
  // A late read never moves a ride back.
  const late = run(
    taken,
    shows(O, "a", "assigned", 20),
    shows(O, "a", "searching", 10),
  );
  assert.equal(nameOf(late), "assigned");
  // A press without a time is not sent.
  const untimed = {
    type: "saved",
    company: O,
    rideId: "a",
    ok: true,
  } as unknown as Event;
  assert.equal(pressesIn(saving, untimed), 0);
  // An answer whose time can't be compared doesn't count.
  for (const steady of [undefined, Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    const bad = (seconds: number) =>
      ({ ...empty(seconds), steady }) as unknown as Event;
    assert.equal(nameOf(run(taken, bad(10), bad(30))), "taken");
    assert.equal(nameOf(run(unknown, bad(10), bad(30))), "unknown");
  }
  // A read from before the press that shows a ride: never pressed or asked again.
  const before = run(
    pressed,
    shows(O, "a", "searching", -5),
    press(O, "a", "refused"),
  );
  assert.equal(nameOf(before), "unknown");
});

const givenUp = run(taken, empty(10), empty(26), noRide);
const back = shows(O, "a", "assigned", 28);
const rideIds = (state: State) =>
  [
    ...(state.pages.ola?.page === "ride" ? [state.pages.ola.ride] : []),
    ...state.older,
  ]
    .filter((ride) => !isSettled(ride.state))
    .map((ride) => ride.id);
const bPressed = run(
  givenUp,
  confirm(O, "b"),
  step("ready", O, "b"),
  saved(O, "b", true, 30),
);

test("finding 4: a live answer after 'no ride' brings the ride back", () => {
  assert.equal(nameOf(givenUp), "no-ride");
  // However late it arrives.
  for (const answer of [back, shows(O, "a", "searching", 5)]) {
    const state = run(givenUp, answer);
    assert.equal(nameOf(state), "unknown");
    assert.ok(effectsOf(givenUp, answer).some(({ type }) => type === "read"));
    assert.equal(pressesIn(state, confirm(O, "b")), 0);
    assert.equal(nameOf(run(state, confirm(O, "b"))), "unknown");
  }
  // Also after the company's place went to the next confirmation or a sign-in.
  for (const state of [
    run(givenUp, confirm(O, "b")),
    run(givenUp, confirm(O, "b"), step("ready", O, "b")),
    run(givenUp, ...signIn(O, "t").slice(0, 2)),
    run(givenUp, ...signIn(O, "t")),
  ]) {
    const revived = run(state, back);
    assert.equal(nameOf(revived), "unknown");
    assert.equal(coverOf(revived, O).cover, "covered");
    assert.equal(pressesIn(revived, saved(O, "b", true, 40)), 0);
  }
});

test("finding 4: a ride that was never pressed comes back unopenable", () => {
  const theirs = run(
    waiting,
    noRide,
    shows(O, "a", "searching", 50),
    shows(O, "a", "searching", 51),
    cancel(O, "a", 51),
  );
  assert.equal(nameOf(theirs), "searching");
  assert.equal(coverOf(theirs, O).cover, "covered");
});

test("finding 4: with a newer ride pressed, neither is forgotten", () => {
  const both = run(bPressed, back);
  assert.equal(nameOf(both), "pressed");
  assert.deepEqual(rideIds(both), ["b", "a"]);
  assert.deepEqual(unknownElsewhere(both, "uber"), ["a"]);
  const again = load(disk(bPressed, back), allOn(), at(100));
  assert.deepEqual(rideIds(again.state), ["b", "a"]);
  // The newer one ends: the older one takes its place, and the page stays.
  const ends = [
    [press(O, "b", "refused")],
    [press(O, "b"), shows(O, "b", "empty", 40), shows(O, "b", "empty", 60)],
  ];
  for (const [index, events] of ends.entries()) {
    let state = both;
    for (const event of [
      ...events,
      ...(index ? [step("no-ride", O, "b")] : []),
    ]) {
      const next = reduce(state, event);
      state = next.state;
      for (const effect of next.effects)
        assert.ok(effect.type !== "release" && effect.type !== "close");
      assert.ok(
        next.effects.every(
          (effect) => effect.type !== "become" || effect.kind !== "held",
        ),
      );
    }
    assert.equal(nameOf(state), "unknown");
    assert.ok(rideIds(state).includes("a"));
    assert.equal(pressesIn(state, confirm(O, "c")), 0);
  }
  // While both are open, an ended answer can't be told apart.
  const seen = run(both, press(O, "b"), shows(O, "b", "searching", 40));
  const ended = run(seen, shows(O, "b", "completed", 41));
  assert.equal(nameOf(ended), "unknown");
  assert.deepEqual(rideIds(ended), ["b", "a"]);
});

test("finding 5: the 15 seconds run on the steady timer", () => {
  const timed = (wall: number, seconds: number) =>
    ({ ...empty(seconds), at: at(wall) }) as Event;
  // The phone's clock jumps an hour forward.
  const jumped = run(taken, timed(10, 10), timed(3611, 11));
  assert.equal(nameOf(jumped), "unknown");
  // The clock is set back: 15 s still passed.
  const setBack = run(taken, timed(10, 10), timed(-3600, 26));
  assert.equal(nameOf(setBack), "unknown-none");
  // The timer goes backwards: the count starts again.
  const backwards = run(taken, empty(100), empty(50), empty(120));
  assert.equal(nameOf(backwards), "unknown");
  assert.equal(nameOf(run(backwards, empty(135))), "unknown-none");
  // So does a restart.
  const again = restart(disk(fresh, ...toPress, press(O, "a"), empty(10)));
  assert.equal(nameOf(run(again, empty(26))), "unknown");
  assert.equal(nameOf(run(again, empty(26), empty(41))), "unknown-none");
});

test("finding 6: no press without a known sign-in", () => {
  const out = initial(allOn());
  const step1 = reduce(out, confirm(O, "a"));
  assert.equal(step1.state.pages.ola, undefined);
  assert.deepEqual(step1.effects, [
    { type: "needs-sign-in", company: O, rideId: "a" },
  ]);
  const signedOut: Event = { type: "signed-out", company: O };
  const expired: Event = {
    type: "answer",
    company: O,
    rideId: "old",
    answer: { state: "needs-user", why: "sign-in" },
    at: at(1),
    steady: steadyAt(1),
    paused: false,
  };
  for (const lose of [signedOut, expired]) {
    assert.equal(nameOf(run(fresh, lose, confirm(O, "a"))), "idle");
    // Expired between the confirmation and the press.
    for (const [state, event] of [
      [waiting, step("ready", O, "a")],
      [saving, saved(O, "a")],
    ] as const) {
      const next = reduce(run(state, lose), event);
      assert.equal(nameOf(next.state), "not-sent");
      assert.ok(next.effects.some(({ type }) => type === "needs-sign-in"));
      assert.ok(next.effects.every(({ type }) => type !== "press"));
    }
  }
  // Signing in again is enough; a restart forgets it.
  const inAgain = run(fresh, signedOut, ...signIn(O, "t"), confirm(O, "a"));
  assert.equal(nameOf(inAgain), "waiting");
  const loaded = load('{"v":1,"rides":[]}', allOn(), at(0)).state;
  assert.equal(nameOf(run(loaded, confirm(O, "a"))), "idle");
  // "Needs no sign-in" is data.
  const open = allOn();
  open.ola = { ...open.ola, needsSignIn: false };
  assert.equal(nameOf(run(initial(open), confirm(O, "a"))), "waiting");
});

test("finding 7: an id is spent at the confirmation, and after a restart", () => {
  const state = run(waiting, step("ready", O, "a"), {
    type: "lost",
    company: O,
  });
  assert.equal(nameOf(state), "not-sent");
  assert.equal(nameOf(run(state, confirm(O, "a"))), "not-sent");
  assert.equal(
    pressesIn(state, confirm(O, "a"), step("ready", O, "a"), saved(O, "a")),
    0,
  );
  const again = restart(disk(fresh, ...toPress));
  const done = run(again, empty(10), empty(26), noRide);
  assert.equal(nameOf(done), "no-ride");
  assert.equal(
    pressesIn(done, confirm(O, "a"), step("ready", O, "a"), saved(O, "a")),
    0,
  );
});

test("finding 8: any other answer starts the 'no ride' count again", () => {
  for (const other of [
    shows(O, "a", "blocked", 15),
    { type: "lost", company: O } as Event,
    shows(O, "a", "searching", 15),
  ]) {
    const state = run(taken, empty(10), other, empty(26), noRide);
    assert.notEqual(nameOf(state), "no-ride");
  }
});

test("finding 9: an ignored confirmation or 'no ride' is not silent", () => {
  for (const [state, event] of [
    [waiting, confirm(O, "b")],
    [saving, noRide],
    [pressed, noRide],
  ] as const) {
    assert.deepEqual(effectsOf(state, event), [
      {
        type: "ignored",
        company: O,
        rideId: (event as { rideId: string }).rideId,
        event: event.type,
      },
    ]);
  }
});

test("finding 10: a late sign-in answer from a closed page changes nothing", () => {
  const second = run(
    fresh,
    ...signIn(O, "1").slice(0, 1),
    { type: "left", company: O },
    ...signIn(O, "2").slice(0, 1),
  );
  for (const late of signIn(O, "1").slice(1, 3)) {
    assert.equal(nameOf(run(second, late)), "to-sign-in");
    assert.equal(coverOf(run(second, late), O).cover, "covered");
  }
});

test("finding 11: a saved ride with an ended or unknown state name", () => {
  const entry = { id: "a", company: O, trip, vehicle: "auto" };
  for (const state of ["cancelled", "completed", "no-driver", "no-ride", "?"]) {
    const raw = JSON.stringify({
      v: 1,
      rides: [{ ...entry, state, checkedAt: at(0) }],
    });
    assert.equal(nameOf(load(raw, allOn(), at(0)).state), "unknown", state);
  }
});
