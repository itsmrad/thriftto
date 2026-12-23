import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import {
  card,
  FULL,
  farePage,
  NO_SERVICE_PAGE,
  parse,
  WAITING,
} from "../../../packages/capture/test/ride-page.ts";
import { pageScripts } from "../scripts/page-scripts.mjs";

const scripts = pageScripts(
  fileURLToPath(new URL("..", import.meta.url)),
) as Record<string, string>;
const script = scripts.rapido ?? "";

/** The built script on a page that changes at the given milliseconds. */
function run(steps: [at: number, html: string][], until = 40_000) {
  const document = parse("<html><body></body></html>");
  const posts: { at: number; answer: Record<string, unknown> }[] = [];
  let now = 0;
  let next: { at: number; fn: () => void } | undefined;
  const window = {
    ReactNativeWebView: {
      postMessage(message: string) {
        const { type, answer } = JSON.parse(message);
        assert.equal(type, "thriftto-page");
        posts.push({ at: now, answer });
      },
    },
  };
  const scope = {
    window,
    document,
    Date: { now: () => now },
    setTimeout(fn: () => void, ms: number) {
      assert.equal(next, undefined, "one timer at a time");
      next = { at: now + ms, fn };
    },
  };
  const left = [...steps];
  const draw = () => {
    while (left[0] && left[0][0] <= now)
      document.body.innerHTML = parse(left.shift()?.[1] ?? "").body.innerHTML;
  };
  draw();
  runInNewContext(script, scope);
  // The web view may hand the script in again; it must not run twice.
  runInNewContext(script, scope);
  while (next && next.at <= until) {
    const due: { at: number; fn: () => void } = next;
    next = undefined;
    now = due.at;
    draw();
    due.fn();
  }
  assert.equal(next, undefined, "no timer left");
  return posts;
}
const said = (posts: ReturnType<typeof run>) =>
  posts.map(({ at, answer }) => [
    at,
    answer.state,
    answer.code ??
      (answer.data as { fares: unknown[] } | undefined)?.fares.length ??
      answer.why,
  ]);

test("posts the fares once, when they stand still", () => {
  assert.deepEqual(said(run([[0, FULL]])), [[1500, "ok", 3]]);
  assert.deepEqual(
    said(
      run([
        [0, WAITING],
        [6000, FULL],
      ]),
    ),
    [[7500, "ok", 3]],
  );
});

test("a list drawn in two steps is sent whole", () => {
  const first = farePage(card("Bike", "<div>₹ 64 - ₹ 83</div>"));
  assert.deepEqual(
    said(
      run([
        [1000, first],
        [2250, FULL],
      ]),
    ),
    [[3750, "ok", 3]],
  );
});

test("a slow page ends at the limit, and sends no half list", () => {
  assert.deepEqual(said(run([[0, WAITING]])), [
    [15_000, "changed", "notDrawn"],
  ]);
  assert.deepEqual(said(run([[14_500, FULL]])), [
    [15_000, "changed", "notDrawn"],
  ]);
  assert.deepEqual(said(run([[16_000, FULL]])), [
    [15_000, "changed", "notDrawn"],
  ]);
});

test("no service must stay; fares after it win", () => {
  assert.deepEqual(said(run([[0, NO_SERVICE_PAGE]])), [
    [5000, "changed", "noService"],
  ]);
  assert.deepEqual(
    said(
      run([
        [0, NO_SERVICE_PAGE],
        [3000, FULL],
      ]),
    ),
    [[4500, "ok", 3]],
  );
});

test("a refusal, a check and a changed page are said once", () => {
  assert.deepEqual(
    said(run([[0, "<html><body>Too many attempts</body></html>"]])),
    [[1500, "changed", "tooMany"]],
  );
  assert.deepEqual(
    said(run([[0, "<html><body>Verify you are human</body></html>"]])),
    [[1500, "needs-user", "check"]],
  );
  assert.deepEqual(said(run([[0, FULL.replaceAll("₹", "Rs")]])), [
    [15_000, "changed", "noFares"],
  ]);
});

test("the built script presses nothing, asks nobody and keeps nothing", () => {
  assert.doesNotMatch(
    script,
    /\.click\(|\.focus\(|\.submit\(|dispatchEvent|fetch|XMLHttp|sendBeacon|cookie|[lL]ocalStorage|location\./,
  );
});
