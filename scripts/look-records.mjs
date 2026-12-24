// Test branch only: takes the look kit's records out of an iPhone simulator.
//   node scripts/look-records.mjs <the app's data folder in the simulator> <a folder outside the repo>
import { createHash } from "node:crypto";
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";

const PREFIX = "thriftto:look:";
const PARTS = ["afterAnswer", "atDone"];

function quit(why) {
  console.error(why);
  process.exit(1);
}

const [from, to] = process.argv.slice(2);
if (!from || !to || !existsSync(from))
  quit("Give the simulator app's data folder and a folder to fill.");
const repo = realpathSync(join(import.meta.dirname, ".."));
mkdirSync(to, { recursive: true });
const inside = relative(repo, realpathSync(to));
if (!inside.startsWith("..") && !isAbsolute(inside))
  quit("Real page content never goes into the repo.");

const looks = {};
// AsyncStorage on iOS: a short value stands in manifest.json, a long one in a file named by its key's MD5.
for (const name of globSync("**/manifest.json", { cwd: from })) {
  const file = join(from, name);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    continue;
  }
  for (const [key, short] of Object.entries(manifest ?? {})) {
    if (!key.startsWith(PREFIX)) continue;
    const hash = createHash("md5").update(key).digest("hex");
    const long = join(dirname(file), hash);
    if (typeof short !== "string" && !existsSync(long)) {
      console.error(`MISSING: ${key}`);
      process.exitCode = 1;
      continue;
    }
    const value = JSON.parse(
      typeof short === "string" ? short : readFileSync(long, "utf8"),
    );
    const [shop, page, part] = key.slice(PREFIX.length).split(":");
    const id = `${shop}-${page}`;
    looks[id] = { ...looks[id], ...(part ? { [part]: value.page } : value) };
  }
}
for (const [id, look] of Object.entries(looks)) {
  writeFileSync(join(to, `${id}.json`), JSON.stringify(look, null, 1));
  const kept = PARTS.filter((part) => look[part]);
  for (const part of kept)
    writeFileSync(
      join(to, `${id}-${part}.html`),
      look[part].source?.text ?? "",
    );
  const said = look.leftOut ? "left out" : (look.answer?.state ?? "no answer");
  const stopped = look.stopped ? `, stopped: ${look.stopped}` : "";
  console.log(`${id}: ${said}${stopped}, pages kept: ${kept.length} of 2`);
}
if (!Object.keys(looks).length) quit("No records found.");
