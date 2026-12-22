import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { parseHTML } from "linkedom";
import type { Adapter } from "../../../packages/core/src/source.ts";

export function clock() {
  let time = Date.parse("2026-12-22T10:00:00.000Z");
  let next = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const set = (fn: () => void, ms = 0) => {
    timers.set(++next, { at: time + ms, fn });
    return next;
  };
  return {
    now: () => time,
    timers: {
      set,
      clear: (handle: unknown) => void timers.delete(handle as number),
    },
    advance(ms: number) {
      const end = time + ms;
      for (;;) {
        const due = [...timers]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        timers.delete(due[0]);
        time = due[1].at;
        due[1].fn();
      }
      time = end;
    },
  };
}
export type Clock = ReturnType<typeof clock>;

export const fixtureScript = buildSync({
  entryPoints: [join(import.meta.dirname, "pages/fixture-inject.ts")],
  bundle: true,
  format: "iife",
  write: false,
}).outputFiles[0]?.text as string;

/** One document with a script running in it, in virtual time. */
export function loadDocument(
  html: string,
  href: string,
  code: string,
  time: Clock,
  post: (data: string) => void,
) {
  const { document } = parseHTML(html);
  const events = new EventTarget();
  const { hostname, origin } = new URL(href);
  let alive = true;
  class VirtualDate extends Date {
    static override now = time.now;
  }
  const page: Record<string, unknown> = {
    document,
    location: { href, hostname, origin },
    CustomEvent,
    Date: VirtualDate,
    setTimeout: (fn: () => void, ms: number) =>
      time.timers.set(() => alive && fn(), ms),
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    ReactNativeWebView: { postMessage: (data: string) => alive && post(data) },
  };
  page.window = page;
  page.top = page;
  const run = (script: string) => {
    if (alive) runInNewContext(script, page);
  };
  run(code);
  return {
    document,
    run,
    end: () => {
      alive = false;
    },
  };
}

const STATES = {
  ok: "ok",
  empty: "empty",
  "sign-in": "needs-user",
  blocked: "blocked",
  changed: "changed",
};

/** What keeps a source from being registered. Every adapter must give an empty list. */
export function contractProblems(
  adapter: Pick<Adapter, "id" | "hosts">,
  script: string | undefined,
  folder: string,
) {
  if (!script) return [`${adapter.id}: no page script`];
  const problems: string[] = [];
  for (const [name, state] of Object.entries(STATES)) {
    const file = join(folder, `${name}.html`);
    if (!existsSync(file)) {
      problems.push(`${adapter.id}: no ${name} fixture`);
      continue;
    }
    const html = readFileSync(file, "utf8");
    const href = html.match(/^<!-- (https:\S+) -->/)?.[1];
    if (!href || !adapter.hosts.includes(new URL(href).hostname)) {
      problems.push(`${adapter.id}: ${name} doesn't start with its address`);
      continue;
    }
    const time = clock();
    let answer: { state?: string } | undefined;
    const setup = {
      token: "contract",
      until: time.now() + 10_000,
      seen: [],
      context: { place: null, loadedAfterPlace: true },
    };
    loadDocument(
      html,
      href,
      `((thrifttoPage)=>{${script}})(${JSON.stringify(setup)})`,
      time,
      (data) => {
        answer ??= JSON.parse(data).answer;
      },
    );
    time.advance(20_000);
    if (answer?.state !== state)
      problems.push(`${adapter.id}: ${name} answered ${answer?.state}`);
  }
  return problems;
}
