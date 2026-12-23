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
  };
  return { uber: one, ola: one, rapido: one };
};
const at = (seconds: number) =>
  new Date(Date.UTC(2026, 11, 23, 1, 0, seconds)).toISOString();
const trip: Trip = {
  from: { name: "Example Park", city: "Pune", state: "Maharashtra" },
  to: { name: "Sample Station", city: "Pune", state: "Maharashtra" },
};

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
const saved = (company: Company, rideId: string, ok = true): Event => ({
  type: "saved",
  company,
  rideId,
  ok,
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
  seconds = 1,
  paused = false,
): Event => ({
  type: "answer",
  company,
  rideId,
  answer:
    ride === "empty" || ride === "blocked"
      ? { state: ride }
      : { state: "ok", data: { ride } },
  at: at(seconds),
  paused,
});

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
const fresh = initial(allOn());
const waiting = run(fresh, confirm(O, "a"));
const saving = run(waiting, step("ready", O, "a"));
const pressed = run(saving, saved(O, "a"));
const taken = run(pressed, press(O, "a"));
const searching = run(taken, shows(O, "a", "searching"));
const assigned = run(searching, shows(O, "a", "assigned"));
const cancelling = run(assigned, cancel(O, "a"));
const left = run(cancelling, { type: "left", company: O });
const unknown = run(taken, { type: "lost", company: O });
const toSignIn = run(fresh, { type: "sign-in", company: O });
const signingIn = run(toSignIn, { type: "sign-in-shown", company: O });

const SAMPLES: Record<string, State> = {
  idle: fresh,
  "to-sign-in": toSignIn,
  "signing-in": signingIn,
  "to-fares": run(signingIn, {
    type: "sign-in-result",
    company: O,
    outcome: "signed-in",
  }),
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

const EVENTS: Record<string, Event> = {
  rules: { type: "rules", rules: allOn() },
  "sign-in": { type: "sign-in", company: O },
  "sign-in shown": { type: "sign-in-shown", company: O },
  "signed-in": { type: "sign-in-result", company: O, outcome: "signed-in" },
  "needs-sign-in": {
    type: "sign-in-result",
    company: O,
    outcome: "needs-sign-in",
  },
  "sign-in failed": { type: "sign-in-result", company: O, outcome: "failed" },
  "sign-in unknown": { type: "sign-in-result", company: O, outcome: "unknown" },
  "fares ok": { type: "fares-page", company: O, confirmed: true },
  "fares not": { type: "fares-page", company: O, confirmed: false },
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
  unknown: { ...followed, lost: "unknown" },
  // Any answer that isn't "no ride" starts the two reads again.
  "unknown-none": {
    ...followed,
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
  "no-ride": startAgain,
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
    assert.deepEqual(types(fresh, bad), []);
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
  assert.deepEqual(types(waiting, confirm("uber", "a")), []);
  // A second tap while the first is under way does nothing.
  assert.deepEqual(types(waiting, confirm(O, "b")), []);
});

test("rule 4: unknown is never pressed again or asked a second time", () => {
  assert.deepEqual(types(unknown, confirm(O, "b")), []);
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
  assert.deepEqual(types(searching, shows(O, "a", "assigned", 1, true)), [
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
  assert.deepEqual(types(unknown, confirm("rapido", "r")), []);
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
  assert.deepEqual(types(run(fresh, stopped), confirm(O, "a")), []);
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
      assert.deepEqual(types(state, confirm(company, "a")), []);
      assert.deepEqual(types(state, { type: "sign-in", company }), []);
    }
  }
  const unsupported = allOn();
  unsupported.ola = { ...unsupported.ola, loginUnsupported: "2026-12-23" };
  const state = initial(unsupported);
  assert.deepEqual(types(state, { type: "sign-in", company: O }), []);
});

test("sign-in: open with no ride, then covered until the fares page", () => {
  assert.deepEqual(types(fresh, { type: "sign-in", company: O }), [
    "open-sign-in",
  ]);
  assert.equal(coverOf(toSignIn, O).cover, "covered");
  assert.equal(coverOf(signingIn, O).cover, "signing-in");
  const back = SAMPLES["to-fares"] as State;
  assert.equal(coverOf(back, O).cover, "covered");
  assert.deepEqual(types(back, EVENTS["fares ok"] as Event), []);
  assert.deepEqual(types(back, EVENTS["fares not"] as Event), ["close"]);
  assert.deepEqual(types(back, { type: "lost", company: O }), ["close"]);
  for (const state of [searching, unknown, saving])
    assert.deepEqual(types(state, { type: "sign-in", company: O }), []);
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

test("random events and restarts never break the promises", () => {
  const reached = new Set<string>();
  for (let seed = 1; seed <= 3000; seed++) {
    const pick = random(seed);
    let state = fresh;
    let disk: string | null = null;
    let ids = 0;
    /** Ids from before a restart are never offered again: the app makes a new one each time. */
    let old = 0;
    const confirmed = new Set<string>();
    const pressedIds = new Set<string>();
    /** A sent ride per company that has not been refused or ended. */
    const out: Partial<Record<Company, string>> = {};
    /** The ride whose last word from its page was "I am here". */
    const onPage: Partial<Record<Company, string>> = {};
    const trail: string[] = [];
    for (let i = 0; i < 120; i++) {
      const company = RIDE_COMPANIES[pick(3)] as Company;
      const slot = state.pages[company];
      const id = slot?.page === "ride" ? slot.ride.id : "none";
      const event: Event | null = [
        () => confirm(company, `${++ids}`, unknownElsewhere(state, company)),
        () => confirm(company, `${++ids}`),
        () => confirm(company, `${old + 1 + pick(ids - old + 1)}`),
        () => step("ready", company, id),
        () => step("ready", company, id),
        () => step("busy", company, id),
        () => saved(company, id),
        () => saved(company, id),
        () => saved(company, id, pick(3) > 0),
        () => press(company, id),
        () => press(company, id, "refused"),
        () => shows(company, id, "searching", i, !pick(3)),
        () => shows(company, id, "assigned", i, !pick(3)),
        () => shows(company, id, "cancelled", i),
        () => shows(company, id, "completed", i),
        () => shows(company, id, "no-driver", i),
        () => shows(company, id, "empty", i),
        () => shows(company, id, "empty", i + 30),
        () => shows(company, id, "blocked", i),
        () => shows(company, `${pick(ids + 1)}`, "completed", i),
        () => cancel(company, id, i),
        () => cancel(company, id, i),
        () => step("no-ride", company, id),
        () => ({ type: "lost", company }) as Event,
        () => ({ type: "left", company }) as Event,
        () => ({ type: "sign-in", company }) as Event,
        () => ({ type: "sign-in-shown", company }) as Event,
        () =>
          ({
            type: "sign-in-result",
            company,
            outcome: (["signed-in", "failed", "unknown"] as const)[pick(3)],
          }) as Event,
        () => ({ type: "fares-page", company, confirmed: !!pick(2) }) as Event,
        () => null,
      ][pick(30)]?.() as Event | null;
      trail.push(event ? event.type : "restart");
      const why = () => `seed ${seed}: ${trail.slice(-12).join(", ")}`;
      const before: State = state;
      if (!event) old = ids + 1;
      if (!event) ids = old;
      if (!event) for (const c of RIDE_COMPANIES) delete onPage[c];
      // Leaving a covered page changes nothing on it; leaving an open one does.
      if (
        event?.type === "lost" ||
        (event?.type === "left" &&
          coverOf(before, event.company).cover === "confirmed-ride")
      )
        delete onPage[event.company];
      if (event?.type === "answer") {
        const slot = before.pages[event.company];
        if (slot?.page === "ride" && slot.ride.id === event.rideId) {
          const { answer } = event;
          if (
            answer.state === "ok" &&
            ["searching", "assigned"].includes(answer.data.ride)
          )
            onPage[event.company] = event.rideId;
          else delete onPage[event.company];
        }
      }
      const next: Step = event
        ? reduce(state, event)
        : load(disk, allOn(), at(i));
      state = next.state;
      for (const effect of next.effects) {
        if (effect.type === "save") {
          disk = effect.raw;
          if (effect.ack) confirmed.add(effect.ack.rideId);
        }
        if (effect.type === "press") {
          assert.equal(event?.type, "saved", why());
          assert.ok(!pressedIds.has(effect.rideId), why());
          assert.equal(out[effect.company], undefined, why());
          assert.ok(disk?.includes(`"id":"${effect.rideId}"`), why());
          pressedIds.add(effect.rideId);
          out[effect.company] = effect.rideId;
        }
        if (effect.type === "show") assert.equal(event?.type, "cancel", why());
        if (effect.type === "close")
          assert.notEqual(before.pages[effect.company]?.page, "ride", why());
        if (effect.type === "release") {
          const now = state.pages[effect.company];
          assert.ok(now?.page === "ride" && isSettled(now.ride.state), why());
        }
        // `held` is the first page to close, so never for a ride that may be live.
        if (effect.type === "become" && effect.kind === "held") {
          const now = state.pages[effect.company];
          assert.ok(now?.page === "ride", why());
          assert.equal(now.ride.state, "not-sent", why());
        }
        if (effect.type === "become" && effect.kind === "locked")
          assert.ok(event?.type === "answer" && !event.paused, why());
      }
      for (const company of RIDE_COMPANIES) {
        const now = state.pages[company];
        const current = now?.page === "ride" ? now.ride : undefined;
        if (current?.state === "cancelling") {
          const was = before.pages[company];
          if (was?.page !== "ride" || was.ride.state !== "cancelling")
            assert.equal(event?.type, "cancel", why());
        }
        const opened =
          coverOf(before, company).cover !== "confirmed-ride" &&
          coverOf(state, company).cover === "confirmed-ride";
        if (opened) assert.equal(onPage[company], current?.id, why());
        const cover = coverOf(state, company);
        if (cover.cover === "signing-in")
          assert.equal(now?.page, "signing-in", why());
        if (cover.cover === "confirmed-ride")
          assert.ok(confirmed.has(cover.rideId), why());
        const sent = out[company];
        if (!sent) continue;
        const refused =
          event?.type === "press" &&
          event.company === company &&
          event.answer === "refused" &&
          current?.state === "not-sent";
        assert.ok(current, why());
        if (refused || isSettled(current.state)) delete out[company];
        else assert.notEqual(current.state, "not-sent", why());
      }
      for (const company of RIDE_COMPANIES) reached.add(nameOf(state, company));
    }
  }
  // The walk has to get everywhere, or it proves little.
  assert.deepEqual([...reached].sort(), Object.keys(SAMPLES).sort());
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
    state: fresh,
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
  assert.deepEqual(names(v1(entry)), ["idle", "idle", "idle"]);
  const only = ["idle", "unknown", "idle"];
  const all = ["unknown", "unknown", "unknown"];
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
  assert.deepEqual(types(state, confirm(O, "b")), []);
  // It can still end, and what it saves loads the same way.
  const seen = run(state, shows(O, "lost-ola", "completed"));
  assert.equal(nameOf(seen), "completed");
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
