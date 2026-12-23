// Runner only: turns the checkout into the test build's source. Nothing here is ever committed.
// Usage: node phones/prepare.mjs <file that gets the private address, for the later search>
import { readFileSync, writeFileSync } from "node:fs";

function change(file, from, to) {
  const text = readFileSync(file, "utf8");
  const changed = text.replace(from, to);
  if (changed === text) throw Error(`${file}: nothing to change`);
  writeFileSync(file, changed);
}
// The made-up stores also answer in a release build. The loopback check stays.
change(
  "apps/mobile/mock-origin.ts",
  '  if (typeof __DEV__ === "undefined" || !__DEV__) return;\n',
  "",
);
// The build is a public download, and the code holds one private address: keep it out.
const address = /\b100\.\d+\.\d+\.\d+\b/g;
const transport = "apps/mobile/transport.ts";
writeFileSync(
  process.argv[2],
  `${readFileSync(transport, "utf8").match(address)[0]}\n`,
);
change(transport, address, "192.0.2.1");
