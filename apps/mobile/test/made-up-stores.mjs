import { readFileSync } from "node:fs";
import { STORES } from "../capture.ts";

/** Public areas. `was` is what a store shows to somebody it doesn't know. */
export const places = {
  a: {
    pin: "560038",
    area: "Indiranagar",
    city: "Bengaluru",
    state: "Karnataka",
    lat: 12.97,
    lng: 77.64,
  },
  b: {
    pin: "400053",
    area: "Andheri West",
    city: "Mumbai",
    state: "Maharashtra",
    lat: 19.13,
    lng: 72.83,
  },
  was: {
    pin: "110001",
    area: "Connaught Place",
    city: "New Delhi",
    state: "Delhi",
  },
};
const byPin = (pin) => Object.values(places).find((place) => place.pin === pin);

const fixture = (name) =>
  readFileSync(
    new URL(
      `../../../packages/capture/test/fixtures/${name}.html`,
      import.meta.url,
    ),
    "utf8",
  ).match(/<body>([\s\S]+)<\/body>/i)[1];

/** The first product's price tells whose place a list is for. */
export const milkPrice = { 560038: "33", 400053: "36", 110001: "39" };

const css = `*{box-sizing:border-box}body{margin:0;font:16px sans-serif}button,a,[role=button]{display:inline-block;min-height:40px;padding:8px}
input{height:40px;width:80%}[hidden]{display:none!important}header{padding:4px;background:#fff}
.sheet{position:fixed;left:0;right:0;bottom:0;top:120px;background:#fff;z-index:20;padding:12px}
.full{position:fixed;inset:0;background:#fff;z-index:30;padding:12px}`;

/** What every page can do: tell its store what the user or thriftto did there. */
const tools = `const $=(s)=>document.querySelector(s);
const tell=(what,data)=>fetch("/made-up/"+what,{method:"POST",body:JSON.stringify(data??null)}).then(r=>r.json());`;

const money = (store) => milkPrice[store.place?.pin ?? "110001"];

const jiomart = {
  products: () => /^\/products$/,
  header: ({ place, user }) =>
    `<header><a class="Header__${user ? "user" : "login"}" href="${user ? "/profile" : "/customer/account/login"}">${user ? "My account" : "Sign in"}</a>
    <div class="DeliverySection__addressCntAndDropdown" data-is="place" style="width:300px;padding:8px"><span>${place ? `Delivery to: ${place.city} ${place.pin}` : "Select your location"}</span></div></header>`,
  /** Its list, its map with the card, and the picture that covers a first page for a moment. */
  picker: ({
    user,
  }) => `<div id="start" class="full"><img alt="" width="200" height="200"></div>
    <div id="app" class="sheet" style="top:600px" hidden><p>Shop faster in the app</p><button class="AppDownloadSheet__closeBtn" data-is="close the app's advert">✕</button></div>
    <div id="list" class="sheet AddressListModal__modal" role="dialog" hidden>
      ${user ? user.addresses.map((address) => `<div class="AddressListModal__saved" data-is="saved address">${address}</div><button data-is="edit address">Edit</button>`).join("") : ""}
      <button data-is="add address">Add new address</button>
      <input placeholder="Enter pincode" id="pin"><div class="AddressListModal__search-results" id="rows"></div></div>
    <div id="map" class="full" hidden><div class="gm-style" style="height:300px;background:#dde"></div>
      <div><p id="card"></p><button type="button" id="confirm" data-is="confirm place">Confirm Location</button></div></div>`,
  script: `setTimeout(()=>$("#start").remove(),700);
    const known=[${JSON.stringify(places.a)},${JSON.stringify(places.b)}];
    let chosen;
    $(".DeliverySection__addressCntAndDropdown").onclick=()=>{$("#list").hidden=false};
    $(".AppDownloadSheet__closeBtn").onclick=()=>{$("#app").hidden=true};
    $("#pin").oninput=({target})=>setTimeout(()=>{
      $("#rows").innerHTML=known.filter(({pin})=>pin===target.value).map(({pin,city,state})=>
        '<button class="AddressListModal__search-result-item" data-is="row '+pin+'"><span class="AddressListModal__search-result-title">'+pin+'</span> <span class="AddressListModal__search-result-description">'+city+", "+state+"</span></button>").join("");
      for(const row of document.querySelectorAll("#rows button"))row.onclick=()=>{
        chosen=known.find(({pin})=>row.innerText.includes(pin));
        $("#list").hidden=true;$("#map").hidden=false;$("#card").textContent="Loading";
        setTimeout(()=>{$("#card").textContent=chosen.area+", "+chosen.city+", "+chosen.state+" "+chosen.pin},300);
      };
    },200);
    $("#confirm").onclick=async()=>{await tell("place",chosen.pin);location.reload()};`,
  list: (store) =>
    fixture("live-jiomart-search")
      .replace("₹32", `₹${money(store)}`)
      // Without a place it promises nothing quick.
      .replaceAll("quickDelivery", store.place ? "quickDelivery" : "")
      .replaceAll(
        "Delivery Before 8:00 AM",
        store.place ? "Delivery Before 8:00 AM" : "Delivery in 2 days",
      ),
  added: `for(const add of document.querySelectorAll('button[aria-label="Add to cart"]'))add.onclick=()=>{
      tell("add",add.closest("[data-product-slug]").dataset.productSlug);
      add.outerHTML='<div><button aria-label="decrease" data-is="less">−</button><span>1</span><button aria-label="increase" data-is="more">+</button></div>'};`,
  milk: /^Nandini Shubham/,
  cart: "/cart",
  login: "/customer/account/login",
  pay: "/checkout/payment",
  page(store, url) {
    if (url.pathname === "/")
      return `${this.header(store)}<main><p>Fresh every day</p></main>${this.picker(store)}<script>${this.script}</script>`;
    if (url.pathname === "/products")
      return `${this.header(store)}${this.list(store)}<script>${this.added}</script>`;
  },
};

const amazon = {
  account: ({ user }) =>
    `<a id="nav-link-accountList" data-is="account" href="${user ? "/gp/css/homepage.html" : "/ap/signin"}">${user ? "Sample ›" : "Hello, sign in"}</a>`,
  milk: /^Sample Toned Milk/,
  cart: "/tez/browse/home",
  login: "/ap/signin",
  pay: "/gp/buy/pay",
  search: `<form id="find"><input data-testid="search-input" role="searchbox" placeholder="Search"><button type="button" aria-label="Search" data-is="search">Search</button></form>`,
  page(store, url) {
    const { place, user, basket } = store;
    const now = `${this.search}<script>$("#find button").onclick=()=>{location.href="/tez/browse/search?"+new URLSearchParams({...${JSON.stringify(Object.fromEntries(new URL(STORES["amazon-now"].start).searchParams))},searchKeyword:$("#find input").value})};</script>`;
    // Now's own pages name the place, in no control thriftto knows.
    const where = `<p>Delivering to ${place ? `${place.city} ${place.pin}` : "India"}</p>`;
    if (url.pathname === "/tez/browse/home")
      return `${where}${now}<main>Fresh today</main>
        <button aria-label="Go to cart" data-is="open cart" style="position:fixed;bottom:4px;right:4px">Cart</button>
        <div id="cart" class="sheet" hidden><h1>Your cart, ${basket.length} item</h1><button data-is="PAY" id="buy">Proceed to pay</button></div>
        <script>$('[data-is="open cart"]').onclick=()=>{$("#cart").hidden=false};
        $("#buy").onclick=()=>{location.href="${user ? this.pay : this.login}"};</script>`;
    if (url.pathname === "/tez/browse/search")
      return `${where}${now}<div data-csa-c-search-result-count="1"><div role="button"><p>Sample Toned Milk</p><span>500 ml</span><span aria-label="Current price: ₹${money(store)}">₹${money(store)}</span><p>₹1 OFF</p><button aria-label="Add Sample Toned Milk to cart" data-csa-c-content-id="AsinFaceout-AddToCart-TESTASIN01">+</button></div></div>
        <script>const add=$("[data-csa-c-content-id]");add.onclick=()=>{tell("add","TESTASIN01");
          add.outerHTML='<div><button aria-label="Remove one Sample Toned Milk from cart">−</button><div><p>1</p></div><button aria-label="Add one more Sample Toned Milk to cart">+</button></div>'};</script>`;
    if (url.pathname === "/")
      return `<header>${this.account(store)}<div role="button" id="glow-ingress-block" data-is="place" style="width:300px"><span id="glow-ingress-line2">${place ? `Deliver to ${place.city} ${place.pin}` : "Select a location"}</span></div></header>
        <main>Shop by category</main>
        <div id="window" class="sheet" role="dialog" hidden><h2>Choose your location</h2>
          ${user ? `<div id="GLUXAddressList">${user.addresses.map((address, i) => `<div data-address-id="${i}" data-is="saved address">${address}${i ? "" : " Default address"}</div>`).join("")}</div><button data-is="add address">Add an address</button>` : '<button data-is="sign in">Sign in to see your addresses</button>'}
          <p id="GLUXMobilePostalCodeLink"><a href="#" data-is="PIN link">Enter an Indian pincode</a></p>
          <button data-is="phone's position">Use my current location</button>
          <div id="GLUXZipUpdate" hidden><input id="GLUXZipUpdateInput" maxlength="6" value="${place?.pin ?? places.was.pin}">
            <span><input type="submit" id="apply" aria-labelledby="says" data-is="apply PIN"><span id="says">Apply</span></span></div></div>
        <script>$("#glow-ingress-block").onclick=()=>{$("#window").hidden=false};
          $("#GLUXMobilePostalCodeLink a").onclick=(e)=>{e.preventDefault();$("#GLUXMobilePostalCodeLink").hidden=true;$("#GLUXZipUpdate").hidden=false};
          $("#apply").onclick=async()=>{await tell("place",$("#GLUXZipUpdateInput").value);location.reload()};</script>`;
  },
};

const looks = { jiomart, "amazon-now": amazon };
export const madeUp = Object.keys(looks);

/** One store with what it remembers of this phone. Nothing of it is real. */
export function store(provider) {
  const look = looks[provider];
  return {
    provider,
    ...look,
    place: undefined,
    user: undefined,
    basket: [],
    /** Its pages that were asked for, in order. */
    pages: [],
    /** How it answers instead: a status, or a page's text. */
    refuses: undefined,
    /** Milliseconds before its log-in page comes. */
    slowLogin: 0,
    /** A script of its own on every page. */
    extra: "",
    async answer(request) {
      const url = new URL(request.url());
      if (url.host !== STORES[provider].host) return;
      const done = (body, status = 200) => ({
        status,
        body,
        contentType: "text/html; charset=utf-8",
      });
      if (url.pathname.startsWith("/made-up/")) {
        const data = request.postDataJSON();
        if (url.pathname.endsWith("/place")) this.place = byPin(data);
        if (url.pathname.endsWith("/add")) this.basket.push(data);
        return { json: null };
      }
      if (!request.isNavigationRequest()) return done("", 404);
      this.pages.push(url.pathname + url.search);
      const { refuses } = this;
      if (typeof refuses === "number") return done("<h1>Sorry</h1>", refuses);
      if (refuses) return done(refuses);
      let page;
      if (url.pathname === this.login) {
        await new Promise((resolve) => setTimeout(resolve, this.slowLogin));
        page = `<h1>Sign in</h1><input type="tel" autocomplete="tel" placeholder="Mobile number"><button data-is="LOG IN">Request code</button>`;
      } else if (url.pathname === this.pay)
        page = `<h1>Pay ₹${money(this)}</h1><button data-is="PAY">Pay now</button><label><input type="checkbox" data-is="AGREE">I agree to the terms</label>`;
      else
        page =
          this.page(this, url) ??
          (url.pathname === this.cart &&
            `<h1>Your cart, ${this.basket.length} item</h1><button data-is="PAY" id="buy">Place order</button><script>$("#buy").onclick=()=>{location.href="${this.user ? this.pay : this.login}"}</script>`);
      if (!page) return done("<h1>Not found</h1>", 404);
      return done(
        `<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style><script>${tools}</script><body>${page}<script>${this.extra}</script></body>`,
      );
    },
  };
}
