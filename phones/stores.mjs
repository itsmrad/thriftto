// Test-only: the repo's made-up stores, with the brand names in their saved pages made up too,
// and a list of what happened when: page loads, how long each page stayed open, and what the
// app itself saved about each store.
// Usage: node phones/stores.mjs <events.jsonl> [the app's data folder on this machine]
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mockServer, PROVIDERS, STORES } from "./mock.bundle.mjs";

const [out, data] = process.argv.slice(2);
const log = (event) =>
  appendFileSync(out, `${JSON.stringify({ t: Date.now(), ...event })}\n`);
const names = [
  [/amul/gi, "Meadow"],
  [/nandini/gi, "Valley"],
  [/country delight/gi, "Hill Farm"],
  [/epigamia/gi, "Orchard"],
  [/phab/gi, "Pebble"],
  [/goodlife|taaza|shubham/gi, "Daily"],
];
const stores = mockServer();
const emit = stores.emit.bind(stores);
let pages = 0;
stores.emit = (event, req, res) => {
  if (event !== "request") return emit(event, req, res);
  if (req.url.startsWith("/open/")) {
    log({ type: "open", page: Number(req.url.slice(6)) });
    return res.writeHead(204).end();
  }
  if (!req.url.startsWith("/store/")) return emit(event, req, res);
  const url = URL.parse(decodeURIComponent(req.url.slice(7)));
  const page = ++pages;
  const store = PROVIDERS.find((id) => STORES[id].host === url?.host);
  log({ type: "load", page, store, path: url?.pathname });
  // The page says every half second that it is still open.
  const beat = `<script>{const beat=()=>fetch("/open/${page}").catch(()=>{});beat();setInterval(beat,500)}</script></body>`;
  const head = res.writeHead.bind(res);
  res.writeHead = (status, headers) => {
    const policy = headers?.["Content-Security-Policy"];
    return head(
      status,
      policy
        ? {
            ...headers,
            "Content-Security-Policy": `${policy}; connect-src 'self'`,
          }
        : headers,
    );
  };
  const end = res.end.bind(res);
  res.end = (body) =>
    end(
      body &&
        names
          .reduce(
            // A name inside a link stays small letters: the app's readers accept no other link.
            (text, [from, to]) =>
              text.replace(from, (found) =>
                found === found.toLowerCase() ? to.toLowerCase() : to,
              ),
            body,
          )
          .replace("</body>", beat),
    );
  return emit(event, req, res);
};
stores.listen(9089, "127.0.0.1", () => log({ type: "ready" }));

if (data) {
  const manifest = join(
    data,
    "Library/Application Support/com.itsmrad.thriftto/RCTAsyncLocalStorage_V1/manifest.json",
  );
  const known = {};
  let raw;
  setInterval(() => {
    if (!existsSync(manifest)) return;
    try {
      const next = readFileSync(manifest, "utf8");
      if (next === raw) return;
      const saved = JSON.parse(next);
      raw = next;
      const states = JSON.parse(saved["thriftto.storeAccess"] ?? "{}");
      for (const store of PROVIDERS) {
        const state = states[store];
        if (state === undefined || state === known[store]) continue;
        known[store] = state;
        log({ type: "state", store, state });
      }
      const keys = Object.keys(saved).sort().join(" ");
      if (keys !== known.keys) {
        known.keys = keys;
        log({ type: "saved", keys });
      }
    } catch {
      // Caught the file half written: the next look reads it whole.
    }
  }, 50);
}
