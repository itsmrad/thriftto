import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { cartDebugScript, cartScript } from "../capture.bundle.ts";
import { layout } from "./layout.ts";

const id = "2a231315-2b07-4de0-af4a-3a4f9c48ad01";
const zepto = {
  href: "https://www.zepto.com/search?query=milk",
  params: { productId: id, label: "Milk", pack: "500 ml", priceInr: "27" },
  html: `<a data-testid="product-card" href="/pn/milk/pvid/${id}" box="20 60 200 100"><div><span box="20 60 40 20">Milk</span><span box="60 60 40 20">500 ml</span><span box="100 60 40 20">₹27</span><button box="20 90 40 40">ADD</button></div></a>`,
  stepper:
    '<div box="20 90 90 40"><button aria-label="Decrease quantity" box="20 90 30 40"></button><span box="50 90 30 40">1</span><button aria-label="Increase quantity" box="80 90 30 40"></button></div>',
};
const url = `https://www.zepto.com/pn/milk/pvid/${id}`;
const product = {
  href: url,
  params: { productId: id, pack: "500 ml", priceInr: "27" },
  html: `<script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    name: "Milk 500 ml",
    url,
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price: "27",
      availability: "https://schema.org/InStock",
    },
  })}</script><section data-product-id="${id}" box="20 60 200 100"><span box="20 60 40 20">500 ml</span><span box="60 60 40 20">₹27</span><div><button box="20 90 40 40">ADD</button></div></section>`,
  stepper: zepto.stepper,
};

/** Adds one product. `tapped` runs at each tap, `tick` at each step of the clock, `heard` at each message. */
async function add(
  page: { href: string; params: object; html: string; stepper: string },
  options: {
    before?: string;
    quantity?: number;
    debug?: boolean;
    /** How long the page was open when the script came. */
    opened?: number;
    tapped?: (document: Document) => void;
    tick?: (document: Document, sinceTap: number) => void;
    heard?: (document: Document, message: Record<string, unknown>) => void;
  },
) {
  const screen = layout(page.html + (options.before ?? ""));
  const document = screen.document as unknown as Document;
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  let now = 0;
  let first: number | undefined;
  let taps = 0;
  document.addEventListener("click", (event) => {
    taps++;
    first ??= now;
    const el = event.target as HTMLElement;
    if (/^add/i.test(el.textContent)) el.outerHTML = page.stepper;
    else {
      const count = el.parentElement?.querySelector("span");
      const step = el.matches('[aria-label^="Inc"]') ? 1 : -1;
      if (count) count.textContent = `${Number(count.textContent) + step}`;
    }
    options.tapped?.(document);
  });
  const result = await new Promise<Record<string, unknown>>((resolve) => {
    runInNewContext(options.debug ? cartDebugScript : cartScript, {
      ...screen,
      URL,
      URLSearchParams,
      Date: { now: () => now },
      performance: {
        now: () => (options.opened ?? 0) + now,
        getEntriesByType: () => [],
      },
      setTimeout: (fn: () => void, ms: number) => {
        now += ms;
        if (first !== undefined) options.tick?.(document, now - first);
        queueMicrotask(fn);
      },
      location: { href: page.href, pathname: new URL(page.href).pathname },
      addEventListener: (_: string, fn: () => void) => queueMicrotask(fn),
      window: {
        __thrifttoCart: { quantity: 1, ...page.params, ...options },
        ReactNativeWebView: {
          postMessage: (raw: string) => {
            const message = JSON.parse(raw);
            options.heard?.(document, message);
            if (
              message.type === "thriftto-cart" &&
              message.status !== "progress"
            )
              resolve(message);
          },
        },
      },
    });
  });
  return { taps, added: result.added, status: result.status };
}
const append = (document: Document, html: string) =>
  document.body.insertAdjacentHTML("beforeend", html);
const bar = (box: string) =>
  `<div role="dialog" id="bar" box="${box}" style="position:fixed">Enter phone <input inputmode="numeric"></div>`;
const low = "0 720 400 80";
const offer =
  '<div role="dialog" box="0 320 400 480" style="position:fixed;background-color:rgb(255, 255, 255)">Get the app</div>';

test("the pages of this file add their product when nothing is in the way", async () => {
  for (const page of [zepto, product])
    assert.deepEqual(await add(page, {}), {
      taps: 1,
      added: 1,
      status: "added",
    });
  assert.deepEqual(await add(product, { quantity: 2 }), {
    taps: 2,
    added: 2,
    status: "added",
  });
});

test("a sheet our tap opens wants something first, however little of the page it covers", async () => {
  // There before the tap it is only a bar.
  assert.equal((await add(zepto, { before: bar(low) })).status, "added");
  assert.deepEqual(
    await add(zepto, { tapped: (page) => append(page, bar(low)) }),
    { taps: 1, added: 0, status: "failed" },
  );
});

test("a sheet that waits off the screen after our tap is no question", async () => {
  for (const box of ["0 800 400 400", "-400 0 400 800", "400 0 400 800"])
    assert.equal(
      (await add(zepto, { tapped: (page) => append(page, bar(box)) })).status,
      "added",
      box,
    );
});

test("a sheet that moves onto the stepper voids what it shows", async () => {
  assert.deepEqual(
    await add(zepto, {
      before: bar(low),
      tapped: (page) =>
        page.getElementById("bar")?.setAttribute("box", "10 80 120 60"),
    }),
    { taps: 1, added: 0, status: "failed" },
  );
});

test("the page is read again before each further tap", async () => {
  assert.deepEqual(
    await add(product, {
      quantity: 2,
      heard: (page, { status }) => {
        if (status === "progress") append(page, "<p>Access denied</p>");
      },
    }),
    { taps: 1, added: 1, status: "attention" },
    "a refusal by the store is told as one",
  );
});

test("a sheet that comes up between two units stops the second, though it only offers the app", async () => {
  assert.deepEqual(
    await add(product, {
      quantity: 2,
      heard: (page, { status }) => {
        if (status === "progress") append(page, offer);
      },
    }),
    { taps: 1, added: 1, status: "failed" },
  );
});

test("Blinkit: two after one tap are told, and never followed by a second tap", async () => {
  const saved = readFileSync(
    new URL(
      "../../../packages/capture/test/fixtures/blinkit-product.html",
      import.meta.url,
    ),
    "utf8",
  );
  const link = /<link rel="canonical" href="([^"]+)"[^>]*>/.exec(saved);
  assert.ok(link?.[1]);
  const total = (count: number, price: number) =>
    `<a href="/cart" box="0 760 400 40">View cart · ${count} items · ₹${price}</a>`;
  const blinkit = {
    href: link[1],
    params: { productId: "561270", pack: "1 l", priceInr: "61" },
    html: `${link[0]}${saved.match(/<script[\s\S]*?<\/script>/g)?.join("")}<div data-pf="" box="0 60 400 300"><div data-pf=""><div>1 ltr</div><div><span>₹61</span></div><div><div data-pf="">(Inclusive of all taxes)</div></div></div><div><div role="button" data-pf="" box="20 200 80 40"><div>Add to cart</div></div></div></div>${total(2, 90)}`,
    // One tap, two units: the store counted it twice.
    stepper:
      '<div box="20 200 90 40"><button aria-label="Decrease quantity" box="20 200 30 40">−</button><span box="50 200 30 40">2</span><button aria-label="Increase quantity" box="80 200 30 40">+</button></div>',
  };
  const recount = (page: Document) => {
    const count = Number(page.querySelector("span[box]")?.textContent);
    const bar = page.querySelector("a");
    if (bar) bar.outerHTML = total(2 + count, 90 + 61 * count);
  };
  const run = (options: Partial<Parameters<typeof add>[1]>) =>
    add(blinkit, { tapped: recount, ...options });
  assert.deepEqual(await run({}), { taps: 1, added: 0, status: "failed" });
  assert.deepEqual(
    await run({
      tapped: (page) => {
        recount(page);
        append(page, offer);
      },
    }),
    { taps: 1, added: 0, status: "failed" },
    "a sheet over it",
  );
});

/** Made up, with the build of a real card: an icon without a name stands beside the pack, and "Add" in a group. */
const basket = {
  href: "https://www.bigbasket.com/ps/?q=milk",
  params: { productId: "123", label: "Milk", pack: "500 ml", priceInr: "27" },
  html: '<div id="app" box="0 0 400 800"><main><ul><li box="20 60 200 140"><div><a href="/pd/123/milk/" box="20 60 60 40">Milk</a></div><div>10 mins</div><div><p box="80 60 40 20">500 ml</p><button box="120 60 20 20"></button></div><div><span box="20 100 40 20">₹27</span><s box="60 100 40 20">₹29</s></div><div role="group" box="20 130 90 40"><button box="20 130 90 40"><p>Add</p></button></div></li></ul></main></div>',
  stepper:
    '<button aria-label="Decrease quantity" box="20 130 30 40"></button><span box="50 130 30 40">1</span><button aria-label="Increase quantity" box="80 130 30 40"></button>',
};
const appAdvert =
  '<div id="advert"><div box="0 0 400 800" style="position:fixed;background-color:rgba(0, 0, 0, 0.5)"></div><div box="0 0 400 800" style="position:fixed"><section role="dialog" aria-modal="true" box="0 500 400 300" style="background-color:rgb(255, 255, 255)"><button aria-label="Close" box="360 510 30 30"></button><p box="20 540 300 30">Get the bigbasket app for Better experience</p><button box="20 600 300 40">Download App now</button><button box="20 660 300 40">Continue with web</button></section></div></div>';
/** BigBasket's advert comes, and marks the page behind it as hidden from screen readers. */
const cover = (page: Document, advert = appAdvert) => {
  if (page.querySelector("#advert")) return;
  page.querySelector("#app")?.setAttribute("aria-hidden", "true");
  append(page, advert);
};

/** After the advert came, 1.9 s after the press, `then` changes the page behind it. */
const behind = (
  then: (page: Document) => void = () => {},
  advert = appAdvert,
  page: Parameters<typeof add>[0] = basket,
) =>
  add(page, {
    tick: (document, ms) => {
      if (ms < 1900 || document.querySelector("#advert")) return;
      cover(document, advert);
      then(document);
    },
  });
const inCart = { taps: 1, added: 1, status: "added" };
const inDoubt = { taps: 1, added: 0, status: "failed" };

test("BigBasket's own count is read behind the advert for its app, which marks the page as hidden", async () => {
  assert.deepEqual(await add(basket, {}), inCart);
  for (const at of [0, 1900, 5900])
    assert.deepEqual(
      await add(basket, {
        tick: (page, ms) => {
          if (ms >= at) cover(page);
        },
      }),
      inCart,
      `${at}`,
    );
});

test("behind BigBasket's advert only its count for our product, pack and price confirms, and it must stay", async () => {
  const text = (page: Document, from: string, to: string) => {
    const app = page.querySelector("#app");
    assert.ok(app);
    assert.ok(app.innerHTML.includes(from), from);
    app.innerHTML = app.innerHTML.replace(from, to);
  };
  for (const [name, then] of Object.entries<(page: Document) => void>({
    "Add is back": (page) => {
      const group = page.querySelector("[role=group]");
      if (group) group.innerHTML = '<button box="20 130 90 40">Add</button>';
    },
    "no count": (page) => text(page, ">1<", "><"),
    "a count on another card only": (page) => {
      const card = page.querySelector("li");
      card?.insertAdjacentHTML(
        "afterend",
        card.outerHTML.replaceAll("/pd/123/", "/pd/124/"),
      );
      const group = card?.querySelector("[role=group]");
      if (group) group.innerHTML = "";
    },
    "another count": (page) => text(page, ">1<", ">2<"),
    "another product": (page) => text(page, "/pd/123/", "/pd/124/"),
    "another pack": (page) => text(page, "500 ml", "1 l"),
    "another price": (page) => text(page, "₹27", "₹28"),
    "a refusal": (page) =>
      page
        .querySelector("#app")
        ?.insertAdjacentHTML(
          "beforeend",
          '<div role="alert">Unable to add</div>',
        ),
    "a basket that loads": (page) =>
      page
        .querySelector("#app")
        ?.insertAdjacentHTML(
          "beforeend",
          '<a href="/basket/"><i class="skeleton"></i></a>',
        ),
    "a hidden card": (page) =>
      page.querySelector("li")?.setAttribute("aria-hidden", "true"),
    "a second window behind it": (page) =>
      page
        .querySelector("#app")
        ?.insertAdjacentHTML(
          "beforeend",
          '<div role="dialog">Pick a slot</div>',
        ),
    "a second window beside it": (page) =>
      append(
        page,
        '<div aria-hidden="true"><div role="dialog">Pick a slot</div></div>',
      ),
  }))
    assert.deepEqual(await behind(then), inDoubt, name);
});

test("no other window is looked past, and nothing is pressed under BigBasket's advert", async () => {
  for (const [from, to] of [
    ["Get the bigbasket app", "Get the new app"],
    ["Continue with web", "Continue"],
    ["Continue with web", "Continue with web</button><input><button>"],
    // The advert's words with something else that wants the user.
    ["Download App now", "Sign in with your phone number"],
    ["Download App now", "Select your delivery location"],
    ["Download App now", "We do not deliver here"],
  ] as const)
    assert.deepEqual(
      await behind(undefined, appAdvert.replace(from, to)),
      inDoubt,
      to,
    );
  for (const words of [
    "Sign in to continue",
    "We don't deliver here",
    "Select your delivery location",
    "Verify you are human",
    "Something new",
  ]) {
    const { status, taps, added } = await behind(
      undefined,
      `<div id="advert" role="dialog" aria-modal="true" box="0 500 400 300" style="position:fixed;background-color:rgb(255, 255, 255)">${words}<button>Close</button></div>`,
    );
    assert.notEqual(status, "added", words);
    assert.deepEqual([taps, added], [1, 0], words);
  }
  const { html } = basket;
  // One that stood there before is not ours.
  const had = html.replace(
    /<button[^>]*><p>Add<\/p><\/button>/,
    basket.stepper,
  );
  assert.notEqual(had, html);
  assert.equal((await add({ ...basket, html: had }, {})).taps, 0);
  const under = {
    ...basket,
    html: html.replace("<div", '<div aria-hidden="true"') + appAdvert,
  };
  assert.deepEqual(await add(under, {}), {
    taps: 0,
    added: 0,
    status: "failed",
  });
});

const sheet = (attrs: string, box: string, words: string) =>
  `<div ${attrs} box="${box}" style="position:fixed;background-color:rgb(255, 255, 255)">${words}</div>`;
const place =
  "Allow bigbasket to detect the current location of this device<button>Allow</button>";
const most = "0 200 400 600";
const words =
  '<p box="20 540 300 30">Get the bigbasket app for Better experience</p><button box="20 600 300 40">Download App now</button><button box="20 660 300 40">Continue with web</button>';
const dim =
  'box="0 0 400 800" style="position:fixed;background-color:rgba(0, 0, 0, 0.5)"';
const white = "background-color:rgb(255, 255, 255)";
/** The ways BigBasket's advert can be built: which of them is the real one hasn't been read. */
const builds = {
  "the dimmed page holds it": `<div id="advert" ${dim}><div role="dialog" box="0 500 400 300" style="${white}">${words}</div></div>`,
  "it holds the dimmed page": `<div id="advert" role="dialog" aria-modal="true"><div ${dim}></div><div box="0 500 400 300" style="position:fixed;${white}">${words}</div></div>`,
  "both side by side": `<div id="advert"><div aria-hidden="true" ${dim}></div><div role="dialog" box="0 500 400 300" style="position:fixed;${white}">${words}</div></div>`,
  "both in one placed box": `<div id="advert" box="0 0 400 800" style="position:fixed"><div aria-hidden="true" ${dim}></div><div role="dialog" box="0 500 400 300" style="${white}">${words}</div></div>`,
  "the whole screen": `<div id="advert" role="dialog" box="0 0 400 800" style="position:fixed;${white}">${words}</div>`,
  "nothing dimmed": `<div id="advert" role="dialog" box="0 500 400 300" style="position:fixed;${white}">${words}</div>`,
};

test("what stops us without BigBasket's advert stops us with it, marked as a window or not", async () => {
  for (const [name, html] of Object.entries({
    "no delivery": sheet("", most, "We do not deliver here"),
    "a sign-in": sheet("", most, "Sign in to continue"),
    "a full basket": sheet("", most, "Your basket is full"),
    "unknown words": sheet("", most, "Something new"),
    "no words": sheet("", most, ""),
    "a small window on a dimmed page":
      sheet("", "0 0 400 800", "") +
      sheet("", "50 300 300 150", "Select your slot"),
    "a place prompt": sheet('role="alertdialog"', most, place),
    "a place prompt below": sheet('role="alertdialog"', "0 450 400 350", place),
    "a password field": '<input type="password">',
    "an address gate": '<div data-testid="address-gate">Address</div>',
  })) {
    const put = (page: Document) =>
      page.querySelector("#app")?.insertAdjacentHTML("beforeend", html);
    const alone = await add(basket, {
      tick: (page, ms) => {
        if (ms >= 1900 && !page.querySelector("#was")) {
          put(page);
          append(page, '<i id="was" hidden></i>');
        }
      },
    });
    assert.deepEqual(alone, inDoubt, `${name}, no advert`);
    assert.deepEqual(await behind(put), inDoubt, `${name}, behind the advert`);
    assert.deepEqual(
      await behind((page) =>
        page
          .querySelector("#advert")
          ?.insertAdjacentHTML(
            "beforebegin",
            `<div aria-hidden="true">${html}</div>`,
          ),
      ),
      inDoubt,
      `${name}, beside the advert`,
    );
  }
  assert.deepEqual(
    await behind((page) =>
      append(page, sheet("", most, "We do not deliver here")),
    ),
    inDoubt,
    "on the advert",
  );
  assert.deepEqual(
    await behind(
      (page) =>
        page
          .querySelector("#app")
          ?.insertAdjacentHTML("beforeend", sheet("", most, "")),
      appAdvert.replace("rgba(0, 0, 0, 0.5)", "rgba(0, 0, 0, 0)"),
    ),
    inDoubt,
    "no words, and the advert dims nothing",
  );
  // A small one is a window all the same.
  assert.deepEqual(
    await behind((page) =>
      page
        .querySelector("#app")
        ?.insertAdjacentHTML(
          "beforeend",
          sheet('role="alertdialog"', "20 600 300 100", place),
        ),
    ),
    inDoubt,
  );
  assert.deepEqual(
    await behind((page) =>
      append(page, sheet('role="dialog"', "20 100 300 100", "New offers")),
    ),
    inDoubt,
    "a harmless window beside the advert",
  );
  assert.deepEqual(
    await behind((page) => append(page, appAdvert)),
    inDoubt,
    "two adverts",
  );
});

test("only one empty box beside the page is the advert's own dimming, and only if the advert brings none", async () => {
  const at = `box="${most}" style="position:fixed;${white}"`;
  const under = (html: string) => (page: Document) =>
    page.querySelector("#advert")?.insertAdjacentHTML("beforebegin", html);
  for (const [name, html] of Object.entries({
    "a frame": `<iframe ${at}></iframe>`,
    "a picture": `<img alt="Sign in" ${at}>`,
    "a drawing": `<svg ${at}></svg>`,
    "a canvas": `<canvas ${at}></canvas>`,
    "an element we don't know": `<store-sheet ${at}></store-sheet>`,
    "a named sheet": `<div aria-label="Sign in" ${at}></div>`,
    "a frame in a box": `<div ${at}><iframe></iframe></div>`,
    "buttons with icons": `<div ${at}><button aria-label="Sign in"></button></div>`,
    "digits only": `<div ${at}>1234</div>`,
  }))
    assert.deepEqual(
      await behind(under(html), builds["nothing dimmed"]),
      inDoubt,
      name,
    );
  for (const [name, advert] of Object.entries(builds))
    if (name !== "nothing dimmed")
      assert.deepEqual(
        await behind(under(sheet("", most, "")), advert),
        inDoubt,
        name,
      );
});

test("behind the advert only its own mark is looked past, and only in a list", async () => {
  const app = (page: Document) => page.querySelector("#app");
  for (const [name, then] of Object.entries<(page: Document) => void>({
    "the page is inert": (page) => app(page)?.setAttribute("inert", ""),
    "one mark holds the page and the advert": (page) => {
      app(page)?.removeAttribute("aria-hidden");
      page.body.setAttribute("aria-hidden", "true");
    },
    "such a mark around the advert's own": (page) =>
      page.body.setAttribute("aria-hidden", "true"),
  }))
    assert.deepEqual(await behind(then), inDoubt, name);
  const href = "https://www.bigbasket.com/pd/123/milk/";
  const single = {
    ...product,
    href,
    params: { ...product.params, productId: "123" },
    html: `<div id="app" box="0 0 400 800">${product.html.replaceAll(url, href).replaceAll(id, "123")}</div>`,
  };
  assert.deepEqual(await add(single, {}), inCart);
  // Two pieces go to this page. A load that ended late leaves them time for their proof, or nothing is pressed.
  for (const opened of [0, 60_000])
    assert.deepEqual(await add(single, { quantity: 2, opened }), {
      taps: 2,
      added: 2,
      status: "added",
    });
  assert.deepEqual(await add(single, { quantity: 2, opened: 95_000 }), {
    taps: 0,
    added: 0,
    status: "failed",
  });
  assert.deepEqual(await behind(undefined, undefined, single), inDoubt);
});

test("BigBasket's advert alone is no hindrance, however it is built, nor are the page's own bars", async () => {
  for (const [name, advert] of Object.entries(builds))
    assert.deepEqual(await behind(undefined, advert), inCart, name);
  const bars = {
    ...basket,
    html: basket.html.replace(
      "<main>",
      '<header box="0 0 400 50" style="position:fixed;background-color:rgb(255, 255, 255)">bigbasket</header><nav box="0 740 400 60" style="position:fixed;background-color:rgb(255, 255, 255)">Home</nav><main>',
    ),
  };
  assert.deepEqual(await add(bars, {}), inCart);
  assert.deepEqual(await behind(undefined, undefined, bars), inCart, "bars");
});

test("the advert is looked past at BigBasket only and while it stands there, and the count must stay 1.5 s behind it", async () => {
  const jiomart = {
    href: "https://www.jiomart.com/products?q=milk",
    params: basket.params,
    stepper: basket.stepper,
    html: '<div id="app" box="0 0 400 800"><div class="product-listing__searchResultGrid"><div data-product-slug="milk-abc123-123" box="20 60 200 140"><div class="productCard__cardWrapper quickDelivery"><h3 box="20 60 60 20">Milk</h3><span box="80 60 40 20">500 ml</span><span class="PriceContainer__currentPrice" box="20 100 40 20">₹27</span><button box="20 130 90 40">Add</button></div></div></div></div>',
  };
  assert.deepEqual(await add(jiomart, {}), inCart);
  assert.deepEqual(await behind(undefined, undefined, jiomart), inDoubt);
  // The advert goes, and the page stays marked: something else hides it now.
  assert.deepEqual(
    await add(basket, {
      tick: (page, ms) => {
        cover(page);
        if (ms >= 1000)
          page.querySelector("#advert")?.setAttribute("hidden", "");
      },
    }),
    inDoubt,
  );
  assert.deepEqual(
    await add(basket, {
      tick: (page, ms) => {
        cover(page);
        const count = page.querySelector("[role=group] span");
        if (count) count.textContent = Math.floor(ms / 750) % 2 ? "1" : "2";
      },
    }),
    inDoubt,
    "a count that comes and goes",
  );
});
