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
stores.emit = (event, req, res) => {
  if (event === "request" && req.url.startsWith("/store/")) {
    const end = res.end.bind(res);
    // A name inside a link stays small letters: the app's readers accept no other link.
    const swap = (text, [from, to]) =>
      text.replace(from, (found) =>
        found === found.toLowerCase() ? to.toLowerCase() : to,
      );
    res.end = (body) => end(body && names.reduce(swap, body));
  }
  return emit(event, req, res);
};
stores.listen(9089, "127.0.0.1");
