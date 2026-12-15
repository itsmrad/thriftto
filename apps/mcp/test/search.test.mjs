import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

async function withClient(env, run) {
  const client = new Client({ name: "swiftto-search-test", version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    env,
  });
  try {
    await client.connect(transport);
    await run(client);
  } finally {
    await client.close();
  }
}

test("search tool returns labeled demo results over stdio", {
  timeout: 10_000,
}, async () => {
  await withClient({ SWIFTTO_DEMO: "1" }, async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "search_products");
    assert.ok(tool);
    assert.equal(tool.annotations.readOnlyHint, true);

    const result = await client.callTool({
      name: "search_products",
      arguments: { pin: "560001", query: "milk" },
    });
    assert.notEqual(result.isError, true);
    assert.equal(result.structuredContent.mode, "demo");
    assert.ok(Array.isArray(result.structuredContent.groups));
    const { groups } = result.structuredContent;
    assert.equal(groups.length, 2);
    for (const [pack, provider, price] of [
      ["500 ml", "blinkit", 2900],
      ["1 L", "zepto", 5500],
    ]) {
      const group = groups.find((item) => item.pack === pack);
      assert.equal(group.lowestPricePaise, price);
      assert.equal(group.offers.length, 6);
      assert.deepEqual(
        group.offers
          .filter((offer) => offer.lowest)
          .map((offer) => offer.provider),
        [provider],
      );
      assert.ok(group.offers.every((offer) => offer.history.length === 3));
    }
    assert.deepEqual(
      JSON.parse(result.content[1].text),
      result.structuredContent,
    );
    assert.match(result.content[0].text, /not live/i);
    assert.match(result.content[0].text, /untrusted/i);
  });
});

test("search reports unavailable data without configuration", {
  timeout: 10_000,
}, async () => {
  await withClient({}, async (client) => {
    const result = await client.callTool({
      name: "search_products",
      arguments: { pin: "560001", query: "milk" },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unavailable/i);
  });
});

test("search rejects invalid input safely", { timeout: 10_000 }, async () => {
  await withClient({ SWIFTTO_DEMO: "1" }, async (client) => {
    for (const args of [
      { pin: "000000", query: "milk" },
      { pin: "560001", query: " " },
      { pin: "560001", query: "milk\n" },
    ]) {
      const result = await client.callTool({
        name: "search_products",
        arguments: args,
      });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /invalid search/i);
    }
  });
});
