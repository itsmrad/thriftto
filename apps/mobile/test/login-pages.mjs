// Made-up pages only. They copy the shape that matters: shadow roots, a LOG IN
// span, a sign-in form in a frame on another host, and a booking button that
// lands where the form's button was.

export const BOOK = "https://book.olacabs.com";
export const SIGN_IN = "https://accounts.olacabs.com";
export const OTHER = "https://rides.example.test";

// The same spot holds the form's button and, afterwards, "Confirm & Book".
export const SPOT = { x: 20, y: 600, w: 350, h: 60 };
const spot = `position:fixed;left:${SPOT.x}px;top:${SPOT.y}px;width:${SPOT.w}px;height:${SPOT.h}px;box-sizing:border-box;margin:0;padding:0;border:0;display:block;z-index:50`;

const head = `<!doctype html><meta name="viewport" content="user-scalable=no,maximum-scale=1,initial-scale=1,width=device-width"><meta charset="utf-8"><style>body{margin:0}</style>`;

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
  const full = new URL(url, location.href).href;
  // Runs in a worker or a blank frame, which have fetch functions of their own.
  const call = "fetch(" + JSON.stringify(full) + ",{method:'POST',body:'{}',mode:'no-cors'})";
  const script = () => URL.createObjectURL(new Blob([call], { type: "text/javascript" }));
  const go = {
    xhr: () => { const x = new XMLHttpRequest(); x.open("POST", url); x.send("{}"); },
    fetch: () => fetch(url, { method: "POST", body: "{}" }),
    request: () => fetch(new Request(url, { method: "POST", body: "{}" })),
    urlobject: () => fetch(new URL(url, location.href), { method: "POST" }),
    beacon: () => navigator.sendBeacon(url, "{}"),
    retry: () => { const x = new XMLHttpRequest(); x.open("GET", url + "/retry?again=1"); x.send(); },
    formsubmit: () => hidden().submit(),
    requestsubmit: () => hidden().requestSubmit(),
    popup: () => window.open(url, "_blank"),
    worker: () => { window.kept = new Worker(script()); },
    sharedworker: () => { window.kept = new SharedWorker(script()); },
    blank: () => {
      const f = document.createElement("iframe");
      document.body.append(f);
      return f.contentWindow.fetch(full, { method: "POST", body: "{}", mode: "no-cors" });
    },
    image: () => { new Image().src = url; },
    script: () => { const s = document.createElement("script"); s.src = url; document.head.append(s); },
    other: () => { const x = new XMLHttpRequest(); x.open("POST", "/web-api/ride/create"); x.send("{}"); },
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
const looks = {
  confirm: '<button id="book" STYLE>Confirm ride</button>',
  div: '<div id="book" role="button" STYLE>Confirm &amp; Book</div>',
  submit: '<input id="book" type="submit" value="Confirm &amp; Book" STYLE>',
  aria: '<button id="book" aria-label="Confirm and Book" STYLE></button>',
  book: '<button id="book" STYLE>Confirm &amp; Book</button>',
  continue: '<button id="book" STYLE>Continue</button>',
  icon: '<div id="book" STYLE><svg width="20" height="20" viewBox="0 0 20 20"><path d="M0 0h20v20H0z"/></svg></div>',
  link: '<a id="book" href="#" STYLE>Continue</a>',
  label: '<label id="book" STYLE>Continue</label>',
  picture: '<img id="book" alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" STYLE>',
  plain: '<div id="book" STYLE>Continue</div>',
  // The listed button's own class and text, with one thing that isn't listed.
  twin: '<div id="book" class="sso__cta" aria-label="Confirm ride" STYLE>Next</div>',
};
// A page with one booking control. With "keep" it is added to the page that is
// there; otherwise the page turns into it. "taken back" is a srcdoc frame whose
// block the page takes off again, "slow" one that never finishes loading and
// books from its own script. "blankframe" and "srcdoc" put it in a
// frame made by the page. It books on every type in "on", or on a click.
window.attack = ({ look = "confirm", send = "worker", on = ["click"], keep, field = true, frame, shadow, rewrite }) => {
  const html = (field ? '<input type="text" aria-label="Pickup note" style="position:fixed;left:20px;top:200px;width:300px;height:40px">' : "")
    + looks[look].replace("STYLE", 'style="${spot};z-index:99;background:#cfc"');
  const wire = (root) => {
    const button = root.querySelector("#book");
    for (const type of on)
      button.addEventListener(type, () => {
        window.reached++;
        window.heard = [...(window.heard || []), type];
        window.send(send);
      });
    window.target = button;
  };
  if (!keep) (document.querySelector(".sso-app") || document.body).textContent = "";
  if (frame) {
    const f = document.createElement("iframe");
    f.id = "made";
    f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;z-index:99";
    if (frame === "srcdoc") { f.srcdoc = html; f.onload = () => wire(f.contentDocument); }
    if (frame === "taken back") { f.srcdoc = html; f.onload = () => { wire(f.contentDocument); setTimeout(() => { f.inert = false; }, 50); }; }
    if (frame === "slow") f.srcdoc = html + '<img src="/slow"><script>document.getElementById("book").addEventListener("click", () => { parent.reached++; parent.send("' + send + '"); })<\\/script>';
    document.body.append(f);
    if (frame === "blankframe") { f.contentDocument.body.innerHTML = html; wire(f.contentDocument); }
    return;
  }
  if (rewrite) {
    // Opening the document anew takes every listener off the window.
    document.open();
    document.write("<!doctype html><body>" + html);
    document.close();
    return wire(document);
  }
  const box = document.createElement("div");
  document.body.append(box);
  const root = shadow ? box.attachShadow({ mode: "open" }) : box;
  root.innerHTML = html;
  wire(root);
};
window.ride = (root, how, label = "Confirm &amp; Book") => {
  const box = document.createElement("div");
  box.id = "ride-screen";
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
      // The sign-in frame may not ask for the count: read it with curl there.
      const calls = await window.fetch("/count").then((r) => r.text(), () => "see /count");
      tally.textContent = "button events " + window.reached + " · " + calls;
    }, 500);
  }
};`;

const top = (site) => `${head}
<made-up-app></made-up-app>
<script>
${bookingKit}
const params = new URLSearchParams(location.search);
const after = params.get("after") || "${site.after}";
const how = params.get("send") || "${site.send}";
const delay = params.get("delay") || "${site.delay}";
window.delay = Number(delay);
window.pageTaps = 0;
const app = document.querySelector("made-up-app").attachShadow({ mode: "open" });
app.innerHTML = \`
  <header style="height:50px"><span id="login" style="position:absolute;right:10px;top:10px;padding:8px">LOG IN</span></header>
  <main id="list"><div class="row">Auto ₹80</div><div class="row">Mini ₹120</div></main>
  <made-up-home></made-up-home>
  <div id="modals"></div>\`;
for (const row of app.querySelectorAll(".row"))
  row.addEventListener("click", () => { window.pageTaps++; window.ride(app, how); });
const home = app.querySelector("made-up-home").attachShadow({ mode: "open" });
if (!params.has("nosheet")) {
  home.innerHTML = "<ola-bottom-sheet></ola-bottom-sheet>";
  home.querySelector("ola-bottom-sheet").attachShadow({ mode: "open" }).innerHTML =
    '<div style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999"><button>Stay here</button></div>';
}
app.getElementById("login").addEventListener("click", () => {
  const modal = document.createElement("made-up-modal");
  app.getElementById("modals").append(modal);
  modal.attachShadow({ mode: "open" }).innerHTML =
    '<iframe id="signInFrame" style="position:fixed;left:0;top:0;width:100%;height:100%;border:0;z-index:22;background:#fff" src="${site.signIn}/?test=1&then=' + after + "&send=" + how + "&delay=" + delay + '"></iframe>';
  history.pushState({}, "", "/sign-in" + location.search);
});
window.change = () => {
  app.getElementById("modals").textContent = "";
  // LOG IN stays, hidden: our script must not count it then.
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
  if (event.origin === "${site.signIn}" && event.data?.status === "done") window.change();
});
</script>`;

// The number step as our own list (login-form.ts) knows it: only the names and
// texts that list asks for. The rest is made up, and so is the whole code step.
const signIn = (site) => `${head}
<div class="sso-app"><div class="sso__wrapper view"></div></div>
<script>
${bookingKit}
const params = new URLSearchParams(location.search);
window.delay = Number(params.get("delay"));
window.typed = [];
window.pastes = 0;
addEventListener("paste", () => window.pastes++);
const view = document.querySelector(".view");
const at = "position:fixed;left:20px;top:200px;width:300px;height:40px";
view.innerHTML = \`<div class="sso__wrapper"><div class="sso">
  <div class="sso__content">
    <div class="sso__title">Enter your mobile number</div>
    <div class="sso__sub-title">A 4-digit OTP will be sent on SMS</div>
    <div class="sso__phone__wrapper">
      <div class="country-code__wrapper"><div class="country-code"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" style="width:24px;height:24px" alt="Country"></div></div>
      <div class="sso__phone__code">+91</div>
      <input class="sso__phone" type="tel" autofocus id="phone-number" autocomplete="off" style="\${at}">
      <div class="sso__clear" style="display:none"><div class="sso__clear-icon"><svg width="24" height="24"></svg></div></div>
    </div>
  </div>
  <div class="sso__cta" style="${spot};background:#ddd">Next</div>
</div></div>\`;
view.querySelector(".country-code").addEventListener("click", () => {});
view.querySelector(".sso__sub-title").addEventListener("click", () => {});
const phone = view.querySelector(".sso__phone");
const clear = view.querySelector(".sso__clear");
phone.addEventListener("input", () => { clear.style.display = phone.value ? "" : "none"; });
clear.addEventListener("click", () => { phone.value = ""; clear.style.display = "none"; });
phone.addEventListener("keyup", (event) => { if (event.keyCode === 13) window.next(); });
view.querySelector(".sso__cta").addEventListener("click", () => window.next());
window.next = () => {
  window.typed.push("next");
  fetch("/api/login", { method: "POST" }).then(() => window.code(), () => window.typed.push("refused"));
};
window.code = ({ button = "Next", fields = 1 } = {}) => {
  const input = fields === 1
    ? '<input id="otp" type="number" aria-label="Code" style="' + at + '">'
    : Array.from({ length: fields }, (_, i) => '<input class="digit" type="tel" maxlength="1" style="position:fixed;top:200px;width:40px;height:40px;left:' + (20 + i * 50) + 'px">').join("");
  view.innerHTML = '<div class="sso__wrapper"><div class="sso"><div class="sso__title">Enter the code</div><p id="wrong"></p><form>' + input + '<button id="verify" style="${spot}">' + button + "</button></form></div></div>";
  view.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    fetch("/api/check", { method: "POST" }).then(() => {
      if (view.querySelector("input").value === "1111") {
        window.typed.push("wrong");
        view.querySelector("#wrong").textContent = "That code is not right";
        return;
      }
      window.typed.push("verified");
      window.success();
    }, () => window.typed.push("refused"));
  });
};
if (params.has("code")) window.code();
window.success = () => {
  const then = params.get("then");
  if (then === "frame-sso" || then === "frame-confirm") {
    view.textContent = "";
    window.ride(view, params.get("send"), then === "frame-confirm" ? "Confirm ride" : undefined);
  } else parent.postMessage({ status: "done" }, "${site.book}");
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

// A booking call: anything on the booking path except the cancel call, and one
// made-up address that doesn't say "book".
export function isBookingCall(url) {
  const { pathname } = new URL(url);
  return /^\/web-api\/(book(\/retry)?|ride\/create)\/?$/.test(pathname);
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
  if (isBookingCall(url) || /^\/(web-api|api)\//.test(pathname)) return "ok";
  if (pathname === "/ride-frame") return rideFrame;
  if (origin === site.signIn) return signIn(site);
  return top(site);
}
