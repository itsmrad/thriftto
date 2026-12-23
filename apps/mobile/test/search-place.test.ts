import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { ELSEWHERE, nowListing, STILL_LOADING, unpriced } from "../bridge.ts";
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
  area?: (typeof place & { signedIn?: true }) | undefined;
  /** Stands in the header beside the place. */
  account?: string;
  /** The basket script instead of the reader. */
  add?: object;
  settle?: number;
  /** From this moment a check stands on the page. */
  captcha?: number;
  /** Until this moment only placeholders stand where the products come. */
  cards?: number | undefined;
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
    `<html><body><header>${options.account ?? ""}<div id="chip" ${headers[provider]}></div></header><main>${cards[provider]}</main></body></html>`,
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
  let checked = false;
  const main = document.querySelector("main");
  assert.ok(main);
  if (options.cards) main.innerHTML = "<div><div></div><div></div></div>";
  const draw = () => {
    if (options.cards && Date.now() - start >= options.cards) {
      options.cards = undefined;
      main.innerHTML = cards[provider];
    }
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

test("for a signed-in Amazon user the search page says whether its header shows exactly our PIN", async (t) => {
  const provider = "amazon-now";
  const name = '<a id="nav-logobar-greeting">Zorblax ›</a>';
  const signIn = '<a id="nav-logobar-greeting">Sign in ›</a>';
  const signedIn = { ...place, signedIn: true as const };
  const seen = async (options: Omit<Play, "provider">) => {
    const { report, text } = await read(t, { provider, ...options });
    assert.equal(report.candidates.length, 1);
    assert.doesNotMatch(text, /zorblax|Nagar/i);
    return report.pinSeen;
  };
  // The app knows it, or only the page does.
  for (const who of [
    { area: signedIn },
    { account: name },
    { area: signedIn, account: signIn },
  ]) {
    for (const header of ["Deliver to 560001", ours, "Zorblax - 560001"])
      assert.equal(await seen({ ...who, header: () => header }), true, header);
    for (const header of [
      undefined,
      "",
      "Zorblax - Bengaluru",
      // The area and its city are no PIN.
      "Sample Nagar, Bengaluru",
      "560001 or 560002",
    ])
      assert.equal(
        await seen({ ...who, header: () => header }),
        undefined,
        header,
      );
    // A header that is drawn a little after the prices is waited for.
    assert.equal(
      await seen({ ...who, header: (ms) => (ms < 2_500 ? undefined : ours) }),
      true,
    );
  }
  // For a guest nothing changes, neither the answer nor its time.
  for (const header of [() => ours, () => undefined])
    for (const account of ["", signIn]) {
      const guest = await read(t, { provider, header, account });
      assert.equal("pinSeen" in guest.report, false);
      assert.ok(guest.ms < 3_000, `${guest.ms}`);
    }
  // Nor at another store.
  const zepto = await read(t, {
    provider: "zepto",
    header: () => ours,
    area: signedIn,
  });
  assert.equal("pinSeen" in zepto.report, false);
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
  for (const from of [300, 500, 1_500]) {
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
