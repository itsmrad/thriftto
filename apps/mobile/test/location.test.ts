import assert from "node:assert/strict";
import test from "node:test";
import { detectPin, onePin, pinArea } from "../location.ts";

const address = { isoCountryCode: "IN", postalCode: "400001" };
const device = {
  foreground: () => true,
  enabled: async () => true,
  permit: async () => true,
  position: async () => ({ coords: { latitude: 19, longitude: 73 } }),
  geocode: async () => [address],
};

function lookup(overrides: Partial<Parameters<typeof detectPin>[0]>) {
  return new Promise<{ error: string } | { pin: string; city: string }>(
    (resolve) => {
      detectPin({ ...device, ...overrides }, resolve);
    },
  );
}

test("any valid Indian PIN selects an area", () => {
  for (const pin of ["560001", "400001", "110001"])
    assert.deepEqual(pinArea(` ${pin} `), { pin });
  for (const pin of ["", "012345", "12345", "4000011", "400 001", "4abc01"])
    assert.match(String(pinArea(pin)), /six digits/);
});

test("lookup only suggests a PIN and rejects uncertain country or postal data", async () => {
  assert.deepEqual(await lookup({ geocode: async () => [address, address] }), {
    pin: address.postalCode,
    city: "",
  });
  for (const results of [
    [],
    [{ ...address, isoCountryCode: null }],
    [{ ...address, isoCountryCode: "SG" }],
    [{ ...address, postalCode: null }],
    [{ ...address, postalCode: "012345" }],
    [address, { ...address, postalCode: "560001" }],
    [address, { ...address, isoCountryCode: "SG" }],
  ])
    assert.ok("error" in (await lookup({ geocode: async () => results })));
});

test("disabled services, denied access and failed geocoding return safe errors", async () => {
  const interrupted = await lookup({
    foreground: () => false,
    permit: () => assert.fail("unexpected permission prompt"),
  });
  assert.ok(
    "error" in interrupted && interrupted.error.includes("interrupted"),
  );
  const disabled = await lookup({
    enabled: async () => false,
    permit: () => assert.fail("unexpected permission prompt"),
  });
  assert.ok("error" in disabled && disabled.error.includes("off"));
  const denied = await lookup({
    permit: async () => false,
    position: () => assert.fail("unexpected position request"),
  });
  assert.ok("error" in denied && denied.error.includes("denied"));
  const failure = await lookup({
    geocode: async () => {
      throw Error("private native error");
    },
  });
  assert.ok("error" in failure && failure.error.includes("unavailable"));
  assert.doesNotMatch(failure.error, /private/);
});

test("time spent deciding location permission does not consume the lookup timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const result = await lookup({
    permit: async () => {
      t.mock.timers.tick(60000);
      return true;
    },
  });
  assert.deepEqual(result, { pin: address.postalCode, city: "" });
});

test("cancellation and timeout discard late fixes without geocoding", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const timeout of [false, true]) {
    const fix =
      Promise.withResolvers<Awaited<ReturnType<typeof device.position>>>();
    const started = Promise.withResolvers<void>();
    const done = t.mock.fn();
    const geocode = t.mock.fn(device.geocode);
    const cancel = detectPin(
      {
        ...device,
        position() {
          started.resolve();
          return fix.promise;
        },
        geocode,
      },
      done,
    );
    await started.promise;
    if (timeout) t.mock.timers.tick(20000);
    else cancel();
    fix.resolve(await device.position());
    await fix.promise;
    assert.equal(geocode.mock.callCount(), 0);
    assert.equal(done.mock.callCount(), timeout ? 1 : 0);
    if (timeout)
      assert.match(done.mock.calls[0]?.arguments[0].error, /timed out/);
  }
});

test("a looked-up point gives its city only when its addresses agree on one, and the PIN either way", async () => {
  const at = (...cities: (string | null)[]) =>
    onePin(cities.map((city) => ({ ...address, city })));
  const pin = address.postalCode;
  assert.deepEqual(at("Mumbai"), { pin, city: "Mumbai" });
  assert.deepEqual(at(" Mumbai ", "Mumbai"), { pin, city: "Mumbai" });
  for (const cities of [
    [null],
    [""],
    ["Mumbai", null],
    ["Mumbai", "Thane"],
    ["Sector 43"],
    ["Mumbai, Maharashtra"],
  ])
    assert.deepEqual(at(...cities), { pin, city: "" }, cities.join());
  assert.equal(
    onePin([{ ...address, postalCode: null, city: "Mumbai" }]),
    undefined,
  );
  assert.deepEqual(
    await lookup({ geocode: async () => [{ ...address, city: "Mumbai" }] }),
    { pin, city: "Mumbai" },
  );
});
