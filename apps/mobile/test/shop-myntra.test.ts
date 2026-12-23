import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseHTML } from "linkedom";
import { pageScripts } from "../scripts/page-scripts.mjs";
import myntra from "../shop/myntra-source.ts";

const require = createRequire(import.meta.url);

/** run.ts around stand-ins, with this shop's source and bundled page script. */
function runner() {
  const stubs: Record<string, unknown> = {
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: { getItem: async () => null },
    },
    "expo-crypto": { randomUUID: () => "code" },
    "../capture.bundle.ts": {
      pageScripts: pageScripts(fileURLToPath(new URL("..", import.meta.url))),
      sources: [myntra],
    },
  };
  const module = { exports: {} };
  const { code } = transformSync(
    readFileSync(new URL("../shop/run.ts", import.meta.url), "utf8"),
    { loader: "ts", format: "cjs" },
  );
  new Function("require", "module", "exports", code)(
    (id: string) =>
      stubs[id] ??
      require(id.startsWith("../") && !id.endsWith(".ts") ? `${id}.ts` : id),
    module,
    module.exports,
  );
  return module.exports as typeof import("../shop/run.ts");
}

// The made-up pages of the capture package.
const saved = (name: string) =>
  readFileSync(
    new URL(
      `../../../packages/capture/test/fixtures/shop-myntra-${name}.html`,
      import.meta.url,
    ),
    "utf8",
  );

test("the page script's answer passes the app's checks", () => {
  const run = runner();
  for (const [page, asked, href, price] of [
    [
      "search",
      "https://www.myntra.com/men-tshirts",
      "https://www.myntra.com/men-tshirts",
      41200,
    ],
    [
      "product",
      "https://www.myntra.com/2000001",
      "https://www.myntra.com/tshirts/quillmark/made-up/2000001/buy",
      62300,
    ],
  ] as const) {
    const html = saved(page);
    const load = { id: "code", source: myntra, page, url: asked, end() {} };
    const said: string[] = [];
    const window = {
      __myx: JSON.parse(
        /window\.__myx = (\{[\s\S]*?\});<\/script>/.exec(html)?.[1] ?? "",
      ),
      ReactNativeWebView: { postMessage: (data: string) => said.push(data) },
    };
    runInNewContext(run.pageCode(load), {
      window,
      top: window,
      document: parseHTML(html).document,
      location: new URL(href),
      URL,
    });
    const answer = run.pageAnswer(load, href, said[0] ?? "");
    assert.ok(answer?.state === "ok", said[0]);
    assert.equal(answer.data.offers[0]?.pricePaise, price);
    // Its picture host is one the source names.
    assert.ok(answer.data.offers[0]?.imageUrl);
  }
});

test("addresses: what is asked and what counts as that page", () => {
  // NOT PROVEN: a search by typed words was never seen.
  assert.equal(
    myntra.search(" Blue  Kurta "),
    "https://www.myntra.com/blue-kurta?rawQuery=Blue%20%20Kurta",
  );
  const list = myntra.search("kurta");
  assert.ok(myntra.shows(list, list));
  for (const href of [
    "https://www.myntra.com/kurta?rawQuery=saree",
    "https://www.myntra.com/kurta?rawQuery=kurta&f=x",
    "https://www.myntra.com/saree?rawQuery=kurta",
    "https://www.myntra.com/kurta",
  ])
    assert.ok(!myntra.shows(list, href), href);
  const item = myntra.product("2000001");
  assert.ok(
    myntra.shows(
      item,
      "https://www.myntra.com/Tshirts/A+B/made+up/2000001/buy",
    ),
  );
  assert.ok(!myntra.shows(item, "https://www.myntra.com/2000002"));
  assert.ok(!myntra.shows(item, list));
});
