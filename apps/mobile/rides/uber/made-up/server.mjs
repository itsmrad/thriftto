/**
 * A made-up page in the place of Uber's, on this machine only, for test builds. The other made-up
 * ride companies are served beside it. Nothing here is real and nothing is booked.
 *
 *   node apps/mobile/rides/uber/made-up/server.mjs [port]
 *   /uber/ctl shows how often the page was loaded and what it sent
 */
import { createServer } from "node:http";
import { madeUpServer } from "../../made-up/server.mjs";

/** Ways out of the page that the app keeps shut. */
export const OUTSIDE = [
  "https://outside.example/",
  "http://outside.example/",
  "outside-app://ride",
  "tel:000",
];
export const COUNTDOWN_S = 15;

const page = (
  signedIn,
) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Made-up ride page</title>
<style>
body{margin:0;padding:16px;font:16px sans-serif;background:#fff;color:#111}
a,button,input{display:block;font:inherit;width:100%;box-sizing:border-box;padding:16px;margin:8px 0;border:2px solid #111;border-radius:8px;background:#fff;color:#111}
</style>
<h1>Made-up ride page</h1>
<p>Nothing here is real and no ride can be booked.</p>
${
  signedIn
    ? `<p>Made-up price: 123</p>
<button type="button" id="request">Request a made-up ride</button>
<p id="said">It sends by itself in ${COUNTDOWN_S} seconds.</p>
<script>
const send = (how) => {
  clearTimeout(timer);
  navigator.sendBeacon("/uber/sent?how=" + how);
  document.getElementById("said").textContent = "Sent (" + how + "). Nothing was booked.";
};
const timer = setTimeout(send, ${COUNTDOWN_S * 1000}, "countdown");
document.getElementById("request").addEventListener("click", () => send("tap"));
</script>`
    : `<form action="/uber/signed-in"><input aria-label="Made-up code"><button>Sign in</button></form>`
}
${OUTSIDE.map((url) => `<a href="${url}">${url}</a>`).join("\n")}
</html>`;

export function madeUpUber() {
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
    if (url.pathname === "/uber/ctl")
      return send("application/json", JSON.stringify({ loads, sent }));
    if (url.pathname === "/uber/sent") {
      sent.push(url.searchParams.get("how") === "tap" ? "tap" : "countdown");
      return send("text/plain", "");
    }
    if (url.pathname === "/uber" || url.pathname === "/uber/signed-in") {
      loads += 1;
      return send("text/html", page(url.pathname !== "/uber"));
    }
    others.emit("request", request, response);
  });
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 9456);
  madeUpUber().listen(port, "127.0.0.1", () =>
    console.log(`made-up rides and Uber's stand-in on ${port}`),
  );
}
