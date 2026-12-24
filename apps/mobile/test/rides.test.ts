import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type {
  RideFare,
  RidePlace,
  RideTrip,
} from "../../../packages/capture/src/rides/answer.ts";
import { madeUpOrigin, mayUncover } from "../rides/build.ts";
import { companies } from "../rides/companies.ts";
import { ARM_MS, COVERED, type Cover, cover } from "../rides/cover.ts";
import {
  fareText,
  httpStatus,
  lowest,
  pageMessage,
  placed,
  type Row,
  type Status,
  sortRows,
  statusOf,
  WORDS,
} from "../rides/fares.ts";
import { createLoads, DAY_LOADS, HOUR_LOADS, REST_MS } from "../rides/loads.ts";
import { everyPlace, findPlaces, ridePlaces } from "../rides/places.ts";
import { comparePlaces, compareWords, metres } from "../rides/shown.ts";
import { RIDES_ON } from "../rides/switch.ts";

const place = (more: Partial<RidePlace> = {}): RidePlace => ({
  name: "Lime Street",
  area: "Old Quarter",
  city: "Bengaluru",
  state: "Karnataka",
  latitude: 12.97,
  longitude: 77.6,
  ...more,
});
const trip: RideTrip = {
  pickup: place(),
  drop: place({ name: "Fern Park", area: "North End", latitude: 12.99 }),
};
const SHOWN = {
  pickup: "Lime Street, Old Quarter, Bengaluru, Karnataka 560001, India",
  drop: "Fern Park, North End, Bengaluru, Karnataka 560038, India",
};
const find = (...known: RidePlace[]) => {
  const asked: string[] = [];
  return Object.assign(
    async (words: string) => {
      asked.push(words);
      return known;
    },
    { asked },
  );
};

test("an address in another city or state is elsewhere, whatever its order or spelling", () => {
  for (const [address, match] of [
    [SHOWN.pickup, "same"],
    ["Lime Street, Old Quarter, Bangalore, Karnataka, India", "same"],
    ["lime  street, old quarter, Bengaluru, Karnataka, 560001", "same"],
    // Our place has an area and the page's address none: it may be another of that name.
    ["Lime Street, Bengaluru, Karnataka 560066, India", "unsure"],
    // Right city and state, other or fewer words.
    [
      "Lime Road, Lime Road, West Side, Bengaluru, Karnataka 560001, India",
      "unsure",
    ],
    ["Lime Street, Hosur, Bengaluru, Karnataka, India", "unsure"],
    ["Lime Street Village, Bengaluru, Karnataka, India", "unsure"],
    ["Lime Street, Bengaluru", "unsure"],
    ["Lime Street, Bengaluru 560001, India", "unsure"],
    // Another city or state, or none to be seen.
    ["Lime Street, Mysuru, Karnataka, India", "elsewhere"],
    ["Lime Street, Bengaluru, Hosur, Tamil Nadu, India", "elsewhere"],
    ["Lime Street, Bengaluru, Anekal, Karnataka, India", "elsewhere"],
    ["Lime Street, Bengaluru, Kerala, India", "elsewhere"],
    ["Lime Street, Bengaluru Road, Karnataka, India", "elsewhere"],
    ["Lime Street, Karnataka, India", "elsewhere"],
    ["Lime Street, Bengaluru, India, Karnataka", "elsewhere"],
    ["Lime Street", "elsewhere"],
    ["", "elsewhere"],
    ["Bengaluru, Lime Street, Karnataka", "elsewhere"],
  ] as const)
    assert.equal(compareWords(address, place()), match, address);
});

test("no area on either side: check the places, whatever the PIN and the search say", async () => {
  const ours = place({ area: "" });
  for (const address of [
    "Lime Street, Bengaluru, Karnataka 560066, India",
    // As a real page wrote a whole quarter: not even a PIN.
    "Lime Street, Bengaluru, Karnataka, India",
  ]) {
    assert.equal(compareWords(address, ours), "unsure", address);
    // Also when the search knows only ours.
    assert.equal(
      await comparePlaces(
        { ...SHOWN, pickup: address },
        { ...trip, pickup: ours },
        async (words) => [words.startsWith("Lime") ? ours : trip.drop],
      ),
      "unsure",
      address,
    );
  }
});

test("a town of the state Puducherry isn't the city Puducherry", () => {
  const ours = place({ city: "Puducherry", state: "Puducherry" });
  for (const [address, match] of [
    ["Lime Street, Old Quarter, Puducherry, Puducherry 605001", "same"],
    ["Lime Street, Puducherry 605001, India", "unsure"],
    ["Lime Street, Karaikal, Puducherry 609602, India", "elsewhere"],
    ["Karaikal, Puducherry 609602, India", "elsewhere"],
    ["Lime Street, Karaikal, Puducherry, Puducherry 609602", "elsewhere"],
    ["Lime Street, Mahe, Pondicherry 673310, India", "elsewhere"],
    ["Lime Street, Yanam, Puducherry 533464, India", "elsewhere"],
  ] as const)
    assert.equal(compareWords(address, ours), match, address);
  assert.equal(
    compareWords(
      "Lime Street, Old Quarter, Karaikal, Puducherry 609602, India",
      place({ city: "Karaikal", state: "Puducherry" }),
    ),
    "same",
  );
});

test("a city that is also a state, two cities with one name, and a state we don't know", () => {
  const chandigarh = place({
    city: "Chandigarh",
    state: "Chandigarh",
  });
  assert.equal(
    compareWords(
      "Lime Street, Old Quarter, Chandigarh, 160017, India",
      chandigarh,
    ),
    "unsure",
  );
  assert.equal(
    compareWords(
      "Lime Street, Old Quarter, Chandigarh, Chandigarh, India",
      chandigarh,
    ),
    "same",
  );
  const delhi = place({ city: "Delhi", state: "Delhi" });
  assert.equal(
    compareWords(
      "Lime Street, Old Quarter, New Delhi, Delhi 110001, India",
      delhi,
    ),
    "same",
  );
  const aurangabad = place({ city: "Aurangabad", state: "Maharashtra" });
  assert.equal(
    compareWords("Lime Street, Aurangabad, Bihar, India", aurangabad),
    "elsewhere",
  );
  assert.equal(
    compareWords("Lime Street, Bengaluru, Karnataka", place({ state: "" })),
    "unsure",
  );
});

test("more than two kilometres off is elsewhere, but only when the position is known", async () => {
  const near = place({ latitude: 12.98 });
  const far = place({ latitude: 12.99 });
  assert.ok(
    metres(near, trip.pickup) < 2000 && metres(far, trip.pickup) > 2000,
  );
  const other = (...known: RidePlace[]) =>
    comparePlaces(SHOWN, trip, async (words) =>
      words.startsWith("Fern") ? [trip.drop] : known,
    );
  assert.equal(await other(near), "same");
  assert.equal(await other(far), "elsewhere");
  // Two places of that name: nobody can tell which one the page means.
  assert.equal(await other(near, far), "unsure");
  assert.equal(await other(), "unsure");
  // Another name or city says nothing about this one.
  assert.equal(await other({ ...far, name: "Lime Street East" }), "unsure");
  assert.equal(await other({ ...far, city: "Mysuru" }), "unsure");
});

test("the page's own words are looked up, never the trip; nothing is asked for another city", async () => {
  const words = {
    pickup: "Lime Road, West Side, Bengaluru, Karnataka 560001, India",
    drop: "Fern Gate, Bengaluru, Karnataka 560038, India",
  };
  const known = find();
  assert.equal(await comparePlaces(words, trip, known), "unsure");
  assert.deepEqual(known.asked, [
    "Lime Road, Bengaluru",
    "Fern Gate, Bengaluru",
  ]);
  const idle = find();
  assert.equal(
    await comparePlaces(
      { ...words, drop: "Fern Gate, Kochi, Kerala, India" },
      trip,
      idle,
    ),
    "elsewhere",
  );
  assert.deepEqual(idle.asked, []);
  // The trip the other way round, and one place for both ends.
  assert.equal(
    await comparePlaces(
      { pickup: SHOWN.drop, drop: SHOWN.pickup },
      trip,
      find(),
    ),
    "elsewhere",
  );
  assert.equal(
    await comparePlaces({ ...SHOWN, drop: SHOWN.pickup }, trip, find()),
    "elsewhere",
  );
});

test("a look-up is one request to the first service and keeps places of one name apart", async () => {
  const feature = (latitude: number, countrycode = "IN") => ({
    geometry: { type: "Point", coordinates: [77.6, latitude] },
    properties: { countrycode, name: "Lime Street", city: "Bengaluru" },
  });
  const data = { features: [feature(12.97), feature(13.2), feature(12, "LK")] };
  assert.equal(everyPlace(data).length, 2);
  assert.equal(ridePlaces(data).length, 1);
  const asked: string[] = [];
  const answer = (ok: boolean) =>
    (async (url: string) => {
      asked.push(new URL(url).host);
      return { ok, json: async () => data };
    }) as unknown as typeof fetch;
  const { signal } = new AbortController();
  assert.equal(
    (await findPlaces("Lime Street, Bengaluru", signal, answer(true))).length,
    2,
  );
  assert.deepEqual(
    await findPlaces("Lime Street, Bengaluru", signal, answer(false)),
    [],
  );
  assert.deepEqual(asked, ["photon.komoot.io", "photon.komoot.io"]);
});

test("the map service's own answers give each place its name, area, city and state", () => {
  const saved: Record<string, unknown[]> = JSON.parse(
    readFileSync(new URL("place-answers.json", import.meta.url), "utf8"),
  );
  const [first] = ridePlaces({ features: saved["Indiranagar Bengaluru"] });
  assert.deepEqual(
    [first?.name, first?.area, first?.city, first?.state],
    ["Indiranagar", "", "Bengaluru", "Karnataka"],
  );
  for (const [query, features] of Object.entries(saved)) {
    const places = ridePlaces({ features });
    assert.ok(places.length, query);
    for (const { name, state } of places) assert.ok(name && state, query);
  }
});

const fare = (from: number, to = from): RideFare["fare"] => ({
  from: from * 100,
  to: to * 100,
});
const message = (data: unknown, state = "ok") =>
  JSON.stringify({ type: "thriftto-page", answer: { state, data } });
const auto = { id: "r1", vehicle: "Auto", fare: fare(64, 83), waitMin: null };

test("fares without the page's two addresses, or not as agreed, are not shown", () => {
  const good = pageMessage(message({ ...SHOWN, fares: [auto] }));
  assert.equal(good?.state, "ok");
  for (const data of [
    { fares: [auto] },
    { ...SHOWN, drop: " ", fares: [auto] },
    { ...SHOWN, pickup: "a".repeat(201), fares: [auto] },
    { ...SHOWN, pickup: "Lime \u202eStreet", fares: [auto] },
    { ...SHOWN, fares: [auto, auto] },
    { ...SHOWN, fares: [{ ...auto, fare: { from: 8300, to: 6400 } }] },
    { ...SHOWN, fares: [{ ...auto, fare: { from: 64.5, to: 83 } }] },
    { ...SHOWN, fares: [auto, { ...auto, id: "r2", fare: "₹ 83" }] },
    { ...SHOWN, fares: [{ ...auto, fare: null }] },
    { ...SHOWN, fares: [] },
  ])
    assert.equal(
      pageMessage(message(data))?.state,
      "changed",
      JSON.stringify(data),
    );
  assert.equal(pageMessage('{"type":"other"}'), undefined);
  assert.equal(pageMessage("x"), undefined);
});

test("fares say Check the places until both are surely ours, and none show for elsewhere", async () => {
  const status = statusOf(
    { state: "ok", data: { ...SHOWN, fares: [auto] } },
    5,
  );
  assert.equal(status.state === "fares" && status.check, true);
  const known = async (words: string) =>
    [trip.pickup, trip.drop].filter(({ name }) => words.startsWith(name));
  const sure = await placed(status, trip, known);
  assert.deepEqual(sure, { ...status, check: false });
  assert.deepEqual(await placed(status, trip, find()), {
    ...status,
    check: true,
  });
  assert.deepEqual(
    await placed(
      { ...status, drop: "Fern Park, Mysuru, Karnataka" } as Status,
      trip,
      known,
    ),
    { state: "other-place" },
  );
});

const row = (key: string, value: RideFare["fare"], check = false): Row => ({
  key,
  company: key,
  fare: { ...auto, fare: value },
  at: 0,
  check,
});

test("rows go by fare, unread ones last; overlapping ranges have no lowest", () => {
  const rows = [
    row("none", null),
    row("wide", fare(80, 140)),
    row("high", fare(150, 170)),
    row("narrow", fare(80, 95)),
    row("low", fare(60, 79)),
  ];
  assert.deepEqual(
    sortRows(rows).map(({ key }) => key),
    ["low", "narrow", "wide", "high", "none"],
  );
  assert.equal(lowest(rows), "low");
  assert.equal(lowest(rows.filter(({ key }) => key !== "low")), undefined);
  // Touching ranges could be the same fare.
  assert.equal(
    lowest([row("a", fare(60, 80)), row("b", fare(80, 95))]),
    undefined,
  );
  assert.equal(lowest([row("a", fare(60)), row("b", fare(61))]), "a");
  // One fare alone is compared with nothing.
  assert.equal(lowest([row("a", fare(60)), row("b", null)]), undefined);
  assert.equal(lowest([]), undefined);
  assert.equal(fareText({ from: 131000, to: 138500 }), "₹1,310–1,385");
  assert.equal(fareText({ from: 6400, to: 6400 }), "₹64");
});

test("every failure has a sentence of its own", () => {
  const sentences = Object.values(WORDS);
  assert.equal(new Set(sentences).size, sentences.length);
  for (const words of sentences) assert.match(words, /^[A-Z].*[.…]$/);
  // The page says "no service" too when its own request failed.
  assert.doesNotMatch(WORDS["no-service"] + WORDS["no-fares"], /serv/i);
  const changed = (code: string) =>
    statusOf({ state: "changed", code }, 0).state;
  assert.equal(changed("noService"), "no-service");
  assert.equal(changed("otherPlace"), "other-place");
  assert.equal(changed("tooMany"), "too-many");
  assert.equal(changed("notDrawn"), "slow");
  assert.equal(changed("noFares"), "changed");
  assert.equal(statusOf({ state: "blocked" }, 0).state, "refused");
  assert.equal(
    statusOf({ state: "needs-user", why: "sign-in" }, 0).state,
    "sign-in",
  );
  assert.equal(
    statusOf({ state: "needs-user", why: "check" }, 0).state,
    "check",
  );
  assert.deepEqual(
    [401, 403, 429, 404, 500, 503].map((status) => httpStatus(status).state),
    ["sign-in", "refused", "too-many", "changed", "down", "down"],
  );
});

function store(raw: string | null = null) {
  const kept = { raw };
  return {
    kept,
    read: async () => kept.raw,
    write: async (value: string) => {
      kept.raw = value;
    },
  };
}

test("loads stop at 25 an hour and 60 a day, also after a restart", async () => {
  let now = 1_800_000_000_000;
  const storage = store();
  const start = () => createLoads(storage, () => now);
  let loads = start();
  // All asked at once: still not one too many.
  const first = await Promise.all(
    Array.from({ length: HOUR_LOADS + 2 }, () => loads.take("rapido")),
  );
  assert.equal(first.filter((stop) => !stop).length, HOUR_LOADS);
  assert.deepEqual(first.at(-1), { state: "limit" });
  assert.equal(await loads.take("alder"), undefined);
  loads = start();
  assert.deepEqual(await loads.take("rapido"), { state: "limit" });
  let day = HOUR_LOADS;
  for (let hour = 0; hour < 4; hour++) {
    now += 3_600_000;
    for (let i = 0; i < 30; i++) if (!(await loads.take("rapido"))) day++;
  }
  assert.equal(day, DAY_LOADS);
  now += 24 * 3_600_000;
  assert.equal(await loads.take("rapido"), undefined);
});

const HOUR = 3_600_000;

test("after a refusal nothing loads for two hours, then once; refused again, not that day", async () => {
  assert.equal(REST_MS, 2 * HOUR);
  for (const state of ["refused", "too-many", "check", "sign-in"] as const) {
    let now = 1_800_000_000_000;
    const storage = store();
    const start = () => createLoads(storage, () => now);
    let loads = start();
    await loads.take("rapido");
    await loads.ended("rapido", { state });
    assert.deepEqual(await loads.take("rapido"), { state });
    // Being told so is no new refusal.
    now += REST_MS - 1;
    await loads.ended("rapido", { state });
    loads = start();
    assert.deepEqual(await loads.take("rapido"), { state }, "after a restart");
    now += 1;
    assert.equal(await loads.take("rapido"), undefined, "one look");
    await loads.ended("rapido", { state });
    now += 24 * HOUR - 1;
    loads = start();
    assert.deepEqual(await loads.take("rapido"), { state }, "not that day");
    now += 1;
    assert.equal(await loads.take("rapido"), undefined, "the next day");
    // Fares in between: the next refusal is a first one.
    await loads.ended("rapido", { state });
    now += REST_MS;
    await loads.take("rapido");
    await loads.ended("rapido", { state: "fares" } as Status);
    await loads.ended("rapido", { state });
    now += REST_MS;
    assert.equal(await loads.take("rapido"), undefined, "fares in between");
  }
  const loads = createLoads(store());
  for (const state of ["slow", "offline", "changed", "down"] as const)
    await loads.ended("rapido", { state, code: "x" } as Status);
  assert.equal(await loads.take("rapido"), undefined);
});

test("the one look after a rest starts it again, whatever comes of it; only fares lift it", async () => {
  let now = 1_800_000_000_000;
  const storage = store();
  const start = () => createLoads(storage, () => now);
  const refused = { state: "refused" } as const;
  await start().take("rapido");
  await start().ended("rapido", refused);
  now += REST_MS;
  // Unseen, as when the trip is changed meanwhile, or without an answer.
  for (const state of [undefined, "slow", "offline", "changed", "down"]) {
    assert.equal(await start().take("rapido"), undefined, "one look");
    if (state)
      await start().ended("rapido", { state, code: "x" } as unknown as Status);
    assert.deepEqual(await start().take("rapido"), refused, `${state}`);
    now += REST_MS - 1;
    assert.deepEqual(await start().take("rapido"), refused, `${state}`);
    now += 1;
  }
  assert.equal(await start().take("rapido"), undefined);
  await start().ended("rapido", { state: "fares" } as Status);
  assert.equal(await start().take("rapido"), undefined, "lifted");
});

test("no fares twice in a row rests like a refusal; fares in between forget the first", async () => {
  let now = 1_800_000_000_000;
  const storage = store();
  const start = () => createLoads(storage, () => now);
  const none = { state: "no-service" } as const;
  await start().ended("rapido", none);
  assert.equal(await start().take("rapido"), undefined);
  await start().ended("rapido", { state: "fares" } as Status);
  await start().ended("rapido", none);
  assert.equal(await start().take("rapido"), undefined);
  await start().ended("rapido", { state: "slow" });
  await start().ended("rapido", none);
  assert.deepEqual(await start().take("rapido"), { state: "no-fares" });
  assert.equal(await start().take("alder"), undefined);
  now += REST_MS;
  assert.equal(await start().take("rapido"), undefined);
  await start().ended("rapido", none);
  now += REST_MS;
  assert.deepEqual(await start().take("rapido"), { state: "no-fares" });
});

test("a count that makes no sense stops every load for a day, then a new one begins", async () => {
  for (const raw of [
    "{",
    "null",
    "[1]",
    '{"rapido":{"times":"x"}}',
    '{"rapido":null}',
    '{"rapido":{"times":[1],"rest":{"at":1,"state":"later"}}}',
  ]) {
    let now = 1_800_000_000_000;
    const storage = store(raw);
    const start = () => createLoads(storage, () => now);
    const uncounted = { state: "uncounted" };
    assert.deepEqual(await start().take("rapido"), uncounted, raw);
    now += 24 * HOUR - 1;
    assert.deepEqual(await start().take("rapido"), uncounted, raw);
    assert.deepEqual(await start().take("alder"), uncounted, raw);
    now += 1;
    const loads = start();
    for (let i = 0; i < HOUR_LOADS; i++)
      assert.equal(await loads.take("rapido"), undefined, raw);
    assert.deepEqual(await start().take("rapido"), { state: "limit" }, raw);
  }
});

test("a count that can't be read or written allows no load, and holds no trip", async () => {
  const uncounted = { state: "uncounted" };
  const storage = store();
  const net = { read: false, write: false };
  const loads = createLoads(
    {
      read: async () => (net.read ? storage.read() : Promise.reject()),
      write: async (value) =>
        net.write ? storage.write(value) : Promise.reject(),
    },
    () => 7,
  );
  assert.deepEqual(await loads.take("rapido"), uncounted);
  net.read = true;
  assert.deepEqual(await loads.take("rapido"), uncounted);
  net.write = true;
  assert.equal(await loads.take("rapido"), undefined);
  assert.equal(storage.kept.raw, '{"rapido":{"times":[7]}}');
  // A refusal that couldn't be written is still known while the app runs.
  net.write = false;
  await loads.ended("rapido", { state: "refused" });
  net.write = true;
  assert.deepEqual(await loads.take("rapido"), { state: "refused" });
});

const ORIGIN = "http://127.0.0.1:9456";

test("a made-up build has no real company's page, a normal build no made-up one", () => {
  for (const company of companies(ORIGIN))
    if (company.url) assert.ok(company.url(trip).startsWith(`${ORIGIN}/`));
  const real = companies(undefined);
  assert.deepEqual(
    real.map(({ name, reads, note }) => [name, reads, note]),
    [
      ["Rapido", true, ""],
      ["Ola", false, "Ola fares aren't available in thriftto yet."],
      ["Uber", false, "Uber fares aren't available in thriftto yet."],
    ],
  );
  assert.deepEqual(
    real.filter(({ url }) => url).map(({ id }) => id),
    ["rapido"],
  );
  assert.ok(real[0]?.script.includes("thriftto-page"));
  const url = new URL(
    real[0]?.url?.({
      pickup: place({ name: "A/B, C Road" }),
      drop: trip.drop,
    }) ?? "",
  );
  assert.equal(url.host, "m.rapido.bike");
  assert.deepEqual(url.pathname.split("/").slice(3).map(decodeURIComponent), [
    "A B  C Road,Bengaluru",
    "Fern Park,Bengaluru",
  ]);
});

test("the cover lifts over the made-up server only, and never without one", () => {
  assert.equal(mayUncover(`${ORIGIN}/c/alder#x`, ORIGIN), true);
  for (const url of [
    "https://m.rapido.bike/unup-home",
    `${ORIGIN}9/c/alder`,
    `${ORIGIN}@m.rapido.bike/`,
    "http://127.0.0.1.example.org:9456/",
    "about:blank",
    "",
  ])
    assert.equal(mayUncover(url, ORIGIN), false, url);
  assert.equal(mayUncover(`${ORIGIN}/c/alder`, undefined), false);
  for (const raw of [
    "https://m.rapido.bike",
    "http://10.0.2.2:9456",
    "http://127.0.0.1:9456/",
    "http://127.0.0.1:80@m.rapido.bike:9456",
    "",
  ])
    assert.equal(madeUpOrigin(raw), undefined, raw);
  assert.equal(madeUpOrigin(ORIGIN), ORIGIN);
});

test("the cover opens only by our button, a wait and the confirmation", () => {
  const ask = { type: "ask", at: 1000, allowed: true } as const;
  const asking = cover(COVERED, ask);
  assert.equal(asking.step, "asking");
  assert.equal(cover(COVERED, { ...ask, allowed: false }), COVERED);
  assert.equal(cover(COVERED, { type: "confirm", at: 9000 }), COVERED);
  assert.equal(cover(COVERED, { type: "lifted" }), COVERED);
  // The second half of a double tap.
  assert.equal(cover(asking, { ...ask, at: 1100 }), asking);
  assert.equal(
    cover(asking, { type: "confirm", at: 1000 + ARM_MS - 1 }),
    asking,
  );
  assert.equal(cover(asking, { type: "lifted" }), asking);
  const lifting = cover(asking, { type: "confirm", at: 1000 + ARM_MS });
  assert.equal(lifting.step, "lifting");
  const open = cover(lifting, { type: "lifted" });
  assert.equal(open.step, "open");
  for (const state of [asking, lifting, open] as Cover[])
    assert.equal(cover(state, { type: "cover" }), COVERED);
});

test("Rides is switched off", () => {
  assert.equal(RIDES_ON, false);
});
