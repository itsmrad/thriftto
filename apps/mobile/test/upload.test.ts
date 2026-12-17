import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { assist, assistantEndpoint } from "../assist.ts";
import { ingestEndpoint, sendObservations } from "../capture.ts";
import { pricesEndpoint } from "../prices.ts";

const endpoint = "https://upload.example/v2/observations";
const body = '{"id":1}\n{"id":2}\n{"id":3}';
const configured = (url: string) =>
  ingestEndpoint({ EXPO_PUBLIC_INGEST_ENDPOINT: url });

test("ingest refuses remote HTTP even in development before fetch", async () => {
  let calls = 0;
  for (const host of ["upload.example", "192.168.0.1", "localhost.example"]) {
    const url = `http://${host}/v2/observations`;
    assert.equal(configured(url), undefined);
    await assert.rejects(
      sendObservations(url, "sample", body, async () => {
        calls++;
        return Response.json({ accepted: 3, rejected: [] });
      }),
    );
  }
  assert.equal(calls, 0);
  assert.equal(configured(endpoint), endpoint);
});

test("ingest refuses loopback HTTP in production", (t) => {
  const globals = globalThis as { __DEV__?: boolean };
  globals.__DEV__ = false;
  t.after(() => {
    delete globals.__DEV__;
  });
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    assert.equal(configured(`http://${host}:3000`), undefined);
  }
});

function pilotConfig(t: test.TestContext) {
  const previous = process.env.EXPO_PUBLIC_PRICES_ENDPOINT;
  delete process.env.EXPO_PUBLIC_PRICES_ENDPOINT;
  t.after(() => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_PRICES_ENDPOINT;
    else process.env.EXPO_PUBLIC_PRICES_ENDPOINT = previous;
  });
}

test("explicit development tailnet endpoints stay within the accepted address range", (t) => {
  pilotConfig(t);
  for (const host of ["100.64.0.1", "100.127.255.255"]) {
    const url = `http://${host}:3000/v2/observations`;
    assert.equal(configured(url), undefined);
    process.env.EXPO_PUBLIC_PRICES_ENDPOINT = `http://${host}:3000`;
    assert.equal(configured(url), undefined);
    assert.equal(assistantEndpoint(), undefined);
  }
  process.env.EXPO_PUBLIC_PRICES_ENDPOINT = "http://100.126.9.54:8084";
  assert.equal(
    configured("http://100.126.9.54:8084/v2/observations"),
    "http://100.126.9.54:8084/v2/observations",
  );
  for (const host of [
    "100.63.255.255",
    "100.128.0.1",
    "100.126.9.54.example.org",
    "192.168.1.5",
    "10.0.0.1",
    "pilot.example",
    "100.126.9.054",
    "100.126.9.54.",
  ]) {
    process.env.EXPO_PUBLIC_PRICES_ENDPOINT = `http://${host}:3000/v2/prices`;
    assert.equal(pricesEndpoint(), undefined);
    assert.equal(assistantEndpoint(), undefined);
    assert.equal(configured(`http://${host}:3000`), undefined);
  }
});

test("production pilot requests require the exact configured origin and refuse redirects", async (t) => {
  pilotConfig(t);
  const globals = globalThis as { __DEV__?: boolean };
  globals.__DEV__ = false;
  t.after(() => {
    delete globals.__DEV__;
  });
  const origin = "http://100.126.9.54:8084";
  process.env.EXPO_PUBLIC_PRICES_ENDPOINT = origin;
  const upload = `${origin}/v2/observations`;
  const previous = process.env.EXPO_PUBLIC_BUILD_PROFILE;
  t.after(() => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_BUILD_PROFILE;
    else process.env.EXPO_PUBLIC_BUILD_PROFILE = previous;
  });
  for (const profile of ["", "production"]) {
    process.env.EXPO_PUBLIC_BUILD_PROFILE = profile;
    assert.equal(pricesEndpoint(), undefined);
    assert.equal(configured(upload), undefined);
    assert.equal(assistantEndpoint(`${origin}/v2/prices`), undefined);
    assert.equal(assistantEndpoint("http://localhost/v2/prices"), undefined);
    assert.equal(configured(endpoint), endpoint);
  }
  process.env.EXPO_PUBLIC_BUILD_PROFILE = "preview";
  assert.equal(assistantEndpoint(), `${origin}/v2/assist`);
  assert.equal(configured(upload), upload);
  const calls: [string, RequestRedirect | undefined][] = [];
  const redirect: typeof fetch = async (url, init) => {
    calls.push([String(url), init?.redirect]);
    return Response.redirect("http://192.168.1.5/", 307);
  };
  for (const other of [
    "http://100.126.9.55:8084",
    "http://100.126.9.54:8085",
  ]) {
    assert.equal(assistantEndpoint(`${other}/v2/prices`), undefined);
    await assert.rejects(
      sendObservations(`${other}/v2/observations`, "sample", body, redirect),
    );
  }
  assert.deepEqual(calls, []);
  await assert.rejects(sendObservations(upload, "sample", body, redirect));
  assert.equal(
    await assist(
      { task: "status" },
      new AbortController().signal,
      () => {},
      redirect,
    ),
    undefined,
  );
  assert.deepEqual(calls, [
    [upload, "error"],
    [`${origin}/v2/assist`, "error"],
  ]);
  const id = randomUUID();
  let request: RequestInit | undefined;
  await assist(
    { task: "basket", query: "milk" },
    new AbortController().signal,
    () => {},
    async (_url, init) => {
      request = init;
      return Response.json({});
    },
    id,
  );
  assert.equal(new Headers(request?.headers).get("X-Thriftto-Install"), id);
  assert.deepEqual(JSON.parse(String(request?.body)), {
    task: "basket",
    query: "milk",
  });
});

test("upload reports accepted count and exact one-based unsent lines", async () => {
  for (const rejected of [[], [3, 1], [1, 2, 3]]) {
    const accepted = 3 - rejected.length;
    const result = await sendObservations(endpoint, "sample", body, async () =>
      Response.json({
        accepted,
        rejected: rejected.map((line) => ({
          line,
          reason: "invalid observation",
        })),
      }),
    );
    assert.deepEqual(result, { accepted, rejected });
  }
});

test("a bodyless 204 confirms no upload lines", async () => {
  const result = await sendObservations(
    endpoint,
    "sample",
    body,
    async () => new Response(null, { status: 204 }),
  );
  assert.deepEqual(result, { accepted: 0, rejected: [1, 2, 3] });
});

test("upload refuses mismatched counts and invalid rejection indices", async () => {
  for (const response of [
    null,
    { accepted: 3 },
    { accepted: "3", rejected: [] },
    { accepted: 2, rejected: [] },
    { accepted: 1, rejected: [{ line: 2 }, { line: 2 }] },
    ...[null, 0, 4, 1.5, "1"].map((line) => ({
      accepted: 2,
      rejected: [{ line }],
    })),
  ]) {
    await assert.rejects(
      sendObservations(endpoint, "sample", body, async () =>
        Response.json(response),
      ),
    );
  }
});

test("upload aborts a stalled request even when fetch ignores abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  const pending = sendObservations(endpoint, "sample", body, (_, init) => {
    signal = init?.signal;
    return new Promise<Response>(() => {});
  });
  t.mock.timers.tick(15_000);
  assert.equal(signal?.aborted, true);
  await assert.rejects(pending);
});
