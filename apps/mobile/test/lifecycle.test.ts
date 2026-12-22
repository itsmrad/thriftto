import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PROVIDERS } from "../capture.ts";
import {
  deliver,
  type Job,
  PRODUCTION_PARALLEL,
  startSearch,
} from "../search.ts";

const source = (name: string) =>
  readFileSync(new URL(`../${name}.tsx`, import.meta.url), "utf8");

test("M10: a manual upload never saves credentials or enables background publishing", () => {
  assert.doesNotMatch(source("Shop"), /SecureStore\.setItemAsync/);
  assert.match(source("Shop"), /SecureStore\.deleteItemAsync/);
  assert.doesNotMatch(source("App"), /savedToken|sendObservations|TOKEN_KEY/);
});
test("M14: disconnecting invalidates pending reads and prevents local persistence", async () => {
  let active = true;
  let written = false;
  const result = await deliver({
    items: [{} as never],
    pin: undefined,
    token: undefined,
    endpoint: undefined,
    send: async () => assert.fail(),
    active: () => active,
    read: async () => {
      active = false;
      return null;
    },
    write: async () => {
      written = true;
    },
  });
  assert.equal(written, false);
  assert.equal(result, "none");
  assert.match(source("App"), /disconnect=\{\(provider\) => \{\s*cancel\(\)/);
});
test("M15: the production pool is bounded and results use a virtualized list", () => {
  assert.ok(PRODUCTION_PARALLEL <= 2);
  let mounted: readonly Job[] = [];
  const run = startSearch({
    query: "milk",
    connected: PROVIDERS,
    parallel: PRODUCTION_PARALLEL,
    mount: (jobs) => {
      mounted = jobs;
    },
    update: () => {},
    done: () => {},
  });
  try {
    assert.equal(mounted.length, 2);
  } finally {
    run.cancel();
  }
  assert.match(source("App"), /<FlatList/);
  assert.doesNotMatch(source("Stores"), /products\.map\(/);
});

test("full-screen screens leave hidden store pages running on iOS and keep VoiceOver inside", () => {
  for (const name of ["Picker", "Stores", "Shop", "MapPicker"]) {
    const [, screen = ""] = source(name).split("<Modal");
    assert.match(
      screen.split(/>\n/)[0] ?? "",
      /presentationStyle="overFullScreen"/,
    );
    assert.match(screen.split(/>\n/)[1] ?? "", /accessibilityViewIsModal/);
  }
});
