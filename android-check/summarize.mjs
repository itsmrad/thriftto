import { readFileSync } from "node:fs";

const RUNS = 3;
const result =
  /^APP result store=([a-z-]+) run=(\d+) location=(\S+) ms=(\d+) search=(\S+) total=(\d+)/;

export function parse(text) {
  const rows = [];
  const loads = {};
  const pushed = {};
  for (const line of text.split(/\r?\n/)) {
    const match = result.exec(line);
    if (match)
      rows.push({
        store: match[1],
        location: match[3],
        ms: Number(match[4]),
        search: match[5],
      });
    else if (line.startsWith("LOAD ")) {
      const url = line.slice(5);
      loads[url] = (loads[url] ?? 0) + 1;
    } else if (line.startsWith("PUSHED ")) {
      const url = line.split(" ")[2];
      pushed[url] = (pushed[url] ?? 0) + 1;
    }
  }
  return { rows, loads, pushed };
}

/** kind: confirmed (with the fix), timed_out (without it) or push (the address changes). */
export function judge({ rows, loads, pushed }, kind, stores) {
  const lines = [];
  let failed = false;
  let missing = false;
  for (const store of stores) {
    const got = rows.filter((row) => row.store === store);
    lines.push(
      `${store} ${got.map((row) => `location=${row.location}:${row.ms}ms,search=${row.search}`).join(" | ") || "no result"}`,
    );
    if (got.length !== RUNS) missing = true;
    else if (kind === "confirmed")
      failed ||= got.some(
        (row) => row.location !== "confirmed" || row.ms > 20_000,
      );
    else if (kind === "timed_out")
      failed ||= got.some((row) => row.location !== "timed_out");
    else
      failed ||= got.some(
        (row) => row.location !== "confirmed" || row.search !== "found",
      );
  }
  if (kind === "push") {
    const count = Object.values(pushed).reduce((sum, n) => sum + n, 0);
    lines.push(`address changes made: ${count} of ${stores.length * RUNS}`);
    if (count !== stores.length * RUNS) missing = true;
    for (const [url, n] of Object.entries(loads))
      if (n > RUNS) {
        failed = true;
        lines.push(`second load: ${url} loaded ${n} times in ${RUNS} runs`);
      }
  }
  // A missing result is never a pass, and never hides a failure.
  const verdict = failed ? "FAIL" : missing ? "NOT RUN" : "PASS";
  return { verdict, lines };
}

if (import.meta.main) {
  const [name, kind, stores, file] = process.argv.slice(2);
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {}
  const { verdict, lines } = judge(parse(text), kind, stores.split(","));
  console.log(`${name} ${verdict}`);
  for (const line of lines) console.log(`  ${line}`);
}
