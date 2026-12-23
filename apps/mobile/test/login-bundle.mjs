// Looks through a finished app bundle. A session build must hold Ola's two
// addresses and no made-up one:
//   node apps/mobile/test/login-bundle.mjs <export folder>
// With --made-up, the other way round (the simulator test build).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [folder, flag] = process.argv.slice(2);
const files = (path) =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) => files(join(path, name)))
    : [path];
const bundle = files(folder)
  .filter((path) => /\.(hbc|js)$/.test(path))
  .map((path) => readFileSync(path).toString("latin1"))
  .join("\n");

const real = ["https://book.olacabs.com", "https://accounts.olacabs.com"];
const madeUp = ["127.0.0.1:8799", "localhost:8799", "MADE-UP PAGES"];
const [wanted, unwanted] =
  flag === "--made-up" ? [madeUp, []] : [real, [...madeUp, "example.test"]];
const wrong = [
  ...wanted.filter((text) => !bundle.includes(text)).map((t) => `missing ${t}`),
  ...unwanted.filter((text) => bundle.includes(text)).map((t) => `holds ${t}`),
];
console.log(
  wrong.length ? wrong.join("\n") : `ok: ${folder} (${bundle.length} bytes)`,
);
process.exit(wrong.length ? 1 : 0);
