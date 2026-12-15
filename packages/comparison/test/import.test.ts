import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCatalog, MAX_BYTES } from "../dist/catalog.js";

const offer = {
  provider: "blinkit",
  productUrl: "https://blinkit.com/prn/test/prid/12345",
  pin: "560001",
  storeId: "shop-1",
  sku: "sample-500",
  label: "Sample Milk",
  variant: "Toned",
  pack: "500 ml",
  priceInr: "29.25",
  available: true,
  observedAt: "2025-03-01T12:00:00.000Z",
};
const line = `${JSON.stringify(offer)}\n`;
const cli = fileURLToPath(new URL("../dist/import.js", import.meta.url));

function fixture(t: TestContext, base = tmpdir()) {
  const dir = mkdtempSync(join(base, "thriftto-import-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "catalog.json");
}

function run(
  output: string,
  input: string | Buffer = line,
  path = "-",
  ref = "test-ref",
) {
  const args = [cli, "--input", path, "--output", output];
  if (ref) args.push("--authorization-ref", ref);
  const result = spawnSync(process.execPath, args, {
    input,
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.ifError(result.error);
  assert.equal(result.stdout, "");
  if (result.status !== 0) {
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /^(?:Usage:|Import failed\.|Cannot read feed\.)[^\n]+\n$/,
    );
    assert.doesNotMatch(
      result.stderr,
      /secret|test-ref|blinkit|shop-1|thriftto-import-/,
    );
  } else {
    assert.equal(result.stderr, "");
  }
  return result.status;
}

test("stdin and file imports preserve history and replay without duplicating observations", (t) => {
  const output = fixture(t);
  assert.equal(run(output), 0);
  assert.equal(statSync(output).mode & 0o777, 0o600);
  const file = `${output}.jsonl`;
  const later = {
    ...offer,
    priceInr: "30",
    observedAt: "2025-03-02T12:00:00.000Z",
  };
  writeFileSync(file, line + JSON.stringify(later));
  assert.equal(run(output, "", file), 0);
  const saved = readFileSync(output, "utf8");
  assert.doesNotMatch(saved, /https:|productUrl|priceInr/);
  const catalog = loadCatalog({ THRIFTTO_CATALOG_PATH: output });
  assert.deepEqual(
    catalog?.observations.map((row) => row.pricePaise),
    [2925, 3000],
  );
  assert.equal(run(output, "", file), 0);
  assert.equal(readFileSync(output, "utf8"), saved);
});

test("conflicts, invalid bytes, missing authorization and oversized feeds never replace a catalog", (t) => {
  const output = fixture(t);
  assert.equal(run(output), 0);
  const saved = readFileSync(output);
  for (const input of [
    line.replace("29.25", "40"),
    line.replace("sample-500", "another-sku"),
    `${line}secret`,
    Buffer.concat([Buffer.from(line), Buffer.of(0xff)]),
    line.padStart(MAX_BYTES + 1),
  ]) {
    assert.equal(run(output, input), 1);
  }
  assert.equal(run(output, line, "-", ""), 1);
  const file = `${output}.jsonl`;
  writeFileSync(file, line.padStart(MAX_BYTES + 1));
  assert.equal(run(output, "", file), 1);
  assert.deepEqual(readFileSync(output), saved);
  assert.equal(existsSync(`${output}.lock`), false);
});

test("refuses repo output, symlinks, occupied locks and unreadable catalog content", (t) => {
  const repo = fixture(t, import.meta.dirname);
  assert.equal(run(repo), 1);
  assert.equal(existsSync(repo), false);
  const output = fixture(t);
  const link = `${output}.link`;
  symlinkSync(output, link);
  assert.equal(run(link), 1);
  const alias = `${output}.alias`;
  symlinkSync(dirname(output), alias);
  assert.equal(run(join(alias, "catalog.json")), 1);
  const file = `${output}.jsonl`;
  writeFileSync(file, line);
  symlinkSync(file, `${file}.link`);
  assert.equal(run(output, "", `${file}.link`), 1);
  assert.equal(existsSync(output), false);
  const lock = `${output}.lock`;
  writeFileSync(lock, "secret");
  assert.equal(run(output), 1);
  assert.equal(readFileSync(lock, "utf8"), "secret");
  assert.equal(existsSync(output), false);
  rmSync(lock);
  writeFileSync(output, "secret");
  assert.equal(run(output), 1);
  assert.equal(readFileSync(output, "utf8"), "secret");
});
