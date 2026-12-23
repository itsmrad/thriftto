import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { ELSEWHERE, nowListing } from "../bridge.ts";
import { captureScript, cartScript } from "../capture.bundle.ts";
import { PROVIDERS, type Provider } from "../capture.ts";
import { searchUrl } from "../search.ts";

const headers: Record<Provider, string> = {
  blinkit: 'class="LocationBar__Container-sc-x8ezho-6"',
  zepto: 'data-testid="user-address"',
  instamart: 'data-testid="address-bar"',
  bigbasket: 'data-testid="addressDropdown"',
  jiomart: 'class="DeliverySection__addressCntAndDropdown"',
  "amazon-now": 'data-testid="delivery-address"',
  "flipkart-minutes": 'data-testid="delivery-pincode"',
};
const zeptoId = "2a231315-2b07-4de0-af4a-3a4f9c48ad01";
const cards: Record<Provider, string> = {
  zepto: `<a data-testid="product-card" href="/pn/milk/pvid/${zeptoId}"><img src="https://cdn.example/1.jpg" alt="Sample Milk"><span>Sample Milk</span><span>500 ml</span><span>₹27</span><button id="add">ADD</button></a>`,
  blinkit:
    '<div role="button" data-pf="" data-product-id="231"><div>Sample Milk</div><div>500 ml</div><span>₹27</span><div role="button" data-pf="">ADD</div></div>',
  instamart:
    '<div><div data-testid="item-collection-card-full"><img alt="Sample Milk"><button data-testid="buttonpair-add" aria-label="Add item to cart"></button></div><div><div>500 ml</div><div><div>₹27</div></div></div></div>',
  bigbasket:
    '<li><a href="/pd/123/milk/">Sample Milk</a><span>500 ml</span><span>₹27</span><button>Add</button></li>',
  jiomart:
    '<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123"><h3>Sample Milk</h3><span>500 ml</span><span class="PriceContainer__currentPrice">₹27</span><button aria-label="Add to cart">Add</button></div></div>',
  "amazon-now":
    '<div data-csa-c-search-result-count="1"><div role="button"><img alt="Sample Milk"><p>500 ml</p><p>₹<span>27</span></p><button data-csa-c-content-id="AsinFaceout-AddToCart-SAMPLE1234">Add</button></div></div>',
  "flipkart-minutes":
    '<a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890"><div>Sample Milk</div><div>500 ml</div><div>₹27</div></a>',
};
const place = { pin: "560001", locality: "Sample Nagar, Bengaluru" };
const ours = "Sample Nagar, Bengaluru 560001";
const other = "Example Park 500001";

type Play = {
  provider: Provider;
  /** The header's HTML at this moment, in ms since the script went in. Undefined: none. */
  header: (ms: number) => string | undefined;
  /** Without one the page is told no place. */
  area?: typeof place | undefined;
  /** The basket script instead of the reader. */
  add?: object;
  settle?: number;
};
/** One page on a fake clock. Gives what it told the app, when, and how often something was pressed. */
function play(t: TestContext, options: Play) {
  const { provider, add } = options;
  const area = "area" in options ? options.area : place;
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const href =
    provider === "amazon-now"
      ? nowListing("milk")
      : searchUrl(provider, "milk");
  const { document } = parseHTML(
    `<html><body><header><div id="chip" ${headers[provider]}></div></header><main>${cards[provider]}</main></body></html>`,
  );
  const chip = document.getElementById("chip");
  assert.ok(chip);
  const all = [...document.querySelectorAll<HTMLElement>("*")];
  const row = (el: Element) => {
    if (!all.includes(el as HTMLElement)) all.push(el as HTMLElement);
    return all.indexOf(el as HTMLElement);
  };
  for (const el of all)
    Object.getPrototypeOf(el).getBoundingClientRect = function (this: Element) {
      return { width: 40, height: 1, left: 0, top: row(this) };
    };
  Object.assign(document, {
    readyState: "complete",
    elementFromPoint: (_: number, y: number) => all[Math.floor(y)],
  });
  let taps = 0;
  const button = document.getElementById("add");
  if (button)
    button.onclick = () => {
      taps++;
      button.outerHTML =
        '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
    };
  const posted: { text: string; ms: number }[] = [];
  const start = Date.now();
  let shown: string | undefined;
  const draw = () => {
    const html = options.header(Date.now() - start);
    if (html !== shown) chip.innerHTML = html ?? "";
    chip.toggleAttribute("hidden", html === undefined);
    shown = html;
  };
  draw();
  const window = {
    __thrifttoSettle: options.settle ?? 8_000,
    ...(provider === "amazon-now" && { __thrifttoQuery: "milk" }),
    __thrifttoCart: add,
    ReactNativeWebView: {
      postMessage: (text: string) =>
        posted.push({ text, ms: Date.now() - start }),
    },
  };
  const code = add ? cartScript : captureScript;
  runInNewContext(
    area
      ? `(()=>{const target=${JSON.stringify({ provider, ...area })};${code}})();`
      : code,
    {
      document,
      location: new URL(href),
      window,
      top: window,
      URL,
      URLSearchParams,
      Date,
      setTimeout,
      getComputedStyle: (el: Element) => ({
        visibility: "visible",
        display: el.closest("[hidden]") ? "none" : "block",
        opacity: el.closest(".clear") ? "0" : "1",
        overflow: "visible",
      }),
    },
  );
  return { posted, taps: () => taps, draw };
}
async function finish(t: TestContext, page: ReturnType<typeof play>) {
  for (let ms = 0; ms < 25_000 && !page.posted.length; ms += 50) {
    t.mock.timers.tick(50);
    page.draw();
    // The basket script waits on promises between its timers.
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
  const [answer, second] = page.posted;
  assert.ok(answer, "the page answers");
  assert.equal(second, undefined, "and only once");
  const away = answer.text.startsWith(ELSEWHERE);
  const report = JSON.parse(
    away ? answer.text.slice(ELSEWHERE.length) : answer.text,
  );
  return { away, report, ms: answer.ms, text: answer.text, taps: page.taps() };
}
const read = async (t: TestContext, options: Play) =>
  finish(t, play(t, options));

for (const provider of PROVIDERS)
  test(`the search page of ${provider} says that its header shows another place, and not a word of it`, async (t) => {
    const away = await read(t, { provider, header: () => other });
    assert.equal(away.away, true);
    assert.doesNotMatch(away.text, /Example|Park|500001/);
    // A name alone may be a second name of the area: such a header can hold the user's own yes.
    for (const header of [
      () => ours,
      () => undefined,
      () => "Example Park",
      () => "Hyderabad Road, Bengaluru",
    ]) {
      const answer = await read(t, { provider, header });
      assert.equal(answer.away, false, header());
      // Nothing about the place delays or changes an answer.
      const untold = await read(t, { provider, header, area: undefined });
      assert.deepEqual(answer, untold);
    }
    assert.equal(
      (await read(t, { provider, header: () => other, area: undefined })).away,
      false,
    );
  });

const readable = ["zepto", "blinkit", "instamart"] as const;
test("a sector before the city and a state cut off by the page are no other place at any store", async (t) => {
  const area = { pin: "122009", locality: "DLF Phase 5, Gurugram" };
  // Also where the user typed no city.
  for (const provider of PROVIDERS)
    for (const locality of [area.locality, "DLF Phase 5"]) {
      const header = () => "DLF Phase 5, Sector 43, Gurugram, Hary…";
      const options = { provider, header };
      const answer = await read(t, { ...options, area: { ...area, locality } });
      assert.equal(answer.away, false, provider);
      const untold = await read(t, { ...options, area: undefined });
      assert.deepEqual(answer, untold);
    }
});

test("one look at another place decides nothing: the store may draw its default place first", async (t) => {
  for (const provider of readable)
    for (const until of [50, 600, 1_100, 1_900]) {
      const { away, report, ms } = await read(t, {
        provider,
        header: (ms) => (ms < until ? other : ours),
      });
      assert.equal(report.candidates.length, 1, provider);
      assert.equal(away, false, `${provider}, ours after ${until} ms`);
      assert.ok(ms >= until + 1_200, "what stood under it is read again");
    }
});

test("a header that turns to another place after the first price still takes the prices back", async (t) => {
  for (const provider of readable)
    for (const from of [300, 700, 1_100]) {
      const { away, ms } = await read(t, {
        provider,
        header: (now) => (now < from ? ours : other),
      });
      assert.equal(away, true, `${provider}, another place from ${from} ms`);
      assert.ok(ms < 4_000, `answers in time: ${ms}`);
    }
  // Two different other places in turn are not the same one twice.
  const turns = await read(t, {
    provider: "zepto",
    header: (ms) => (Math.floor(ms / 500) % 2 ? other : "Mumbai 400001"),
  });
  assert.equal(turns.away, false);
  assert.ok(turns.ms <= 8_500, "and the search doesn't wait for ever");
});

test("at the deadline no price goes out under another place, and a short look still marks nothing", async (t) => {
  // The header turns less than two seconds before the search must answer.
  for (const provider of readable)
    for (const from of [500, 800, 950]) {
      const { away, report, ms } = await read(t, {
        provider,
        settle: 1_000,
        header: (now) => (now < from ? ours : other),
      });
      assert.ok(ms <= 1_100, `answers at the deadline: ${ms}`);
      assert.deepEqual(report.candidates, [], `${provider}, from ${from} ms`);
      assert.equal(report.diagnostic.reason, "searchIncomplete");
      assert.equal(away, false);
    }
  for (const header of [() => ours, () => undefined]) {
    const { report } = await read(t, {
      provider: "zepto",
      settle: 1_000,
      header,
    });
    assert.equal(report.candidates.length, 1);
  }
});

test("a header that can't be seen is no other place", async (t) => {
  for (const header of [
    `<span class="clear">${other}</span>`,
    `Set location<span hidden>${other}</span>`,
  ])
    assert.equal(
      (await read(t, { provider: "zepto", header: () => header })).away,
      false,
      header,
    );
});

const add = {
  productId: zeptoId,
  label: "Sample Milk",
  pack: "500 ml",
  quantity: 1,
  priceInr: "27",
};
test("nothing is pressed for a basket whose page shows another place", async (t) => {
  const provider = "zepto";
  const away = await read(t, { provider, header: () => other, add });
  assert.equal(away.taps, 0);
  assert.equal(away.away, true);
  assert.doesNotMatch(away.text, /Example|Park|500001/);
  assert.deepEqual(away.report, {
    type: "thriftto-cart",
    status: "failed",
    reason: "another_place",
    added: 0,
  });
  // Nor is the price there told as a new one that the user could take over.
  const dearer = await read(t, {
    provider,
    header: () => other,
    add: { ...add, priceInr: "26" },
  });
  assert.equal(dearer.away, true);
  assert.deepEqual(dearer.report, away.report);
  // At the user's own place it still is.
  const here = await read(t, {
    provider,
    header: (ms) => (ms < 600 ? other : ours),
    add: { ...add, priceInr: "26" },
  });
  assert.deepEqual(
    [here.report.status, here.report.priceInr, here.away],
    ["price_changed", "27", false],
  );
  assert.ok(here.ms >= 600, "but only once the header is right");
  for (const header of [
    () => ours,
    () => undefined,
    (ms: number) => (ms < 600 ? other : ours),
  ]) {
    const answer = await read(t, { provider, header, add });
    assert.equal(answer.report.status, "added", header(9_999));
    assert.deepEqual([answer.taps, answer.away], [1, false]);
  }
});
