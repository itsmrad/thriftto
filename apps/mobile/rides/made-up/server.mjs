/**
 * Made-up ride companies and made-up places, on this machine only, for test builds. It logs
 * nothing about a trip. Each page counts every touch, key and scroll that reaches it.
 *
 *   node apps/mobile/rides/made-up/server.mjs [port]     (CERT and KEY serve it sealed)
 *   /ctl?company=birch&mode=refused    /ctl shows modes, loads and what reached the pages
 *   /reset
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSealed } from "node:https";

export const MODES = [
  "normal",
  "slow",
  "too-slow",
  "no-service",
  "sign-in",
  "check",
  "refused",
  "changed",
  "other-place",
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
];

function places(query) {
  const wanted = query.trim().toLowerCase();
  return {
    features: PLACES.filter(([name, area, city]) =>
      `${name} ${area} ${city}`.toLowerCase().includes(wanted),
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
  if (mode === "other-place") return { state: "changed", code: "otherPlace" };
  if (mode === "empty") return { state: "empty" };
  return {
    state: "ok",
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

function page(company, mode) {
  const { name } = COMPANIES[company];
  const message = JSON.stringify({
    type: "thriftto-page",
    answer: answer(company, mode),
  });
  const after = mode === "slow" ? 7000 : mode === "too-slow" ? 90_000 : 300;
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
.tall{height:900px}
</style>
<h1>${name}</h1>
<p>Made-up company. Nothing here is real and no ride can be booked.</p>
<p>From: <b id="from"></b></p>
<p>To: <b id="to"></b></p>
<p id="count">Reached this page: 0</p>
<button type="button" id="book">Book a made-up ride</button>
<input aria-label="A field on the page" placeholder="A field on the page">
<p id="booked"></p>
<button type="button">Another made-up button</button>
<div class="tall"></div>
<button type="button">Bottom of the page</button>
<script>
let trip = [];
try { trip = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch {}
document.getElementById("from").textContent = trip[0] || "not given";
document.getElementById("to").textContent = trip[1] || "not given";
let reached = 0;
function note(event) {
  reached += 1;
  document.getElementById("count").textContent = "Reached this page: " + reached + " (" + event.type + ")";
  navigator.sendBeacon("/reached?c=${company}&e=" + event.type);
}
for (const type of ["touchstart","mousedown","click","keydown","wheel","input"])
  addEventListener(type, note, { capture: true, passive: true });
addEventListener("scroll", note, { passive: true });
document.getElementById("book").addEventListener("click", () => {
  document.getElementById("booked").textContent = "The page's own button was pressed. Nothing was booked.";
});
setTimeout(() => window.ReactNativeWebView && window.ReactNativeWebView.postMessage(${JSON.stringify(message)}), ${after});
</script></html>`;
}

export function madeUpServer(options = {}) {
  let modes = {};
  let loads = {};
  let reached = [];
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
    if (url.pathname === "/ctl") {
      const company = url.searchParams.get("company");
      const mode = url.searchParams.get("mode");
      if (company || mode) {
        if (!(company in COMPANIES) || !MODES.includes(mode))
          return send(400, "text/plain", `modes: ${MODES.join(" ")}`);
        modes[company] = mode;
      }
      return json({ modes, loads, reached });
    }
    if (url.pathname === "/reset") {
      modes = {};
      loads = {};
      reached = [];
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
    return send(200, "text/html", page(company, mode));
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
