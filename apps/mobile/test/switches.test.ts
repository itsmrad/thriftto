import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transformSync } from "esbuild";

/** A file as the app builds it, given only the imports named. */
function load(name: string, imports: Record<string, unknown>) {
  const module = { exports: {} as Record<string, unknown> };
  const { code } = transformSync(
    readFileSync(new URL(`../${name}`, import.meta.url), "utf8"),
    { loader: "ts", format: "cjs" },
  );
  new Function("require", "module", "exports", code)(
    (id: string) => {
      assert.ok(id in imports, id);
      return imports[id];
    },
    module,
    module.exports,
  );
  return module.exports;
}

// shell/modes.ts is what the tab bar reads. The screen itself is left out.
test("this look branch has the Shop tab and no Rides tab", () => {
  const shop = load("shop/index.ts", { "./Shopping": {} });
  const rides = load("rides/switch.ts", {});
  const modes = load("shell/modes.ts", {
    "../rides/Rides": {},
    "../rides/switch": rides,
    "../shop/index": shop,
  });
  assert.equal(modes.shoppingOn, true);
  assert.equal(modes.ridesOn, false);
});
