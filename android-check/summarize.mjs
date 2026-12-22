import { readFileSync } from "node:fs";

const RUNS = 3;
const line =
  /^.*\[android-check\] 1b store=([a-z0-9-]+) run=(\d+) outcome=(confirmed|timed_out|other) ms=(\d+)/;

export function parse(text) {
  const rows = [];
  for (const raw of text.split(/\r?\n/)) {
    const match = line.exec(raw);
    if (!match) continue;
    rows.push({
      store: match[1],
      run: Number(match[2]),
      outcome: match[3],
      ms: Number(match[4]),
    });
  }
  return rows;
}

export function judge(rows, expect) {
  const stores = [...new Set(rows.map((row) => row.store))];
  const findings = [];
  if (!stores.length) {
    return { verdict: "NOT RUN", findings: ["no 1b lines"], stores: [] };
  }
  for (const store of stores) {
    const got = rows.filter((row) => row.store === store);
    if (got.length !== RUNS) {
      findings.push(`${store}: ${got.length}/${RUNS} runs`);
      continue;
    }
    const outcomes = got.map((row) => row.outcome);
    if (new Set(outcomes).size !== 1) {
      findings.push(`${store}: runs disagree ${outcomes.join(",")}`);
      continue;
    }
    const outcome = outcomes[0];
    const ms = got.map((row) => row.ms);
    if (expect === "confirmed") {
      if (outcome !== "confirmed" || ms.some((value) => value > 20_000))
        findings.push(`${store}: ${outcome} ${ms.join("/")} ms`);
    } else if (outcome !== "timed_out") {
      findings.push(`${store}: ${outcome} ${ms.join("/")} ms`);
    }
  }
  return {
    verdict: findings.length ? "FAIL" : "PASS",
    findings,
    stores,
    rows,
  };
}

if (import.meta.main) {
  const expect = process.argv[2];
  const file = process.argv[3];
  if (!expect || !file || !["confirmed", "timed_out"].includes(expect)) {
    console.error("usage: summarize.mjs confirmed|timed_out logcat.txt");
    process.exit(2);
  }
  const result = judge(parse(readFileSync(file, "utf8")), expect);
  console.log(`1b ${result.verdict}`);
  for (const store of result.stores) {
    const got = result.rows.filter((row) => row.store === store);
    console.log(
      `1b ${store} ${got.map((row) => `${row.outcome}:${row.ms}`).join(" ")}`,
    );
  }
  for (const finding of result.findings) console.log(`1b finding ${finding}`);
  process.exit(result.verdict === "PASS" ? 0 : 1);
}
