import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  geocode,
  mapAgent,
  mapMessage,
  mapOrigin,
  places,
} from "../map-geo.ts";

const point = { latitude: 20, longitude: 80 };
const properties = {
  countrycode: "IN",
  district: "Sample Area",
  city: "Sample City",
  postcode: "400001",
};
const feature = {
  properties,
  geometry: { type: "Point", coordinates: [80, 20] },
};
const address = {
  country_code: "in",
  suburb: "Sample Area",
  city: properties.city,
  postcode: properties.postcode,
};
const fallback = { lat: "20", lon: "80", address };
const expected = { point, locality: "Sample Area, Sample City", pin: "400001" };

test("the isolated map accepts only bounded coordinate messages from its document", () => {
  const valid = JSON.stringify({ lat: 20, lng: 80 });
  assert.deepEqual(mapMessage(mapOrigin, valid), point);
  // Android names only the origin.
  assert.deepEqual(mapMessage(new URL(mapOrigin).origin, valid), point);
  assert.equal(mapMessage("https://example.org/", valid), undefined);
  for (const raw of [
    "null",
    "x",
    "[]",
    " ".repeat(101),
    JSON.stringify({ lat: "20", lng: 80 }),
    JSON.stringify({ lat: 20, lng: 80, extra: true }),
    JSON.stringify({ lat: 90, lng: 80 }),
    JSON.stringify({ lat: 20, lng: -80 }),
  ])
    assert.equal(mapMessage(mapOrigin, raw), undefined);
});

test("Photon and Nominatim normalize only Indian places with a usable pin or an editable empty pin", () => {
  assert.deepEqual(places({ features: [feature, feature] }), [expected]);
  assert.deepEqual(places(fallback), [expected]);
  assert.deepEqual(
    places([{ ...fallback, address: { ...address, postcode: "invalid" } }]),
    [{ ...expected, pin: "" }],
  );
  for (const row of [
    null,
    {},
    { ...feature, properties: { ...properties, countrycode: "DE" } },
    { ...fallback, lat: "90" },
    { ...feature, geometry: { type: "Polygon", coordinates: [80, 20] } },
  ])
    assert.deepEqual(places([row]), []);
});

test("autocomplete never hits Nominatim, explicit fallback is identified and cancellable", async () => {
  const calls: string[] = [];
  const request: typeof fetch = async (url, init) => {
    assert.equal(new Headers(init?.headers).get("User-Agent"), mapAgent);
    assert.equal(init?.credentials, "omit");
    const host = new URL(String(url)).hostname;
    calls.push(host);
    return Response.json(
      host === "photon.komoot.io" ? { features: [] } : [fallback],
    );
  };
  const controller = new AbortController();
  assert.deepEqual(await geocode("Sample", controller.signal, request), []);
  assert.deepEqual(calls, ["photon.komoot.io"]);
  assert.deepEqual(await geocode("Sample", controller.signal, request, true), [
    expected,
  ]);
  assert.equal(calls.at(-1), "nominatim.openstreetmap.org");
  controller.abort();
  assert.deepEqual(await geocode(point, controller.signal, request), []);
  assert.equal(calls.length, 3);
});

test("numbered phase searches and the selected map pin reject other phases or sector-only results", async () => {
  const query = "Sample Phase 1, Sample City";
  const selected = { ...expected, locality: query };
  const request: typeof fetch = async (url) => {
    const { hostname, pathname } = new URL(String(url));
    if (hostname === "photon.komoot.io") {
      const district = pathname.includes("reverse")
        ? "Sector 28"
        : "Sample Phase 3";
      return Response.json({
        features: [{ ...feature, properties: { ...properties, district } }],
      });
    }
    return Response.json([
      { ...fallback, address: { ...address, neighbourhood: "Sample Phase 1" } },
    ]);
  };
  const { signal } = new AbortController();
  assert.deepEqual(await geocode(query, signal, request), []);
  assert.deepEqual(await geocode(query, signal, request, true), [selected]);
  assert.deepEqual(await geocode(point, signal, request, false, selected), [
    selected,
  ]);
  assert.deepEqual(
    places(
      {
        ...fallback,
        address: { ...address, neighbourhood: "Sample Phase 11" },
      },
      query,
    ),
    [],
  );
  assert.equal(
    (
      await geocode(
        { ...point, latitude: 21 },
        signal,
        request,
        false,
        selected,
      )
    )[0]?.locality,
    "Sector 28, Sample City",
  );
});

test("a phase matches by number in any wording, and a picked place survives sector-only lookups", async () => {
  const at = (district: string) => ({
    features: [{ ...feature, properties: { ...properties, district } }],
  });
  for (const query of [
    "DLF Phase 3",
    "Phase 3 DLF",
    "near DLF Phase 3",
    "U Block DLF Phase-3",
    "DLF City Phase 3",
  ]) {
    assert.equal(places(at("DLF Phase 3"), query).length, 1, query);
    assert.equal(places(at("DLF Phase 2"), query).length, 0, query);
  }
  const picked = { ...expected, locality: "DLF Phase 3, Sample City" };
  const request: typeof fetch = async (url) =>
    Response.json(
      new URL(String(url)).hostname === "photon.komoot.io"
        ? at("Sector 24")
        : { ...fallback, address: { ...address, neighbourhood: "Sector 24" } },
    );
  const { signal } = new AbortController();
  assert.deepEqual(await geocode(point, signal, request, false, picked), [
    picked,
  ]);
});

/** The map service's own answers of 23 Dec 2026, cut to the fields read here. © OpenStreetMap contributors. */
const answers: Record<string, unknown[]> = JSON.parse(
  readFileSync(new URL("place-answers.json", import.meta.url), "utf8"),
);
async function typed(query: string, submitted = false) {
  const asked: string[] = [];
  const found = await geocode(
    query,
    new AbortController().signal,
    async (url) => {
      const { hostname, searchParams } = new URL(String(url));
      if (hostname !== "photon.komoot.io") {
        asked.push(hostname);
        return Response.json([]);
      }
      const text = searchParams.get("q") ?? "";
      asked.push(text);
      assert.ok(answers[text], `no answer recorded for "${text}"`);
      return Response.json({ features: answers[text] });
    },
    submitted,
  );
  return {
    asked,
    rows: found.map(({ locality, pin }) => `${locality} · ${pin}`),
  };
}

test("an area typed as people write it is found with its city and PIN", async () => {
  assert.deepEqual(await typed("DLF Phase 5"), {
    asked: ["DLF Phase 5", "DLF 5"],
    rows: [
      "DLF Phase 5, Gurgaon · 122011",
      "DLF Phase 5, Gurgaon · 122009",
      "DLF Phase 5, Gurugram · 122009",
    ],
  });
  assert.deepEqual(await typed("DLF Phase 5 Gurugram"), {
    asked: ["DLF Phase 5 Gurugram"],
    rows: ["DLF Phase 5, Gurgaon · 122009", "DLF Phase 5, Gurugram · 122009"],
  });
  // The picked row is looked up once more by its point, and keeps its name.
  const golf = answers["DLF Phase 5 Gurugram"]?.at(-1);
  const [picked] = places({ features: [golf] }, "DLF Phase 5");
  assert.ok(picked);
  assert.deepEqual(
    await geocode(
      picked.point,
      new AbortController().signal,
      async () => Response.json({ features: [golf] }),
      false,
      picked,
    ),
    [picked],
  );
  const indiranagar = await typed("Indiranagar");
  assert.deepEqual(indiranagar.asked, ["Indiranagar"]);
  assert.equal(indiranagar.rows[0], "Indiranagar, Bengaluru · 560038");
  const withCity = await typed("Indiranagar Bengaluru");
  assert.deepEqual(withCity.asked, ["Indiranagar Bengaluru"]);
  assert.equal(withCity.rows[0], "Indiranagar, Bengaluru · 560038");
  assert.ok(
    withCity.rows.includes("Indiranagar 1st Stage, Bengaluru · 560038"),
  );
  // Never the city alone in the area's place.
  assert.ok(!withCity.rows.some((row) => row.startsWith("Bengaluru")));
  // The first answer has only other sectors.
  assert.deepEqual(await typed("Sector 43 Gurugram"), {
    asked: ["Sector 43 Gurugram", "Sector 43 Gurgaon"],
    rows: ["Sector 43, Gurgaon · 122009"],
  });
});

test("a phase or sector never turns into another number", async () => {
  // Its second answer has Phase 3 and "Sector 90".
  assert.deepEqual(await typed("DLF Phase 9"), {
    asked: ["DLF Phase 9", "DLF 9"],
    rows: [],
  });
  // The user's Search tap adds the other service, and nothing more.
  assert.deepEqual((await typed("DLF Phase 9", true)).asked, [
    "DLF Phase 9",
    "DLF 9",
    "nominatim.openstreetmap.org",
  ]);
  for (const row of (await typed("DLF Phase 3")).rows)
    assert.match(row, /^DLF Phase 3\b/);
  const at = (locality: string, district = "Sector 42") => ({
    features: [
      { ...feature, properties: { ...properties, locality, district } },
    ],
  });
  for (const other of [
    "DLF 3",
    "DLF 15",
    "DLF 55",
    "5",
    "Block 5",
    "Sector 5",
    "Sample 5",
    "DLF Phase 3 Block 5",
  ])
    assert.deepEqual(
      places(at(other), "DLF Phase 5 Block A Sector"),
      [],
      other,
    );
  assert.deepEqual(places(at("DLF 5"), "DLF Phase 5 Sector 43"), []);
  assert.equal(places(at("DLF 5"), "DLF Phase 5 Sector 42").length, 1);
  assert.deepEqual(places(at("Sample", "Sector 43A"), "Sector 43"), []);
  // An area that names no sector stays, as before.
  assert.equal(places(at("Sample", "Ward"), "Sample Sector 43").length, 1);
});

test("a second wording is asked only after an empty answer, never after a refusal", async () => {
  for (const [status, calls] of [
    [200, 2],
    [429, 1],
    [500, 1],
  ] as const) {
    const request = test.mock.fn(async () =>
      Response.json({ features: [] }, { status }),
    );
    const { signal } = new AbortController();
    assert.deepEqual(await geocode("DLF Phase 5", signal, request), []);
    assert.equal(request.mock.callCount(), calls, String(status));
  }
  // Nothing to say otherwise: one question.
  const request = test.mock.fn(async () => Response.json({ features: [] }));
  await geocode("Sample Area", new AbortController().signal, request);
  assert.equal(request.mock.callCount(), 1);
});

test("a whole city's or state's outline keeps its old row", () => {
  const outline = (type: string) =>
    places({
      features: [
        {
          ...feature,
          properties: {
            countrycode: "IN",
            osm_key: "boundary",
            type,
            name: "Outline",
            state: "Sample State",
          },
        },
      ],
    })[0]?.locality;
  assert.equal(outline("city"), "Sample State");
  assert.equal(outline("county"), "Sample State");
  assert.equal(outline("district"), "Outline, Sample State");
});

test("a sector's letter counts the same with a space, a dash or nothing before it", () => {
  const rows = (name: string, query: string) =>
    places(
      {
        features: [
          {
            ...feature,
            properties: {
              countrycode: "IN",
              city: "Example City",
              district: name,
            },
          },
        ],
      },
      query,
    ).map(({ locality }) => locality);
  for (const query of ["Sector 25A", "Sector 25 A", "Sector 25-A City"])
    for (const name of ["Sector 25A", "Sector 25-A"])
      assert.deepEqual(rows(name, query), [`${name}, Example City`], query);
  // The map may know the sector only without its letter.
  assert.deepEqual(rows("Sector 25", "Sector 25 A"), [
    "Sector 25, Example City",
  ]);
  for (const [name, query] of [
    ["Sector 26A", "Sector 25 A"],
    ["Sector 25B", "Sector 25 A"],
    ["Sector 25A", "Sector 25"],
  ] as const)
    assert.deepEqual(rows(name, query), [], `${name} for ${query}`);
});
