// Turns events.jsonl into the numbers of a run: seconds until each store is done, page loads
// per store, most pages open at once.
// Usage: node phones/report.mjs <events.jsonl>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function numbers(events) {
  const start = events.find(
    (event) => event.type === "saved" && event.keys.includes("thriftto.confirmedPin"),
  )?.t;
  const stores = {};
  const pages = new Map();
  for (const event of events) {
    if (event.type === "load") {
      stores[event.store] ??= { loads: 0, states: [] };
      stores[event.store].loads++;
      pages.set(event.page, [event.t, event.t]);
    }
    if (event.type === "open" && pages.has(event.page))
      pages.get(event.page)[1] = event.t;
    if (event.type === "state") {
      stores[event.store] ??= { loads: 0, states: [] };
      const state =
        typeof event.state === "string" ? event.state : event.state.status;
      stores[event.store].states.push([
        state,
        start === undefined ? null : (event.t - start) / 1000,
      ]);
    }
  }
  const spans = [...pages.values()];
  const most = Math.max(
    0,
    ...spans.map(
      ([from]) => spans.filter(([a, b]) => a <= from && b >= from).length,
    ),
  );
  return { stores, most, loads: spans.length };
}

const main = pathToFileURL(process.argv[1] ?? "").href === import.meta.url;
if (main && process.argv[2] === "--test") {
  const result = numbers([
    { t: 1000, type: "saved", keys: "thriftto.confirmedPin" },
    { t: 1100, type: "load", page: 1, store: "a" },
    { t: 1200, type: "load", page: 2, store: "b" },
    { t: 1600, type: "open", page: 1 },
    { t: 1700, type: "open", page: 2 },
    { t: 2000, type: "state", store: "a", state: "connected" },
    { t: 2500, type: "load", page: 3, store: "a" },
  ]);
  assert.equal(result.most, 2);
  assert.equal(result.stores.a.loads, 2);
  assert.deepEqual(result.stores.a.states, [["connected", 1]]);
} else if (main) {
  const { stores, most, loads } = numbers(
    readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse),
  );
  console.log(
    "| Store | Saved state, seconds after the area was confirmed | Page loads |\n|---|---|---|",
  );
  for (const [store, { loads, states }] of Object.entries(stores))
    console.log(
      `| ${store} | ${states.map(([state, at]) => `${state} ${at === null ? "?" : at.toFixed(1)}`).join(", ") || "none"} | ${loads} |`,
    );
  console.log(`\nPage loads: ${loads}. Most pages open at once: ${most}.`);
}
