import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { catalogEnv } from "../../../packages/comparison/test/fixture.ts";

const catalogResult = z.object({
  mode: z.literal("catalog"),
  groups: z.array(
    z.object({
      pack: z.string(),
      lowestPricePaise: z.number(),
      offers: z.array(
        z.object({
          provider: z.string(),
          lowest: z.boolean(),
          history: z.array(z.unknown()),
        }),
      ),
    }),
  ),
});

function textAt(
  result: Awaited<ReturnType<Client["callTool"]>>,
  index: number,
) {
  const content = result.content[index];
  assert.ok(content && content.type === "text");
  return content.text;
}

async function withClient(
  env: Record<string, string>,
  run: (client: Client) => Promise<void>,
) {
  const client = new Client({ name: "thriftto-search-test", version: "0.1.0" });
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

test("search tool returns labeled catalog results over stdio", {
  timeout: 10_000,
}, async (t) => {
  await withClient(catalogEnv(t), async (client) => {
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "search_products");
    assert.ok(tool);
    assert.equal(tool.annotations?.readOnlyHint, true);

    const result = await client.callTool({
      name: "search_products",
      arguments: { pin: "560001", query: "milk" },
    });
    assert.notEqual(result.isError, true);
    const { groups } = catalogResult.parse(result.structuredContent);
    assert.equal(groups.length, 2);
    for (const [pack, provider, price] of [
      ["500 ml", "blinkit", 2900],
      ["1 L", "zepto", 5500],
    ] as const) {
      const group = groups.find((item) => item.pack === pack);
      assert.ok(group);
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
    assert.deepEqual(JSON.parse(textAt(result, 1)), result.structuredContent);
    assert.match(textAt(result, 0), /not live/i);
    assert.match(textAt(result, 0), /untrusted/i);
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
    assert.match(textAt(result, 0), /unavailable/i);
  });
});

test("search rejects invalid input safely", { timeout: 10_000 }, async (t) => {
  await withClient(catalogEnv(t), async (client) => {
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
      assert.match(textAt(result, 0), /invalid search/i);
    }
  });
});
