import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";

test("the upkeep function refuses a call that is not from the schedule", async (t) => {
  // Stands in for the database and counts who connects.
  let calls = 0;
  const database = createServer((socket) => {
    calls += 1;
    socket.destroy();
  }).listen(0, "127.0.0.1");
  await once(database, "listening");
  t.after(() => database.close());
  const { port } = database.address() as { port: number };
  process.env.DATABASE_URL = `postgres://nobody:nothing@127.0.0.1:${port}/none`;
  const { default: handler } = await import("../dist/app/upkeep-function.js");

  const body = JSON.stringify({
    version: 1,
    invocation_id: "made-up-invocation",
    trigger: { type: "schedule", id: "made-up-trigger", name: "upkeep" },
    data: { scheduled_at: "2026-01-01T00:00:00Z" },
  });
  for (const headers of [
    {},
    { "x-neon-trigger-invocation-id": "another-made-up-invocation" },
  ]) {
    const request = new Request("http://127.0.0.1/", {
      method: "POST",
      headers,
      body,
    });
    assert.equal((await handler(request)).status, 401);
  }
  assert.equal(calls, 0);
});
