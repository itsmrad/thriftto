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

/** The address of a search these words can make. */
const asks = (words: string) => myntra.search(words) as string;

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
      asks("men tshirts"),
      "https://www.myntra.com/men-tshirts?rawQuery=men%20tshirts",
      41200,
    ],
    [
      "product",
      "https://www.myntra.com/2000001",
      "https://www.myntra.com/tshirts/quillmark/made-up/2000001/buy",
      62300,
    ],
  ] as const) {
    assert.equal(read(run, page, asked, href).offer?.pricePaise, price);
    // Its picture host is one the source names.
    assert.ok(read(run, page, asked, href).offer?.imageUrl);
  }
});

/** The saved page at `href`, read by the script and checked by the app. */
function read(
  run: ReturnType<typeof runner>,
  page: "search" | "product",
  asked: string,
  href: string,
) {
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
  return {
    state: answer?.state,
    offer: answer?.state === "ok" ? answer.data.offers[0] : undefined,
  };
}

test("a search answer for other words, path or filter is not believed", () => {
  const run = runner();
  const asked = asks("men tshirts");
  for (const href of [
    "https://www.myntra.com/men-tshirts?rawQuery=women%20tshirts",
    "https://www.myntra.com/men-shirts?rawQuery=men%20tshirts",
    `${asked}&f=Brand%3AQuillmark`,
    "https://www.myntra.com/men-tshirts",
  ])
    assert.equal(read(run, "search", asked, href).state, "changed", href);
});

test("addresses: what is asked and what counts as that page", () => {
  assert.equal(
    asks(" Blue  Kurta "),
    "https://www.myntra.com/blue-kurta?rawQuery=Blue%20%20Kurta",
  );
  // Punctuation stays out of the path; a vowel sign is part of its word.
  assert.equal(
    asks("kurta & 2-set, \u0928\u0940\u0932\u093e"),
    `https://www.myntra.com/kurta-2set-${encodeURIComponent("\u0928\u0940\u0932\u093e")}?rawQuery=kurta%20%26%202-set%2C%20%E0%A4%A8%E0%A5%80%E0%A4%B2%E0%A4%BE`,
  );
  const list = asks("kurta");
  assert.ok(myntra.shows(list, list));
  // The shop may choose another path; the reader holds it against the data.
  assert.ok(myntra.shows(list, "https://www.myntra.com/kurtas?rawQuery=kurta"));
  for (const href of [
    "https://www.myntra.com/kurta?rawQuery=saree",
    "https://www.myntra.com/kurta?rawQuery=kurta&f=x",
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

test("words that would open another page of the shop search nothing", () => {
  for (const words of [
    "login",
    " Log in ",
    "LOGOUT",
    "sign-out",
    "wish list",
    "checkout",
    "cart",
    "bag",
    "my orders",
    "12345",
    "20 00001",
    "1234567890",
    "!!!",
  ])
    assert.equal(myntra.search(words), undefined, words);
  for (const words of ["kurta", "login tshirt", "cart bag", "501 jeans"])
    assert.ok(myntra.search(words), words);
});
