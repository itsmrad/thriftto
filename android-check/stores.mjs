// Test-only: the repo's mock stores, with the brand names in their saved pages made up.
import { mockServer } from "../scripts/mock-stores.mjs";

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
// Each store page asked for, as "<seconds> <host> <path>". A held store never gets its page.
const held = new Set();
stores.emit = (event, req, res) => {
  if (event === "request" && /^\/(hold|free)\//.test(req.url)) {
    const [, what, host] = req.url.split("/");
    held[what === "hold" ? "add" : "delete"](host);
    return res.end("ok");
  }
  if (event === "request" && req.url.startsWith("/store/")) {
    const { host, pathname } = new URL(decodeURIComponent(req.url.slice(7)));
    console.log(`${(Date.now() / 1000).toFixed(1)} ${host} ${pathname}`);
    if (held.has(host)) return true;
    const end = res.end.bind(res);
    // A name inside a link stays small letters: the app's readers accept no other link.
    const swap = (text, [from, to]) =>
      text.replace(from, (found) =>
        found === found.toLowerCase() ? to.toLowerCase() : to,
      );
    res.end = (body) => end(body && names.reduce(swap, body));
    // Every page takes 2 seconds, so a set-up is long enough to leave it.
    setTimeout(() => emit(event, req, res), 2000);
    return true;
  }
  return emit(event, req, res);
};
stores.listen(9089, "127.0.0.1");
