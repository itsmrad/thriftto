import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { minutesAddressSwitch } from "../bridge.ts";
import { restoreArea, sameDeliveryArea } from "../location.ts";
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
