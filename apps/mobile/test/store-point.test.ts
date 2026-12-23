import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { minutesAddressSwitch } from "../bridge.ts";
import { PROVIDERS, type Provider, STORES } from "../capture.ts";
import {
  type Area,
  type Coordinates,
  restoreArea,
  sameDeliveryArea,
} from "../location.ts";
import { setupPage } from "../search.ts";
import { ownPosition, storePoint } from "../store-point.ts";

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

const real = { latitude: 1, longitude: 1 };
const told = ["bigbasket", "jiomart", "instamart", "flipkart-minutes"];
const chosen = { ...area, point };

/** One page or frame of a phone whose own position is `real`. Every load runs the script as the app gives it. */
function opened(
  provider: Provider,
  {
    href = setupPage(provider, "address").uri,
    top = true,
    area = chosen as Area | null,
    origin = "",
  } = {},
) {
  const window = Object.assign(new EventTarget(), { origin });
  const native = (ok: (at: unknown) => void) => ok({ coords: real });
  const asked = test.mock.fn(async ({ name }: { name: string }) => ({
    name,
    state: "prompt",
  }));
  // As in a browser: the functions stand on the prototypes, and the page can replace them.
  class Geolocation {}
  Object.assign(Geolocation.prototype, {
    getCurrentPosition: native,
    watchPosition: native,
    clearWatch() {},
  });
  class Permissions {}
  Object.assign(Permissions.prototype, { query: asked });
  const geolocation = new Geolocation() as globalThis.Geolocation;
  const permissions = new Permissions() as { query: typeof asked };
  class Navigator {
    get geolocation() {
      return geolocation;
    }
    get permissions() {
      return permissions;
    }
  }
  const navigator = new Navigator();
  const location = new URL(href);
  const run = () =>
    runInNewContext(
      ownPosition(provider, area).injectedJavaScriptBeforeContentLoaded,
      {
        window,
        top: top ? window : {},
        location,
        navigator,
        EventTarget,
        setTimeout,
        clearTimeout,
      },
    );
  run();
  /** What the store gets when the user taps "Allow": a position, or the refusal's code. */
  const tap = (
    how: "getCurrentPosition" | "watchPosition" = "getCurrentPosition",
  ) =>
    new Promise<unknown>((resolve) =>
      navigator.geolocation[how](
        ({ coords }) => resolve([coords.latitude, coords.longitude]),
        ({ code }) => resolve(code),
      ),
    );
  return { window, location, navigator, native, asked, run, tap };
}

for (const provider of PROVIDERS) {
  const answer = told.includes(provider)
    ? [point.latitude, point.longitude]
    : 1;
  const name = STORES[provider].name;
  const own = `https://${STORES[provider].host}`;
  test(`${name} never gets the phone's own position, whatever happens before the user's tap`, async (t) => {
    const rows: [string, () => ReturnType<typeof opened>][] = [
      ["the set-up still runs", () => opened(provider)],
      ...[
        "thriftto-location-finished",
        "hashchange",
        "popstate",
        "pagehide",
      ].map((event): [string, () => ReturnType<typeof opened>] => [
        `after ${event}`,
        () => {
          const page = opened(provider);
          page.window.dispatchEvent(new Event(event));
          return page;
        },
      ]),
      [
        "the start address with an addition",
        () =>
          opened(provider, {
            href: `${setupPage(provider, "address").uri}#?a=1`,
          }),
      ],
      [
        "the address changed within the page",
        () => {
          const page = opened(provider);
          page.location.pathname = "/account";
          return page;
        },
      ],
      [
        "another of its pages",
        () => opened(provider, { href: `${own}/x/1?a=1` }),
      ],
      [
        "its own frame",
        () => opened(provider, { href: `${own}/map`, top: false }),
      ],
      [
        "a frame on a host of its own",
        () =>
          opened(provider, {
            href: `https://maps.${own.replace(/^https:\/\/(www\.)?/, "")}/`,
            top: false,
          }),
      ],
      [
        "a frame without an address",
        () =>
          opened(provider, { href: "about:blank", origin: own, top: false }),
      ],
      [
        "the script runs twice",
        () => {
          const page = opened(provider);
          page.run();
          return page;
        },
      ],
    ];
    for (const [row, open] of rows)
      await t.test(row, async () => {
        const page = open();
        assert.deepEqual(await page.tap(), answer);
        assert.deepEqual(await page.tap("watchPosition"), answer);
      });
    await t.test("no point is known", async () => {
      const typed = { pin: "400002", locality: "Never Looked Up" };
      for (const area of [typed, null])
        assert.equal(await opened(provider, { area }).tap(), 1);
    });
    await t.test(
      "a page that wraps the function still works, with our answer",
      async () => {
        const page = opened(provider);
        const geo = page.navigator.geolocation;
        const before = geo.getCurrentPosition;
        const calls = test.mock.fn();
        // A frozen object would throw here, as this file is strict like a store's module.
        geo.getCurrentPosition = function (...given) {
          calls();
          return before.apply(this, given);
        };
        assert.deepEqual(await page.tap(), answer);
        assert.equal(calls.mock.callCount(), 1);
        // Nothing stands on the page's own objects but what the page put there.
        assert.deepEqual(Object.getOwnPropertyNames(page.navigator), []);
        assert.deepEqual(Object.getOwnPropertyNames(geo), [
          "getCurrentPosition",
        ]);
        Reflect.deleteProperty(geo, "getCurrentPosition");
        assert.deepEqual(await page.tap(), answer);
      },
    );
    await t.test("the permission says the same", async () => {
      const page = opened(provider);
      const state = async (name: string) =>
        (await page.navigator.permissions.query({ name })).state;
      assert.equal(
        await state("geolocation"),
        answer === 1 ? "denied" : "prompt",
      );
      await page.tap();
      assert.equal(
        await state("geolocation"),
        answer === 1 ? "denied" : "granted",
      );
      assert.equal(page.asked.mock.callCount(), 0);
      await state("camera");
      assert.equal(page.asked.mock.callCount(), 1);
    });
    await t.test("a page of another host is left alone", () => {
      for (const [href, origin] of [
        ["https://example.org/", ""],
        [`https://${STORES[provider].host}.example.org/`, ""],
        [`https://not${own.replace(/^https:\/\/(www\.)?/, "")}/`, ""],
        ["https://api.razorpay.com/", ""],
        ["about:blank", "https://example.org"],
        ["about:blank", "null"],
      ] as const) {
        const page = opened(provider, { href, origin, top: false });
        const { getCurrentPosition, watchPosition } =
          page.navigator.geolocation;
        assert.equal(getCurrentPosition, page.native, href);
        assert.equal(watchPosition, page.native, href);
        assert.equal(page.navigator.permissions.query, page.asked, href);
      }
    });
  });
}

test("a cleared watch gets nothing, and a refusal without a listener breaks nothing", async () => {
  const { navigator } = opened("bigbasket");
  const geo = navigator.geolocation;
  const heard = test.mock.fn();
  geo.clearWatch(geo.watchPosition(heard));
  opened("zepto").navigator.geolocation.getCurrentPosition(heard);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(heard.mock.callCount(), 0);
});

test("a typed area's point is given once a set-up has looked it up", async () => {
  const typed = { pin: "400003", locality: "Typed Area" };
  assert.equal(await opened("bigbasket", { area: typed }).tap(), 1);
  await storePoint(typed, {
    geocodeAsync: async () => [point],
    reverseGeocodeAsync: async () => [
      { postalCode: typed.pin, isoCountryCode: "IN" },
    ],
  });
  assert.deepEqual(await opened("bigbasket", { area: typed }).tap(), [19, 73]);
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

test("the place step's mark stands only where the chosen point does", () => {
  const mark = (area: typeof chosen | null) =>
    (
      opened("bigbasket", { area }).navigator.geolocation
        .getCurrentPosition as unknown as { thrifttoPoint?: boolean }
    ).thrifttoPoint;
  assert.equal(mark(chosen), true);
  assert.equal(mark(null), undefined);
});
