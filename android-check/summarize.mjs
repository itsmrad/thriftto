import { readFileSync } from "node:fs";

const RUNS = 3;
const result =
  /^APP result store=([a-z-]+) run=(\d+) location=(\S+) ms=(\d+) search=(\S+) total=(\d+)/;

export function parse(text) {
  const rows = [];
  const loads = {};
  const later = [];
  let pushed = 0;
  for (const line of text.split(/\r?\n/)) {
    const match = result.exec(line);
    if (match)
      rows.push({
        store: match[1],
        location: match[3],
        ms: Number(match[4]),
        search: match[5],
        total: Number(match[6]),
      });
    else if (line.startsWith("LOAD ")) {
      const url = line.slice(5);
      loads[url] = (loads[url] ?? 0) + 1;
    } else if (line.startsWith("PUSHED ")) pushed += 1;
    else if (line.startsWith("APP later ")) later.push(line.slice(4));
  }
  return { rows, loads, pushed, later };
}

// A missing result is never a pass, and never hides a failure.
const word = (failed, missing) =>
  failed ? "FAIL" : missing ? "NOT RUN" : "PASS";

/**
 * kind: confirmed (with the fix), timed_out (without it) or push (the fixture
 * acts on the page, and nothing may be lost).
 */
export function judge(
  { rows, loads, pushed, later },
  kind,
  stores,
  pushesPerRun = 1,
  loadsPerRun = 1,
) {
  const lines = [];
  let failed = false;
  let missing = false;
  for (const store of stores) {
    const got = rows.filter((row) => row.store === store);
    lines.push(
      `${store} ${got.map((row) => `location=${row.location}:${row.ms}ms,search=${row.search}:${row.total}ms`).join(" | ") || "no result"}`,
    );
    if (got.length !== RUNS) missing = true;
    if (kind === "confirmed")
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
    const expected = stores.length * RUNS * pushesPerRun;
    lines.push(`fixture acted ${pushed} of ${expected} times`);
    if (pushed !== expected) missing = true;
    for (const [url, n] of Object.entries(loads))
      if (n > RUNS * loadsPerRun) {
        failed = true;
        lines.push(`extra load: ${url} loaded ${n} times in ${RUNS} runs`);
      }
    for (const line of later) lines.push(line);
    failed ||= later.length > 0;
  }
  return { verdict: word(failed, missing), lines };
}

/** The library's events per case: run 1 in full, and whether runs 2 and 3 match. */
export function events(text) {
  const cases = {};
  for (const line of text.split(/\r?\n/))
    if (line.startsWith("APP events ")) {
      const { name, run, list } = JSON.parse(line.slice(11));
      cases[name] ??= {};
      cases[name][run] = list;
    }
  const shape = (list = []) =>
    list
      .filter((entry) => !entry.startsWith("progress "))
      .map((entry) => entry.replace(/ (title|canGoBack)=\S*/g, ""))
      .join("\n");
  return Object.entries(cases).flatMap(([name, runs]) => [
    `case ${name} (${Object.keys(runs).length} runs, ${new Set(Object.values(runs).map(shape)).size === 1 ? "same order in each" : "order differs"})`,
    ...(runs[1] ?? []).map((entry) => `  ${entry}`),
  ]);
}

export function crash(text) {
  const rows = [
    ...text.matchAll(
      /^APP crash run=\d+ reported=(\d+) back=(\d+) backMs=(-?\d+)/gm,
    ),
  ].map((match) => match.slice(1).map(Number));
  const crashed = text.match(/^APP crash run=\d+ crashing/gm)?.length ?? 0;
  const lines = rows.map(
    ([reported, back, ms]) =>
      `reported by ${reported} of 3, ${back} of 3 answered again in ${ms} ms`,
  );
  // A crash that was asked for and never followed by a line: the app closed.
  const closed = crashed > rows.length;
  if (closed) lines.push("the app stopped answering after the crash");
  const nothing = !closed && rows.every(([reported]) => !reported);
  return [
    `3a ${closed ? "FAIL" : nothing ? "NOT RUN" : word(rows.some(([n]) => n !== 3), rows.length !== RUNS)}`,
    `3b ${closed ? "FAIL" : nothing ? "NOT RUN" : word(rows.some(([, back, ms]) => back !== 3 || ms > 20_000), rows.length !== RUNS)} (possible: the test remounts, the app does not yet)`,
    ...lines.map((line) => `  ${line}`),
  ];
}

/** A search's late reply from the page before; it says "sign in", so taking it shows. */
export function late({ rows, later }, text, stores) {
  const asked = [...text.matchAll(/^PUSHED \S+ \S+ asked differs=(\S+)/gm)];
  const early = text.match(/^PUSHED \S+ \S+ early$/gm)?.length ?? 0;
  const got = rows.filter((row) => stores.includes(row.store));
  const total = stores.length * RUNS;
  const taken =
    got.some((row) => row.search === "attention_login") ||
    later.some((line) => line.endsWith("attention_login"));
  const found = got.filter((row) => row.search === "found").length;
  const complete =
    got.length === total && got.every((row) => row.location === "confirmed");
  const verdict = taken
    ? "FAIL: the old reply was taken"
    : !complete
      ? "NOT RUN"
      : found === total && asked.length === total
        ? "PASS: old reply refused, the new page's reply counted"
        : !found && !asked.length
          ? "REFUSED, search had ended (the reload ended it before the new page was asked)"
          : "NOT RUN: mixed results";
  return {
    verdict,
    lines: [
      ...stores.map(
        (store) =>
          `${store} ${got
            .filter((row) => row.store === store)
            .map((row) => `search=${row.search}`)
            .join(" | ")}`,
      ),
      `old reply sent before the new page was asked: ${early} of ${total}; after: ${asked.length} of ${total}`,
      ...(asked.length
        ? [
            `fields that differ between the old and the new reply: ${[...new Set(asked.map((match) => match[1]))].join(", ")}`,
          ]
        : []),
    ],
  };
}

/** The page before's answer says "sign in", so taking it would show. */
export function refused({ rows, later }, text, stores) {
  const marks = {};
  for (const [, mark] of text.matchAll(/^PUSHED \S+ \S+ (.+)$/gm))
    marks[mark] = (marks[mark] ?? 0) + 1;
  const sent = (marks.asked ?? 0) + (marks["handed-code"] ?? 0);
  const got = rows.filter((row) => stores.includes(row.store));
  const taken =
    got.some((row) =>
      [row.location, row.search].includes("attention_login"),
    ) || later.some((line) => line.endsWith("attention_login"));
  const verdict = taken
    ? "FAIL: the old answer was taken"
    : got.length !== stores.length * RUNS
      ? "NOT RUN"
      : sent
        ? "PASS: old answer refused"
        : "NOT TESTED: the old answer never reached a live question";
  return {
    verdict,
    lines: [
      ...stores.map(
        (store) =>
          `${store} ${got
            .filter((row) => row.store === store)
            .map(
              (row) =>
                `location=${row.location}:${row.ms}ms,search=${row.search}:${row.total}ms`,
            )
            .join(" | ")}`,
      ),
      `fixture: ${
        Object.entries(marks)
          .map(([mark, n]) => `${mark} x${n}`)
          .join(", ") || "acted 0 times"
      }`,
    ],
  };
}

export function hidden(text) {
  const rows = [
    ...text.matchAll(/^APP hidden run=\d+ before=(\d+) covered=(\d+)/gm),
  ].map((match) => match.slice(1).map(Number));
  return [
    `4 ${word(
      rows.some(([, covered]) => covered < 36),
      rows.length !== RUNS,
    )}`,
    ...rows.map(
      ([before, covered]) =>
        `  ${covered} of 40 counts while covered (${before} before)`,
    ),
  ];
}

if (import.meta.main) {
  const [name, kind, stores, file, pushes, loads] = process.argv.slice(2);
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {}
  const report = { events, crash, hidden }[kind];
  if (report) console.log([name, ...report(text)].join("\n"));
  else if (kind === "refused") {
    const { verdict, lines } = refused(parse(text), text, stores.split(","));
    console.log([`${name} ${verdict}`, ...lines.map((line) => `  ${line}`)].join("\n"));
  } else if (kind === "late" || kind === "accept") {
    const parsed = parse(text);
    const list = stores.split(",");
    const { verdict, lines } =
      kind === "late"
        ? late(parsed, text, list)
        : {
            verdict:
              parsed.rows.length === list.length * RUNS &&
              parsed.rows.every((row) => row.search === "attention_login")
                ? "PASS: a taken reply shows as sign-in"
                : "FAIL: a taken reply would not show",
            lines: parsed.rows.map((row) => `${row.store} search=${row.search}`),
          };
    console.log([`${name} ${verdict}`, ...lines.map((line) => `  ${line}`)].join("\n"));
  } else {
    const { verdict, lines } = judge(
      parse(text),
      kind,
      stores.split(","),
      Number(pushes || 1),
      Number(loads || 1),
    );
    console.log(`${name} ${verdict}`);
    for (const line of lines) console.log(`  ${line}`);
  }
}
