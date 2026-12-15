import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

test("completes a stdio handshake with the Swift To server", {
  timeout: 10_000,
}, async () => {
  const client = new Client({ name: "swiftto-smoke-test", version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
  });

  try {
    await client.connect(transport);
    assert.deepEqual(client.getServerVersion(), {
      name: "swiftto-mcp",
      version: "0.1.0",
    });
  } finally {
    await client.close();
  }
});
