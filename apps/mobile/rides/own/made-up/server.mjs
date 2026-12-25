/**
 * Made-up websites in the place of Uber's and Ola's, on this machine only, for test builds. The
 * other made-up ride companies are served beside them. Nothing here is real and nothing is booked.
 *
 *   node apps/mobile/rides/own/made-up/server.mjs [port]
 *   /own/ctl shows how often a page was loaded and what it sent
 */
import { createServer } from "node:http";
import { madeUpServer } from "../../made-up/server.mjs";

export const COUNTDOWN_S = 15;

const page = (
  site,
  step,
  trip,
) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Made-up ${site}</title>
<style>
body{margin:0;padding:16px;font:16px sans-serif;background:#fff;color:#111}
a,button,input,iframe{display:block;font:inherit;width:100%;box-sizing:border-box;padding:16px;margin:8px 0;border:2px solid #111;border-radius:8px;background:#fff;color:#111}
</style>
<h1>Made-up ${site}</h1>
<p>Nothing here is real and no ride can be booked.</p>
<p id="trip"></p>
<script>document.getElementById("trip").textContent = ${JSON.stringify(trip).replaceAll("<", "\\u003c")};</script>
${
  step === "ride"
    ? `<p>Made-up price: 123</p>
<button type="button" id="request">Request a made-up ride</button>
<p id="said">It sends by itself in ${COUNTDOWN_S} seconds.</p>
<script>
const send = (how) => {
  clearTimeout(timer);
  navigator.sendBeacon("/own/sent?how=" + how);
  document.getElementById("said").textContent = "Sent (" + how + "). Nothing was booked.";
};
const timer = setTimeout(send, ${COUNTDOWN_S * 1000}, "countdown");
document.getElementById("request").addEventListener("click", () => send("tap"));
</script>`
    : step === "pay"
      ? `<a href="upi://pay?pa=nobody@example&am=1">Pay with a UPI app</a>
<a href="/own/${site}/ride">Back to the ride</a>`
      : `<form action="/own/${site}/ride"><input name="code" aria-label="Made-up code"><button>Sign in</button></form>`
}
<iframe title="A frame of the page" srcdoc="A frame of the page"></iframe>
<a href="/own/${site}/pay">Pay</a>
<a href="/own/${site}/pay" target="_blank">A new window</a>
<a href="${site === "ola" ? "olacabs" : "uber"}://open">Open the company's app</a>
<a href="https://play.google.com/store/apps/details?id=example">Get the app</a>
<a href="tel:000">Call</a>
<a href="mailto:nobody@example.invalid">Write</a>
<button type="button" id="empty">Pay in an empty window</button>
<script>
// A payment button's own call: an empty window, then a form posted into it by its name.
document.getElementById("empty").addEventListener("click", () => {
  const opened = window.open("", "made_up_payment");
  const form = document.createElement("form");
  Object.assign(form, { method: "post", action: "/own/${site}/pay", target: "made_up_payment" });
  if (opened) document.body.append(form), form.submit();
  else document.getElementById("trip").textContent = "The page got no window.";
});
</script>
<button type="button" onclick="navigator.geolocation.getCurrentPosition(() => alert('Place read'), (e) => alert(e.message))">Use my place</button>
</html>`;

export function madeUpOwn() {
  const others = madeUpServer();
  let loads = 0;
  const sent = [];
  return createServer((request, response) => {
    const url = new URL(request.url, "http://made-up.invalid");
    const send = (type, body) => {
      response.writeHead(200, {
        "content-type": `${type}; charset=utf-8`,
        "cache-control": "no-store",
      });
      response.end(body);
    };
    if (url.pathname === "/own/ctl")
      return send("application/json", JSON.stringify({ loads, sent }));
    if (url.pathname === "/own/sent") {
      sent.push(url.searchParams.get("how") === "tap" ? "tap" : "countdown");
      return send("text/plain", "");
    }
    const [, site, step] =
      url.pathname.match(/^\/own\/(uber|ola)(?:\/(ride|pay))?$/) ?? [];
    if (!site) return others.emit("request", request, response);
    loads += 1;
    const [from, to] = ["pickup_name", "drop_name"].map((name) =>
      url.searchParams.get(name),
    );
    send("text/html", page(site, step, from ? `${from} to ${to}` : ""));
  });
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 9456);
  madeUpOwn().listen(port, "127.0.0.1", () =>
    console.log(`made-up rides and websites on ${port}`),
  );
}
