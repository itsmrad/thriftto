import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { PROVIDERS, STORES } from "../apps/mobile/capture.ts";
import { fixtures, zeptoId } from "../apps/mobile/test/listing-fixtures.ts";
import { readShopLink } from "../packages/core/src/links.ts";

const chips = {
  blinkit: 'class="LocationBar__Container"',
  zepto: 'data-testid="user-address"',
  instamart: 'data-testid="address-bar"',
  bigbasket: 'data-testid="addressDropdown"',
  jiomart: 'class="DeliverySection__addressCntAndDropdown"',
  "amazon-now": 'data-testid="delivery-address"',
  "flipkart-minutes": 'data-testid="delivery-pincode"',
};
const listings = {
  "amazon-now": "amazon-now-results",
  "flipkart-minutes": "flipkart-minutes-search",
  instamart: "live-instamart-search",
  jiomart: "live-jiomart-search",
};
function fixture(name) {
  return readFileSync(
    new URL(`../packages/capture/test/fixtures/${name}.html`, import.meta.url),
    "utf8",
  ).match(/<body>([\s\S]+)<\/body>/i)[1];
}
function listing(store, q) {
  if (store in listings) return fixture(listings[store]);
  if (store === "bigbasket")
    return `<ul><li><a href="/pd/12345/amul-gold/"><img src="https://www.bbassets.com/gold.jpg"></a>
  <h3><a href="/pd/12345/amul-gold/"><div><div>Amul</div><div>10 mins</div></div><div>Amul Gold Milk</div></a><div><p>1 L</p></div></h3>
  <div><span>₹83</span><s>₹86</s></div><div role="group"><button>Add</button></div></li></ul>`;
  const blink = store === "blinkit";
  const data = structuredClone(fixtures[store]);
  if (blink) data.response.snippets[0].data.normal_price.text = "₹31";
  const fresh = q === "fresh milk";
  const name = fresh ? "Sample Fresh Milk" : "Sample Milk";
  const id = fresh ? "124" : "123";
  const variant = fresh ? zeptoId.replace(/.$/, "1") : zeptoId;
  if (blink) {
    data.response.snippets[0].data.name.text = name;
    data.response.snippets[0].data.product_id = id;
  } else {
    const item = data.layout[0].data.resolver.data.items[0].productResponse;
    item.product.name = name;
    item.productVariant.id = variant;
  }
  const href = blink
    ? `https://blinkit.com/prn/item/prid/${id}`
    : `https://www.zepto.com/pn/item/pvid/${variant}`;
  return `<script type="application/json">${JSON.stringify(data)}</script>
    <a data-testid="product-card" href="${href}"><div><span>${name}</span> <span>500 ml</span> <span>₹${blink ? 31 : 32}</span><button>ADD</button></div></a>`;
}
function product(url, store) {
  const fresh = url.pathname.endsWith("/124");
  const id = store === "zepto" ? zeptoId : fresh ? "124" : "123";
  const price = store === "blinkit" ? "31" : "32";
  const data = {
    "@type": "Product",
    name: fresh ? "Sample Fresh Milk" : "Sample Milk",
    size: "500 ml",
    url: url.href,
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price,
      availability: "https://schema.org/InStock",
    },
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script><section data-product-id="${id}"><span>${data.name}</span> <span>500 ml</span> <span>₹${price}</span><div><button>ADD</button></div></section>`;
}
/**
 * TEST BRANCH: what Amazon Now's pages say next, and what was asked of them since the last look.
 * `curl 127.0.0.1:9089/amazon` shows the counts and starts them anew, `/amazon/slow` also changes the state.
 */
const amazon = { state: "ok", pages: 0, searches: 0 };
const STATES = ["ok", "slow", "login", "elsewhere"];
const SLOW_MS = 12_000;
const log = (what) =>
  console.log(`${new Date().toTimeString().slice(0, 8)} ${what}`);
function amazonControl(asked) {
  if (asked === "typed") {
    amazon.searches++;
    log("Amazon Now: search typed");
    return "";
  }
  if (asked && !STATES.includes(asked)) return;
  const { state, pages, searches } = amazon;
  Object.assign(amazon, { state: asked ?? state, pages: 0, searches: 0 });
  return `${pages} pages, ${searches} of them searched. Was ${state}, now ${amazon.state}.\n`;
}
export function page(url, store) {
  const now = store === "amazon-now" ? amazon.state : "ok";
  if (now === "login") return '<input type="password">';
  const q = url.searchParams.get("q") ?? url.searchParams.get("query");
  if (url.pathname === "/login" || (q === "login" && store === "blinkit"))
    return '<input type="password">';
  if (url.pathname === "/refusal" || (q === "refusal" && store === "instamart"))
    return "<h1>Access denied</h1>";
  const chip = `<button ${chips[store]} onclick="document.querySelector('dialog').showModal()">${now === "elsewhere" ? "New Delhi 110005" : "Example Park 500001"}</button>
  <dialog><input placeholder="Search locality"><button data-testid="location-suggestion" onclick="this.parentNode.close()">Example Park 500001</button></dialog>`;
  const body = /\/(cart|viewcart|basket)\/?$/.test(url.pathname)
    ? "<h1>Mock cart</h1>"
    : /\/(prn|pn|product|pd|dp|p)\//.test(url.pathname)
      ? product(url, store)
      : listing(store, q);
  const search =
    store === "amazon-now"
      ? '<form><input data-testid="search-input"><button type="button" aria-label="Search">Search</button></form>'
      : "";
  const goods =
    now === "slow"
      ? `<template>${body}</template><script>setTimeout(()=>document.body.append(document.querySelector("template").content),${SLOW_MS})</script>`
      : body;
  return `${search}${chip}${goods}<script>
  document.querySelector('[data-testid="search-input"]')?.addEventListener("input",()=>fetch("/amazon/typed"),{once:true});
  document.addEventListener("click", event=>{
    const el=event.target;
    if(!el.matches('button')||!/^add$/i.test(el.textContent.trim())&&!el.matches('[aria-label^="Add"]'))return;
    event.preventDefault();
    el.outerHTML='<div><button aria-label="Decrease quantity"></button><span>1</span><button aria-label="Increase quantity"></button></div>';
  });
  </script>`;
}
/** The shopping screen's saved pages, whole and unchanged. The search words choose one. */
function shopPage(url) {
  const shop = /^www\.(amazon|flipkart|meesho|myntra)\.(?:in|com)$/.exec(
    url.host,
  )?.[1];
  const words = [...url.searchParams.values()];
  const name =
    readShopLink(url.href).status === "product"
      ? "product"
      : (["blocked", "signin", "changed", "empty"].find((word) =>
          words.includes(word),
        ) ?? "search");
  return readFileSync(
    new URL(
      `../packages/capture/test/fixtures/shop-${shop}-${name}.html`,
      import.meta.url,
    ),
    "utf8",
  );
}
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'",
};
export function mockServer() {
  const photo = readFileSync(
    new URL("../apps/mobile/assets/products/milk.png", import.meta.url),
  );
  return createServer(({ url }, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (/^\/amazon(?:\/|$)/.test(url)) {
      const said = amazonControl(url.split("/")[2]);
      return res.writeHead(said === undefined ? 404 : 200).end(said);
    }
    if (url === "/photo")
      return res.writeHead(200, { "Content-Type": "image/png" }).end(photo);
    if (url.startsWith("/tile/"))
      return res
        .writeHead(200, { "Content-Type": "image/svg+xml" })
        .end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#dbe7d5"/><path stroke="white" stroke-width="10" d="M0 80H256 M120 0V256"/><text x="125" y="65">Example Park</text></svg>',
        );
    let target;
    try {
      if (url.startsWith("/store/"))
        target = URL.parse(decodeURIComponent(url.slice(7)));
      if (url.startsWith("/shop/")) {
        const shop = URL.parse(decodeURIComponent(url.slice(6)));
        if (shop?.protocol === "https:") {
          // Throws without a saved page, before anything is sent.
          const html = shopPage(shop);
          log(`Shop page ${shop.href}`);
          return res.writeHead(200, HEADERS).end(html);
        }
      }
    } catch {}
    const store = PROVIDERS.find((id) => STORES[id].host === target?.host);
    if (!store || target.protocol !== "https:") {
      log(`No made-up page for ${decodeURIComponent(url)}`);
      return res.writeHead(404).end();
    }
    if (store === "amazon-now") amazon.pages++;
    log(`${store} page ${target.href}`);
    res.writeHead(200, HEADERS);
    res.end(
      `<!doctype html><meta name="viewport" content="width=device-width"><body>${page(target, store)}</body>`,
    );
  });
}
if (import.meta.main) mockServer().listen(9089, "127.0.0.1");
