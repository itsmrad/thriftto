import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  Adapter,
  PageAnswer,
  Read,
  SourceId,
} from "../../../packages/core/src/source.ts";
import { pageScripts } from "../capture.bundle.ts";
import { createLimiter } from "../engine/limiter.ts";
import { embeddedCounts } from "../engine/page.ts";
import {
  COMMAND_MS,
  createEngine,
  DOUBT_MS,
  OFFLINE_MS,
  type OpenPage,
  type PageJob,
} from "../engine/runner.ts";
import { sources } from "../sources.bundle.ts";
import {
  type Clock,
  clock,
  contractProblems,
  fixtureScript,
  loadDocument,
} from "./page-rig.ts";

const SITE: Partial<Record<SourceId, Adapter["site"]>> = {
  "amazon-now": "amazon",
};
const adapterOf = (id: SourceId): Adapter => ({
  id,
  mode: id === "uber" || id === "ola" ? "rides" : "groceries",
  site: SITE[id] ?? (id as Adapter["site"]),
  hosts: [`${id}.example`],
  frames: ["frames.example"],
  pay: ["bank.example"],
});
const urlOf = (source: string) => `https://${source}.example/s?q=milk`;

const HEADER = '<header data-pin="110001">Shop</header>';
const OK = `${HEADER}<div class="card" data-paise="3000">Milk</div><button id="book">Book</button>`;
const answer: PageJob<number[]>["answer"] = {
  safeParse(value) {
    const said = value as PageAnswer<number[]> | null;
    const good =
      !!said &&
      typeof said === "object" &&
      ["ok", "empty", "needs-user", "blocked", "changed", "closed"].includes(
        said.state,
      ) &&
      (said.state !== "ok" || said.data.every((paise) => paise > 0));
    return good ? { success: true, data: said } : { success: false };
  },
};

type Behaviour =
  | string
  | "hang"
  | "crash"
  | "rubbish"
  | "403"
  | "offline"
  | "dead"
  | "elsewhere";

const DELAY_MS = 5;

/** A phone with virtual time: it mounts what the engine asks for and runs the real page script. */
async function phone(
  options: {
    android?: boolean;
    sites?: Record<string, Behaviour>;
    loadMs?: number;
  } = {},
) {
  const time: Clock = clock();
  let ids = 0;
  const limiter = createLimiter({
    storage: { read: async () => null, write: async () => {} },
    now: time.now,
    timers: time.timers,
  });
  await new Promise((resolve) => setImmediate(resolve));
  const engine = createEngine({
    limiter,
    adapter: adapterOf,
    script: () => fixtureScript,
    id: () => `id${++ids}`,
    android: !!options.android,
    now: time.now,
    timers: time.timers,
  });
  const sites: Record<string, Behaviour> = { ...options.sites };
  const views = new Map<
    string,
    { source: string; doc?: ReturnType<typeof loadDocument> }
  >();
  const loads: string[] = [];
  const messages: { key: string; data: string }[] = [];
  let most = 0;
  let booked = 0;
  let sent = 0;
  /** Everything between the app and a page takes a moment, so more than one thing can be on its way. */
  const later = (fn: () => void) => void time.timers.set(fn, DELAY_MS);

  function crash(key: string) {
    const dead = options.android ? [...views.keys()] : [key];
    for (const one of dead) views.get(one)?.doc?.end();
    // Android tells every view, one after the other.
    for (const one of dead) engine.crashed(one);
  }
  function load(key: string, html: string, url?: string) {
    const page = engine.pages().find((one) => one.key === key);
    if (!page) return;
    // iOS says "started" while the old page is still there, Android once the new one is.
    if (!options.android) {
      engine.allow(key, url ?? page.url, true);
      engine.started(key, url ?? page.url);
    }
    bare(key, html, url ?? page.url);
  }
  function bare(key: string, html: string, url: string) {
    const view = views.get(key);
    if (!view) return;
    view.doc?.end();
    const { origin } = new URL(url);
    view.doc = loadDocument(
      `<html><body>${html}</body></html>`,
      url,
      "",
      time,
      (data) => {
        messages.push({ key, data });
        // Android gives the origin only, iOS the full address.
        later(() => engine.message(key, options.android ? origin : url, data));
      },
    );
    view.doc.document
      .querySelector("#book")
      ?.addEventListener("click", () => booked++);
    if (options.android) later(() => engine.started(key, url));
    finished(key);
  }
  /** The page has loaded, so the script goes in. Android also says this for a jump inside a page. */
  function finished(key: string) {
    const page = engine.pages().find((one) => one.key === key);
    if (page) views.get(key)?.doc?.run(page.script);
  }
  engine.subscribe(() => {
    const pages = engine.pages();
    most = Math.max(most, pages.length);
    for (const [key, view] of views)
      if (!pages.some((page) => page.key === key)) {
        view.doc?.end();
        views.delete(key);
      }
    for (const { key, url } of pages) {
      if (views.has(key)) continue;
      const source = new URL(url).hostname.replace(".example", "");
      views.set(key, { source });
      loads.push(source);
      engine.attach(key, (code) => {
        sent++;
        // It runs in whatever document is there when it arrives.
        later(() => views.get(key)?.doc?.run(code));
      });
      time.timers.set(
        () => {
          if (!views.has(key)) return;
          const what = sites[source] ?? OK;
          if (what === "hang") return;
          if (what === "crash") return crash(key);
          if (what === "403") return engine.httpError(key, url, 403);
          if (what === "offline") return engine.loadError(key, -1009);
          if (what === "dead") return engine.loadError(key, -2);
          if (what === "elsewhere")
            return void engine.allow(key, "https://other.example/", true);
          if (what === "rubbish") {
            for (const data of [
              "",
              "{",
              "null",
              "[]",
              '{"type":"thriftto-page"}',
            ])
              engine.message(key, url, data);
            return;
          }
          load(key, what);
        },
        sites[source] === "dead" ? 100 : (options.loadMs ?? 500),
      );
    }
  });

  const reads: Partial<Record<SourceId, Read<number[]>>> = {};
  const at: Partial<Record<SourceId, number>> = {};
  const gone: SourceId[] = [];
  const begin = time.now();
  const open = (source: SourceId, job: Partial<PageJob<number[]>> = {}) =>
    engine.open<number[]>(
      {
        source,
        url: urlOf(source),
        keep: "once",
        timeoutMs: 15_000,
        answer,
        ...job,
      },
      (read) => {
        assert.equal(reads[source], undefined, `${source} answered twice`);
        reads[source] = read;
        at[source] = time.now() - begin;
      },
      () => void gone.push(source),
    );
  const viewOf = (source: string) => {
    const [key] = [...views].find(([, view]) => view.source === source) ?? [];
    return key;
  };
  return {
    engine,
    limiter,
    time,
    open,
    reads,
    at,
    gone,
    loads,
    messages,
    sites,
    crash,
    load,
    bare,
    finished,
    viewOf,
    runIn: (key: string) => {
      const doc = views.get(key)?.doc;
      return (code: string) => doc?.run(code);
    },
    run: (key: string, token: string, detail: object) =>
      views
        .get(key)
        ?.doc?.run(
          `window.dispatchEvent(new CustomEvent("thriftto-run-${token}",{detail:${JSON.stringify(detail)}}))`,
        ),
    most: () => most,
    booked: () => booked,
    sent: () => sent,
    async press(page: OpenPage, id: string, name = "book") {
      const result = page.run({ id, name });
      await tick();
      time.advance(50);
      return result;
    },
  };
}

type Phone = Awaited<ReturnType<typeof phone>>;
const state = (read: Read<unknown> | undefined) =>
  read && ("code" in read ? `${read.state}:${read.code}` : read.state);
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("each result arrives by itself, with its time, and its page goes", async () => {
  const p = await phone();
  p.open("blinkit");
  p.open("zepto");
  p.sites.zepto = "<p>Nothing found</p>";
  p.time.advance(3_000);
  assert.deepEqual(p.reads.blinkit, {
    state: "ok",
    data: [3000],
    // Half a second to load, 1.2 s in which the answer didn't change, and its way to us.
    at: "2026-12-22T10:00:01.705Z",
  });
  assert.equal(p.reads.zepto?.state, "empty");
  assert.deepEqual(p.engine.pages(), []);
  assert.deepEqual(p.limiter.pages(), []);
});

const STORES = ["blinkit", "zepto", "bigbasket", "jiomart", "amazon"] as const;
const BAD: [Behaviour, string][] = [
  ["hang", "timeout"],
  ["crash", "changed:page-crashed"],
  ["403", "blocked"],
  ["rubbish", "timeout"],
  ["offline", "offline"],
  ["elsewhere", "changed:other-site"],
  [`${HEADER}<h1>Access denied</h1>`, "blocked"],
  [`${HEADER}<div class="card">Milk</div>`, "changed:no-offers"],
  [`${HEADER}<p>Something new</p>`, "changed:no-cards"],
];

test("one bad source never holds up a source on another site", async () => {
  for (const android of [false, true]) {
    const healthy = await phone({ android });
    for (const id of STORES) healthy.open(id);
    healthy.time.advance(60_000);
    for (const bad of STORES)
      for (const [what, expected] of BAD) {
        // Android's shared crash and being offline touch every source. They have their own tests.
        if (what === "offline" || (android && what === "crash")) continue;
        const p = await phone({ android, sites: { [bad]: what } });
        for (const id of STORES) p.open(id);
        p.time.advance(60_000);
        const label = `${bad} ${what} ${android ? "Android" : "iOS"}`;
        assert.equal(state(p.reads[bad]), expected, label);
        assert.ok(p.most() <= 3, label);
        for (const id of STORES) {
          if (id === bad) continue;
          assert.equal(p.reads[id]?.state, "ok", `${label}: ${id}`);
          const late = (p.at[id] ?? 0) - (healthy.at[id] ?? 0);
          assert.ok(late <= 1_000, `${label}: ${id} is ${late} ms late`);
        }
      }
  }
});

test("a site that refuses pauses its other source, and nobody else", async () => {
  const p = await phone({ sites: { "amazon-now": "403" } });
  p.open("amazon-now");
  p.open("amazon");
  p.open("blinkit");
  p.time.advance(5_000);
  assert.deepEqual(p.reads.amazon, {
    state: "blocked",
    retryAt: "2026-12-22T10:01:00.500Z",
  });
  assert.equal(p.reads.blinkit?.state, "ok");
  assert.deepEqual(p.loads, ["amazon-now", "blinkit"]);
});

test("a caller that asks again at once for a refused store can't freeze the app", async () => {
  const p = await phone({ sites: { "amazon-now": "403" } });
  p.open("amazon-now");
  p.time.advance(600);
  let refused = 0;
  const ask = () =>
    void p.engine.open<number[]>(
      {
        source: "amazon",
        url: "https://amazon.example/s?q=milk",
        keep: "once",
        timeoutMs: 15_000,
        answer,
      },
      (read) => {
        assert.equal(state(read), "blocked");
        assert.ok(++refused < 10);
        ask();
      },
    );
  ask();
  p.open("blinkit");
  p.time.advance(50_000);
  assert.equal(refused, 6);
  assert.equal(p.reads.blinkit?.state, "ok");
  assert.deepEqual(p.loads, ["amazon-now", "blinkit"]);
});

test("nothing is pressed before the other page on the site has closed", async () => {
  const p = await phone();
  const ride = p.open("uber", { keep: "held" });
  p.time.advance(3_000);
  ride.show();
  // Fares from the same company load in the background.
  p.engine.open<number[]>(
    {
      source: "uber",
      url: "https://uber.example/s?q=milk",
      keep: "once",
      timeoutMs: 15_000,
      answer,
    },
    () => {},
  );
  p.time.advance(1_000);
  assert.equal(p.engine.pages().length, 2);
  let pagesAtPress = 0;
  const run = p.runIn(p.viewOf("uber") as string);
  p.engine.attach(p.viewOf("uber") as string, (code) => {
    if (code.includes("book")) pagesAtPress = p.engine.pages().length;
    run(code);
  });
  // The caller presses from inside the limiter's own callback.
  let pressed: Promise<string> | undefined;
  p.limiter.acquire({ id: "zepto", mode: "groceries", site: "zepto" }, "user", {
    start: (page) => {
      pressed = ride.run({ id: "a", name: "book" });
      page.release();
    },
    stop() {},
    refused() {},
  });
  await tick();
  p.time.advance(50);
  assert.equal(await pressed, "accepted");
  assert.equal(pagesAtPress, 1);
  assert.equal(p.booked(), 1);
});

test("offline, one load fails and the rest wait for the network", async () => {
  const p = await phone();
  for (const id of STORES) p.sites[id] = "offline";
  for (const id of STORES) p.open(id);
  p.time.advance(600);
  assert.equal(p.loads.length, 3);
  for (const id of STORES) p.sites[id] = OK;
  p.time.advance(OFFLINE_MS - 200);
  assert.equal(p.loads.length, 3);
  p.time.advance(3_000);
  assert.equal(p.reads.jiomart?.state, "ok");
  assert.equal(p.reads.amazon?.state, "ok");
});

test("iOS: a crashed read loads once more, in its own slot", async () => {
  const p = await phone({ sites: { blinkit: "crash" } });
  p.open("blinkit");
  p.open("zepto");
  p.time.advance(600);
  p.sites.blinkit = OK;
  p.time.advance(5_000);
  assert.equal(p.reads.blinkit?.state, "ok");
  assert.equal(p.reads.zepto?.state, "ok");
  assert.deepEqual(p.loads, ["blinkit", "zepto", "blinkit"]);
  // iOS also reports a "crash" for a view that was simply taken down.
  p.engine.crashed("id1");
  assert.deepEqual(p.engine.pages(), []);
});

test("Android: after a shared crash, reads come back one at a time", async () => {
  const p = await phone({ android: true, sites: { bigbasket: "hang" } });
  for (const id of STORES) p.open(id);
  p.time.advance(100);
  const before = p.loads.length;
  assert.equal(before, 3);
  p.crash(p.viewOf("zepto") as string);
  p.sites.bigbasket = OK;
  let most = 0;
  for (let step = 0; step < 200; step++) {
    p.time.advance(100);
    most = Math.max(most, p.engine.pages().length);
  }
  assert.equal(most, 1);
  // The page that started last is the likeliest cause, so it waits for the others.
  assert.deepEqual(p.loads.slice(before), [
    "blinkit",
    "zepto",
    "jiomart",
    "amazon",
    "bigbasket",
  ]);
  for (const id of STORES) assert.equal(p.reads[id]?.state, "ok", id);
  // Once it is over, pages run side by side again.
  p.open("uber");
  p.open("amazon-now");
  assert.equal(p.engine.pages().length, 1);
});

test("Android: the page that crashes them all twice is left out", async () => {
  const p = await phone({ android: true, sites: { bigbasket: "crash" } });
  for (const id of STORES) p.open(id);
  p.time.advance(60_000);
  assert.equal(state(p.reads.bigbasket), "changed:page-crashed");
  for (const id of STORES)
    if (id !== "bigbasket") assert.equal(p.reads[id]?.state, "ok", id);
  assert.equal(p.loads.filter((id) => id === "bigbasket").length, 2);
  assert.deepEqual(p.limiter.pages(), []);
});

test("a press happens once, and never again after a crash or a new load", async () => {
  for (const android of [false, true]) {
    const p = await phone({ android });
    const page = p.open("uber", { keep: "held" });
    assert.equal(await p.press(page, "early"), "refused");
    p.time.advance(3_000);
    assert.equal(p.reads.uber?.state, "ok");
    assert.equal(await p.press(page, "a"), "accepted");
    assert.equal(p.booked(), 1);
    // The same press again gives the same result again.
    assert.equal(await p.press(page, "a"), "accepted");
    assert.equal(await p.press(page, "b", "constructor"), "refused");
    assert.equal(p.booked(), 1);
    // The store loads its page again. Our script starts over and still knows the id.
    const key = p.viewOf("uber") as string;
    p.load(key, OK);
    const token = p.engine.pages()[0]?.script.match(/"token":"(\w+)"/)?.[1];
    const { doc } = JSON.parse(p.messages.at(-1)?.data ?? "");
    const view = p.messages.length;
    p.engine.attach(key, () => {});
    p.run(key, token as string, { id: "a", name: "book", doc });
    assert.match(p.messages[view]?.data ?? "", /"refused"/);
    assert.equal(p.booked(), 1);
    p.crash(key);
    assert.deepEqual(p.gone, ["uber"]);
    assert.equal(p.loads.length, 1);
    assert.equal(await p.press(page, "c"), "refused");
  }
});

test("a press nobody answers is unknown, and a late answer changes nothing", async () => {
  const lost = await phone();
  const page = lost.open("uber", { keep: "held" });
  lost.time.advance(3_000);
  const key = lost.viewOf("uber") as string;
  lost.engine.attach(key, () => {});
  const silent = page.run({ id: "a", name: "book" });
  await tick();
  lost.time.advance(COMMAND_MS);
  assert.equal(await silent, "unknown");
  // The same press again isn't sent, and doesn't sound as if nothing had happened.
  assert.equal(await page.run({ id: "a", name: "book" }), "unknown");
  const moved = page.run({ id: "b", name: "book" });
  await tick();
  lost.crash(key);
  assert.equal(await moved, "unknown");
  const closing = await phone();
  const other = closing.open("uber", { keep: "held" });
  closing.time.advance(3_000);
  closing.engine.attach(closing.viewOf("uber") as string, () => {});
  const closed = other.run({ id: "a", name: "book" });
  await tick();
  other.close();
  assert.equal(await closed, "unknown");
  assert.deepEqual(closing.gone, []);
});

test("nothing is pressed while the app isn't in front, and a press on its way is unknown", async () => {
  for (const android of [false, true]) {
    const p = await phone({ android });
    const page = p.open("uber", { keep: "held" });
    p.time.advance(3_000);
    const moving = page.run({ id: "a", name: "book" });
    await tick();
    p.engine.setActive(false);
    // It was already on its way, so it may arrive. Its late "accepted" changes nothing.
    p.time.advance(50);
    assert.equal(await moving, "unknown");
    const booked = p.booked();
    const sent = p.sent();
    assert.equal(await p.press(page, "b"), "refused");
    assert.equal(p.sent(), sent);
    p.engine.setActive(true);
    p.time.advance(COMMAND_MS);
    assert.equal(await p.press(page, "a"), "unknown");
    assert.equal(p.sent(), sent);
    assert.equal(p.booked(), booked);
    assert.equal(await p.press(page, "c"), "accepted");
    assert.equal(p.booked(), booked + 1);

    // It goes away between the tap and the press.
    const late = page.run({ id: "d", name: "book" });
    p.engine.setActive(false);
    await tick();
    p.time.advance(50);
    assert.equal(await late, "refused");
    assert.equal(p.sent(), sent + 1);
  }
});

test("Android: a page that changes its own address keeps its job and its code", async () => {
  const p = await phone({ android: true });
  const page = p.open("uber", { keep: "held" });
  p.time.advance(600);
  const key = p.viewOf("uber") as string;
  // The library says "started" for each of these, and "finished" for a jump inside the page.
  for (let step = 0; step < 4; step++) {
    p.engine.started(key, urlOf("uber"));
    p.finished(key);
    p.time.advance(300);
  }
  p.time.advance(1_000);
  assert.equal(p.reads.uber?.state, "ok");
  assert.equal(p.at.uber, 1_705);
  assert.equal(p.loads.length, 1);
  p.engine.started(key, urlOf("uber"));
  p.finished(key);
  p.time.advance(50);
  assert.equal(await p.press(page, "a"), "accepted");
  assert.equal(p.booked(), 1);
  p.engine.started(key, urlOf("uber"));
  p.time.advance(50);
  assert.equal(await p.press(page, "a"), "accepted");
  assert.equal(p.booked(), 1);
  assert.equal(await p.press(page, "b"), "accepted");
  assert.equal(p.booked(), 2);
});

test("Android: an answer given while the address changes is not lost", async () => {
  const p = await phone({ android: true });
  p.open("blinkit");
  p.time.advance(600);
  const key = p.viewOf("blinkit") as string;
  // The question is on its way while the page gives its answer.
  let late: (() => void) | undefined;
  const run = p.runIn(key);
  p.engine.attach(key, (code) => {
    late = () => run(code);
  });
  p.engine.started(key, urlOf("blinkit"));
  p.time.advance(3_000);
  assert.equal(state(p.reads.blinkit), undefined);
  late?.();
  p.time.advance(50);
  assert.equal(p.reads.blinkit?.state, "ok");
});

test("a real new load ends the old page's say, and its code presses nothing", async () => {
  for (const android of [false, true]) {
    const p = await phone({ android, sites: { blinkit: OK } });
    p.open("blinkit");
    p.time.advance(1_600);
    const key = p.viewOf("blinkit") as string;
    const old = p.messages.map(({ data }) => data);
    p.load(key, `${HEADER}<div class="card" data-paise="4000">Milk</div>`);
    for (const data of old)
      p.engine.message(key, "https://blinkit.example", data);
    p.time.advance(1_100);
    assert.equal(state(p.reads.blinkit), undefined);
    p.time.advance(200);
    assert.deepEqual(
      p.reads.blinkit?.state === "ok" && p.reads.blinkit.data,
      [4000],
    );
  }
});

test("a shown page that pressed something is never loaded again by itself", async () => {
  for (const android of [false, true])
    for (const pressed of [false, true]) {
      const p = await phone({ android });
      const page = p.open("uber", { keep: "held" });
      p.time.advance(3_000);
      page.show();
      if (pressed) await p.press(page, "a");
      p.crash(p.viewOf("uber") as string);
      assert.equal(p.loads.length, pressed ? 1 : 2);
      assert.deepEqual(p.gone, pressed ? ["uber"] : []);
    }
});

test("a press that moves the page on still counts as accepted", async () => {
  const p = await phone({ android: true });
  const page = p.open("uber", { keep: "held" });
  p.time.advance(3_000);
  const key = p.viewOf("uber") as string;
  const run = p.runIn(key);
  // "Started" for the new address comes before the page's own answer, and the page hasn't said yet who it is.
  p.engine.attach(key, (code) => {
    if (!code.includes("book")) return;
    p.engine.started(key, urlOf("uber"));
    run(code);
  });
  const result = page.run({ id: "a", name: "book" });
  await tick();
  p.time.advance(COMMAND_MS);
  assert.equal(await result, "accepted");
});

test("whoever waits behind rides can say so, and nothing is pressed or closed", async () => {
  const p = await phone();
  const fares = p.open("uber", { keep: "held" });
  const read = p.open("blinkit", { keep: "held" });
  assert.equal(read.behindRides(), true);
  let told = 0;
  p.engine.subscribe(() => told++);
  p.time.advance(3_000);
  assert.ok(told);
  assert.equal(read.behindRides(), false);
  p.time.advance(3_000);
  assert.equal(p.reads.blinkit?.state, "ok");
  const second = p.open("ola", { keep: "held" });
  p.time.advance(3_000);
  assert.equal(fares.become("locked"), true);
  assert.equal(second.become("locked"), true);
  assert.equal(read.behindRides(), true);
  assert.equal(await p.press(read, "a"), "behind-rides");
  assert.equal(p.booked(), 0);
  assert.deepEqual(p.gone, []);
  // The user ends a ride. The same press may go now.
  told = 0;
  second.close();
  assert.ok(told);
  assert.equal(read.behindRides(), false);
  assert.equal(await p.press(read, "a"), "accepted");
  assert.equal(p.booked(), 1);
});

/** A second page of a source, with everything its caller hears in order. */
function listen(p: Phone, source: SourceId, log: string[], keep = "held") {
  return p.engine.open<number[]>(
    {
      source,
      url: `https://${source}.example/s?q=tea`,
      keep: keep as "held",
      timeoutMs: 15_000,
      answer,
    },
    (read) => log.push(`${source} ${state(read)}`),
    () => log.push(`${source} gone`),
  );
}

test("Android: two quick address changes don't leave a page unknown for good", async () => {
  const p = await phone({ android: true });
  const page = p.open("uber", { keep: "held" });
  p.time.advance(600);
  const key = p.viewOf("uber") as string;
  p.engine.started(key, urlOf("uber"));
  p.engine.started(key, urlOf("uber"));
  p.time.advance(20_000);
  assert.equal(p.reads.uber?.state, "ok");
  assert.equal(p.at.uber, 1_705);
  assert.ok(p.sent() < 10, `${p.sent()} scripts sent`);
  assert.equal(await p.press(page, "a"), "accepted");
});

test("a press meant for one document does nothing in the next", async () => {
  const p = await phone({ android: true });
  const page = p.open("uber", { keep: "held" });
  p.time.advance(3_000);
  // The page has loaded again, and the engine doesn't know yet.
  p.load(p.viewOf("uber") as string, OK);
  const result = page.run({ id: "a", name: "book" });
  await tick();
  p.time.advance(COMMAND_MS);
  assert.equal(await result, "unknown");
  assert.equal(p.booked(), 0);
});

test("a press goes only to the document whose answer the user saw", async () => {
  const DEARER = `${HEADER}<div class="card" data-paise="6000">Milk</div><button id="book">Book</button>`;
  // Before and after the new document has said who it is.
  for (const android of [false, true])
    for (const wait of [0, 7, 30, 3_000]) {
      const label = `${android ? "Android" : "iOS"} ${wait}`;
      const p = await phone({ android });
      const page = p.open("uber", { keep: "held" });
      p.time.advance(3_000);
      const key = p.viewOf("uber") as string;
      p.load(key, DEARER);
      p.time.advance(wait);
      const result = page.run({ id: "a", name: "book" });
      await tick();
      p.time.advance(COMMAND_MS);
      assert.ok(["refused", "unknown"].includes(await result), label);
      if (wait >= 30) assert.equal(await result, "refused", label);
      assert.equal(p.booked(), 0, label);
      // The caller reads again, and that answer may be pressed.
      page.close();
      p.sites.uber = DEARER;
      const again: Read<number[]>[] = [];
      const fresh = p.engine.open<number[]>(
        {
          source: "uber",
          url: urlOf("uber"),
          keep: "held",
          timeoutMs: 15_000,
          answer,
        },
        (read) => again.push(read),
      );
      p.time.advance(3_000);
      assert.deepEqual(again[0]?.state === "ok" && again[0].data, [6000]);
      assert.equal(await p.press(fresh, "b"), "accepted", label);
      assert.equal(p.booked(), 1, label);
    }
});

test("an id that was refused once never presses, but one behind rides may", async () => {
  const p = await phone({ android: true });
  const page = p.open("uber", { keep: "held" });
  p.time.advance(3_000);
  // The page changes its own address, and hasn't said yet that it is still there.
  p.engine.started(p.viewOf("uber") as string, urlOf("uber"));
  assert.equal(await p.press(page, "a"), "refused");
  assert.equal(await p.press(page, "b"), "accepted");
  assert.equal(await p.press(page, "a"), "refused");
  assert.equal(p.booked(), 1);

  // Refused because another page of the company is locked.
  const q = await phone();
  const first = q.open("uber", { keep: "held" });
  q.time.advance(3_000);
  first.show();
  const log: string[] = [];
  const second = listen(q, "uber", log);
  q.time.advance(3_000);
  assert.equal(second.become("locked"), true);
  assert.equal(await q.press(first, "a"), "refused");
  second.close();
  assert.equal(await q.press(first, "a"), "refused");
  assert.equal(q.booked(), 0);
  assert.equal(await q.press(first, "b"), "accepted");
});

test("a slow page that isn't understood says so, and a slow good one still counts", async () => {
  for (const loadMs of [500, 1_500, 3_000, 13_200]) {
    const p = await phone({
      loadMs,
      sites: { blinkit: `${HEADER}<p>Something new</p>` },
    });
    p.open("blinkit");
    p.open("zepto");
    p.time.advance(15_000);
    assert.equal(state(p.reads.blinkit), "changed:no-cards", `${loadMs}`);
    assert.equal(p.reads.zepto?.state, "ok", `${loadMs}`);
  }
});

test("a page that was shown always ends with a result", async () => {
  const p = await phone({ sites: { blinkit: "hang", uber: "hang" } });
  const page = p.open("blinkit");
  p.time.advance(1_000);
  page.show();
  p.time.advance(3_600_000);
  assert.equal(state(p.reads.blinkit), undefined);
  page.show(false);
  p.time.advance(15_000);
  assert.equal(state(p.reads.blinkit), "timeout");
  assert.deepEqual(p.engine.pages(), []);

  // It can't go back to the background while another page of its site is there.
  const log: string[] = [];
  const shown = listen(p, "uber", log);
  shown.show();
  p.open("uber");
  assert.equal(p.engine.pages().length, 2);
  shown.show(false);
  assert.deepEqual(log, ["uber timeout", "uber gone"]);

  // A ride that is let go again has a deadline too.
  const ride = await phone({ sites: { ola: "hang" } });
  const held = ride.open("ola", { keep: "held" });
  assert.equal(held.become("locked"), true);
  ride.time.advance(60_000);
  assert.equal(state(ride.reads.ola), undefined);
  assert.equal(held.become("held"), true);
  ride.time.advance(15_000);
  assert.equal(state(ride.reads.ola), "timeout");
});

test("Android: after a shared crash, nobody waits for a page the user has open", async () => {
  const p = await phone({ android: true, sites: { blinkit: "hang" } });
  const page = p.open("blinkit");
  p.open("zepto");
  p.open("jiomart");
  p.time.advance(100);
  p.crash(p.viewOf("jiomart") as string);
  p.time.advance(100);
  page.show();
  p.time.advance(10_000);
  assert.equal(p.reads.zepto?.state, "ok");
  assert.equal(p.reads.jiomart?.state, "ok");
  assert.equal(p.engine.pages()[0]?.shown, true);
});

test("Android: a crash that also ends a ride search leaves every page with one end", async () => {
  const p = await phone({ android: true });
  const log: string[] = [];
  const carts = [listen(p, "blinkit", log), listen(p, "zepto", log)];
  p.time.advance(3_000);
  for (const cart of carts) assert.equal(cart.become("locked"), true);
  const page = listen(p, "bigbasket", log);
  p.time.advance(3_000);
  page.show();
  listen(p, "uber", log);
  // A page the user opens outside the engine takes the fourth slot, so the fares wait.
  p.limiter.acquire(
    { id: "amazon", mode: "shopping", site: "amazon" },
    "user",
    {
      start() {},
      stop() {},
      refused() {},
    },
  );
  assert.equal(p.engine.pages().length, 3);
  log.length = 0;
  p.crash(p.viewOf("bigbasket") as string);
  p.time.advance(60_000);
  assert.deepEqual(log.sort(), [
    "bigbasket gone",
    "blinkit gone",
    "uber ok",
    "zepto gone",
  ]);
});

test("Android: after a shared crash, a held ride stops only its own company", async () => {
  for (const shown of [true, false]) {
    const p = await phone({ android: true });
    const ride = p.open("uber", { keep: "held" });
    p.time.advance(3_000);
    if (shown) ride.show();
    assert.equal(ride.become("locked"), true);
    const log: string[] = [];
    listen(p, "uber", log, "once");
    p.open("blinkit");
    p.time.advance(100);
    p.crash(p.viewOf("uber") as string);
    // Without `show` the ride is gone, so the user opens it again and it is held once more.
    if (!shown) {
      ride.show();
      assert.equal(ride.become("locked"), true);
    }
    for (const id of ["zepto", "jiomart", "amazon"] as const) p.open(id);
    p.time.advance(20_000);
    for (const id of ["blinkit", "zepto", "jiomart", "amazon"] as const)
      assert.equal(p.reads[id]?.state, "ok", id);
    ride.close();
    p.time.advance(3_000);
    assert.equal(log.at(-1), "uber ok");
  }
});

test("Android: pages come back one at a time after a crash, also from the background or offline", async () => {
  for (const away of ["background", "offline"]) {
    const p = await phone({ android: true });
    for (const id of STORES) p.open(id);
    p.time.advance(100);
    if (away === "background") p.engine.setActive(false);
    p.crash(p.viewOf("zepto") as string);
    if (away === "offline") p.sites.blinkit = "offline";
    p.time.advance(600);
    if (away === "background") {
      assert.deepEqual(p.engine.pages(), []);
      p.engine.setActive(true);
    }
    let most = 0;
    for (let step = 0; step < 200; step++) {
      p.time.advance(100);
      most = Math.max(most, p.engine.pages().length);
    }
    assert.equal(most, 1, away);
    for (const id of STORES)
      assert.equal(
        state(p.reads[id]),
        away === "offline" && id === "blinkit" ? "offline" : "ok",
        `${away} ${id}`,
      );
  }
});

test("one dead address holds up no other store", async () => {
  const healthy = await phone({ android: true });
  const p = await phone({ android: true, sites: { blinkit: "dead" } });
  for (const id of STORES) {
    healthy.open(id);
    p.open(id);
  }
  healthy.time.advance(20_000);
  p.time.advance(20_000);
  for (const id of STORES.slice(1)) {
    const late = (p.at[id] ?? Number.NaN) - (healthy.at[id] ?? 0);
    assert.ok(late <= 1_000, `${id} is ${late} ms late`);
  }
  // Once another page has spoken, the network works, so it is that store's own fault.
  const later = await phone({ android: true, sites: { zepto: "dead" } });
  later.open("blinkit");
  later.time.advance(600);
  later.open("zepto");
  later.time.advance(200);
  assert.equal(state(later.reads.zepto), "changed:load-failed");
});

test("Android: one address that isn't found delays stores opened after it by a second at most", async () => {
  const p = await phone({ android: true, sites: { blinkit: "dead" } });
  p.open("blinkit");
  p.time.advance(150);
  p.open("zepto");
  p.open("jiomart");
  p.time.advance(20_000);
  for (const id of ["zepto", "jiomart"] as const)
    assert.ok(
      (p.at[id] ?? Number.NaN) <= 150 + 1_705 + DOUBT_MS,
      `${p.at[id]}`,
    );

  // Without a network the next one fails too, and then everyone waits the full time.
  const none = await phone({
    android: true,
    sites: { blinkit: "dead", zepto: "dead" },
  });
  none.open("blinkit");
  none.time.advance(150);
  none.open("zepto");
  none.time.advance(DOUBT_MS + 100);
  none.open("jiomart");
  none.time.advance(OFFLINE_MS - 200);
  assert.deepEqual(none.loads, ["blinkit", "zepto"]);
  none.time.advance(500);
  assert.deepEqual(none.loads, ["blinkit", "zepto", "jiomart"]);
});

test("Android: a page locked before its answer says it is gone after a shared crash", async () => {
  const p = await phone({ android: true });
  const ride = p.open("uber", { keep: "held" });
  p.open("ola");
  assert.equal(ride.become("searching"), true);
  p.time.advance(100);
  p.crash(p.viewOf("ola") as string);
  assert.equal(state(p.reads.uber), "changed:page-crashed");
  assert.deepEqual(p.gone, ["uber"]);
  p.time.advance(3_000);
  assert.equal(p.reads.ola?.state, "ok");
  assert.deepEqual(p.loads, ["uber", "ola", "ola"]);
});

test("the wait after a failed load starts again with each failure", async () => {
  const p = await phone({ sites: { blinkit: "offline", zepto: "offline" } });
  p.open("blinkit");
  p.time.advance(3_000);
  p.open("zepto").show();
  p.open("jiomart");
  p.time.advance(500 + OFFLINE_MS - 100);
  assert.deepEqual(p.loads, ["blinkit", "zepto"]);
  p.time.advance(200);
  assert.deepEqual(p.loads, ["blinkit", "zepto", "jiomart"]);
});

test("no background read closes the page the user looks at", async () => {
  const p = await phone();
  const page = p.open("uber", { keep: "held" });
  p.time.advance(3_000);
  page.show();
  assert.equal(page.become("locked"), true);
  const log: string[] = [];
  listen(p, "uber", log);
  // The ride has ended. A read that waited for it starts, and later ones too.
  assert.equal(page.become("held"), true);
  p.time.advance(3_000);
  for (const id of STORES) p.open(id);
  p.time.advance(10_000);
  assert.deepEqual(p.gone, []);
  assert.equal(p.engine.pages()[0]?.shown, true);
  assert.equal(log[0], "uber ok");
});

/** iOS asks before every load and says "started" at once. The page that is there goes on until the new one comes. */
function leave(p: Phone, key: string, url: string) {
  assert.equal(p.engine.allow(key, url, true), true);
  p.engine.started(key, url);
}
const jump = (p: Phone, key: string, url: string) =>
  p.runIn(key)(
    `location.href=${JSON.stringify(url)};window.dispatchEvent(new CustomEvent("hashchange"))`,
  );

test("iOS: a page that is being left gives no price, however slow the next one is", async () => {
  const NEXT = `${HEADER}<div class="card" data-paise="6000">Milk</div>`;
  const url = urlOf("blinkit");
  // 502: its first word is still on its way. 600: it is known. The next page can have the same address.
  for (const at of [502, 600, 1_600])
    for (const to of [url, `${url}&page=2`])
      for (const again of [0, 2_550]) {
        const label = `${at} ${to} ${again}`;
        const p = await phone();
        p.open("blinkit");
        p.time.advance(at);
        const key = p.viewOf("blinkit") as string;
        leave(p, key, to);
        p.time.advance(again);
        if (again) leave(p, key, to);
        p.time.advance(6_000 - again);
        assert.equal(state(p.reads.blinkit), undefined, label);
        p.load(key, NEXT, to);
        p.time.advance(3_000);
        assert.deepEqual(
          p.reads.blinkit?.state === "ok" && p.reads.blinkit.data,
          [6000],
          label,
        );
      }

  // It leaves while it is still loading, so our script starts in it after that.
  const early = await phone({ sites: { blinkit: "hang" } });
  early.open("blinkit");
  early.time.advance(600);
  const key = early.viewOf("blinkit") as string;
  leave(early, key, `${url}&page=2`);
  early.time.advance(10);
  early.bare(key, OK, url);
  early.time.advance(5_000);
  assert.equal(state(early.reads.blinkit), undefined);

  // A jump inside the page, and then it leaves before that jump has reached us.
  const both = await phone();
  both.open("blinkit");
  both.time.advance(600);
  const view = both.viewOf("blinkit") as string;
  leave(both, view, `${url}#a`);
  jump(both, view, `${url}#a`);
  leave(both, view, `${url}&page=2`);
  both.time.advance(5_000);
  assert.equal(state(both.reads.blinkit), undefined);
});

test("iOS: a jump inside the page keeps its answer and its press", async () => {
  const url = urlOf("uber");
  const p = await phone();
  const page = p.open("uber", { keep: "held" });
  p.time.advance(600);
  const key = p.viewOf("uber") as string;
  leave(p, key, `${url}#a`);
  jump(p, key, `${url}#a`);
  p.time.advance(3_000);
  assert.equal(p.reads.uber?.state, "ok");
  assert.equal(p.at.uber, 1_705);
  // Back again, after its answer.
  leave(p, key, url);
  assert.equal(await p.press(page, "early"), "refused");
  jump(p, key, url);
  p.time.advance(50);
  assert.equal(await p.press(page, "a"), "accepted");
  // A download, or a slow load: nobody can tell, so nothing is pressed.
  leave(p, key, `${url}&file=1`);
  p.time.advance(60_000);
  assert.equal(await p.press(page, "b"), "refused");
  assert.equal(p.booked(), 1);
});

test("a caller hears its result before the end, and nothing after it closed the page", async () => {
  const p = await phone({ android: true });
  const log: string[] = [];
  const second: { page?: OpenPage } = {};
  p.engine.open<number[]>(
    {
      source: "zepto",
      url: "https://zepto.example/",
      keep: "held",
      timeoutMs: 15_000,
      answer,
    },
    () => {},
    () => {
      log.push("zepto gone");
      second.page?.close();
    },
  );
  second.page = listen(p, "blinkit", log);
  p.time.advance(3_000);
  p.crash(p.viewOf("zepto") as string);
  assert.deepEqual(log, ["blinkit ok", "zepto gone"]);

  // Keeping the fares ends the ride search, and with it the fourth slot.
  const full = await phone();
  log.length = 0;
  for (const id of ["blinkit", "zepto"] as const)
    full.open(id, { keep: "held" }).become("locked");
  full.open("jiomart", { keep: "held" }).show();
  listen(full, "uber", log);
  full.time.advance(3_000);
  assert.deepEqual(log, ["uber ok", "uber gone"]);
});

test("the page asked for last is the only one on screen", async () => {
  for (const order of [
    ["blinkit", "zepto"],
    ["zepto", "blinkit"],
  ] as const)
    for (const locked of [false, true]) {
      const p = await phone();
      const pages = {
        blinkit: p.open("blinkit", { keep: "held" }),
        zepto: p.open("zepto", { keep: "held" }),
      };
      p.time.advance(3_000);
      const views = p.engine.pages().map(({ key }) => key);
      const shown = () =>
        p.engine
          .pages()
          .filter((page) => page.shown)
          .map(({ source }) => source);
      const [first, last] = order;
      pages[first].show();
      if (locked) assert.equal(pages[first].become("locked"), true);
      pages[last].show();
      assert.deepEqual(shown(), [last]);
      pages[first].show();
      assert.deepEqual(shown(), [first]);
      pages[last].show();
      pages[last].show(false);
      assert.deepEqual(shown(), []);
      assert.deepEqual(
        p.engine.pages().map(({ key }) => key),
        views,
      );
      pages[first].show();
      pages[last].show();
      pages[last].close();
      assert.deepEqual(shown(), []);
      // What lies below keeps its lock, so nothing closes it.
      const under = p.limiter.pages().find(({ source }) => source === first);
      assert.equal(under?.kind, locked ? "locked" : "held");
      assert.deepEqual(p.gone, []);
    }
});

test("a page that has ended is taken down, whoever ended it", async () => {
  const more = ["bigbasket", "jiomart", "amazon", "zomato", "rapido"] as const;
  for (const android of [false, true]) {
    // Two carts hold slots. The others are shown and hidden again before they answer.
    const p = await phone({ android });
    for (const id of more) p.sites[id] = "hang";
    const carts = [
      p.open("blinkit", { keep: "held" }),
      p.open("zepto", { keep: "held" }),
    ];
    p.time.advance(3_000);
    for (const cart of carts) assert.equal(cart.become("locked"), true);
    const pages = more.map((id) => p.open(id));
    for (const page of pages) {
      page.show();
      p.time.advance(100);
      page.show(false);
      assert.ok(p.engine.pages().length <= 4);
      assert.equal(
        p.engine.pages().length,
        p.limiter.pages().filter(({ mounted }) => mounted).length,
      );
    }
    p.time.advance(60_000);
    for (const id of more) assert.equal(state(p.reads[id]), "timeout", id);
    assert.equal(p.engine.pages().length, 2);
    assert.ok(p.most() <= 4, `${p.most()} pages`);

    // Let go while the next read of its site waits.
    const q = await phone({ android });
    const log: string[] = [];
    const first = q.open("blinkit");
    const second = listen(q, "blinkit", log, "once");
    assert.equal(first.become("locked"), true);
    assert.equal(first.become("held"), true);
    assert.deepEqual(q.gone, ["blinkit"]);
    assert.equal(state(q.reads.blinkit), "timeout");
    assert.equal(q.engine.pages().length, 1);
    q.time.advance(3_000);
    assert.deepEqual(log, ["blinkit ok"]);
    assert.deepEqual(q.engine.pages(), []);
    first.close();
    second.close();
    assert.deepEqual(q.limiter.pages(), []);
  }
});

test("a page that pressed something can't be closed to make room", async () => {
  const p = await phone();
  const ride = p.open("uber", { keep: "held" });
  p.time.advance(3_000);
  assert.equal(ride.become("searching"), true);
  p.open("blinkit");
  p.time.advance(3_000);
  assert.equal(state(p.reads.blinkit), undefined);
  assert.equal(ride.become("locked"), true);
  p.time.advance(3_000);
  assert.equal(p.reads.blinkit?.state, "ok");
  assert.deepEqual(p.gone, []);
});

test("messages count only from this page, this document and its own hosts", async () => {
  for (const sender of [
    "https://blinkit.example",
    "https://blinkit.example/",
    "https://blinkit.example/s?q=milk",
  ]) {
    const p = await phone({
      android: sender === "https://blinkit.example",
      sites: { blinkit: "hang" },
    });
    p.open("blinkit");
    p.time.advance(600);
    const key = p.viewOf("blinkit") as string;
    let asked = "";
    p.engine.attach(key, (code) => {
      asked = code.match(/"ask":"(\w+)"/)?.[1] ?? "";
    });
    const token = p.engine.pages()[0]?.script.match(/"token":"(\w+)"/)?.[1];
    const say = (from: string, extra: object, doc = "one") =>
      p.engine.message(
        key,
        from,
        JSON.stringify({ type: "thriftto-page", token, doc, ...extra }),
      );
    const hello = () => ({
      hello: true,
      born: p.time.now(),
      at: urlOf("blinkit"),
    });
    const price = (paise: number) => ({
      answer: { state: "ok", data: [paise] },
    });
    say(sender, price(1));
    say(sender, hello());
    say(sender, price(1));
    const first = asked;
    say(sender, { hello: first });
    for (const from of [
      "https://evil.example",
      "https://blinkit.example.evil.example",
      "http://blinkit.example",
      "https://blinkit.example:444",
      "https://user@blinkit.example",
      "null",
      "",
    ])
      say(from, price(2));
    say(sender, { ...price(3), token: "guess" });
    say(sender, { ...price(4), type: "other" });
    say(sender, { ...price(5), padding: "x".repeat(2_000_000) });
    say(sender, price(6), "another");
    // A new document of the same origin: whatever the old one still says is refused.
    p.engine.started(key, urlOf("blinkit"));
    say(sender, price(7));
    say(sender, hello());
    say(sender, { hello: first });
    say(sender, price(7));
    say(sender, hello(), "two");
    say(sender, price(8));
    say(sender, { hello: asked }, "two");
    say(sender, price(8));
    assert.equal(state(p.reads.blinkit), undefined, sender);
    say(sender, price(9), "two");
    say(sender, price(10), "two");
    assert.deepEqual(
      p.reads.blinkit?.state === "ok" && p.reads.blinkit.data,
      [9],
    );
  }
});

test("an answer that breaks the contract is changed, never empty", async () => {
  const p = await phone({
    sites: { blinkit: `${HEADER}<div class="card" data-paise="3000"></div>` },
  });
  p.open("blinkit", { answer: { safeParse: () => ({ success: false }) } });
  p.time.advance(3_000);
  assert.equal(state(p.reads.blinkit), "changed:bad-answer");
});

test("a page can go only to its own hosts", async () => {
  const p = await phone({ sites: { blinkit: "hang" } });
  p.open("blinkit");
  p.time.advance(600);
  const key = p.viewOf("blinkit") as string;
  const { allow } = p.engine;
  assert.equal(allow(key, "https://blinkit.example/login", true), true);
  assert.equal(allow(key, "https://frames.example/x", false), true);
  assert.equal(allow(key, "https://evil.example/x", false), false);
  assert.equal(allow(key, "store-app://open", true), false);
  assert.equal(allow(key, "javascript:alert(1)", true), false);
  assert.equal(state(p.reads.blinkit), undefined);
  assert.equal(allow(key, "https://frames.example/x", true), false);
  assert.equal(state(p.reads.blinkit), "changed:other-site");
  const wrong = await phone();
  const bad = wrong.open("blinkit", { url: "https://evil.example/" });
  assert.equal(state(wrong.reads.blinkit), "changed:wrong-address");
  bad.show();
  wrong.time.advance(1_000);
  assert.deepEqual(wrong.loads, []);
});

test("Android: a page that left the store is marked, asked nothing and never pressed", async () => {
  const EVIL = "https://blinkit.example.evil.example/login";
  const p = await phone({ android: true });
  const page = p.open("blinkit", { keep: "held" });
  p.time.advance(3_000);
  const key = p.viewOf("blinkit") as string;
  const at = () => p.engine.pages().map(({ host, left }) => [host, left]);
  page.show();
  assert.deepEqual(at(), [["blinkit.example", false]]);
  // The library waited too long for our "no", or a form was sent.
  const sent = p.sent();
  p.engine.started(key, EVIL);
  assert.deepEqual(at(), [["blinkit.example.evil.example", true]]);
  assert.equal(p.sent(), sent);
  assert.equal(await p.press(page, "a"), "refused");
  // A blank page it writes itself is still its own.
  p.engine.started(key, "about:blank");
  assert.equal(at()[0]?.[1], true);
  // Hiding and raising it later changes nothing about where it is.
  page.show(false);
  page.show();
  assert.equal(at()[0]?.[1], true);
  p.engine.started(key, urlOf("blinkit"));
  assert.deepEqual(at(), [["blinkit.example", false]]);
  assert.equal(p.booked(), 0);

  // It left while nobody looked.
  const hidden = await phone({ android: true });
  const held = hidden.open("blinkit", { keep: "held" });
  hidden.time.advance(3_000);
  hidden.engine.started(hidden.viewOf("blinkit") as string, EVIL);
  held.show();
  assert.equal(hidden.engine.pages()[0]?.left, true);

  const read = await phone({ android: true });
  read.open("blinkit");
  read.time.advance(600);
  read.engine.started(read.viewOf("blinkit") as string, EVIL);
  assert.equal(state(read.reads.blinkit), "changed:other-site");
  assert.deepEqual(read.engine.pages(), []);
});

test("a bank page may show only while the user pays, and only a listed one", async () => {
  const BANK = "https://bank.example/3ds";
  for (const android of [false, true]) {
    const p = await phone({ android });
    const page = p.open("blinkit", { keep: "held" });
    p.time.advance(3_000);
    const key = p.viewOf("blinkit") as string;
    const left = () => p.engine.pages()[0]?.left;
    page.show();
    assert.equal(p.engine.allow(key, BANK, true), false);
    page.show(true, true);
    assert.equal(p.engine.allow(key, BANK, true), true);
    assert.equal(p.engine.allow(key, "https://other.example/", true), false);
    const sent = p.sent();
    p.engine.started(key, BANK);
    assert.equal(left(), false);
    assert.equal(p.engine.pages()[0]?.host, "bank.example");
    assert.equal(p.sent(), sent);
    assert.equal(await p.press(page, "a"), "refused");
    p.engine.started(key, "http://bank.example/3ds");
    assert.equal(left(), true);
    p.engine.started(key, BANK);
    page.show(false);
    page.show();
    assert.equal(left(), true);
    assert.equal(p.engine.allow(key, BANK, true), false);
  }
});

test("showing a page keeps the same view, also during a pause", async () => {
  const p = await phone({
    sites: { blinkit: `${HEADER}<h1>Log in to continue</h1>` },
  });
  const page = p.open("blinkit", { keep: "held" });
  p.time.advance(3_000);
  assert.equal(p.reads.blinkit?.state, "needs-user");
  p.limiter.pause("blinkit");
  const before = p.engine.pages()[0]?.key;
  page.show();
  assert.deepEqual(
    p.engine.pages().map(({ key, shown }) => [key, shown]),
    [[before, true]],
  );
  p.time.advance(600_000);
  assert.equal(p.engine.pages().length, 1);
  page.show(false);
  assert.equal(p.engine.pages()[0]?.shown, false);
  page.close();
  page.show();
  assert.deepEqual(p.engine.pages(), []);

  // A page that is already gone loads again for the user, at once.
  const gone = await phone({ sites: { zepto: "403" } });
  const again = gone.open("zepto");
  gone.time.advance(3_000);
  assert.equal(gone.reads.zepto?.state, "blocked");
  again.show();
  assert.equal(gone.engine.pages()[0]?.shown, true);
});

test("old embedded data under a new header gives no price", async () => {
  const page = (pin: string | null) =>
    `${HEADER}<script id="data" type="application/json">${JSON.stringify({ pin, prices: [3000] })}</script>`;
  const cases: [string | null, number, string][] = [
    // The data names its place, and it is the old one.
    ["560001", 0, "changed:old-data"],
    ["110001", 1_000_000, "ok"],
    // It names none: it counts only when the page was loaded after the place was confirmed.
    [null, 1_000_000, "changed:old-data"],
    [null, 0, "ok"],
  ];
  for (const [pin, later, expected] of cases) {
    const p = await phone({ sites: { blinkit: page(pin) } });
    p.open("blinkit", {
      place: {
        pin: "110001",
        storeId: null,
        confirmedAt: p.time.now() + later,
      },
    });
    p.time.advance(20_000);
    assert.equal(state(p.reads.blinkit), expected, `${pin} ${later}`);
  }
  const context = {
    place: { pin: "110001", storeId: "s1" },
    loadedAfterPlace: true,
  };
  assert.equal(
    embeddedCounts(context, { pin: "110001", storeId: "s2" }),
    false,
  );
});

test("a caller that throws doesn't stop the others", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const p = await phone();
  p.engine.open(
    {
      source: "zepto",
      url: "https://zepto.example/",
      keep: "once",
      timeoutMs: 15_000,
      answer,
    },
    () => {
      throw new Error("screen");
    },
  );
  p.open("blinkit");
  p.time.advance(5_000);
  assert.equal(p.reads.blinkit?.state, "ok");
  assert.equal(error.mock.callCount(), 1);
  await tick();
});

test("every adapter has a page script and a fixture for each state", () => {
  const pages = join(import.meta.dirname, "pages");
  for (const adapter of sources as readonly Adapter[])
    assert.deepEqual(
      contractProblems(
        adapter,
        pageScripts[adapter.id],
        join(pages, adapter.id),
      ),
      [],
    );
  const made = { id: "blinkit", hosts: ["shop.example"] } as const;
  assert.deepEqual(
    contractProblems(made, fixtureScript, join(pages, "fixture")),
    [],
  );
  const folder = mkdtempSync(join(tmpdir(), "contract-"));
  try {
    cpSync(join(pages, "fixture"), folder, { recursive: true });
    rmSync(join(folder, "blocked.html"));
    cpSync(join(folder, "ok.html"), join(folder, "empty.html"));
    assert.deepEqual(contractProblems(made, fixtureScript, folder), [
      "blinkit: empty answered ok",
      "blinkit: no blocked fixture",
    ]);
    assert.deepEqual(contractProblems(made, undefined, folder), [
      "blinkit: no page script",
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
