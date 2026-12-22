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
  OFFLINE_MS,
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
});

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
  string | "hang" | "crash" | "rubbish" | "403" | "offline" | "elsewhere";

/** A phone with virtual time: it mounts what the engine asks for and runs the real page script. */
async function phone(
  options: { android?: boolean; sites?: Record<string, Behaviour> } = {},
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

  function crash(key: string) {
    const dead = options.android ? [...views.keys()] : [key];
    for (const one of dead) views.get(one)?.doc?.end();
    // Android tells every view, one after the other.
    for (const one of dead) engine.crashed(one);
  }
  function load(key: string, html: string) {
    const page = engine.pages().find((one) => one.key === key);
    const view = views.get(key);
    if (!page || !view) return;
    // iOS says "started" while the old page is still there, Android once the new one is.
    if (!options.android) engine.started(key);
    view.doc?.end();
    const origin = new URL(page.url).origin;
    view.doc = loadDocument(
      `<html><body>${html}</body></html>`,
      page.url,
      "",
      time,
      (data) => {
        messages.push({ key, data });
        // Android gives the origin only, iOS the full address.
        engine.message(key, options.android ? origin : page.url, data);
      },
    );
    view.doc.document
      .querySelector("#book")
      ?.addEventListener("click", () => booked++);
    if (options.android) engine.started(key);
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
      engine.attach(key, (code) => views.get(key)?.doc?.run(code));
      time.timers.set(() => {
        if (!views.has(key)) return;
        const what = sites[source] ?? OK;
        if (what === "hang") return;
        if (what === "crash") return crash(key);
        if (what === "403") return engine.httpError(key, url, 403);
        if (what === "offline") return engine.loadError(key, -1009);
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
      }, 500);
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
        url: `https://${source}.example/s?q=milk`,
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
  };
}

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
    // Half a second to load, and 1.2 s in which the answer didn't change.
    at: "2026-12-22T10:00:01.700Z",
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
    assert.equal(await page.run({ id: "early", name: "book" }), "refused");
    p.time.advance(3_000);
    assert.equal(p.reads.uber?.state, "ok");
    assert.equal(await page.run({ id: "a", name: "book" }), "accepted");
    assert.equal(p.booked(), 1);
    assert.equal(await page.run({ id: "a", name: "book" }), "refused");
    assert.equal(await page.run({ id: "b", name: "constructor" }), "refused");
    assert.equal(p.booked(), 1);
    // The store loads its page again. Our script starts over and still knows the id.
    const key = p.viewOf("uber") as string;
    p.load(key, OK);
    const token = p.engine.pages()[0]?.script.match(/"token":"(\w+)"/)?.[1];
    const again = { detail: { id: "a", name: "book" } };
    const view = p.messages.length;
    p.engine.attach(key, () => {});
    p.run(key, token as string, again.detail);
    assert.match(p.messages[view]?.data ?? "", /"refused"/);
    assert.equal(p.booked(), 1);
    p.crash(key);
    assert.deepEqual(p.gone, ["uber"]);
    assert.equal(p.loads.length, 1);
    assert.equal(await page.run({ id: "c", name: "book" }), "refused");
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
  // The same press again isn't even sent.
  assert.equal(await page.run({ id: "a", name: "book" }), "refused");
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

test("Android: a page that changes its own address keeps its job and its code", async () => {
  const p = await phone({ android: true });
  const page = p.open("uber", { keep: "held" });
  p.time.advance(600);
  const key = p.viewOf("uber") as string;
  // The library says "started" for each of these, and "finished" for a jump inside the page.
  for (let step = 0; step < 4; step++) {
    p.engine.started(key);
    p.finished(key);
    p.time.advance(300);
  }
  p.time.advance(1_000);
  assert.equal(p.reads.uber?.state, "ok");
  assert.equal(p.at.uber, 1_700);
  assert.equal(p.loads.length, 1);
  p.engine.started(key);
  p.finished(key);
  assert.equal(await page.run({ id: "a", name: "book" }), "accepted");
  assert.equal(p.booked(), 1);
  p.engine.started(key);
  assert.equal(await page.run({ id: "a", name: "book" }), "refused");
  assert.equal(await page.run({ id: "b", name: "book" }), "accepted");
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
  p.engine.started(key);
  p.time.advance(3_000);
  assert.equal(state(p.reads.blinkit), undefined);
  late?.();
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
      if (pressed) await page.run({ id: "a", name: "book" });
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
    p.engine.started(key);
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
  assert.equal(await read.run({ id: "a", name: "book" }), "behind-rides");
  assert.equal(p.booked(), 0);
  assert.deepEqual(p.gone, []);
  // The user ends a ride. The same press may go now.
  told = 0;
  second.close();
  assert.ok(told);
  assert.equal(read.behindRides(), false);
  assert.equal(await read.run({ id: "a", name: "book" }), "accepted");
  assert.equal(p.booked(), 1);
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
    const price = (paise: number) => ({
      answer: { state: "ok", data: [paise] },
    });
    say(sender, price(1));
    say(sender, { hello: true });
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
    p.engine.started(key);
    say(sender, price(7));
    say(sender, { hello: true });
    say(sender, { hello: first });
    say(sender, price(7));
    say(sender, { hello: true }, "two");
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
  wrong.open("blinkit", { url: "https://evil.example/" });
  assert.equal(state(wrong.reads.blinkit), "changed:wrong-address");
  assert.deepEqual(wrong.loads, []);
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
