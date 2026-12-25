import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { STILL_LOADING } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import { searchUrl } from "../search.ts";
import { layout } from "./layout.ts";

/** What the reader posts about Minutes' results with these cards, as name and price. */
async function prices(t: TestContext, body: string) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const made = layout(body);
  const posted: string[] = [];
  const window = {
    __thrifttoSettle: 3_000,
    ReactNativeWebView: {
      postMessage: (text: string) => {
        if (!text.startsWith(STILL_LOADING)) posted.push(text);
      },
    },
  };
  runInNewContext(
    `(()=>{const target={provider:"flipkart-minutes",pin:"560001",locality:"Sample Nagar, Bengaluru"};${captureScript}})();`,
    {
      ...made,
      // Without a size of the screen nothing is measured: only the texts matter here.
      innerWidth: 0,
      innerHeight: 0,
      DOMParser: made.document.defaultView?.DOMParser,
      getComputedStyle: (el: Element) => ({
        ...made.getComputedStyle(el),
        textDecorationLine: el.closest("[struck]") ? "line-through" : "none",
      }),
      location: new URL(searchUrl("flipkart-minutes", "milk")),
      window,
      top: window,
      URL,
      URLSearchParams,
      Date,
      setTimeout,
    },
  );
  for (let ms = 0; ms < 20_000 && !posted.length; ms += 250) {
    t.mock.timers.tick(250);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
  assert.equal(posted.length, 1, "the reader answered");
  const { candidates } = JSON.parse(posted[0] ?? "");
  return candidates.map((one: { label: string; priceInr: string }) => [
    one.label,
    Number(one.priceInr),
  ]);
}

const xtra = (amount: number) =>
  `<div><div><div><div></div></div><div>₹${amount}</div></div><div><div>XtraSaver</div></div></div>`;
let ids = 0;
const card = (name: string, amounts: string) => {
  const id = String(++ids).padStart(4, "0");
  return `<div><div>500 ml</div><a href="/sample/p/itm012345678${id}?pid=SAMPLE123456${id}&marketplace=HYPERLOCAL"><div>${name}</div><div>5 mins</div></a><div>${amounts}</div><div>Add</div></div>`;
};

test("a recorded Minutes page gives all four prices, never what only XtraSaver offers", async (t) => {
  const page = readFileSync(
    new URL(
      "../../../packages/capture/test/fixtures/flipkart-minutes-search.html",
      import.meta.url,
    ),
    "utf8",
  );
  const body = page
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/^[\s\S]*<body[^>]*>|<\/body>[\s\S]*$/g, "");
  const found = await prices(t, body);
  assert.deepEqual(
    found.map(([, price]: [string, number]) => price),
    [18, 26, 82, 86],
  );
});

test("Minutes: only the amount that carries XtraSaver itself is left out", async (t) => {
  const price = "<div>₹82 </div>";
  const plain = card("Plain Milk", "<div>₹50 </div>");
  for (const [what, html, expected] of [
    ["beside the ordinary price", card("Our Milk", price + xtra(79)), 82],
    ["before it", card("Our Milk", xtra(79) + price), 82],
    [
      "beside a struck price too",
      card("Our Milk", `<div struck>₹90 </div>${price}${xtra(79)}`),
      82,
    ],
    ["in one piece", card("Our Milk", `${price}<div>₹79 XtraSaver</div>`), 82],
    ["alone", card("Our Milk", xtra(79)), undefined],
    [
      "alone beside a struck price",
      card("Our Milk", `<div struck>₹90 </div>${xtra(79)}`),
      undefined,
    ],
    [
      "two ordinary prices",
      card("Our Milk", `${price}<div>₹79 </div>`),
      undefined,
    ],
    [
      "two ordinary prices and XtraSaver",
      card("Our Milk", `${price}<div>₹80 </div>${xtra(79)}`),
      undefined,
    ],
    ["in the name", card("XtraSaver Our Milk", price), 82],
    [
      "in the name, with two ordinary prices",
      card("XtraSaver Our Milk", `${price}<div>₹79 </div>`),
      undefined,
    ],
    [
      "only on the next card",
      card("Our Milk", price) + card("Next Milk", `<div>₹60 </div>${xtra(55)}`),
      82,
    ],
    [
      "on the next card, with two ordinary prices here",
      card("Our Milk", `${price}<div>₹79 </div>`) +
        card("Next Milk", `<div>₹60 </div>${xtra(55)}`),
      undefined,
    ],
  ] as [string, string, number | undefined][]) {
    const found = new Map<string, number>(
      await prices(t, `<main>${plain}${html}</main>`),
    );
    const mine = [...found].find(([name]) => name.includes("Our Milk"));
    assert.equal(mine?.[1], expected, what);
    // The others stay as they are.
    assert.equal(found.get("Plain Milk"), 50, what);
    if (html.includes("Next Milk"))
      assert.equal(found.get("Next Milk"), 60, what);
  }
});
