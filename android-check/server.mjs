// Test-only: the mock stores plus what the Android checks need. CHECK_LOG gets every line.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { MOCK_ROOT, CHECK_LOG, CHECK_STORES, CHECK_PROBE, CHECK_PUSH } =
  process.env;
// One checkout serves both builds, so both meet the same pages.
const { mockServer } = await import(
  pathToFileURL(join(MOCK_ROOT, "scripts/mock-stores.mjs"))
);
const stores = mockServer();
const note = (line) => appendFileSync(CHECK_LOG, `${line}\n`);

const probe = `<!doctype html><body>probe<script>
const steps = [
  ["hello", () => {}],
  ["push-same", () => history.pushState(null, "", location.href)],
  ["push-query", () => history.pushState(null, "", "/start?x=2")],
  ["replace", () => history.replaceState(null, "", "/start?x=3")],
  ["hash", () => { location.hash = "h"; }],
];
const say = (data) => window.ReactNativeWebView.postMessage(data);
function step() {
  const next = steps.shift();
  if (!next) return say("end");
  next[1]();
  setTimeout(() => { say(next[0]); setTimeout(step, 500); }, 500);
}
setTimeout(step, 1000);
</script>`;

// Changes the page's own address once, between the app's question and the page's answer.
const pusher = (mode) => `<script>(() => {
  const bridge = window.ReactNativeWebView;
  if (!bridge) return;
  const send = bridge.postMessage.bind(bridge);
  const mode = ${JSON.stringify(mode)};
  let pushed = false;
  window.ReactNativeWebView = {
    postMessage(data) {
      const reply = mode === "same-search" || /^thriftto-location:[^:]+:(?!trace:|session:|account:)/.test(data);
      if (pushed || !reply) return send(data);
      pushed = true;
      history.pushState(null, "", location.href + (mode === "moved-location" ? "#moved" : ""));
      void fetch("/pushed?" + encodeURIComponent(mode + " " + decodeURIComponent(location.pathname.slice(7))));
      setTimeout(() => send(data), 500);
    },
  };
})();</script>`;

createServer((req, res) => {
  if (req.url === "/log") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      note(`APP ${body}`);
      res.end();
    });
    return;
  }
  if (req.url === "/check.json")
    return res.writeHead(200, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        probe: CHECK_PROBE === "1",
        stores: CHECK_STORES.split(","),
        runs: 3,
      }),
    );
  if (req.url.startsWith("/start"))
    return res.writeHead(200, { "Content-Type": "text/html" }).end(probe);
  if (req.url.startsWith("/pushed?")) {
    note(`PUSHED ${decodeURIComponent(req.url.slice(8))}`);
    return res.end();
  }
  if (req.url.startsWith("/store/")) {
    const target = decodeURIComponent(req.url.slice(7));
    note(`LOAD ${target}`);
    const search = /[?&](q|query)=/.test(target);
    if (CHECK_PUSH && search === (CHECK_PUSH === "same-search")) {
      const writeHead = res.writeHead.bind(res);
      const end = res.end.bind(res);
      res.writeHead = (status, headers) =>
        writeHead(
          status,
          headers && {
            ...headers,
            "Content-Security-Policy": `${headers["Content-Security-Policy"]}; connect-src 'self'`,
          },
        );
      res.end = (body) => end(body && body + pusher(CHECK_PUSH));
    }
  }
  stores.emit("request", req, res);
}).listen(9089, "127.0.0.1");
