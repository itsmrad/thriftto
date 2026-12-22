import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createSearch } from "@thriftto/comparison";
import { MockLanguageModelV4 } from "ai/test";
import { createAssistant } from "../dist/assist.js";
import { budget } from "../dist/budget.js";
import { createApiServer } from "../dist/server.js";

function setup(t: TestContext, ...outputs: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "thriftto-assist-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { THRIFTTO_DATA_DIR: dir };
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(outputs.shift()) }],
      warnings: [],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 10, text: 10, reasoning: 0 },
      },
    }),
  });
  return { model, env };
}

const basket = { task: "basket", query: "doodh aur bread" };
const offers = [
  { title: "Amul Taaza Toned Milk (Pouch)", pack: "500 ml" },
  { title: "Amul Taaza Homogenised Toned Milk", pack: "500ml" },
];
const plan = {
  task: "savings",
  totalPaise: 19950,
  savingsPaise: 3400,
  orders: 2,
};

test("split explanation uses only optimizer prices and hides labels from the model", async (t) => {
  const { env, model } = setup(
    t,
    { emphasis: "orders" },
    { emphasis: "saving" },
    { emphasis: "total", price: 999 },
  );
  const api = createAssistant(env, model);
  t.after(api.close);
  const split = [
    {
      provider: "zepto",
      items: ["milk", "bread"],
      more: 0,
      itemsPaise: 21000,
      feesPaise: 0,
      freeDelivery: true,
    },
    {
      provider: "blinkit",
      items: ["eggs"],
      more: 0,
      itemsPaise: 6000,
      feesPaise: 6900,
      freeDelivery: false,
    },
  ];
  const input = {
    task: "savings",
    single: { provider: "blinkit", totalPaise: 37300 },
    split,
  };
  const run = (value: unknown) => api.run(value, "local");
  assert.deepEqual((await run(input)).body, {
    sentence:
      "Buy milk and bread on Zepto (₹210, estimated free delivery); eggs on Blinkit (₹129). Estimated total: ₹339. You save ₹34 on items and estimated fees versus buying everything on Blinkit. Other charges not known.",
  });
  assert.doesNotMatch(
    JSON.stringify(model.doGenerateCalls[0]?.prompt),
    /milk|bread|eggs/,
  );
  assert.deepEqual(
    model.doGenerateCalls[0]?.providerOptions?.anthropic?.thinking,
    {
      type: "disabled",
    },
  );
  const noBaseline = await run({ ...input, single: null });
  assert.match(JSON.stringify(noBaseline.body), /No single store/);
  assert.doesNotMatch(JSON.stringify(noBaseline.body), /You save/);
  assert.equal(
    (await run({ ...input, split: [split[0], split[0]] })).status,
    400,
  );
  assert.equal(
    (await run({ ...input, split: [{ ...split[0], feesPaise: null }] })).status,
    400,
  );
  assert.equal((await run(input)).status, 502);
});

test("every comparison states its limit, in every emphasis", async (t) => {
  const emphases = ["saving", "total", "orders"] as const;
  const order = (provider: string, label: string) => ({
    provider,
    items: [label, label, label],
    more: 100,
    itemsPaise: 99_999_999,
    feesPaise: 99_999_999,
    freeDelivery: true,
  });
  const split = ["flipkart-minutes", "amazon-now", "bigbasket"].map((p) =>
    order(p, "a".repeat(120)),
  );
  const total = 6 * 99_999_999;
  const inputs = [
    ...[total + 3400, total - 3400, total].map((totalPaise) => ({
      task: "savings",
      single: { provider: "blinkit", totalPaise: 100_000_000 },
      split: [
        {
          ...order("zepto", "milk"),
          more: 0,
          itemsPaise: totalPaise === total ? 100_000_000 : 1,
          feesPaise:
            totalPaise > total ? 1 : totalPaise === total ? 0 : 100_000_000,
        },
      ],
    })),
    { task: "savings", single: { provider: "jiomart", totalPaise: 1 }, split },
    plan,
  ];
  const { env, model } = setup(
    t,
    ...inputs.flatMap(() => emphases.map((emphasis) => ({ emphasis }))),
  );
  const api = createAssistant(env, model);
  t.after(api.close);
  const seen: string[] = [];
  for (const input of inputs)
    for (const _ of emphases) {
      const { status, body } = await api.run(input, "local");
      assert.equal(status, 200);
      const { sentence } = body as { sentence: string };
      assert.ok(sentence.length <= 1600);
      assert.equal(sentence.split("Other charges not known.").length, 2);
      for (const part of sentence.split(/(?<=\.) /))
        if (/\bsav(e|ing)\b/i.test(part))
          assert.match(part, /on items and estimated fees/);
      assert.doesNotMatch(sentence, /(?<!estimated )free delivery/i);
      seen.push(sentence);
    }
  assert.match(seen[0] ?? "", /You save .* on items and estimated fees/);
  assert.match(seen[3] ?? "", /more on items and estimated fees than/);
  assert.match(seen[6] ?? "", /On items and estimated fees, that matches/);
});

test("hard mismatches do not invoke a model even if it would confirm", async (t) => {
  const { env, model } = setup(t, { same: true });
  const api = createAssistant(env, model);
  t.after(api.close);
  for (const title of [
    "Amul Taaza Full Cream Milk",
    "Amul Taaza Skimmed Milk",
    "Amul Taaza Toned Milk x 2",
    "Mother Dairy Toned Milk",
  ]) {
    assert.deepEqual(
      await api.run(
        { task: "match", offers: [offers[0], { title, pack: "500ml" }] },
        "local",
      ),
      { status: 200, body: { same: false } },
    );
  }
  assert.equal(model.doGenerateCalls.length, 0);
});

test("readiness requires enough unreserved funds for a basket", async (t) => {
  const { env, model } = setup(t);
  const api = createAssistant(
    { ...env, THRIFTTO_AI_BUDGET_USD: "0.0009" },
    model,
  );
  t.after(api.close);
  assert.equal((await api.run({ task: "status" }, "local")).status, 503);
  assert.equal(model.doGenerateCalls.length, 0);
});

test("assistant HTTP boundary is unavailable without credentials", async (t) => {
  const server = createApiServer(createSearch(undefined));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const post = (body: string) =>
    fetch(`http://127.0.0.1:${address.port}/v2/assist`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
  const response = await post(JSON.stringify(basket));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "assistant unavailable" });
  assert.equal((await post("x".repeat(8193))).status, 413);
});

test("installations behind one proxy get separate bounded quotas", async (t) => {
  const { env, model } = setup(t);
  const server = createApiServer(
    createSearch(undefined),
    undefined,
    undefined,
    createAssistant(env, model),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const post = async (id: string) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/v2/assist`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Thriftto-Install": id },
      body: JSON.stringify({ task: "status" }),
    });
    await response.json();
    return response.status;
  };
  t.mock.method(Date, "now", () => 60000);
  const id = randomUUID();
  assert.equal(await post("not-a-uuid"), 400);
  for (let i = 0; i < 20; i++) assert.equal(await post(id), 200);
  assert.equal(await post(id.toUpperCase()), 429);
  assert.equal(await post(randomUUID()), 200);
});

test("structured intents, symmetric match cache and grounded savings", async (t) => {
  const result = { intents: [{ query: "milk", packHint: "500 ml", qty: 2 }] };
  const { model, env } = setup(
    t,
    result,
    { same: true },
    { emphasis: "saving" },
    { intents: [{ ...result.intents[0], price: 10 }] },
  );
  const api = createAssistant(env, model);
  t.after(api.close);
  const run = (input: unknown) => api.run(input, "local");
  assert.deepEqual((await run(basket)).body, result);
  for (const pair of [offers, [...offers].reverse()])
    assert.deepEqual((await run({ task: "match", offers: pair })).body, {
      same: true,
    });
  assert.deepEqual((await run(plan)).body, {
    sentence:
      "Save ₹34 on items and estimated fees with 2 orders for an estimated ₹199.50. Other charges not known.",
  });
  assert.equal((await run(basket)).status, 502);
  assert.equal(model.doGenerateCalls.length, 4);
  assert.ok(
    model.doGenerateCalls.every(
      (call) => call.abortSignal && (call.maxOutputTokens ?? Infinity) <= 300,
    ),
  );
});

test("invalid or private inputs never reach the model, limits are per IP", async (t) => {
  const { model, env } = setup(t);
  const api = createAssistant(env, model);
  t.after(api.close);
  for (const input of [
    { ...basket, pin: "560001" },
    ...[
      `call ${"9".repeat(5)} ${"0".repeat(5)}`,
      "<p>milk</p>",
      ["Test", "Road"].join(" "),
      "cookie: test",
      ["sample", "example.invalid"].join("@"),
      "a".repeat(401),
    ].map((query) => ({ ...basket, query })),
    { task: "match", offers: [offers[0], { ...offers[1], url: "x" }] },
    { ...plan, orders: 0 },
  ]) {
    assert.equal((await api.run(input, "a")).status, 400);
  }
  for (let i = 0; i < 20; i++) await api.run({ task: "status" }, "a");
  assert.equal((await api.run(basket, "a")).status, 429);
  assert.equal((await api.run({ task: "status" }, "b")).status, 200);
  assert.equal(model.doGenerateCalls.length, 0);
});

test("ledger reserves before concurrent calls, persists usage and daily limits", (t) => {
  const { env } = setup(t);
  const open = () =>
    budget(
      {
        ...env,
        THRIFTTO_AI_BUDGET_USD: "0.0019",
        THRIFTTO_AI_DAILY_REQUESTS: "2",
      },
      "claude-haiku-5-5",
    );
  const first = open();
  assert.ok(first);
  const settle = first.reserve(300, false);
  assert.ok(settle);
  settle({ inputTokens: 8000, outputTokens: 200 });
  first.close();
  const next = open();
  assert.ok(next);
  t.after(next.close);
  assert.equal(next.reserve(96, true), undefined);
  assert.ok(next.reserve(96, false));
  assert.equal(next.reserve(96, false), undefined);
  assert.equal(next.available(), false);
});

test("spent budget prevents calls and survives reopening even with daily quota left", async (t) => {
  const { env, model } = setup(t, { intents: [] });
  const config = { ...env, THRIFTTO_AI_BUDGET_USD: "0.00098" };
  const api = createAssistant(config, model);
  const first = api.run(basket, "a");
  const denied = { status: 503, body: { error: "assistant budget reached" } };
  assert.deepEqual(await api.run(basket, "b"), denied);
  assert.equal((await first).status, 200);
  api.close();
  const reopened = createAssistant(
    { ...config, THRIFTTO_AI_BUDGET_USD: "0.000015" },
    model,
  );
  t.after(reopened.close);
  assert.deepEqual(await reopened.run({ task: "status" }, "a"), denied);
  assert.deepEqual(await reopened.run(basket, "a"), denied);
  assert.equal(model.doGenerateCalls.length, 1);
});
