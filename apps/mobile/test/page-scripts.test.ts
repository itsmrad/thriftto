import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pageScripts } from "../scripts/page-scripts.mjs";

const post = (extra = "") =>
  `${extra}\nwindow.ReactNativeWebView.postMessage(JSON.stringify({ type: "thriftto-page" }));`;

function bundle(files: Record<string, string>) {
  const app = mkdtempSync(join(tmpdir(), "page-scripts-"));
  try {
    for (const [name, code] of Object.entries(files)) {
      mkdirSync(dirname(join(app, name)), { recursive: true });
      writeFileSync(join(app, name), code);
    }
    return pageScripts(app) as Record<string, string>;
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

test("missing and empty folders give no page scripts", () => {
  assert.deepEqual(bundle({}), {});
  assert.deepEqual(bundle({ "shop/run.ts": "export {};" }), {});
});

test("page scripts are found by name, and other files are left alone", () => {
  const scripts = bundle({
    "shop/amazon-inject.ts": post('import { word } from "./word";\nword();'),
    "shop/word.ts": "export const word = () => document.title;",
    "shop/run.ts": "localStorage.clear();",
    "shop/deep/flipkart-inject.ts": post(),
    "rides/rapido-inject.ts": post(),
  });
  assert.deepEqual(Object.keys(scripts), ["amazon", "rapido"]);
  assert.match(scripts.amazon ?? "", /document\.title[\s\S]*\ntrue;$/);
});

test("a script that breaks the rules fails the build", () => {
  for (const [code, error] of [
    [post("document.cookie;"), /forbidden API/],
    [post("localStorage.length;"), /forbidden API/],
    [post('fetch("/x");'), /forbidden API/],
    [post("new XMLHttpRequest();"), /forbidden API/],
    [post('eval("1");'), /forbidden API/],
    ["document.title;", /postMessage contract/],
    ['window.x = "thriftto-page";', /postMessage contract/],
  ] as const)
    for (const folder of ["shop", "rides"])
      assert.throws(() => bundle({ [`${folder}/x-inject.ts`]: code }), error);
  assert.throws(
    () =>
      bundle({
        "node_modules/zod/index.js": "export const z = { a: document.title };",
        "shop/x-inject.ts": post(
          'import { z } from "zod";\nz.a;\nwindow.z = z;',
        ),
      }),
    /contains zod/,
  );
  assert.throws(
    () => bundle({ "shop/x-inject.ts": post(), "rides/x-inject.ts": post() }),
    /already has a page script/,
  );
});
