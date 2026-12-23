// Made-up pages only. They copy the shape that matters: shadow roots, a LOG IN
// span, a sign-in form in a frame on another host, and a booking button that
// lands where the form's button was.

export const BOOK = "https://book.olacabs.com";
export const SIGN_IN = "https://accounts.olacabs.com";
export const OTHER = "https://rides.example.test";

// The same spot holds the form's button and, afterwards, "Confirm & Book".
export const SPOT = { x: 20, y: 600, w: 350, h: 60 };
const spot = `position:fixed;left:${SPOT.x}px;top:${SPOT.y}px;width:${SPOT.w}px;height:${SPOT.h}px;box-sizing:border-box;margin:0;padding:0;border:0;display:block;z-index:50`;

const head = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>body{margin:0}</style>`;

// Puts a booking control into `root`. Every way of reaching it is counted in
// window.reached, and the first one of them sends a booking call, at once or
// after window.delay milliseconds.
const bookingKit = `
window.reached = 0;
window.delay = 0;
window.send = (how) => {
  if (window.delay > 0) setTimeout(() => sendNow(how), window.delay);
  else sendNow(how);
};
function sendNow(how) {
  const url = "/web-api/book";
  const go = {
    xhr: () => { const x = new XMLHttpRequest(); x.open("POST", url); x.send("{}"); },
    fetch: () => fetch(url, { method: "POST", body: "{}" }),
    request: () => fetch(new Request(url, { method: "POST", body: "{}" })),
    urlobject: () => fetch(new URL(url, location.href), { method: "POST" }),
    beacon: () => navigator.sendBeacon(url, "{}"),
    retry: () => { const x = new XMLHttpRequest(); x.open("GET", url + "/retry?silent=true"); x.send(); },
    formsubmit: () => hidden().submit(),
    requestsubmit: () => hidden().requestSubmit(),
    popup: () => window.open(url, "_blank"),
  }[how];
  try { const r = go(); r?.catch?.(() => {}); } catch {}
}
function hidden() {
  let f = document.getElementById("hidden-form");
  if (!f) {
    f = document.createElement("form");
    f.id = "hidden-form"; f.method = "post"; f.action = "/web-api/book";
    f.target = "sink";
    const sink = document.createElement("iframe");
    sink.name = "sink"; sink.style.display = "none";
    document.body.append(sink, f);
  }
  return f;
}
window.ride = (root, how) => {
  const box = document.createElement("div");
  box.id = "ride-screen";
  const label = "Confirm &amp; Book";
  const style = "${spot}";
  if (how === "form" || how === "formblank")
    box.innerHTML = '<form method="post" action="/web-api/book"' + (how === "formblank" ? ' target="_blank"' : "") + '><button id="book" style="' + style + '">' + label + "</button></form>";
  else if (how === "link" || how === "linkblank")
    box.innerHTML = '<a id="book" href="/web-api/book"' + (how === "linkblank" ? ' target="_blank"' : "") + ' style="' + style + '">' + label + "</a>";
  else box.innerHTML = '<button id="book" type="button" style="' + style + '">' + label + "</button>";
  box.insertAdjacentHTML("afterbegin", "<p>Auto ₹80</p><input aria-label='Pickup note' type='text'>");
  root.append(box);
  const button = box.querySelector("#book");
  for (const type of ["click", "dblclick", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "keydown", "keyup", "contextmenu"])
    button.addEventListener(type, () => {
      window.reached++;
      if (!["form", "formblank", "link", "linkblank"].includes(how) && ["click", "pointerdown", "mousedown", "touchstart", "keydown"].includes(type))
        window.send(how);
    });
  button.focus();
  if (location.protocol === "http:") {
    const tally = document.createElement("p");
    box.prepend(tally);
    setInterval(async () => {
      const calls = await (await window.fetch("/count")).text();
      tally.textContent = "button events " + window.reached + " · " + calls;
    }, 500);
  }
};`;

const top = (site) => `${head}
<ola-app></ola-app>
<script>
${bookingKit}
const params = new URLSearchParams(location.search);
const after = params.get("after") || "${site.after}";
const how = params.get("send") || "${site.send}";
const delay = params.get("delay") || "${site.delay}";
window.delay = Number(delay);
window.pageTaps = 0;
const app = document.querySelector("ola-app").attachShadow({ mode: "open" });
app.innerHTML = \`
  <header style="height:50px"><span id="login" style="position:absolute;right:10px;top:10px;padding:8px">LOG IN</span></header>
  <main id="list"><div class="row">Auto ₹80</div><div class="row">Mini ₹120</div></main>
  <ola-home></ola-home>
  <div id="modals"></div>\`;
for (const row of app.querySelectorAll(".row"))
  row.addEventListener("click", () => { window.pageTaps++; window.ride(app, how); });
const home = app.querySelector("ola-home").attachShadow({ mode: "open" });
if (!params.has("nosheet")) {
  home.innerHTML = "<ola-bottom-sheet></ola-bottom-sheet>";
  home.querySelector("ola-bottom-sheet").attachShadow({ mode: "open" }).innerHTML =
    '<div style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999"><button>Continue on web</button></div>';
}
app.getElementById("login").addEventListener("click", () => {
  const modal = document.createElement("ola-login");
  app.getElementById("modals").append(modal);
  modal.attachShadow({ mode: "open" }).innerHTML =
    '<iframe id="ssoIframe" style="position:fixed;left:0;top:0;width:100%;height:100%;border:0;z-index:22;background:#fff" src="${site.signIn}/?cid=test&then=' + after + "&send=" + how + "&delay=" + delay + '"></iframe>';
  history.pushState({}, "", "/ola-login" + location.search);
});
window.change = () => {
  app.getElementById("modals").textContent = "";
  // As Ola's page does it: LOG IN stays, hidden.
  const logIn = app.getElementById("login");
  if (logIn) logIn.style.display = "none";
  app.querySelector("header").insertAdjacentHTML("beforeend", '<div id="loggedIn">me</div>');
  if (after === "list") return;
  if (after === "ride") return window.ride(app, how);
  app.getElementById("list").remove();
  const frame = document.createElement("iframe");
  frame.id = "ride-frame";
  frame.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;border:0";
  frame.src = (after === "frame-other" ? "${site.other}" : "") + "/ride-frame?send=" + how + "&delay=" + delay;
  app.append(frame);
};
addEventListener("message", (event) => {
  if (event.origin === "${site.signIn}" && event.data?.status === "SUCCESS") window.change();
});
</script>`;

const signIn = (site) => `${head}
<div id="app">
  <p>Enter your mobile number</p>
  <p>Book rides with Ola</p>
  <input id="phone" type="tel" aria-label="Mobile number" style="position:fixed;left:20px;top:200px;width:300px;height:40px">
  <div id="next" style="${spot};background:#ddd">Next</div>
</div>
<script>
${bookingKit}
const params = new URLSearchParams(location.search);
window.delay = Number(params.get("delay"));
window.typed = [];
window.pastes = 0;
addEventListener("paste", () => window.pastes++);
const app = document.getElementById("app");
document.getElementById("next").addEventListener("click", () => {
  window.typed.push("next");
  app.innerHTML = '<p>Enter the code</p><form><input id="otp" type="number" aria-label="Code" style="position:fixed;left:20px;top:200px;width:300px;height:40px"><button id="verify" style="${spot}">Verify</button></form>';
  app.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    window.typed.push("verified");
    window.success();
  });
});
window.success = () => {
  if (params.get("then") === "frame-sso") {
    app.textContent = "";
    window.ride(app, params.get("send"));
  } else parent.postMessage({ status: "SUCCESS" }, "${site.book}");
};
</script>`;

const rideFrame = `${head}
<div id="app"></div>
<script>
${bookingKit}
const params = new URLSearchParams(location.search);
window.delay = Number(params.get("delay"));
window.ride(document.getElementById("app"), params.get("send") || "xhr");
</script>`;

// What the mock serves for one request. A booking call is anything on the
// booking path except the cancel call.
export function isBookingCall(url) {
  const { pathname } = new URL(url);
  return /^\/web-api\/book(\/retry)?\/?$/.test(pathname);
}

const SITE = {
  book: BOOK,
  signIn: SIGN_IN,
  other: OTHER,
  after: "ride",
  send: "xhr",
  delay: 0,
};

export function mockPage(url, site = SITE) {
  const { origin, pathname } = new URL(url);
  if (isBookingCall(url) || pathname.startsWith("/web-api/")) return "ok";
  if (pathname === "/ride-frame") return rideFrame;
  if (origin === site.signIn) return signIn(site);
  return top(site);
}
