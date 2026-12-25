import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { ELSEWHERE, nowListing, STILL_LOADING, unpriced } from "../bridge.ts";
import { captureScript, cartScript } from "../capture.bundle.ts";
import { PROVIDERS, type Provider } from "../capture.ts";
import { type ListingMap, listingRows } from "../listing.ts";
import { searchUrl } from "../search.ts";
import { layout } from "./layout.ts";
import { blinkit as blinkitAnswer } from "./listing-fixtures.ts";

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
    '<li><a href="/pd/123/milk/">Sample Milk</a><span>10 mins</span><span>500 ml</span><span>₹27</span><button>Add</button></li>',
  jiomart:
    '<div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123"><div class="productCard__cardWrapper quickDelivery"><h3 class="productCard__productTitle">Sample Milk</h3><span class="productCard__sizeSpan">500 ml</span><span class="PriceContainer__currentPrice">₹27</span><button id="add" aria-label="Add to cart">Add</button></div></div></div>',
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
  area?: (typeof place & { yes?: string }) | undefined;
  /** The basket script instead of the reader. */
  add?: object;
  settle?: number;
  /** From this moment a check stands on the page. */
  captcha?: number;
  /** Until this moment only placeholders stand where the products come. */
  cards?: number | undefined;
  /** What stands where the products come, instead of them. */
  main?: string;
  /** Blinkit's own answer to the search. */
  listing?: ListingMap;
  /** Blinkit's window with this in it is open, and its whole body is marked as hidden. */
  marked?: string;
  /** Until this moment a window that speaks of a place lies over the page. */
  window?: number;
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
    `<html><body>${options.window ? '<div id="over" role="dialog">Updating your location</div>' : ""}<header><div id="chip" ${headers[provider]}></div></header><main>${options.main ?? cards[provider]}</main>${options.marked ? `<div class="ReactModalPortal"><div role="dialog" aria-modal="true">${options.marked}</div></div>` : ""}</body></html>`,
  );
  if (options.marked) document.body.setAttribute("aria-hidden", "true");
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
  const wire = () => {
    const button = document.getElementById("add");
    if (button)
      button.onclick = () => {
        taps++;
        button.outerHTML =
          '<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
      };
  };
  wire();
  const posted: { text: string; ms: number }[] = [];
  const start = Date.now();
  let shown: string | undefined;
  let checked = false;
  const main = document.querySelector("main");
  assert.ok(main);
  if (options.cards) main.innerHTML = "<div><div></div><div></div></div>";
  const draw = () => {
    if (options.cards && Date.now() - start >= options.cards) {
      options.cards = undefined;
      main.innerHTML = cards[provider];
      wire();
    }
    if (Date.now() - start >= (options.window ?? Infinity))
      document.getElementById("over")?.remove();
    const html = options.header(Date.now() - start);
    if (html !== shown) chip.innerHTML = html ?? "";
    chip.toggleAttribute("hidden", html === undefined);
    shown = html;
    if (Date.now() - start >= (options.captcha ?? Infinity) && !checked) {
      checked = true;
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div id="captcha-box">Are you a robot?</div>',
      );
    }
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
      ...(options.listing && { __thrifttoListing: options.listing }),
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

test("a page whose header shows the other PIN the user said yes to gives its prices, and any third PIN raises the alarm", async (t) => {
  for (const provider of PROVIDERS) {
    const area = { ...place, yes: "500001" };
    const same = await read(t, { provider, area, header: () => other });
    assert.equal(same.away, false, provider);
    assert.deepEqual(
      same.report,
      (await read(t, { provider, header: () => ours })).report,
    );
    const third = () => "Example Park 110005";
    const wrong = await read(t, { provider, area, header: third });
    assert.equal(wrong.away, true, provider);
    assert.doesNotMatch(wrong.text, /Example|110005|500001/);
  }
});

/** Minutes' results under the header of a real page: no mark of its own, tabs on top, the time beside the place. */
async function minutesResults(
  t: TestContext,
  header: (ms: number) => string,
  yes?: string,
) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const made = layout(
    `<div box="0 0 400 120"><div box="0 6 400 50"><div box="16 30 84 14">Flipkart</div><div box="111 30 84 14">Minutes</div></div><div box="16 70 370 42"><div box="16 80 280 22"><svg box="18 84 12 14"></svg><div id="place" box="38 82 250 18"></div></div><div box="320 70 66 42"><span box="333 78 14 24">6</span><span box="352 82 24 16"> min</span></div></div></div><main box="0 240 400 500"><article data-id="SAMPLE1234567890" box="10 250 180 200"><a href="/sample/p/itm0123456789abc?marketplace=HYPERLOCAL&pid=SAMPLE1234567890" aria-label="Sample Milk">Milk</a><span>500 ml</span><span>₹27</span><button>Add</button></article></main>`,
  );
  const posted: string[] = [];
  const window = {
    __thrifttoSettle: 8_000,
    ReactNativeWebView: {
      postMessage: (text: string) => {
        if (!text.startsWith(STILL_LOADING)) posted.push(text);
      },
    },
  };
  const start = Date.now();
  const draw = () => {
    const el = made.document.getElementById("place");
    if (el) el.textContent = header(Date.now() - start);
  };
  draw();
  runInNewContext(
    `(()=>{const target=${JSON.stringify({ provider: "flipkart-minutes", ...place, yes })};${captureScript}})();`,
    {
      ...made,
      // Of the same copy of linkedom as the page: the nodes of two don't mix.
      DOMParser: made.document.defaultView?.DOMParser,
      getComputedStyle: (el: Element) => ({
        ...made.getComputedStyle(el),
        textDecorationLine: "none",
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
  for (let ms = 0; ms < 25_000 && !posted.length; ms += 50) {
    t.mock.timers.tick(50);
    draw();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
  const [text = ""] = posted;
  const away = text.startsWith(ELSEWHERE);
  const { candidates } = JSON.parse(away ? text.slice(ELSEWHERE.length) : text);
  return { away, text, prices: candidates.length };
}
test("Minutes' results give no price once their header, with the time beside it, shows another address", async (t) => {
  const mine = "Home, Sample Nagar, Bengaluru, Karnataka 560001";
  const theirs = "Work, Example Park, Hyderabad, Telangana 500001";
  for (const header of [
    () => theirs,
    () => "Example Park, Hyderabad, Telangana",
    (ms: number) => (ms < 700 ? mine : theirs),
  ]) {
    const { away, text, prices } = await minutesResults(t, header);
    assert.deepEqual([away, prices], [true, 0]);
    assert.doesNotMatch(text, /Example|Hyderabad|500001/);
  }
  // The user's own, one they said yes to, a default that goes, and none at all: the prices count.
  for (const [header, yes] of [
    [() => mine],
    [() => theirs, "500001"],
    [(ms: number) => (ms < 700 ? theirs : mine)],
    [() => ""],
  ] as [(ms: number) => string, string?][]) {
    const { away, prices } = await minutesResults(t, header, yes);
    assert.deepEqual([away, prices], [false, 1], header(0));
  }
});

test("once a window has left JioMart's results, a header with another place still counts against them", async (t) => {
  const after = (header: Play["header"]) =>
    read(t, { provider: "jiomart", header, window: 3_000 });
  const wrong = await after(() => other);
  assert.equal(wrong.away, true);
  assert.deepEqual(wrong.report.candidates, []);
  assert.doesNotMatch(wrong.text, /Example|500001/);
  const right = await after(() => ours);
  assert.equal(right.away, false);
  assert.equal(right.report.page, "ok");
  assert.ok(right.ms >= 3_000);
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

test("a slow page that shows another place once its products come gives no prices", (t) => {
  const late = (header: Play["header"]) => {
    const page = play(t, { provider: "instamart", header, cards: 30_000 });
    for (let ms = 0; ms < 40_000; ms += 50) {
      t.mock.timers.tick(50);
      page.draw();
    }
    assert.equal(page.posted.length, 2);
    assert.ok(page.posted[0]?.text.startsWith(STILL_LOADING));
    return page.posted[1]?.text ?? "";
  };
  assert.match(
    late(() => ours),
    /"priceInr":"27"/,
  );
  for (const header of [
    () => other,
    (ms: number) => (ms < 30_000 ? undefined : other),
  ]) {
    const answer = late(header);
    assert.ok(answer.startsWith(ELSEWHERE));
    assert.doesNotMatch(answer, /"priceInr"|Example|500001/);
  }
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

test("a wrong place that vanishes stays wrong until the header shows the user's own", async (t) => {
  for (const provider of readable)
    for (const after of [
      undefined,
      "Set location",
      "Sample Heights",
      "Bengaluru",
      "Sector 5, Bangalore, Karna…",
      "Sample Nagar Extension, Bengaluru",
      "Sample Nag…",
      "Bengaluru, Sample Nagar…",
    ]) {
      const { away, report } = await read(t, {
        provider,
        header: (ms) => (ms < 600 ? other : after),
      });
      assert.deepEqual(report.candidates, [], `${provider}: ${after}`);
      assert.equal(away, false, "seen too shortly to be sure");
    }
  for (const after of [
    ours,
    "Tower 2, 560001",
    "Sample Nagar",
    "Home, Sample Nagar, Old Town, Bangalore, Karna…",
  ]) {
    const { away, report } = await read(t, {
      provider: "zepto",
      header: (ms) => (ms < 600 ? other : after),
    });
    assert.equal(report.candidates.length, 1, after);
    assert.equal(away, false);
  }
  for (const [locality, after, prices] of [
    ["Block B, Sector 43, Gurugram", "Block B, Sector 43, Gurugram", 1],
    ["Block B, Sector 43, Gurugram", "Block B, Sector 54, Gurugram", 0],
    ["DLF Phase 5, Sector 43, Gurugram", "DLF Phase 5, Sector 54", 0],
    // The user named no sector: the one a store adds is no other place.
    ["DLF Phase 5, Gurugram", "DLF Phase 5, Sector 43, Gurugram, Hary…", 1],
    ["DLF Phase 5", "DLF Phase 5, Sector 43, Gurugram, Hary…", 1],
    ["DLF Phase 5", "DLF Phase 5, Noida, Uttar Pradesh", 0],
    ["DLF Phase 5, Gurugram", "DLF Phase 5, Gurugram 122-001", 0],
  ] as const)
    for (const provider of readable) {
      const area = { pin: "122009", locality };
      const header = (ms: number) => (ms < 600 ? other : after);
      const { report } = await read(t, { provider, area, header });
      assert.equal(report.candidates.length, prices, `${locality} | ${after}`);
    }
  // Nothing is pressed for the basket either.
  const page = await read(t, {
    provider: "zepto",
    header: (ms) => (ms < 600 ? other : "Bengaluru"),
    add,
  });
  assert.deepEqual([page.taps, page.report.status], [0, "failed"]);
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

test("a check that comes while the header is wrong is seen before the press", async (t) => {
  const answer = await read(t, {
    provider: "zepto",
    header: (ms) => (ms < 500 ? other : ours),
    captcha: 500,
    add,
  });
  assert.equal(answer.taps, 0);
  assert.equal(answer.report.status, "attention");
  assert.equal(answer.report.page, "captcha");
});

test("an add isn't confirmed once the page shows another place, and the line isn't free either", async (t) => {
  // The press comes after 2 s.
  for (const from of [2_300, 2_500, 3_500]) {
    const answer = await read(t, {
      provider: "zepto",
      header: (ms) => (ms < from ? ours : other),
      add,
    });
    assert.equal(answer.taps, 1);
    assert.equal(answer.away, true, `another place from ${from} ms`);
    assert.equal(answer.report.status, "failed");
    assert.equal(answer.report.reason, "not_confirmed");
  }
  // Nor when no header stands there any more: nothing is pressed then.
  const gone = await read(t, {
    provider: "zepto",
    header: (ms) => (ms < 600 ? other : undefined),
    add,
  });
  assert.deepEqual([gone.taps, gone.report.status], [0, "failed"]);
});

test("a PIN with a dash or a button behind it is read at every store", async (t) => {
  for (const provider of PROVIDERS)
    for (const header of ["Deliver to 500-001", "Deliver to 500001 Change"])
      assert.equal(
        (await read(t, { provider, header: () => header })).away,
        true,
        `${provider}: ${header}`,
      );
});

test("an answer without its prices keeps a check, a refusal and the sign-in", () => {
  const answer = { type: "thriftto-capture", page: "blocked", session: "in" };
  assert.equal(unpriced(JSON.stringify(answer)), JSON.stringify(answer));
  assert.deepEqual(
    JSON.parse(unpriced(JSON.stringify({ ...answer, candidates: [{}] }))),
    {
      ...answer,
      candidates: [],
      diagnostic: { cards: 0, reason: "searchIncomplete" },
    },
  );
  assert.equal(unpriced("REDACTED"), "REDACTED");
});

const asks = "Select your location";
const atJiomart = { ...add, productId: "123" };

test("JioMart's header that asks for a place before it shows the user's ends neither the search nor the add", async (t) => {
  // The products stand there at the first look, or come before the place, with it or after it.
  for (const until of [1_000, 3_000, 4_500])
    for (const cards of [undefined, 500, until, until + 1_000]) {
      const options = (): Play => ({
        provider: "jiomart",
        header: (ms) => (ms < until ? asks : ours),
        cards,
      });
      const name = `place at ${until} ms, products at ${cards} ms`;
      const search = await read(t, options());
      assert.equal(search.report.page, "ok", name);
      assert.equal(search.report.candidates.length, 1, name);
      assert.equal(search.away, false, name);
      assert.ok(search.ms >= until + 1_200, `${name}: read at ${search.ms}`);
      const basket = await read(t, { ...options(), add: atJiomart });
      assert.equal(basket.report.status, "added", name);
      assert.deepEqual([basket.taps, basket.away], [1, false], name);
      assert.ok(basket.ms >= until + 2_000, `${name}: added at ${basket.ms}`);
    }
});

test("JioMart's header that goes on without a place gives no price and no add", async (t) => {
  for (const after of [
    asks,
    "",
    "Delivery in 10 mins",
    "Quick delivery in 10 mins",
    "Please wait",
    "Location not set",
    "Select a location",
  ])
    for (const cards of [undefined, 1_000, Infinity]) {
      const options = (): Play => ({
        provider: "jiomart",
        header: (ms) => (ms < 1_000 ? asks : after),
        cards,
      });
      const name = `"${after}", products at ${cards} ms`;
      const search = await read(t, options());
      assert.equal(search.report.page, "location", name);
      assert.deepEqual(search.report.candidates, [], name);
      assert.ok(search.ms >= 5_000 && search.ms <= 7_000, `${search.ms}`);
      const basket = await read(t, { ...options(), add: atJiomart });
      assert.equal(basket.report.status, "attention", name);
      assert.equal(basket.report.page, "location", name);
      assert.equal(basket.taps, 0, name);
      assert.ok(basket.ms >= 5_000 && basket.ms <= 5_500, `${basket.ms}`);
    }
  // JioMart's own question waits for an answer, and no other store gets this time.
  for (const [provider, header] of [
    ["jiomart", `${asks}<button>Select manually</button>`],
    ["zepto", asks],
  ] as const)
    for (const item of [undefined, provider === "zepto" ? add : atJiomart]) {
      const { report, ms } = await read(t, {
        provider,
        header: () => header,
        cards: Infinity,
        ...(item && { add: item }),
      });
      assert.equal(report.page, "location", provider);
      assert.ok(ms <= 500, `${provider}: ${ms}`);
    }
});

test("JioMart's header that asks again after it showed the user's place is waited for again", async (t) => {
  for (const until of [3_000, Infinity]) {
    const options = (): Play => ({
      provider: "jiomart",
      header: (ms) => (ms < 1_000 || (ms >= 1_800 && ms < until) ? asks : ours),
      cards: 1_000,
    });
    const search = await read(t, options());
    const basket = await read(t, { ...options(), add: atJiomart });
    if (until === Infinity) {
      assert.equal(search.report.page, "location");
      assert.deepEqual(search.report.candidates, []);
      assert.equal(basket.report.page, "location");
      assert.equal(basket.taps, 0);
      continue;
    }
    assert.equal(search.report.candidates.length, 1);
    assert.ok(search.ms >= until + 1_200, `read at ${search.ms}`);
    assert.equal(basket.report.status, "added");
    assert.equal(basket.taps, 1);
    assert.ok(basket.ms >= until + 2_000, `added at ${basket.ms}`);
  }
});

test("a place in JioMart's header that the set-up's rule doesn't know costs the wait, not the answer", async (t) => {
  for (const cards of [undefined, 1_000]) {
    const options = (): Play => ({
      provider: "jiomart",
      header: (ms) => (ms < 1_000 ? asks : "Example Park"),
      cards,
    });
    const search = await read(t, options());
    assert.equal(search.report.page, "ok");
    assert.equal(search.report.candidates.length, 1);
    assert.equal(search.away, false);
    assert.ok(search.ms >= 5_000 && search.ms <= 7_000, `${search.ms}`);
    const basket = await read(t, { ...options(), add: atJiomart });
    assert.equal(basket.report.status, "added");
    assert.deepEqual([basket.taps, basket.away], [1, false]);
    assert.ok(basket.ms >= 7_000, `${basket.ms}`);
  }
  // The user's area by its name alone is known, and costs nothing more.
  const known = await read(t, {
    provider: "jiomart",
    header: (ms) => (ms < 1_000 ? asks : "Sample Nagar"),
    cards: 1_000,
  });
  assert.equal(known.report.candidates.length, 1);
  assert.ok(known.ms < 4_000, `${known.ms}`);
});

test("another place that JioMart's header shows after its question still counts", async (t) => {
  for (const cards of [500, Infinity]) {
    const options = (): Play => ({
      provider: "jiomart",
      header: (ms) => (ms < 1_000 ? asks : other),
      cards,
    });
    const search = await read(t, options());
    assert.equal(search.away, true);
    assert.deepEqual(search.report.candidates, []);
    const basket = await read(t, { ...options(), add: atJiomart });
    assert.equal(basket.away, true);
    assert.equal(basket.report.reason, "another_place");
    assert.equal(basket.taps, 0);
    assert.ok(basket.ms <= 5_500, `${basket.ms}`);
  }
});

test("JioMart's default place over a page still without products doesn't mark the store as elsewhere", async (t) => {
  for (const until of [1_000, 2_500, 4_500])
    for (const cards of [until, until + 1_000]) {
      const { away, report, taps } = await read(t, {
        provider: "jiomart",
        header: (ms) => (ms < until ? other : ours),
        cards,
        add: atJiomart,
      });
      const name = `place at ${until} ms, products at ${cards} ms`;
      assert.equal(report.status, "added", name);
      assert.deepEqual([taps, away], [1, false], name);
    }
  // One that stays is another place. With products under it that is as sure as before after two seconds.
  for (const [cards, latest] of [
    [undefined, 2_500],
    [1_000, 2_500],
    [Infinity, 5_500],
  ] as const) {
    const { away, report, taps, ms } = await read(t, {
      provider: "jiomart",
      header: () => other,
      cards,
      add: atJiomart,
    });
    assert.equal(away, true);
    assert.equal(report.reason, "another_place");
    assert.equal(taps, 0);
    assert.ok(ms <= latest, `products at ${cards} ms: ${ms}`);
  }
});

for (const [what, options] of [
  [
    "behind Blinkit's advert for its app",
    {
      marked:
        "<p>Get the blinkit app</p> <p>Download the app now</p> <p>Continue on web</p>",
    },
  ],
  [
    "from Blinkit's own answer",
    {
      main: "<p>Free delivery above ₹199</p>",
      listing: listingRows("blinkit", blinkitAnswer),
    },
  ],
] as const)
  test(`prices ${what} count under the user's place only`, async (t) => {
    const provider = "blinkit";
    const line = (place: string) => () =>
      `<div>Delivery in 8 minutes</div><div>${place}</div>`;
    const right = await read(t, { provider, header: line(ours), ...options });
    assert.equal(right.away, false);
    assert.equal(right.report.candidates.length, 1);
    const wrong = await read(t, { provider, header: line(other), ...options });
    assert.equal(wrong.away, true);
    assert.deepEqual(wrong.report.candidates, []);
    assert.doesNotMatch(wrong.text, /Example Park|500001/);
  });

test("an answer of Blinkit's that came under another place gives no price once the header shows the user's", async (t) => {
  const run = await read(t, {
    provider: "blinkit",
    header: (ms) =>
      `<div>Delivery in 8 minutes</div><div>${ms < 5_000 ? other : ours}</div>`,
    main: "<p>Free delivery above ₹199</p>",
    listing: listingRows("blinkit", blinkitAnswer),
  });
  assert.equal(run.away, false);
  assert.deepEqual(run.report.candidates, []);
});

test("a second, hidden place bar behind Blinkit's advert lets no other place's prices through", async (t) => {
  const bar = (place: string) =>
    `<div>Delivery in 8 minutes</div><div>${place}</div>`;
  for (const [place, count] of [
    [other, 0],
    [ours, 1],
  ] as const) {
    const run = await read(t, {
      provider: "blinkit",
      header: () => bar(place),
      marked:
        "<p>Get the blinkit app</p> <p>Download the app now</p> <p>Continue on web</p>",
      main: `<div hidden ${headers.blinkit}>${bar(ours)}</div>${cards.blinkit}`,
    });
    assert.equal(run.away, !count, place);
    assert.equal(run.report.candidates.length, count, place);
  }
});
