import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readShopLink,
  SHOP_LINK_TEXT_MAX,
  type ShopLinkRead,
} from "../dist/links.js";

const amazon = {
  status: "product",
  store: "amazon",
  productId: "B08TV2P1N8",
  url: "https://www.amazon.in/dp/B08TV2P1N8",
  size: null,
  colour: null,
} as const;

const flipkart = {
  status: "product",
  store: "flipkart",
  productId: "ACCH85X8SABT94JF",
  url: "https://www.flipkart.com/product/p/itm?pid=ACCH85X8SABT94JF",
  size: null,
  colour: null,
} as const;

const meesho = {
  status: "product",
  store: "meesho",
  productId: "16k0na",
  url: "https://www.meesho.com/s/p/16k0na",
  size: null,
  colour: null,
} as const;

const myntra = {
  status: "product",
  store: "myntra",
  productId: "12904100",
  url: "https://www.myntra.com/12904100",
  size: null,
  colour: null,
} as const;

/** Each row is a link shape. `seen` was in a 2026-12-22 or archive capture; `assumed` was not. */
const shapes: {
  name: string;
  evidence: "seen" | "assumed";
  text: string;
  want: ShopLinkRead;
}[] = [
  {
    name: "Amazon /dp/{ASIN}",
    evidence: "seen",
    text: "https://www.amazon.in/dp/B08TV2P1N8",
    want: amazon,
  },
  {
    name: "Amazon slug /dp/{ASIN}/ref= with tracking",
    evidence: "seen",
    text: "https://www.amazon.in/boAt-Rockerz/dp/B08TV2P1N8/ref=mp_s_a_1_2?dib=x&tag=x-21",
    want: amazon,
  },
  {
    name: "Amazon bare host /dp/",
    evidence: "assumed",
    text: "https://amazon.in/dp/B08TV2P1N8",
    want: amazon,
  },
  {
    name: "Amazon mobile host",
    evidence: "assumed",
    text: "https://m.amazon.in/dp/B08TV2P1N8",
    want: amazon,
  },
  {
    name: "Amazon /gp/product/{ASIN}",
    evidence: "assumed",
    text: "https://www.amazon.in/gp/product/B08TV2P1N8?psc=1",
    want: amazon,
  },
  {
    name: "Amazon /gp/aw/d/{ASIN}",
    evidence: "assumed",
    text: "https://www.amazon.in/gp/aw/d/B08TV2P1N8",
    want: amazon,
  },
  {
    name: "Amazon app share: title plus link",
    evidence: "assumed",
    text: "boAt Rockerz 255 Pro+\nhttps://www.amazon.in/dp/B08TV2P1N8?ref=share",
    want: amazon,
  },
  {
    name: "Amazon short amzn.in/d/",
    evidence: "assumed",
    text: "https://amzn.in/d/abc123XYZ?tag=x-21",
    want: {
      status: "needs-opening",
      store: "amazon",
      url: "https://amzn.in/d/abc123XYZ",
    },
  },
  {
    name: "Amazon short amzn.to",
    evidence: "assumed",
    text: "https://amzn.to/3abcDEF",
    want: {
      status: "needs-opening",
      store: "amazon",
      url: "https://amzn.to/3abcDEF",
    },
  },
  {
    name: "Flipkart /{slug}/p/itm…?pid=",
    evidence: "seen",
    text: "https://www.flipkart.com/triggr-ultrabuds-n3-crisp-calling-50h-playtime-13mm-drivers-bassxpand-bluetooth/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF&lid=LSTACCH85X8SABT94JF86PHSC",
    want: flipkart,
  },
  {
    name: "Flipkart bare host",
    evidence: "assumed",
    text: "https://flipkart.com/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF",
    want: flipkart,
  },
  {
    name: "Flipkart mobile host",
    evidence: "assumed",
    text: "https://m.flipkart.com/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF",
    want: flipkart,
  },
  {
    name: "Flipkart dl.flipkart.com/dl/ product with pid",
    evidence: "assumed",
    text: "https://dl.flipkart.com/dl/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF&affid=x",
    want: flipkart,
  },
  {
    name: "Flipkart short dl.flipkart.com/s/",
    evidence: "assumed",
    text: "https://dl.flipkart.com/s/abc123?affid=x",
    want: {
      status: "needs-opening",
      store: "flipkart",
      url: "https://dl.flipkart.com/s/abc123",
    },
  },
  {
    name: "Flipkart short dl.flipkart.com/dl/ without pid",
    evidence: "assumed",
    text: "https://dl.flipkart.com/dl/x/p/itm944ef0ae9d17a",
    want: {
      status: "needs-opening",
      store: "flipkart",
      url: "https://dl.flipkart.com/dl/x/p/itm944ef0ae9d17a",
    },
  },
  {
    name: "Flipkart short fkrt.it",
    evidence: "assumed",
    text: "https://fkrt.it/abcdEF",
    want: {
      status: "needs-opening",
      store: "flipkart",
      url: "https://fkrt.it/abcdEF",
    },
  },
  {
    name: "Meesho /{slug}/p/{id}",
    evidence: "seen",
    text: "https://www.meesho.com/kurti/p/16k0na",
    want: meesho,
  },
  {
    name: "Meesho /s/p/{id} with tracking",
    evidence: "seen",
    text: "https://www.meesho.com/s/p/16k0na?utm_source=s",
    want: meesho,
  },
  {
    name: "Myntra /{category}/{brand}/{slug}/{styleId}/buy",
    evidence: "seen",
    text: "https://www.myntra.com/tshirts/roadster/some-slug/12904100/buy?utm_source=share",
    want: myntra,
  },
  {
    name: "Myntra /{styleId}",
    evidence: "assumed",
    text: "https://www.myntra.com/12904100",
    want: myntra,
  },
];

test("link shapes: shop, rebuilt url, seen or assumed", () => {
  for (const row of shapes) {
    assert.ok(row.evidence === "seen" || row.evidence === "assumed", row.name);
    assert.deepEqual(readShopLink(row.text), row.want, row.name);
  }
});

test("the same product twice, with different tracking, is one product", () => {
  assert.deepEqual(
    readShopLink(
      "https://www.amazon.in/dp/B08TV2P1N8?tag=a-21 https://amazon.in/gp/product/B08TV2P1N8?psc=1",
    ),
    amazon,
  );
});

test("two different product links are reported, not chosen", () => {
  assert.deepEqual(
    readShopLink(
      "https://www.amazon.in/dp/B08TV2P1N8 and https://www.myntra.com/12904100",
    ),
    { status: "multiple" },
  );
});

test("two different short links are reported, not chosen", () => {
  assert.deepEqual(
    readShopLink("https://amzn.in/d/aaa111 https://amzn.in/d/bbb222"),
    { status: "multiple" },
  );
});

test("a known product wins over a short link in the same paste", () => {
  assert.deepEqual(
    readShopLink(
      "https://www.amazon.in/dp/B08TV2P1N8 https://amzn.in/d/abc123XYZ",
    ),
    amazon,
  );
});

test("hostile and look-alike links are refused", () => {
  const refused = [
    "https://amazon.in.evil.com/dp/B08TV2P1N8",
    "https://evil.com/amazon.in/dp/B08TV2P1N8",
    "https://evil.com/?next=https://www.amazon.in/dp/B08TV2P1N8",
    "https://user:pass@www.amazon.in/dp/B08TV2P1N8",
    "https://www.amazon.in:444/dp/B08TV2P1N8",
    "http://www.amazon.in/dp/B08TV2P1N8",
    "https://www.amazon.com/dp/B08TV2P1N8",
    "https://www.amazon.in/s?k=boat",
    "https://www.flipkart.com/search?q=x&pid=ACCH85X8SABT94JF",
    "https://www.flipkart.com/x/p/itm944ef0ae9d17a",
    "https://www.flipkart.com/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF&marketplace=HYPERLOCAL",
    "https://www.flipkart.com/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF&marketplace=FLIPKART&marketplace=HYPERLOCAL",
    "https://www.amazon.in/dp/B08TV2P1N8/dp/B00OTHERID",
    "https://www.amazon.in/dp/B08TV2P1N8/../gp/product/B09V3KXJPB",
    "https://www.amazon.in/dp/B08TV2P1N8/%2e%2e/gp/product/B09V3KXJPB",
    "https://www.amazon.in/fresh/dp/B08TV2P1N8",
    "https://www.amazon.in/amazon-fresh/dp/B08TV2P1N8",
    "https://www.amazon.in/prime-now/dp/B08TV2P1N8",
    "https://www.amazon.in/whole-foods/dp/B08TV2P1N8",
    "https://www.amazon.in/tez/dp/B08TV2P1N8",
    "https://www.myntra.com/men-tshirts",
    // myntr.it was not named as seen or assumed in the first tests or PR text.
    "https://myntr.it/abc123",
    "https://bit.ly/abc123",
    "javascript:void(location='https://www.amazon.in/dp/B08TV2P1N8')",
    "javascript:location.href='https://www.amazon.in/dp/B08TV2P1N8'",
    "intent:https://www.amazon.in/dp/B08TV2P1N8",
    "https://dl.flipkart.com/dl/login",
    "https://аmazon.in/dp/B08TV2P1N8",
    "https://xn--mazon-yvc.in/dp/B08TV2P1N8",
    "https://www.amazon.in/dp/B08TV2P1N8\u200e",
    "https://www.amazon.in/dp/B08TV2P1N8\u0000",
    "title\u202ehttps://www.amazon.in/dp/B08TV2P1N8",
    "not a link",
    "",
  ];
  for (const text of refused) {
    assert.deepEqual(readShopLink(text), { status: "unsupported" }, text);
  }
});

test("size and colour stay null when the link does not prove them", () => {
  const row = readShopLink(
    "https://www.myntra.com/12904100?size=M&colour=Green",
  );
  assert.equal(row.status, "product");
  if (row.status === "product") {
    assert.equal(row.size, null);
    assert.equal(row.colour, null);
  }
});

test("the rebuilt url keeps no tracking, slug or pasted host", () => {
  const row = readShopLink(
    "https://www.amazon.in/Some-Title/dp/B08TV2P1N8/ref=sr_1_1?keywords=secret&tag=aff-21",
  );
  assert.equal(row.status, "product");
  if (row.status === "product") {
    assert.equal(row.url, "https://www.amazon.in/dp/B08TV2P1N8");
    assert.equal(row.url.includes("secret"), false);
    assert.equal(row.url.includes("Some-Title"), false);
    assert.equal(row.url.includes("tag="), false);
  }
});

test("no input throws, and oversize text is refused", () => {
  const junk: unknown[] = [
    null,
    undefined,
    12,
    {},
    [],
    "https://",
    "https://[",
    `https://www.amazon.in/dp/${"A".repeat(3000)}`,
    "x".repeat(SHOP_LINK_TEXT_MAX + 1),
    `${"https://evil.test/x ".repeat(20)}https://www.amazon.in/dp/B08TV2P1N8`,
  ];
  for (const value of junk) {
    assert.doesNotThrow(() => readShopLink(value));
    const row = readShopLink(value);
    assert.ok(
      row.status === "unsupported" ||
        row.status === "product" ||
        row.status === "multiple" ||
        row.status === "needs-opening",
    );
  }
  assert.deepEqual(
    readShopLink(
      `${"https://evil.test/x ".repeat(20)}https://www.amazon.in/dp/B08TV2P1N8`,
    ),
    amazon,
  );
  assert.deepEqual(readShopLink("x".repeat(SHOP_LINK_TEXT_MAX + 1)), {
    status: "unsupported",
  });
});

test("a Flipkart link with a single FLIPKART marketplace still reads", () => {
  assert.deepEqual(
    readShopLink(
      "https://www.flipkart.com/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF&marketplace=FLIPKART",
    ),
    flipkart,
  );
});

test("a no-break space or BOM next to the address still reads", () => {
  assert.deepEqual(
    readShopLink("\u00a0https://www.amazon.in/dp/B08TV2P1N8"),
    amazon,
  );
  assert.deepEqual(
    readShopLink("https://www.amazon.in/dp/B08TV2P1N8\u00a0"),
    amazon,
  );
  assert.deepEqual(
    readShopLink("\ufeffhttps://www.amazon.in/dp/B08TV2P1N8"),
    amazon,
  );
});

test("a long paste of urls stays bounded", () => {
  const text = `${"https://evil.test/no ".repeat(200)}`.slice(
    0,
    SHOP_LINK_TEXT_MAX,
  );
  assert.equal(text.length, SHOP_LINK_TEXT_MAX);
  assert.deepEqual(readShopLink(text), { status: "unsupported" });
});

const item =
  "https://www.flipkart.com/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF";
const dl =
  "https://dl.flipkart.com/dl/x/p/itm944ef0ae9d17a?pid=ACCH85X8SABT94JF";

test("session ids, language prefixes and the reader's own address read", () => {
  const rows: [string, ShopLinkRead][] = [
    [
      "https://www.amazon.in/boAt-Rockerz/dp/B08TV2P1N8/ref=sr_1_3/262-4543210-1234567?keywords=x",
      amazon,
    ],
    [
      "https://www.amazon.in/dp/B08TV2P1N8/ref=pd_bxgy_d_sccl_1/257-1234567-7654321?psc=1",
      amazon,
    ],
    [
      "https://www.amazon.in/gp/product/B08TV2P1N8/ref=ox_sc_act_title_1/257-1234567-7654321",
      amazon,
    ],
    ["https://www.amazon.in/-/hi/dp/B08TV2P1N8", amazon],
    [
      "https://www.amazon.in/-/en/boAt-Rockerz/dp/B08TV2P1N8/ref=sr_1_1",
      amazon,
    ],
    [flipkart.url, flipkart],
    [
      "https://dl.flipkart.com/dl/product/p/itme?pid=ACCH85X8SABT94JF",
      flipkart,
    ],
    ["see http://example.com and https://www.amazon.in/dp/B08TV2P1N8", amazon],
    [
      "Box File: A4 https://amzn.in/d/abc123",
      {
        status: "needs-opening",
        store: "amazon",
        url: "https://amzn.in/d/abc123",
      },
    ],
    [
      "https://www.amazon.in/dp/B08TV2P1N8 file: https://www.amazon.in/dp/B09V3KXJPB",
      { status: "multiple" },
    ],
    // İ grows when lowercased; both links must still be seen.
    [
      `${"İ".repeat(4)} https://www.amazon.in/dp/B08TV2P1N8 https://www.myntra.com/12904100`,
      { status: "multiple" },
    ],
  ];
  for (const [text, want] of rows) {
    assert.deepEqual(readShopLink(text), want, text);
  }
});

test("links that may open another store or product are refused", () => {
  const refused = [
    `${dl}&marketplace=HYPERLOCAL`,
    `${dl}&pid=ACCH85X8SABT94JG`,
    `${dl}&marketplace=FLIPKART&marketplace=HYPERLOCAL`,
    "https://dl.flipkart.com/s/abc123?marketplace=HYPERLOCAL",
    "https://fkrt.it/abcdEF?Marketplace=HYPERLOCAL",
    `${item}&otracker=a|b&marketplace=HYPERLOCAL`,
    `${item}\\&marketplace=HYPERLOCAL`,
    `${item}&Marketplace=HYPERLOCAL`,
    `${item}&amp;marketplace=HYPERLOCAL`,
    `${item}&amp;pid=ACCH85X8SABT94JG`,
    "https://www.amazon.in/dp/B08TV2P1N8\\..\\..\\dp\\B09V3KXJPB",
    "https://www.amazon.in/dp/B08TV2P1N8?almBrandId=ctnow&fpw=alm",
    "https://www.amazon.in/dp/B08TV2P1N8?ALMBRANDID=x",
    "https://www.amazon.in/dp/B08TV2P1N8?fpw=ALM",
    "https://www.amazon.in/dp/B08TV2P1N8?i=nowstore",
    "https://amzn.in/d/abc123?almBrandId=x",
    "https://www.amazon.in/alm/dp/B08TV2P1N8",
    "https://www.amazon.in/%66resh/dp/B08TV2P1N8",
    "https://www.amazon.in/x%2Ffresh/dp/B08TV2P1N8",
    "https://www.amazon.in/-/hi/fresh/dp/B08TV2P1N8",
    "https://www.amazon.in/Great..Deal/dp/B08TV2P1N8",
    "https://www.amazon.in/dp/B08TV2P1N8/ref=x/262-4543210-1234567/dp",
  ];
  for (const text of refused) {
    assert.deepEqual(readShopLink(text), { status: "unsupported" }, text);
  }
});
