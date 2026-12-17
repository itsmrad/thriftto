import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { type IncomingHttpHeaders, request, type Server } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createSearch } from "@thriftto/comparison";
import { catalogEnv } from "../../../packages/comparison/test/fixture.ts";
import { createApiServer } from "../dist/server.js";

function listeningPort(server: Server) {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

async function withServer(
  env: NodeJS.ProcessEnv,
  run: (port: number, search: ReturnType<typeof createSearch>) => Promise<void>,
) {
  const search = createSearch(env);
  const server = createApiServer(search);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await run(listeningPort(server), search);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

type RequestOptions = {
  method?: string;
  path?: string;
  body?: string | Buffer;
  headers?: Record<string, string>;
};

function call(
  port: number,
  {
    method = "POST",
    path = "/v1/search",
    body = "",
    headers = {},
  }: RequestOptions = {},
) {
  return new Promise<{
    status: number | undefined;
    headers: IncomingHttpHeaders;
    body: unknown;
  }>((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: { "content-type": "application/json", ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: JSON.parse(Buffer.concat(chunks).toString()),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("serves the comparison result unchanged and rejects invalid requests", async (t) => {
  const env = catalogEnv(t);
  const input = { pin: "560001", query: "milk" };
  await withServer(env, async (port, search) => {
    const result = await call(port, { body: JSON.stringify(input) });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, search(input));
    assert.equal(result.headers["cache-control"], "no-store");
    assert.equal(result.headers["access-control-allow-origin"], undefined);
    assert.equal((await call(port, { body: "{" })).status, 400);
    assert.equal(
      (await call(port, { body: JSON.stringify({ ...input, pin: "000000" }) }))
        .status,
      400,
    );
    assert.equal((await call(port, { method: "GET" })).status, 405);
    assert.equal((await call(port, { path: "/other" })).status, 404);
    assert.equal(
      (await call(port, { headers: { "content-type": "text/plain" } })).status,
      415,
    );
    assert.equal((await call(port, { body: "x".repeat(8193) })).status, 413);
  });
});

test("reports unavailable data without exposing configuration", async () => {
  await withServer({}, async (port) => {
    const result = await call(port, {
      body: JSON.stringify({ pin: "560001", query: "milk" }),
    });
    assert.equal(result.status, 503);
    assert.deepEqual(result.body, { error: "Search data unavailable" });
    assert.equal(result.headers["cache-control"], "no-store");
  });
});

test("accepts local Host and same-origin requests but rejects foreign authorities", async (t) => {
  await withServer(catalogEnv(t), async (port) => {
    const body = JSON.stringify({ pin: "560001", query: "milk" });
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      assert.equal((await call(port, { body, headers: { host } })).status, 200);
      assert.equal(
        (
          await call(port, {
            body,
            headers: { host, origin: `http://${host}` },
          })
        ).status,
        200,
      );
    }
    for (const host of [
      "evil.example",
      "localhost.evil.example",
      "127.0.0.1.evil.example",
      "localhost:99999",
    ]) {
      assert.equal((await call(port, { body, headers: { host } })).status, 403);
    }
    for (const origin of [
      "https://evil.example",
      "null",
      `http://localhost:${port}`,
      `http://127.0.0.1:${port + 1}`,
    ]) {
      assert.equal(
        (await call(port, { body, headers: { origin } })).status,
        403,
      );
    }
  });
});

test("rejects malformed UTF-8 instead of replacing bytes", async (t) => {
  await withServer(catalogEnv(t), async (port) => {
    const body = Buffer.concat([
      Buffer.from('{"pin":"560001","query":"mi'),
      Buffer.from([0xff]),
      Buffer.from('lk"}'),
    ]);
    const result = await call(port, { body });
    assert.equal(result.status, 400);
    assert.deepEqual(result.body, { error: "Invalid JSON" });
  });
});

test("hides unexpected errors and rejects oversized streamed bodies", async () => {
  const server = createApiServer(() => {
    throw new Error("sensitive internal details");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const port = listeningPort(server);
    const result = await call(port, { body: "{}" });
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, { error: "Internal server error" });
    const streamed = await call(port, {
      body: "x".repeat(8193),
      headers: { "transfer-encoding": "chunked" },
    });
    assert.equal(streamed.status, 413);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test("fails startup without exposing corrupt configuration details", () => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    {
      env: {
        THRIFTTO_CATALOG_PATH: "/nonexistent/thriftto-sensitive-catalog.json",
      },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), "Unable to start API");
});
