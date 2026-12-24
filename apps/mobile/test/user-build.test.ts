import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const app = join(import.meta.dirname, "..");
const files = globSync(
  ["*.{ts,tsx,json}", "{basket,engine,plugins,shell,shop}/**/*.{ts,tsx}"],
  {
    cwd: app,
  },
).map((name) => ({ name, code: readFileSync(join(app, name), "utf8") }));

test("a build for users has no switch that only a test build may have", () => {
  assert.ok(files.length > 50);
  const names = new Set<string>();
  for (const { name, code } of files) {
    for (const [found] of code.matchAll(/EXPO_PUBLIC_\w+/g)) names.add(found);
    // Read by its full name, so that the list below misses none.
    assert.doesNotMatch(
      code,
      /process\.env(?!\.[A-Z])|\{[^}]*\}\s*=\s*process\b/,
      name,
    );
    assert.doesNotMatch(code, /ONLY_STORES|only-stores|test build/i, name);
  }
  // A new one is a choice: may a user's build have it?
  assert.deepEqual([...names].sort(), [
    "EXPO_PUBLIC_AMAZON_NOW_URL",
    "EXPO_PUBLIC_BUILD_PROFILE",
    "EXPO_PUBLIC_INGEST_ENDPOINT",
    "EXPO_PUBLIC_PRICES_ENDPOINT",
    "EXPO_PUBLIC_STORE_MOCK_ORIGIN",
  ]);
});

test("only the code itself says which location questions thriftto answers", () => {
  const code = (name: string) =>
    files.find((file) => file.name === name)?.code ?? "";
  const script = code("location-inject.ts");
  const [, switches] =
    /const permissionPress: [^=]+= \{([^}]*)\};/.exec(script) ?? [];
  assert.equal(
    switches?.replace(/\s+/g, " ").trim(),
    "bigbasket: true, instamart: true,",
  );
  assert.equal(script.match(/\bpermissionPress\b/g)?.length, 2);
  assert.doesNotMatch(script, /process\.env/);
  // `permit` is the tests' way past the switch: the script reads it once, and the app never sends it.
  assert.equal(script.match(/\bpermit\b(?!\?)/g)?.length, 1);
  assert.match(code("Stores.tsx"), /const target = /);
  assert.doesNotMatch(code("Stores.tsx"), /\bpermit\b/);
});
