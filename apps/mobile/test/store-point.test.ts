import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { minutesAddressSwitch } from "../bridge.ts";
import { restoreArea } from "../location.ts";
import { storePoint, storePositionScript } from "../store-point.ts";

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

test("only the intended store origin can read the selected point", async () => {
  const origin = "https://www.bigbasket.com";
  const script = storePositionScript(`${origin}/`, point);
  const navigator = {} as Navigator;
  runInNewContext(script, {
    location: { origin: "https://example.org" },
    navigator,
  });
  assert.equal(navigator.geolocation, undefined);
  runInNewContext(script, {
    location: { origin },
    navigator,
    setTimeout,
    clearTimeout,
  });
  const position = await new Promise<GeolocationPosition>((resolve) =>
    navigator.geolocation.getCurrentPosition(resolve),
  );
  assert.equal(position.coords.latitude, point.latitude);
  assert.equal(position.coords.longitude, point.longitude);
  assert.equal(storePositionScript(origin, { ...point, longitude: NaN }), "");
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
