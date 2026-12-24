import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { pageReadSchema } from "@thriftto/core/shop";
import { pageAnswerSchema } from "@thriftto/core/source";
import { parseHTML } from "linkedom";
import { pageScripts, sources } from "../capture.bundle.ts";

/** The address of a search these words can make. */
const asks = (words: string) => meesho.search(words) as string;

const saved = (name: string) =>
  readFileSync(
    new URL(
      `../../../packages/capture/test/fixtures/shop-meesho-${name}.html`,
      import.meta.url,
    ),
    "utf8",
  );
const meesho = (sources as readonly { id: string }[]).find(
  (source) => source.id === "meesho",
) as unknown as typeof import("../shop/meesho-source.ts").default;
const SEARCH = asks("cotton kurti");

/** The bundled script in a saved page. `tick` lets one of its waits pass. */
function run(html: string, page: "search" | "product", url: string) {
  const { document } = parseHTML(html);
  const said: string[] = [];
  const waits: (() => void)[] = [];
  runInNewContext(
    `const thriftto={id:"one",page:"${page}"};\n${pageScripts.meesho}`,
    {
      window: {
        ReactNativeWebView: { postMessage: (data: string) => said.push(data) },
      },
      document,
      location: new URL(url),
      URL,
      setTimeout: (next: () => void) => waits.push(next),
    },
  );
  const tick = () => {
    const next = waits.shift();
    next?.();
    return !!next;
  };
  const answer = () => {
    assert.equal(said.length, 1);
    const message = JSON.parse(said[0] ?? "");
    assert.equal(message.id, "one");
    assert.equal(message.href, url);
    return pageAnswerSchema(pageReadSchema).parse(message.answer);
  };
  return { document, said, tick, answer };
}

test("addresses: the words and the product code must be the ones asked for", () => {
  assert.equal(SEARCH, "https://www.meesho.com/search?q=cotton%20kurti");
  assert.ok(meesho.shows(SEARCH, `${SEARCH}&searchType=manual`));
  assert.ok(
    meesho.shows(SEARCH, "https://www.meesho.com/search?q=cotton+kurti"),
  );
  assert.ok(!meesho.shows(SEARCH, asks("saree")));
  assert.ok(
    !meesho.shows(SEARCH, "https://www.meesho.com/kurtis?q=cotton+kurti"),
  );
  const asked = meesho.product("zz11aa");
  assert.ok(meesho.shows(asked, "https://www.meesho.com/demo-kurti/p/zz11aa"));
  assert.ok(!meesho.shows(asked, meesho.product("zz99zz")));
  assert.ok(!meesho.shows(asked, SEARCH));
  // A page that is neither is never "the same" as another such page.
  assert.ok(
    !meesho.shows("https://www.meesho.com/a", "https://www.meesho.com/b"),
  );
});

test("one answer, after the drawn page stands still", () => {
  const page = run("<html><body></body></html>", "search", SEARCH);
  page.tick();
  assert.equal(page.said.length, 0);
  page.document.body.innerHTML = saved("search");
  page.tick();
  assert.equal(page.said.length, 0);
  // A change on the page starts the wait again.
  page.document.querySelector("h5")?.remove();
  page.tick();
  assert.equal(page.said.length, 0);
  page.tick();
  const answer = page.answer();
  assert.equal(answer.state, "ok");
  assert.equal(page.tick(), false);
});

test("a page that never shows cards is answered at the time limit", () => {
  const page = run(saved("changed"), "search", SEARCH);
  let ticks = 0;
  while (page.tick()) ticks++;
  assert.equal(ticks, 30);
  assert.deepEqual(page.answer(), { state: "changed", code: "noCards" });
});

test("a refusal is answered at once", () => {
  const page = run(saved("blocked"), "search", SEARCH);
  assert.deepEqual(page.answer(), { state: "blocked" });
});

test("the product page", () => {
  const page = run(saved("product"), "product", meesho.product("zz11aa"));
  page.tick();
  const answer = page.answer();
  assert.ok(answer.state === "ok");
  assert.equal(answer.data.offers[0]?.pricePaise, 12300);
});
