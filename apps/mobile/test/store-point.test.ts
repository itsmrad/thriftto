import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { minutesAddressSwitch } from "../bridge.ts";
import {
  type Coordinates,
  restoreArea,
  sameDeliveryArea,
} from "../location.ts";
import { setupPage } from "../search.ts";
import {
  minutesAddressMap,
  storePoint,
  storePositionScript,
} from "../store-point.ts";

const point = { latitude: 19, longitude: 73 };
const area = { pin: "400001", locality: "Sample Area", unit: "Private Unit" };

test("a validated saved point wins, otherwise one geocode serves all stores without unit data", async () => {
  const geocodeAsync = test.mock.fn(async (_key: string) => [point]);
  const device = {
    geocodeAsync,
    reverseGeocodeAsync: async () => [
      { postalCode: area.pin, isoCountryCode: "IN" },
    ],
  };
  assert.deepEqual(await storePoint({ ...area, point }, device), point);
  assert.equal(geocodeAsync.mock.callCount(), 0);
  assert.equal(
    restoreArea(
      JSON.stringify({ ...area, point: { latitude: 100, longitude: 200 } }),
    )?.point,
    undefined,
  );
  const results = await Promise.all([
    storePoint(area, device),
    storePoint(area, device),
  ]);
  assert.deepEqual(results, [point, point]);
  assert.deepEqual(geocodeAsync.mock.calls[0]?.arguments, [
    "Sample Area, 400001, India",
  ]);
  assert.equal(geocodeAsync.mock.callCount(), 1);
});

// Each simulated clock starts an hour after the last one, so no pause from an earlier lookup is left.
let hour = 0;
function lookups(geocode: () => Coordinates[], delay = 0) {
  test.mock.timers.enable({
    apis: ["setTimeout", "Date"],
    now: Date.now() + 3_600_000 * ++hour,
  });
  const wait = () => new Promise((resolve) => setTimeout(resolve, delay));
  const fetched = test.mock.method(globalThis, "fetch", async () =>
    Response.json({ features: [] }),
  );
  const geocodeAsync = test.mock.fn(async (_key: string) => {
    if (delay) await wait();
    return geocode();
  });
  const device = {
    geocodeAsync,
    reverseGeocodeAsync: async (_point: Coordinates) => [
      { postalCode: area.pin, isoCountryCode: "IN" },
    ],
  };
  return { device, geocodeAsync, fetched };
}

test.afterEach(() => {
  test.mock.timers.reset();
  test.mock.restoreAll();
});

test("the point of an unchanged area is looked up once, however long set-up takes", async () => {
  const { device, geocodeAsync, fetched } = lookups(() => [point]);
  const slow = { ...area, locality: "Long Set-up" };
  assert.deepEqual(await storePoint(slow, device), point);
  test.mock.timers.tick(600_000);
  assert.deepEqual(await storePoint(slow, device), point);
  assert.equal(geocodeAsync.mock.callCount(), 1);
  assert.equal(fetched.mock.callCount(), 0);
});

// How long a store waits for its answer on the simulated clock, in seconds.
async function waited(asked: Promise<unknown>) {
  let done = false;
  void asked.then(() => {
    done = true;
  });
  for (let tenths = 0; ; tenths++) {
    for (let turn = 0; turn < 20; turn++)
      await new Promise((resolve) => setImmediate(resolve));
    if (done) return tenths / 10;
    test.mock.timers.tick(100);
  }
}

// Three stores that need the point ask 0, 30 and 90 s after the first. Before this change
// a failed answer was kept for 60 s: two lookups, and waits of 6, 0 and 6 s when one hangs.
test("an empty or hung lookup costs no later store a wait, and no more requests", async () => {
  for (const [locality, delay, waits, fetches] of [
    ["No Match", 500, [0.5, 0, 0], 1],
    ["Hanging", 1e9, [6, 0, 0], 0],
  ] as const) {
    const { device, geocodeAsync, fetched } = lookups(() => [], delay);
    const missing = { ...area, locality };
    const seconds: number[] = [];
    for (const pause of [0, 30_000, 60_000]) {
      test.mock.timers.tick(pause);
      seconds.push(await waited(storePoint(missing, device)));
    }
    assert.deepEqual(seconds, waits);
    assert.equal(geocodeAsync.mock.callCount(), 1);
    assert.equal(fetched.mock.callCount(), fetches);
    test.mock.timers.reset();
    test.mock.restoreAll();
  }
});

test("a second try looks once more, and a new setup starts over", async () => {
  let found = false;
  const { device, geocodeAsync, fetched } = lookups(() => {
    if (!found) throw new Error("unavailable");
    return [point];
  });
  const again = { ...area, locality: "Second Try" };
  assert.equal(await storePoint(again, device, "setup"), undefined);
  assert.equal(await storePoint(again, device), undefined);
  assert.equal(geocodeAsync.mock.callCount(), 1);
  // Two stores' second tries share one lookup, and there is no third.
  assert.deepEqual(
    await Promise.all([
      storePoint(again, device, "retry"),
      storePoint(again, device, "retry"),
    ]),
    [undefined, undefined],
  );
  assert.equal(await storePoint(again, device, "retry"), undefined);
  assert.equal(geocodeAsync.mock.callCount(), 2);
  // The second lookup came within 1.5 s of the first, so only the first went on to the map service.
  assert.equal(fetched.mock.callCount(), 1);
  found = true;
  test.mock.timers.tick(1500);
  assert.deepEqual(await storePoint(again, device, "setup"), point);
  assert.equal(geocodeAsync.mock.callCount(), 3);
  // A point that is there is never looked up again.
  assert.deepEqual(await storePoint(again, device, "setup"), point);
  assert.deepEqual(await storePoint(again, device, "retry"), point);
  assert.equal(geocodeAsync.mock.callCount(), 3);
});

test("an answer to a request already out at 6 s is used by the stores after it", async () => {
  const { device, geocodeAsync, fetched } = lookups(() => [point]);
  const reverse = test.mock.method(device, "reverseGeocodeAsync", async () => {
    await new Promise((resolve) => setTimeout(resolve, 7000));
    return [{ postalCode: area.pin, isoCountryCode: "IN" }];
  });
  const slow = { ...area, locality: "Late" };
  assert.equal(await waited(storePoint(slow, device)), 6);
  test.mock.timers.tick(500);
  assert.equal(await waited(storePoint(slow, device)), 0);
  assert.equal(await storePoint(slow, device), undefined);
  test.mock.timers.tick(500);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await storePoint(slow, device), point);
  assert.equal(geocodeAsync.mock.callCount(), 1);
  assert.equal(reverse.mock.callCount(), 1);
  assert.equal(fetched.mock.callCount(), 0);
});

test("nothing new goes out after 6 s", async () => {
  for (const [locality, found] of [
    ["Late Match", [point]],
    ["Late Empty", []],
  ] as const) {
    const { device, fetched } = lookups(() => [...found], 7000);
    const reverse = test.mock.method(device, "reverseGeocodeAsync");
    const late = { ...area, locality };
    assert.equal(await waited(storePoint(late, device)), 6);
    test.mock.timers.tick(2000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await storePoint(late, device), undefined);
    assert.equal(reverse.mock.callCount(), 0);
    assert.equal(fetched.mock.callCount(), 0);
    test.mock.timers.reset();
    test.mock.restoreAll();
  }
});

test("an answer for a replaced area never reaches the new one", async () => {
  const other = { latitude: 13, longitude: 78 };
  for (const [locality, late] of [
    ["Left Behind", [point]],
    ["Left Empty", []],
  ] as const) {
    const { device, fetched } = lookups(() => [...late], 1000);
    const old = storePoint({ ...area, locality }, device);
    const next = { ...area, locality: `${locality} Moved` };
    const geocodeAsync = test.mock.fn(async (_key: string) => [other]);
    const fresh = { ...device, geocodeAsync };
    assert.deepEqual(await storePoint(next, fresh), other);
    test.mock.timers.tick(1000);
    assert.deepEqual(await old, late[0]);
    assert.deepEqual(await storePoint(next, fresh), other);
    assert.equal(geocodeAsync.mock.callCount(), 1);
    assert.ok(fetched.mock.callCount() <= 1);
    test.mock.timers.reset();
    test.mock.restoreAll();
  }
});

test("nothing about the place is logged", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map(
    (name) => test.mock.method(console, name, () => {}),
  );
  let found = false;
  const { device } = lookups(() => {
    if (!found) throw new Error("Unlogged, 400001");
    return [point];
  });
  const quiet = { ...area, locality: "Unlogged" };
  await storePoint(quiet, device, "setup");
  found = true;
  await storePoint(quiet, device, "retry");
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
});

test("delivery scope changes on a move over 200 m, not a display edit", () => {
  const saved = { ...area, point };
  assert.ok(
    sameDeliveryArea(saved, {
      ...saved,
      label: "Home",
      unit: "Display",
      locality: " sample  AREA ",
    }),
  );
  assert.ok(
    sameDeliveryArea(saved, { ...area, point: { ...point, latitude: 19.001 } }),
  );
  assert.ok(
    !sameDeliveryArea(saved, {
      ...area,
      point: { ...point, latitude: 19.002 },
    }),
  );
  assert.ok(!sameDeliveryArea(saved, area));
  assert.ok(!sameDeliveryArea(saved, { ...saved, locality: "Different" }));
  assert.ok(!sameDeliveryArea(saved, { ...saved, pin: "560001" }));
});

test("only the intended store origin can read the selected point", async () => {
  const origin = "https://www.bigbasket.com";
  const script = storePositionScript(`${origin}/`, point);
  const navigator = {} as Navigator;
  const window = new EventTarget();
  const location = new URL(origin);
  for (const [href, top] of [
    ["https://example.org/", window],
    [`${origin}/account`, window],
    [location.href, {}],
  ]) {
    runInNewContext(script, { window, top, location: { href }, navigator });
    assert.equal(navigator.geolocation, undefined);
  }
  runInNewContext(script, {
    window,
    top: window,
    location,
    navigator,
    setTimeout,
    clearTimeout,
  });
  const position = await new Promise<GeolocationPosition>((resolve) =>
    navigator.geolocation.getCurrentPosition(resolve),
  );
  assert.equal(position.coords.latitude, point.latitude);
  assert.equal(position.coords.longitude, point.longitude);
  const read = navigator.geolocation.getCurrentPosition;
  const received = test.mock.fn();
  read(received);
  location.pathname = "/account";
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(received.mock.callCount(), 0);
  assert.equal(navigator.geolocation, undefined);
  location.pathname = "/";
  runInNewContext(script, {
    window,
    top: window,
    location,
    navigator,
    setTimeout,
    clearTimeout,
  });
  window.dispatchEvent(new Event("thriftto-location-finished"));
  assert.equal(navigator.geolocation, undefined);
  assert.equal(storePositionScript("https://example.org/", point), "");
  assert.notEqual(
    storePositionScript(setupPage("instamart", "address").uri, point),
    "",
  );
  assert.equal(storePositionScript(origin, { ...point, longitude: NaN }), "");
});

test("only the top-level Flipkart Add New map receives the confirmed delivery point", async () => {
  const script = storePositionScript(minutesAddressMap, point);
  const window = new EventTarget();
  const original = {
    getCurrentPosition: test.mock.fn(),
    watchPosition: () => 0,
    clearWatch: () => {},
  };
  const navigator: Pick<Navigator, "geolocation"> = { geolocation: original };
  const location = new URL(minutesAddressMap);
  function load(href: string, top = window) {
    location.href = href;
    runInNewContext(script, {
      window,
      top,
      navigator,
      location,
      Event,
      setTimeout,
      clearTimeout,
    });
  }
  for (const url of [
    "https://www.flipkart.com/my-account",
    "https://www.flipkart.com/account/addresses",
    minutesAddressMap.replace(/\/add$/, "/edit"),
    `${minutesAddressMap}itional`,
    minutesAddressMap.replace("www.flipkart.com", "example.org"),
  ]) {
    load(url);
    load(url);
    assert.equal(navigator.geolocation, original);
  }
  load(minutesAddressMap, new EventTarget());
  assert.equal(navigator.geolocation, original);
  for (const url of [
    minutesAddressMap,
    `${minutesAddressMap}?source=account`,
  ]) {
    load(url);
    const position = await new Promise<GeolocationPosition>((resolve) =>
      navigator.geolocation.getCurrentPosition(resolve),
    );
    assert.equal(position.coords.latitude, point.latitude);
    assert.equal(position.coords.longitude, point.longitude);
    window.dispatchEvent(new Event("pagehide"));
    assert.equal(navigator.geolocation, original);
  }
  assert.equal(original.getCurrentPosition.mock.callCount(), 0);
});

test("Minutes only follows an address switch back to the requested search", () => {
  const search =
    "https://www.flipkart.com/search?q=milk&marketplace=HYPERLOCAL";
  const url = `https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL&autoSwitchAddress=true&originalUrl=${encodeURIComponent(search)}`;
  assert.equal(minutesAddressSwitch(url, search), true);
  for (const invalid of [
    `${url}&extra=1`,
    url.replace("milk", "eggs"),
    url.replace("www.flipkart.com", "example.org"),
    url.replace("true", "false"),
  ])
    assert.equal(minutesAddressSwitch(invalid, search), false);
});
