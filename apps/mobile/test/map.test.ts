import assert from "node:assert/strict";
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
