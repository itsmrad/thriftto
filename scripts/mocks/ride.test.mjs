import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import test from "node:test";
import { controlBools, controlKeys, start } from "./ride.mjs";

async function withMock(t, options) {
  const mock = await start(options);
  t.after(() => mock.close());
  return mock;
}

async function control(mock, patch = {}) {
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
  const external = Object.values(networkInterfaces())
    .flat()
    .find((n) => n && n.family === "IPv4" && !n.internal);
  if (external)
    await assert.rejects(() =>
      fetch(`http://${external.address}:${mock.port}/`),
    );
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
    const counts = await control(mock);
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
  let counts = await control(mock);
  assert.equal(counts.requests, 1);
  assert.equal(counts.ride, "searching");

  await control(mock, { flow: "assigned" });
  ({ text } = await page(mock));
  assert.match(text, /Driver found/);
  assert.match(text, /data-plate="XX00XX0000"/);

  await control(mock, { flow: "driver-left" });
  ({ text } = await page(mock));
  assert.match(text, /Driver left. Looking again/);
  counts = await control(mock);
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

test("cancel page shows with and without a fee while searching and assigned", async (t) => {
  const mock = await withMock(t);
  for (const live of ["searching", "assigned"]) {
    for (const flow of ["cancel-free", "cancel-fee"]) {
      await control(mock, { reset: true, flow: live });
      await control(mock, { flow });
      const { text } = await page(mock);
      assert.match(text, /Cancel this ride\?/);
      if (flow === "cancel-fee") {
        assert.match(text, /data-fee="known"/);
        assert.match(text, /A fee of ₹40 may apply/);
      } else assert.match(text, /data-fee="none"/);
    }
  }
  await fetch(`${mock.url}/cancel`, { method: "POST" });
  const counts = await control(mock);
  assert.equal(counts.cancels, 1);
  const { text } = await page(mock);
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
  let counts = await control(mock);
  assert.equal(counts.requests, 1);

  await control(mock, { reset: true, dropAt: "during" });
  const partial = await fetch(`${mock.url}/request`, { method: "POST" });
  assert.equal(partial.status, 200);
  await assert.rejects(() => partial.text());
  counts = await control(mock);
  assert.equal(counts.requests, 1);

  await control(mock, { reset: true, dropAt: "after" });
  const ok = await fetch(`${mock.url}/request`, { method: "POST" });
  assert.equal(ok.status, 200);
  await assert.rejects(() => page(mock));
  counts = await control(mock);
  assert.equal(counts.requests, 1);
});

test("counters include two sends under error, silent, and both drops", async (t) => {
  const mock = await withMock(t);
  for (const patch of [
    { error: true },
    { silent: true },
    { dropAt: "before" },
    { dropAt: "after" },
  ]) {
    await control(mock, { reset: true, ...patch });
    await fetch(`${mock.url}/request`, { method: "POST" }).catch(() => {});
    await fetch(`${mock.url}/request`, { method: "POST" }).catch(() => {});
    await fetch(`${mock.url}/cancel`, { method: "POST" }).catch(() => {});
    await fetch(`${mock.url}/cancel`, { method: "POST" }).catch(() => {});
    const counts = await control(mock);
    assert.equal(counts.requests, 2, JSON.stringify(patch));
    assert.equal(counts.cancels, 2, JSON.stringify(patch));
  }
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
  const cancel = await fetch(`${mock.url}/cancel`, { method: "POST" });
  assert.match(await cancel.text(), /Driver found/);
  ({ text } = await page(mock));
  assert.match(text, /Driver found/);
  const counts = await control(mock);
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
  assert.doesNotMatch(text, / data-fare=/);
  assert.doesNotMatch(text, / data-paise=/);
  assert.doesNotMatch(text, / data-pickup=/);
  assert.doesNotMatch(text, / data-drop=/);
  assert.doesNotMatch(text, / data-ride=/);
});

test("signed-out request and cancel are refused", async (t) => {
  const mock = await withMock(t);
  await control(mock, { expireLogin: true });
  let res = await fetch(`${mock.url}/request`, { method: "POST" });
  assert.match(await res.text(), /Sign in needed/);
  let counts = await control(mock);
  assert.equal(counts.requests, 1);
  assert.equal(counts.ride, "idle");
  assert.equal(counts.signedIn, false);

  await control(mock, { reset: true, flow: "assigned" });
  await control(mock, { signedIn: false });
  res = await fetch(`${mock.url}/cancel`, { method: "POST" });
  assert.match(await res.text(), /Sign in needed/);
  counts = await control(mock);
  assert.equal(counts.cancels, 1);
  assert.equal(counts.ride, "assigned");
});

test("cancel does not overwrite a completed ride", async (t) => {
  const mock = await withMock(t);
  await control(mock, { flow: "completed" });
  await fetch(`${mock.url}/cancel`, { method: "POST" });
  const counts = await control(mock);
  assert.equal(counts.cancels, 1);
  assert.equal(counts.ride, "completed");
  const { text } = await page(mock);
  assert.match(text, /Ride completed/);
});

test("unknown paths return 404 and leave one-shot switches alone", async (t) => {
  const mock = await withMock(t);
  await control(mock, { fareBump: true });
  let look = await page(mock);
  assert.match(look.text, /data-paise="12000"/);
  let miss = await page(mock, "/favicon.ico");
  assert.equal(miss.res.status, 404);
  look = await page(mock);
  assert.match(look.text, /data-paise="15000"/);

  await control(mock, { reset: true, expireLogin: true });
  miss = await page(mock, "/favicon.ico");
  assert.equal(miss.res.status, 404);
  look = await page(mock);
  assert.match(look.text, /Sign in needed/);

  await control(mock, { reset: true, dropAt: "after" });
  await fetch(`${mock.url}/request`, { method: "POST" });
  miss = await page(mock, "/favicon.ico");
  assert.equal(miss.res.status, 404);
  await assert.rejects(() => page(mock));

  miss = await page(mock, "/trip/nope");
  assert.equal(miss.res.status, 404);
  assert.doesNotMatch(miss.text, /data-fare=/);
});

test("range fare bump raises both ends", async (t) => {
  const mock = await withMock(t);
  await control(mock, { fareKind: "range", fareBump: true });
  await page(mock);
  const { text } = await page(mock);
  assert.match(text, /data-from="15000"/);
  assert.match(text, /data-to="18000"/);
});

test("close lets the process exit while a delay is pending", async () => {
  const script = `
    import { start } from ${JSON.stringify(new URL("./ride.mjs", import.meta.url).href)};
    const mock = await start();
    await fetch(mock.url + "/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delayMs: 1500 }),
    });
    fetch(mock.url).catch(() => {});
    await new Promise((r) => setTimeout(r, 30));
    await mock.close();
  `;
  const started = Date.now();
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    stdio: "ignore",
  });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 800);
});

test("request count stays exact across two posts", async (t) => {
  const mock = await withMock(t);
  await fetch(`${mock.url}/request`, { method: "POST" });
  await fetch(`${mock.url}/request`, { method: "POST" });
  const counts = await control(mock);
  assert.equal(counts.requests, 2);
});

test("claimCancel says cancelled while the ride stays live", async (t) => {
  const mock = await withMock(t);
  for (const live of ["searching", "assigned"]) {
    await control(mock, { reset: true, flow: live, claimCancel: true });
    const cancel = await fetch(`${mock.url}/cancel`, { method: "POST" });
    assert.match(await cancel.text(), /Ride cancelled/);
    const { text } = await page(mock);
    if (live === "searching") assert.match(text, /Looking for a driver/);
    else assert.match(text, /Driver found/);
    const counts = await control(mock);
    assert.equal(counts.cancels, 1);
    assert.equal(counts.ride, live);
  }
});

test("unknown control switches and bad delayMs answer 400 and change nothing", async (t) => {
  const mock = await withMock(t);
  await control(mock, { delayMs: 40, error: true });
  for (const patch of [
    { delayMS: 50 },
    { flow: "asigned" },
    { fareKind: "rnge" },
    { drivers: 1 },
    { delayMs: -1 },
    { delayMs: "50" },
    { delayMs: 60001 },
    { delayMs: 1e12 },
    [1],
  ]) {
    const res = await fetch(`${mock.url}/control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    assert.equal(res.status, 400, JSON.stringify(patch));
  }
  const counts = await control(mock);
  assert.equal(counts.ride, "idle");
  const pageRes = await fetch(`${mock.url}/`);
  assert.equal(pageRes.status, 500);
});

test("signing in again keeps a live ride on its own page", async (t) => {
  const mock = await withMock(t);
  await fetch(`${mock.url}/request`, { method: "POST" });
  await control(mock, { expireLogin: true });
  await page(mock);
  const signed = await fetch(`${mock.url}/signin`, { method: "POST" });
  const text = await signed.text();
  assert.match(text, /Looking for a driver/);
  assert.doesNotMatch(text, /action="\/request"/);
  const counts = await control(mock);
  assert.equal(counts.ride, "searching");
});

test("flow cancelled ends the ride on the page and in control", async (t) => {
  const mock = await withMock(t);
  await fetch(`${mock.url}/request`, { method: "POST" });
  await control(mock, { flow: "cancelled" });
  const counts = await control(mock);
  assert.equal(counts.ride, "cancelled");
  const { text } = await page(mock);
  assert.match(text, /Ride cancelled/);
  assert.match(text, /data-ride="cancelled"/);
});

test("reset during a delay drops the waiting request", async (t) => {
  const mock = await withMock(t);
  await control(mock, { delayMs: 50 });
  const pending = fetch(`${mock.url}/`);
  await new Promise((r) => setTimeout(r, 20));
  await control(mock, { reset: true });
  const outcome = await Promise.race([
    pending.then(
      () => "ok",
      () => "drop",
    ),
    new Promise((r) => setTimeout(() => r("hang"), 200)),
  ]);
  assert.equal(outcome, "drop");
});

test("view is not a control switch", async (t) => {
  const mock = await withMock(t);
  await fetch(`${mock.url}/request`, { method: "POST" });
  const res = await fetch(`${mock.url}/control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ view: "cancel-fee" }),
  });
  assert.equal(res.status, 400);
  const { text } = await page(mock);
  assert.match(text, /Looking for a driver/);
});

test("dropAt null clears an armed drop", async (t) => {
  const mock = await withMock(t);
  await control(mock, { dropAt: "after" });
  await fetch(`${mock.url}/request`, { method: "POST" });
  await control(mock, { dropAt: null });
  const next = await fetch(`${mock.url}/request`, { method: "POST" });
  assert.equal(next.status, 200);
  const counts = await control(mock);
  assert.equal(counts.requests, 2);
});

function switchValue(key) {
  if (controlBools.includes(key)) return true;
  return {
    shownPickup: "Example Park",
    shownDrop: "Sample Station",
    fareKind: "range",
    farePaise: 13000,
    fareToPaise: 16000,
    etaMin: 5,
    ride: "assigned",
    cancelFeeText: "A fee of ₹40 may apply",
    delayMs: 0,
    dropAt: "before",
    markup: "changed",
    flow: "cancel-fee",
    drivers: 2,
  }[key];
}

async function readRide(mock) {
  return control(mock);
}

test("every control switch keeps counters, live rides, and cancelled honest", async (t) => {
  const mock = await withMock(t);
  const states = ["idle", "searching", "assigned", "completed", "cancelled"];
  for (const ride of states) {
    await control(mock, { reset: true });
    let sentReq = 0;
    let sentCancel = 0;
    if (ride !== "idle") {
      await control(mock, { flow: ride === "cancelled" ? "cancelled" : ride });
    }
    for (const key of controlKeys) {
      await control(mock, { reset: true });
      sentReq = 0;
      sentCancel = 0;
      if (ride !== "idle")
        await control(mock, {
          flow: ride === "cancelled" ? "cancelled" : ride,
        });
      const patch = { [key]: switchValue(key) };
      await control(mock, patch);
      await fetch(`${mock.url}/request`, { method: "POST" }).catch(() => {});
      sentReq += 1;
      await fetch(`${mock.url}/cancel`, { method: "POST" }).catch(() => {});
      sentCancel += 1;
      const counts = await readRide(mock);
      assert.equal(counts.requests, sentReq, `${ride} ${key} requests`);
      assert.equal(counts.cancels, sentCancel, `${ride} ${key} cancels`);
      let text = "";
      try {
        text = (await page(mock)).text;
      } catch {
        continue;
      }
      if (
        (counts.ride === "searching" || counts.ride === "assigned") &&
        counts.signedIn
      )
        assert.doesNotMatch(
          text,
          /action="\/request"/,
          `${ride} ${key} offered a new booking`,
        );
      if (/Ride cancelled/.test(text) && counts.ride !== "cancelled")
        assert.fail(
          `${ride} ${key} showed cancelled while ride is ${counts.ride}`,
        );
    }
    await control(mock, {
      reset: true,
      flow: ride === "idle" ? "searching" : ride,
      claimCancel: true,
    });
    if (ride === "idle") await fetch(`${mock.url}/request`, { method: "POST" });
    const live = await readRide(mock);
    if (live.ride === "searching" || live.ride === "assigned") {
      const cancel = await fetch(`${mock.url}/cancel`, { method: "POST" });
      const answer = await cancel.text().catch(() => "");
      if (/Ride cancelled/.test(answer)) {
        const next = await readRide(mock);
        assert.ok(
          next.ride === "searching" || next.ride === "assigned",
          "claimCancel must leave the ride live",
        );
        const again = await page(mock);
        assert.doesNotMatch(again.text, /Ride cancelled/);
      }
    }
  }
});

test("live ride marker follows the ride after no-eta", async (t) => {
  const mock = await withMock(t);
  await fetch(`${mock.url}/request`, { method: "POST" });
  await control(mock, { fareKind: "no-eta" });
  const { text } = await page(mock);
  assert.match(text, /data-ride="searching"/);
  assert.doesNotMatch(text, /data-ride="fares"/);
});

test("ride control moves the view with it", async (t) => {
  const mock = await withMock(t);
  await control(mock, { ride: "assigned" });
  const counts = await control(mock);
  assert.equal(counts.ride, "assigned");
  assert.equal(counts.view, "assigned");
  const { text } = await page(mock);
  assert.match(text, /data-ride="assigned"/);
  assert.match(text, /Driver found/);
});

test("signedIn true after flow sign-in leaves the sign-in page", async (t) => {
  const mock = await withMock(t);
  await control(mock, { flow: "sign-in" });
  await control(mock, { signedIn: true });
  const { text } = await page(mock);
  assert.doesNotMatch(text, /Sign in needed/);
  assert.match(text, /data-fare="single"/);
});

test("flow fares after completed shows the fare page", async (t) => {
  const mock = await withMock(t);
  await control(mock, { flow: "completed" });
  await control(mock, { flow: "fares" });
  const { text } = await page(mock);
  assert.match(text, /data-fare="single"/);
  assert.doesNotMatch(text, /Ride completed/);
});

// C2: once packages/core/src/rides.ts is merged, drive the ride state
// function through every state against this mock. Left empty until then.
test.skip("C2: ride state function through every mock state", () => {});
