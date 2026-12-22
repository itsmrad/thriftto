import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { pageScripts, sourceList } from "../scripts/page-scripts.mjs";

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
    /already has one in shop/,
  );
});

test("a script or adapter with a wrong name fails the build", () => {
  for (const name of [
    "a-Inject.ts",
    "a-inject.tsx",
    "a-inject.js",
    "a.inject.ts",
    "a_inject.ts",
    "aInject.ts",
  ])
    assert.throws(
      () => bundle({ [`shop/${name}`]: post() }),
      /must end in -inject\.ts/,
      name,
    );
  assert.deepEqual(
    bundle({ "shop/inject.ts": "", "shop/reinject.ts": "" }),
    {},
  );
});

test("adapters are listed by folder", () => {
  const app = mkdtempSync(join(tmpdir(), "page-sources-"));
  try {
    assert.equal(sourceList(app), "export const sources = [] as const;\n");
    for (const name of ["shop/amazon-source.ts", "rides/ola-source.ts"]) {
      mkdirSync(dirname(join(app, name)), { recursive: true });
      writeFileSync(join(app, name), "export default {};");
    }
    assert.equal(
      sourceList(app),
      'import source0 from "./shop/amazon-source.ts";\nimport source1 from "./rides/ola-source.ts";\nexport const sources = [source0, source1] as const;\n',
    );
    writeFileSync(join(app, "shop/Amazon-source.ts"), "export default {};");
    assert.throws(() => sourceList(app), /lower-case/);
    rmSync(join(app, "shop/Amazon-source.ts"));
    writeFileSync(join(app, "shop/zepto-Source.ts"), "export default {};");
    assert.throws(() => sourceList(app), /must end in -source\.ts/);
    rmSync(join(app, "shop/zepto-Source.ts"));
    writeFileSync(join(app, "shop/zeptoSource.ts"), "export default {};");
    assert.throws(() => sourceList(app), /must end in -source\.ts/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("an adapter can read its own page script while it loads", async () => {
  const app = mkdtempSync(join(tmpdir(), "page-adapter-"));
  try {
    for (const [name, code] of Object.entries({
      ...GOOD,
      "package.json": '{"type":"module"}',
      "rides/rapido-source.ts":
        'import { pageScripts } from "../capture.bundle.ts";\nexport default { id: "rapido", script: pageScripts.rapido };',
    })) {
      mkdirSync(dirname(join(app, name)), { recursive: true });
      writeFileSync(join(app, name), code);
    }
    symlinkSync(join(mobile, "node_modules"), join(app, "node_modules"));
    assert.equal(await runBuild(app), "");
    const { sources } = await import(
      pathToFileURL(join(app, "sources.bundle.ts")).href
    );
    assert.match(sources[0].script, /thriftto-page/);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

const mobile = join(import.meta.dirname, "..");
const FORBIDDEN = [
  "document.cookie;",
  "localStorage.length;",
  "sessionStorage.length;",
  "indexedDB.databases();",
  'fetch("/x");',
  "new XMLHttpRequest();",
  'eval("1");',
  'navigator.sendBeacon("/x");',
  'new WebSocket("wss://x.example");',
  'new EventSource("/x");',
  'new Function("1")();',
  'import("https://x.example/x.js");',
  "cookieStore.getAll();",
  "const { cookie } = document; window.name = cookie;",
  "const { title, cookie: all } = document; window.name = all + title;",
];
const message = (marker: string) =>
  `window.ReactNativeWebView.postMessage("${marker}");`;
const GOOD: Record<string, string> = {
  "location-inject.ts": message("thriftto-location"),
  "capture-inject.ts": message("thriftto-capture"),
  "listing-inject.ts": 'document.title = "__thrifttoListing";',
  "cart-inject.ts": message("thriftto-cart"),
  "shop/amazon-inject.ts": message("thriftto-page"),
  "rides/rapido-inject.ts": message("thriftto-page"),
};

const runBuild = (app: string) =>
  new Promise<string>((resolve) =>
    execFile(
      process.execPath,
      [join(mobile, "scripts/bundle-capture.mjs"), "export"],
      { env: { ...process.env, THRIFTTO_BUNDLE_APP: app } },
      (failed, _, stderr) => resolve(failed ? stderr : ""),
    ),
  );

/** Runs the real build command on a small app with one entry changed. */
async function build(changed?: string, extra = "") {
  const app = mkdtempSync(join(tmpdir(), "page-build-"));
  try {
    for (const [name, code] of Object.entries(GOOD)) {
      mkdirSync(dirname(join(app, name)), { recursive: true });
      writeFileSync(
        join(app, name),
        name === changed ? `${code}\n${extra}` : code,
      );
    }
    symlinkSync(join(mobile, "node_modules"), join(app, "node_modules"));
    const error = await runBuild(app);
    if (error) return error;
    return readFileSync(join(app, "capture.bundle.ts"), "utf8").includes(
      '"rapido"',
    )
      ? "built"
      : "incomplete";
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

test("the build refuses a forbidden call in every page script, old and new", async () => {
  assert.equal(await build(), "built");
  for (const name of Object.keys(GOOD)) {
    // The listing script may name the page's own fetch, because it watches it.
    const forbidden =
      name === "listing-inject.ts"
        ? FORBIDDEN
        : [...FORBIDDEN, "const get = fetch; get('/x');"];
    const results = await Promise.all(
      forbidden.map((extra) => build(name, extra)),
    );
    for (const [index, result] of results.entries())
      assert.ok(
        result.includes(`${name} bundle uses a forbidden API`),
        `${name}: ${forbidden[index]} gave ${result.slice(0, 200)}`,
      );
  }
});
