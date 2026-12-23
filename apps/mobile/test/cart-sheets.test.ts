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

test("Blinkit's second tap, which takes one too many back, is a tap like any other", async () => {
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
  assert.deepEqual(await run({}), { taps: 2, added: 1, status: "added" });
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
  assert.deepEqual(
    await run({
      debug: true,
      heard: (page, { type, phase }) => {
        if (type === "thriftto-cart-trace" && phase === "after")
          append(page, "<p>Access denied</p>");
      },
    }),
    { taps: 1, added: 0, status: "failed" },
    "a refusal",
  );
});
