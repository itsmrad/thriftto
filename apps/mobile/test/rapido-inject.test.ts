import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import * as esbuild from "esbuild";
import { parseHTML } from "linkedom";

const fares = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/rapido-fares.html",
    import.meta.url,
  ),
  "utf8",
);
const closed = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/rapido-closed.html",
    import.meta.url,
  ),
  "utf8",
);

const bundled = esbuild.buildSync({
  entryPoints: [
    fileURLToPath(new URL("../rides/rapido-inject.ts", import.meta.url)),
  ],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  write: false,
}).outputFiles[0]?.text;

if (!bundled) throw new Error("rapido-inject bundle was empty");
const script = bundled;

function run(html: string) {
  const { document, window } = parseHTML(html);
  const posts: string[] = [];
  const timers: { at: number; fn: () => void }[] = [];
  let now = 0;
  const sandbox = {
    window: window as unknown as Record<string, unknown>,
    document,
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ at: now + ms, fn });
      return timers.length;
    },
    Date: { now: () => now },
  };
  sandbox.window.ReactNativeWebView = {
    postMessage: (message: string) => {
      posts.push(message);
    },
  };
  sandbox.window.document = document;
  sandbox.window.setTimeout = sandbox.setTimeout;
  sandbox.window.Date = sandbox.Date;
  runInNewContext(script, sandbox);
  return {
    document,
    posts,
    advance(ms: number) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      for (const timer of due) {
        const i = timers.indexOf(timer);
        if (i >= 0) timers.splice(i, 1);
        timer.fn();
      }
    },
  };
}

test("page script posts once, waits for late fares, and gives up after its limit", () => {
  const late = run("<html><body>loading</body></html>");
  assert.equal(late.posts.length, 0);
  late.advance(250);
  assert.equal(late.posts.length, 0);
  late.document.body.innerHTML = parseHTML(fares).document.body.innerHTML;
  for (const input of late.document.querySelectorAll("input")) {
    const value = input.getAttribute("value");
    if (value) (input as HTMLInputElement).value = value;
  }
  late.advance(250);
  assert.equal(late.posts.length, 1);
  const first = JSON.parse(late.posts[0] ?? "{}") as {
    type: string;
    answer: { state: string };
  };
  assert.equal(first.type, "thriftto-page");
  assert.equal(first.answer.state, "ok");
  late.advance(1_000);
  assert.equal(late.posts.length, 1);

  const stuck = run("<html><body>loading</body></html>");
  stuck.advance(7_750);
  assert.equal(stuck.posts.length, 0);
  stuck.advance(250);
  assert.equal(stuck.posts.length, 1);
  const last = JSON.parse(stuck.posts[0] ?? "{}") as {
    answer: { state: string; code?: string };
  };
  assert.equal(last.answer.state, "changed");
  assert.equal(last.answer.code, "timeout");
});

test("page script posts noService from the closed fixture", () => {
  const page = run(closed);
  for (const input of page.document.querySelectorAll("input")) {
    const value = input.getAttribute("value");
    if (value) (input as HTMLInputElement).value = value;
  }
  page.advance(0);
  if (page.posts.length === 0) page.advance(250);
  assert.equal(page.posts.length, 1);
  const posted = JSON.parse(page.posts[0] ?? "{}") as {
    answer: { state: string; code?: string };
  };
  assert.deepEqual(posted.answer, { state: "changed", code: "noService" });
});
