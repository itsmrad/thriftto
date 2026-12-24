/**
 * Made-up ride companies and made-up places, on this machine only, for test builds. It logs
 * nothing about a trip. Each page counts every touch, key and scroll that reaches it. Alder's page
 * is drawn the way Rapido's is and says nothing itself: the app's own reader reads it.
 *
 * Its own button books the way a real page may: it opens a sheet, then signs in and moves on to
 * another address without a load, and there one tap on the same spot sends a made-up booking
 * BOOK_MS after the last tap, without a question. FOUND_MS later the page says "Driver found". The
 * server remembers the ride, so a fresh load of the page, with a trip or without, shows it again
 * until "Cancel the ride".
 *
 *   node apps/mobile/rides/made-up/server.mjs [port]     (CERT and KEY serve it sealed)
 *   /ctl?company=birch&mode=refused    /ctl shows modes, loads, bookings, cancels, rides that run
 *                                     and what reached the pages
 *   /reset
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSealed } from "node:https";
import {
  card,
  farePage,
  NO_SERVICE_PAGE,
  WAITING,
} from "../../../../packages/capture/test/ride-page.ts";

/** The page signs in this long after "Verify", and books this long after the last tap on "Book". */
export const SIGN_IN_MS = 300;
export const BOOK_MS = 5000;
/** A driver is found this long after the booking. */
export const FOUND_MS = 4000;

export const MODES = [
  "normal",
  "slow",
  "too-slow",
  "no-service",
  "sign-in",
  "check",
  "refused",
  "too-many",
  "down",
  "changed",
  // The page shows its places in other words, in another city, or far from ours.
  "own-words",
  "other-city",
  "far",
  "unread",
  "empty",
  "offline",
];

const rupees = (from, to = from) => ({ from: from * 100, to: to * 100 });
const vehicle = (id, name, fare, waitMin = null) => ({
  id,
  vehicle: name,
  fare,
  waitMin,
});
const COMPANIES = {
  alder: {
    name: "Alder",
    fares: [
      vehicle("bike", "Bike", rupees(62), 3),
      vehicle("auto", "Auto", rupees(95, 110), 5),
      vehicle("cab", "Cab", rupees(182, 204)),
    ],
  },
  birch: {
    name: "Birch",
    fares: [
      vehicle("auto", "Auto", rupees(105, 125)),
      vehicle("cab", "Cab", rupees(215, 240)),
    ],
  },
  cedar: {
    name: "Cedar",
    fares: [vehicle("auto", "Auto", rupees(128), 7)],
  },
};

const PLACES = [
  ["Central Library", "Old Quarter", "Exampur", 22.01, 80.11],
  ["Central Library", "Riverside", "Sampleton", 22.31, 80.41],
  ["Lantern Market", "Model Town", "Exampur", 22.02, 80.12],
  ["Juniper Heights", "North End", "Exampur", 22.03, 80.13],
  ["Old Mill Station", "Canal Side", "Exampur", 22.04, 80.14],
  ["Nameless Junction", "Far Fields", "", 22.05, 80.15],
  ["Distant Depot", "Last Stop", "Exampur", 22.25, 80.35],
];

function places(query) {
  const wanted = query
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  return {
    features: PLACES.filter(([name, area, city]) =>
      wanted.every((word) =>
        `${name} ${area} ${city}`.toLowerCase().includes(word),
      ),
    ).map(([name, area, city, latitude, longitude]) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [longitude, latitude] },
      properties: {
        countrycode: "IN",
        name,
        district: area,
        ...(city && { city }),
        state: "Example Pradesh",
      },
    })),
  };
}

function answer(company, mode) {
  const { fares } = COMPANIES[company];
  if (mode === "no-service") return { state: "changed", code: "noService" };
  if (mode === "sign-in") return { state: "needs-user", why: "sign-in" };
  if (mode === "check") return { state: "needs-user", why: "check" };
  if (mode === "changed") return { state: "changed", code: "noFares" };
  if (mode === "too-many") return { state: "changed", code: "tooMany" };
  if (mode === "empty") return { state: "empty" };
  return {
    state: "ok",
    // The page puts in its two addresses.
    data: {
      // The last vehicle is shown, but its fare isn't readable.
      fares:
        mode === "unread"
          ? fares.map((fare, i) =>
              i === fares.length - 1 && i ? { ...fare, fare: null } : fare,
            )
          : fares,
    },
  };
}

/** Alder's fares, as Rapido draws them. */
function drawn(mode) {
  const say = (words) =>
    `<!doctype html><html><body><p>${words}</p></body></html>`;
  if (mode === "no-service") return NO_SERVICE_PAGE;
  if (mode === "sign-in") return say("Enter your mobile number");
  if (mode === "check") return say("Verify you are human");
  if (mode === "too-many") return say("Too many attempts");
  if (mode === "empty") return WAITING;
  const cards = [
    ["Bike", "₹ 62 - ₹ 71"],
    ["Auto", "₹ 95 - ₹ 110"],
    ["Cab", "₹ 182 - ₹ 204"],
  ].map(([name, price], i) =>
    card(
      name,
      mode === "unread" && i === 2
        ? `<div>${price}</div><div>4</div>`
        : `<div>${mode === "changed" ? price.replaceAll("₹", "Rs") : price}</div>`,
    ),
  );
  return farePage(cards.join(""), "", "");
}

/** `since`: how long the ride remembered here has run, if there is one. */
function page(company, mode, since) {
  const { name } = COMPANIES[company];
  const after = mode === "slow" ? 7000 : mode === "too-slow" ? 90_000 : 300;
  const body = drawn(mode).match(/<body>([\s\S]*)<\/body>/)[1];
  const post =
    company === "alder"
      ? `document.getElementById("own").innerHTML = ${JSON.stringify(body)};
for (const input of document.querySelectorAll("#own input")) input.value = shown[input.name];`
      : `const answer = ${JSON.stringify(answer(company, mode))};
if (answer.data) Object.assign(answer.data, shown);
window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: "thriftto-page", answer }));`;
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name} (made up)</title>
<style>
body{margin:0;padding:16px;font:16px sans-serif;background:#fff;color:#111}
h1{font-size:20px;margin:0 0 4px}
p{margin:8px 0}
#count{padding:12px;border:2px solid #111;font-weight:700}
button,input{font:inherit;width:100%;box-sizing:border-box;padding:16px;margin:8px 0;border:2px solid #111;border-radius:8px;background:#fff;color:#111}
button{background:#111;color:#fff}
.card-wrap{display:flex;justify-content:space-between;padding:12px 0}
img{display:none}
.tall{height:900px}
</style>
<h1>${name}</h1>
<p>Made-up company. Nothing here is real and no ride can be booked.</p>
<p id="count">Reached this page: 0</p>
<div id="sheet"></div>
<button type="button" id="book">Continue to a made-up booking</button>
<input aria-label="A field on the page" placeholder="A field on the page">
<p id="booked"></p>
<button type="button" id="cancel" hidden>Cancel the ride</button>
<div id="own"></div>
<div class="tall"></div>
<button type="button">Bottom of the page</button>
<script>
let trip = [];
try { trip = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch {}
const mode = ${JSON.stringify(mode)};
const end = ", Example Pradesh 500001, India";
const shown = {
  pickup: (mode === "own-words" ? "Hall 2, " : "") + trip[0] + end,
  drop: mode === "far" ? "Distant Depot, Last Stop, Exampur" + end
    : mode === "other-city" ? "Juniper Heights, Sampleton" + end
    : trip[1] + end,
};
let reached = 0;
function note(event) {
  reached += 1;
  document.getElementById("count").textContent = "Reached this page: " + reached + " (" + event.type + ")";
  navigator.sendBeacon("/reached?c=${company}&e=" + event.type);
}
for (const type of ["touchstart","mousedown","click","keydown","wheel","input"])
  addEventListener(type, note, { capture: true, passive: true });
addEventListener("scroll", note, { passive: true });
const button = document.getElementById("book");
const sheet = document.getElementById("sheet");
let step = "fares";
let sending;
const ride = document.getElementById("booked");
const cancel = document.getElementById("cancel");
let finding;
function runs(since) {
  step = "ride";
  button.textContent = "Your made-up ride is below";
  cancel.hidden = false;
  ride.textContent = "A made-up ride was requested. Looking for a driver.";
  finding = setTimeout(() => {
    ride.textContent = "Driver found (made up).";
  }, Math.max(0, ${FOUND_MS} - since));
}
cancel.addEventListener("click", () => {
  if (step !== "ride") return;
  clearTimeout(finding);
  navigator.sendBeacon("/cancelled?c=${company}");
  step = "home";
  cancel.hidden = true;
  button.textContent = "Book";
  ride.textContent = "The made-up ride was cancelled.";
});
button.addEventListener("click", () => {
  if (step === "fares") {
    step = "sheet";
    sheet.textContent = "A made-up sign-in. Type nothing.";
    button.textContent = "Verify";
  } else if (step === "sheet") {
    step = "checking";
    setTimeout(() => {
      step = "home";
      history.pushState(null, "", "/c/${company}/home");
      sheet.textContent = "Signed in, made up. Your trip is filled in.";
      button.textContent = "Book";
    }, ${SIGN_IN_MS});
  } else if (step === "home") {
    clearTimeout(sending);
    sending = setTimeout(() => {
      navigator.sendBeacon("/booked?c=${company}");
      runs(0);
    }, ${BOOK_MS});
  }
});
${since === undefined ? "" : `runs(${since});`}
setTimeout(() => { ${post} }, ${after});
</script></html>`;
}

export function madeUpServer(options = {}) {
  let modes = {};
  let loads = {};
  let reached = [];
  let booked = {};
  let cancelled = {};
  /** When each company's running ride was booked. */
  let rides = {};
  const handle = (request, response) => {
    const url = new URL(request.url, "http://made-up.invalid");
    const send = (status, type, body) => {
      response.writeHead(status, {
        "content-type": `${type}; charset=utf-8`,
        "cache-control": "no-store",
      });
      response.end(body);
    };
    const json = (body) => send(200, "application/json", JSON.stringify(body));
    if (url.pathname === "/places")
      return json(places(url.searchParams.get("q") ?? ""));
    if (url.pathname === "/reached") {
      reached.push(
        `${url.searchParams.get("c")}:${url.searchParams.get("e")}`.slice(
          0,
          40,
        ),
      );
      return send(204, "text/plain", "");
    }
    if (url.pathname === "/booked") {
      const company = url.searchParams.get("c");
      if (Object.hasOwn(COMPANIES, company)) {
        booked[company] = (booked[company] ?? 0) + 1;
        rides[company] = Date.now();
      }
      return send(204, "text/plain", "");
    }
    if (url.pathname === "/cancelled") {
      const company = url.searchParams.get("c");
      if (Object.hasOwn(rides, company)) {
        cancelled[company] = (cancelled[company] ?? 0) + 1;
        delete rides[company];
      }
      return send(204, "text/plain", "");
    }
    if (url.pathname === "/ctl") {
      const company = url.searchParams.get("company");
      const mode = url.searchParams.get("mode");
      if (company || mode) {
        if (!(company in COMPANIES) || !MODES.includes(mode))
          return send(400, "text/plain", `modes: ${MODES.join(" ")}`);
        modes[company] = mode;
      }
      return json({
        modes,
        loads,
        reached,
        booked,
        cancelled,
        running: Object.keys(rides),
      });
    }
    if (url.pathname === "/reset") {
      modes = {};
      loads = {};
      reached = [];
      booked = {};
      cancelled = {};
      rides = {};
      return json({ ok: true });
    }
    const company = url.pathname.match(/^\/c\/([a-z]+)$/)?.[1];
    if (!company || !Object.hasOwn(COMPANIES, company))
      return send(404, "text/plain", "not here");
    const mode = modes[company] ?? "normal";
    loads[company] = (loads[company] ?? 0) + 1;
    if (mode === "offline") return request.socket.destroy();
    if (mode === "refused")
      return send(403, "text/html", "<!doctype html><p>Refused.</p>");
    if (mode === "down")
      return send(503, "text/html", "<!doctype html><p>Down.</p>");
    const since = Object.hasOwn(rides, company)
      ? Date.now() - rides[company]
      : undefined;
    return send(200, "text/html", page(company, mode, since));
  };
  return options.cert
    ? createSealed(options, handle)
    : createServer(options, handle);
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 9456);
  const { CERT, KEY } = process.env;
  madeUpServer(
    CERT ? { cert: readFileSync(CERT), key: readFileSync(KEY) } : {},
  ).listen(port, "127.0.0.1", () => console.log(`made-up rides on ${port}`));
}
