// Test-only: the mock stores plus what the Android checks need. CHECK_LOG gets every line.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const {
  MOCK_ROOT,
  CHECK_LOG,
  CHECK_JOB = "stores",
  CHECK_STORES = "",
  CHECK_PUSH,
  CHECK_LINGER = "0",
} = process.env;
// One checkout serves both builds, so both meet the same pages.
const { mockServer } = await import(
  pathToFileURL(join(MOCK_ROOT, "scripts/mock-stores.mjs"))
);
const stores = mockServer();
const note = (line) => appendFileSync(CHECK_LOG, `${line}\n`);

const pages = {
  // Says hello once loaded. With ?slow=1 it changes its address while still loading.
  "/start": `<!doctype html><title>start</title><body>start<script>
addEventListener("load", () => window.ReactNativeWebView.postMessage("hello"));
if (location.search === "?slow=1") {
  document.write('<img src="/slow">');
  setTimeout(() => history.pushState(null, "", "/start?slow=1&x=early"), 500);
}
</script>`,
  // Another origin's frame, passing on whatever its parent hands it.
  "/relay": `<!doctype html><body><script>
addEventListener("message", (event) => {
  window.ReactNativeWebView.postMessage(event.data);
  event.source.postMessage("relayed", "*");
});
</script>`,
  "/count": `<!doctype html><title>count</title><body><script>
let n = 0;
setInterval(() => window.ReactNativeWebView.postMessage(String(++n)), 250);
</script>`,
};

// Runs in a mock store page, ahead of the app's scripts: it stands between them
// and the bridge, and acts once, when the page is about to answer.
const fixture = (mode) => `<script>(() => {
  const bridge = window.ReactNativeWebView;
  if (!bridge) return;
  const send = bridge.postMessage.bind(bridge);
  const mode = ${JSON.stringify(mode)};
  const kind = mode.split("-")[0];
  const mark = (extra = "") => navigator.sendBeacon("/pushed?" + encodeURIComponent(mode + " " + decodeURIComponent(location.pathname.slice(7)) + extra));
  // A different answer, "sign in", so that taking it would show in the outcome.
  const forged = (data, otherJob) => {
    const place = /^thriftto-location:([^:]+):/.exec(data);
    if (place) return "thriftto-location:" + (otherJob ? "00000000-0000-0000-0000-000000000000" : place[1]) + ":login";
    const envelope = JSON.parse(data);
    if (otherJob) envelope.operation += "x";
    envelope.data = JSON.stringify({ type: "thriftto-capture", page: "login", candidates: [], diagnostic: { cards: 0, reason: "none" } });
    return JSON.stringify(envelope);
  };
  const move = () => history.pushState(null, "", kind === "same" || kind === "stale" ? location.href : kind === "hash" ? location.href + "#moved" : location.pathname + "?moved=1");
  let acted = false;
  let held = null;
  // copies / invents: the old document keeps its answer and our id for the next one.
  const foreign = kind === "copies" || kind === "invents";
  const kept = foreign ? JSON.parse(sessionStorage.getItem("kept") ?? "null") : null;
  const invented = "11111111-invented";
  if (kept) {
    sessionStorage.removeItem("kept");
    const wanted = kind === "copies" ? kept.id : invented;
    try {
      window.__thrifttoDocument = wanted;
    } catch {}
    send(kept.data);
    mark(" early id=" + (window.__thrifttoDocument === wanted ? "set" : "not-set"));
    // Fired only if the app takes this for the old document: it hands over the new code.
    addEventListener("thriftto-document", () => {
      send(kept.data);
      mark(" handed-code");
    });
  }
  // "copied": every document draws the same "random" values, so an id the page makes up
  // comes out the same in the new document and only the app's one-time code differs.
  if (kind === "copied") {
    Math.random = () => 0.5;
    crypto.randomUUID = () => "11111111-1111-4111-8111-111111111111";
    crypto.getRandomValues = (array) => array.fill(7);
  }
  const lateReply = kind === "late" || kind === "copied";
  // The new document: the old one's answer arrives before anyone has asked.
  const old = lateReply ? sessionStorage.getItem("stale") : null;
  if (old !== null) {
    sessionStorage.removeItem("stale");
    send(old);
    mark(" early");
  }
  // Names of the fields in which two replies differ.
  const differs = (a, b) => {
    const [x, y] = [JSON.parse(a), JSON.parse(b)];
    return Object.keys({ ...x, ...y }).filter((key) => key !== "data" && x[key] !== y[key]).join("+") || "none";
  };
  window.ReactNativeWebView = {
    postMessage(data) {
      const reply = /^thriftto-location:[^:]+:(?!trace:|session:|account:)/.test(data) || (data.startsWith("{") && data.includes("thriftto-capture"));
      if (kept && data.startsWith("thriftto-document:")) {
        const id = data.split(":").slice(2).join(":");
        mark(" answered=" + (id === kept.id ? "our-id" : id === invented ? "invented" : "its-own"));
        return send(data);
      }
      // The answer under the old code arrives after the code was renewed.
      if (held && reply) {
        send(held);
        held = null;
        mark(" asked");
        return setTimeout(() => send(data), 300);
      }
      if (acted || !reply) return send(data);
      acted = true;
      const later = () => setTimeout(() => send(data), 500);
      if (kind === "stale") {
        held = forged(data, false);
        return move();
      }
      if (foreign) {
        if (!kept) {
          sessionStorage.setItem("kept", JSON.stringify({ id: window.__thrifttoDocument ?? null, data: forged(data, false) }));
          return location.reload();
        }
        send(kept.data);
        mark(" asked");
        return later();
      }
      // Control: the forged answer under the current question must be taken.
      if (kind === "accept") {
        mark();
        return send(forged(data, false));
      }
      if (lateReply) {
        if (old === null) {
          sessionStorage.setItem("stale", forged(data, false));
          return location.reload();
        }
        mark(" asked differs=" + differs(old, forged(data, false)));
        send(old);
        return later();
      }
      if (kind === "after") {
        send(data);
        move();
        return mark();
      }
      if (kind === "reload") {
        // The old document's answer arrives after the new one has been asked.
        const old = sessionStorage.getItem("stale");
        if (old === null) {
          sessionStorage.setItem("stale", forged(data, false));
          return location.reload();
        }
        sessionStorage.removeItem("stale");
        mark();
        send(old);
        return later();
      }
      if (kind === "code") {
        mark();
        send(forged(data, true));
        return later();
      }
      if (kind === "origin") {
        const frame = document.createElement("iframe");
        let answered = false;
        const answer = () => {
          if (answered) return;
          answered = true;
          later();
        };
        addEventListener("message", (event) => {
          if (event.data !== "relayed") return;
          mark();
          answer();
        });
        frame.src = "http://localhost:9089/relay";
        frame.onload = () => {
          frame.contentWindow.postMessage(forged(data, false), "*");
          setTimeout(answer, 1500);
        };
        return document.body.append(frame);
      }
      move();
      mark();
      later();
    },
  };
})();</script>`;

const html = { "Content-Type": "text/html; charset=utf-8" };

createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/log" || path === "/pushed") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      note(
        path === "/log"
          ? `APP ${body}`
          : `PUSHED ${decodeURIComponent(req.url.slice(8))}`,
      );
      res.end();
    });
    return;
  }
  if (path === "/check.json")
    return res.writeHead(200, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        job: CHECK_JOB,
        stores: CHECK_STORES.split(",").filter(Boolean),
        runs: 3,
        linger: Number(CHECK_LINGER),
      }),
    );
  if (pages[path]) return res.writeHead(200, html).end(pages[path]);
  if (path === "/redirect")
    return res.writeHead(302, { Location: "/start?x=5" }).end();
  if (path === "/slow") return void setTimeout(() => res.end(), 2000);
  if (path.startsWith("/store/")) {
    const target = decodeURIComponent(req.url.slice(7));
    note(`LOAD ${target}`);
    const search = /[?&](q|query)=/.test(target);
    const here = CHECK_PUSH?.endsWith("-search")
      ? search
      : CHECK_PUSH?.endsWith("-location")
        ? !search
        : true;
    if (CHECK_PUSH && here) {
      const writeHead = res.writeHead.bind(res);
      const end = res.end.bind(res);
      res.writeHead = (status, headers) =>
        writeHead(
          status,
          headers && {
            ...headers,
            "Content-Security-Policy": `${headers["Content-Security-Policy"]}; connect-src 'self'; frame-src http://localhost:9089`,
          },
        );
      // A page that sets an id has to run before the app asks, so it goes first.
      const first = /^(copies|invents)-/.test(CHECK_PUSH);
      res.end = (body) =>
        end(
          body &&
            (first
              ? body.replace("<!doctype html>", () => "<!doctype html>" + fixture(CHECK_PUSH))
              : body + fixture(CHECK_PUSH)),
        );
    }
  }
  stores.emit("request", req, res);
}).listen(9089, "127.0.0.1");
