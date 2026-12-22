import assert from "node:assert/strict";
import test from "node:test";
import { start } from "./ride.mjs";

async function withMock(t, options) {
  const mock = await start(options);
  t.after(() => mock.close());
  return mock;
}

async function control(mock, patch) {
  const res = await fetch(`${mock.url}/control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  assert.equal(res.status, 200);
  return res.json();
}

async function page(mock, path = "/") {
  const res = await fetch(`${mock.url}${path}`);
  return { res, text: await res.text() };
}

test("listens on 127.0.0.1 and a free port by default", async (t) => {
  const mock = await withMock(t);
  assert.match(mock.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(mock.port > 0);
  const { res, text } = await page(mock);
  assert.equal(res.status, 200);
  assert.match(text, /Northline/);
  await assert.rejects(() => fetch(`http://[::1]:${mock.port}/`));
});

test("three companies run side by side", async (t) => {
  const mocks = await Promise.all(
    ["Northline", "Eastway", "Southloop"].map((name) => withMock(t, { name })),
  );
  const ports = new Set(mocks.map((m) => m.port));
  assert.equal(ports.size, 3);
  for (const mock of mocks) {
    const { text } = await page(mock);
    assert.match(text, new RegExp(mock.name));
    await fetch(`${mock.url}/request`, { method: "POST" });
    const counts = await (await fetch(`${mock.url}/control`)).json();
    assert.equal(counts.requests, 1);
    assert.equal(counts.name, mock.name);
  }
});

test("fare flows: single, range, missing pickup time", async (t) => {
  const mock = await withMock(t);
  let { text } = await page(mock);
  assert.match(text, /data-fare="single"/);
  assert.match(text, /data-paise="12000"/);
  assert.match(text, /data-eta="4"/);

  await control(mock, { reset: true, fareKind: "range" });
  ({ text } = await page(mock));
  assert.match(text, /data-fare="range"/);
  assert.match(text, /data-from="12000"/);
  assert.match(text, /data-to="15000"/);

  await control(mock, { reset: true, fareKind: "no-eta" });
  ({ text } = await page(mock));
  assert.match(text, /data-fare="single"/);
  assert.doesNotMatch(text, /data-eta=/);
});

test("wrong trip, no service, and sign-in needed", async (t) => {
  const mock = await withMock(t);
  await control(mock, { wrongTrip: true });
  let { text } = await page(mock);
  assert.match(text, /data-ride="wrong-trip"/);
  assert.match(text, /Other Gate/);

  await control(mock, { reset: true, flow: "no-service" });
  ({ text } = await page(mock));
  assert.match(text, /data-ride="no-service"/);

  await control(mock, { reset: true, flow: "sign-in" });
  ({ text } = await page(mock));
  assert.match(text, /Sign in needed/);
});

test("request, searching, driver found, driver leaves, completed", async (t) => {
  const mock = await withMock(t);
  const res = await fetch(`${mock.url}/request`, { method: "POST" });
  let text = await res.text();
  assert.match(text, /Looking for a driver/);
  let counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.requests, 1);
  assert.equal(counts.ride, "searching");

  await control(mock, { flow: "assigned" });
  ({ text } = await page(mock));
  assert.match(text, /Driver found/);
  assert.match(text, /data-plate="XX00XX0000"/);

  await control(mock, { flow: "driver-left" });
  ({ text } = await page(mock));
  assert.match(text, /Driver left. Looking again/);
  counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.ride, "searching");

  await control(mock, { flow: "completed" });
  ({ text } = await page(mock));
  assert.match(text, /Ride completed/);
});

test("two drivers can be assigned together", async (t) => {
  const mock = await withMock(t);
  await control(mock, { drivers: 2 });
  const { text } = await page(mock);
  assert.match(text, /data-driver="1"/);
  assert.match(text, /data-driver="2"/);
});

test("cancel with and without a fee text, and counts cancels", async (t) => {
  const mock = await withMock(t);
  await control(mock, { flow: "cancel-free" });
  let { text } = await page(mock);
  assert.match(text, /data-fee="none"/);

  await control(mock, { flow: "cancel-fee" });
  ({ text } = await page(mock));
  assert.match(text, /data-fee="known"/);
  assert.match(text, /A fee of ₹40 may apply/);

  await fetch(`${mock.url}/cancel`, { method: "POST" });
  const counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.cancels, 1);
  ({ text } = await page(mock));
  assert.match(text, /Ride cancelled/);
});

test("failure: delay", async (t) => {
  const mock = await withMock(t);
  await control(mock, { delayMs: 80 });
  const started = Date.now();
  await page(mock);
  assert.ok(Date.now() - started >= 80);
});

test("failure: drop before, during, and after a request", async (t) => {
  const mock = await withMock(t);
  await control(mock, { dropAt: "before" });
  await assert.rejects(() => fetch(`${mock.url}/request`, { method: "POST" }));
  let counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.requests, 0);

  await control(mock, { reset: true, dropAt: "during" });
  await assert.rejects(() => fetch(`${mock.url}/request`, { method: "POST" }));
  counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.requests, 1);

  await control(mock, { reset: true, dropAt: "after" });
  const ok = await fetch(`${mock.url}/request`, { method: "POST" });
  assert.equal(ok.status, 200);
  await assert.rejects(() => page(mock));
  counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.requests, 1);
});

test("failure: error, silence, keep ride, fare change, login expiry, crash, markup", async (t) => {
  const mock = await withMock(t);

  await control(mock, { error: true });
  let { res, text } = await page(mock);
  assert.equal(res.status, 500);
  assert.equal(text, "error");

  await control(mock, { reset: true, silent: true });
  ({ res, text } = await page(mock));
  assert.equal(res.status, 200);
  assert.equal(text, "");

  await control(mock, { reset: true, flow: "assigned", keepRide: true });
  await fetch(`${mock.url}/cancel`, { method: "POST" });
  ({ text } = await page(mock));
  assert.match(text, /Driver found/);
  const counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.cancels, 1);
  assert.equal(counts.ride, "assigned");

  await control(mock, { reset: true, fareBump: true });
  ({ text } = await page(mock));
  assert.match(text, /data-paise="12000"/);
  ({ text } = await page(mock));
  assert.match(text, /data-paise="15000"/);

  await control(mock, { reset: true, expireLogin: true });
  ({ text } = await page(mock));
  assert.match(text, /Sign in needed/);

  await control(mock, { reset: true, crash: true });
  ({ text } = await page(mock));
  assert.match(text, /data-ride="crash"/);
  assert.match(text, /page crash/);

  await control(mock, { reset: true, markup: "changed" });
  ({ text } = await page(mock));
  assert.match(text, /data-layout="changed"/);
  assert.doesNotMatch(text, /data-company=/);
});

test("request count stays exact across two posts", async (t) => {
  const mock = await withMock(t);
  await fetch(`${mock.url}/request`, { method: "POST" });
  await fetch(`${mock.url}/request`, { method: "POST" });
  const counts = await (await fetch(`${mock.url}/control`)).json();
  assert.equal(counts.requests, 2);
});

// C2: once packages/core/src/rides.ts is merged, drive the ride state
// function through every state against this mock. Left empty until then.
test.skip("C2: ride state function through every mock state", () => {});
