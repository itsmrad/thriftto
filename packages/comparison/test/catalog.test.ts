import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "../dist/catalog.js";
import { catalogEnv, PROVIDERS } from "./fixture.ts";

const row = {
  pin: "560001",
  provider: "blinkit",
  storeId: "shop-1",
  sku: "sample-500",
  label: "Sample Milk",
  variant: "Toned",
  pack: "500 ml",
  available: true,
  pricePaise: 2900,
  observedAt: "2025-03-01T12:00:00.000Z",
};
const file = { authorizationRef: "private-ref", observations: [row] };
const invalid = { name: "Error", message: "Invalid catalog configuration" };

function fixture(t: TestContext, base = tmpdir()) {
  const dir = mkdtempSync(join(base, "thriftto-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "catalog.json");
  return {
    path,
    read(input: unknown) {
      writeFileSync(path, JSON.stringify(input));
      return loadCatalog({ THRIFTTO_CATALOG_PATH: path });
    },
  };
}

test("catalog photos accept only credential-free HTTPS images", (t) => {
  const { read } = fixture(t);
  const withImage = (imageUrl: string) =>
    read({ ...file, observations: [{ ...row, imageUrl }] });
  const image = "https://cdn.grofers.com/milk.webp";
  assert.equal(
    withImage(`${image}?w=200#fragment`)?.observations[0]?.imageUrl,
    image,
  );
  for (const bad of [
    "https://cdn.zeptonow.com/a.jpg",
    "https://cdn.grofers.com.example/a.jpg",
    "https://cdn.grofers.com/icon.svg",
    "http://cdn.grofers.com/a.jpg",
    "data:image/png,none",
    "https://user:pass@cdn.grofers.com/a.jpg",
  ])
    assert.throws(() => withImage(bad), invalid);
});

test("no implicit sample data or fallback from invalid configuration", () => {
  assert.equal(loadCatalog({}), undefined);
  for (const env of [
    { THRIFTTO_CATALOG_PATH: "/missing.json" },
    { THRIFTTO_CATALOG_PATH: "" },
    { THRIFTTO_CATALOG_PATH: "catalog.json" },
  ]) {
    assert.throws(() => loadCatalog(env), invalid);
  }
});

test("catalog has two isolated packs with six providers and sample history", (t) => {
  const catalog = loadCatalog(catalogEnv(t));
  assert.equal(catalog?.mode, "catalog");
  const rows = catalog.observations;
  assert.equal(rows.length, 36);
  assert.ok(
    rows.every((r) => r.pin === "560001" && r.label.includes("Sample")),
  );
  assert.equal(new Set(rows.map((r) => r.sku)).size, 2);
  for (const provider of PROVIDERS) {
    for (const pack of ["500 ml", "1 L"]) {
      const history = rows.filter(
        (r) => r.provider === provider && r.pack === pack,
      );
      assert.equal(new Set(history.map((r) => r.observedAt)).size, 3);
      const latest = Math.max(...history.map((r) => Date.parse(r.observedAt)));
      assert.ok(latest <= Date.now() && latest >= Date.now() - 900_000);
    }
  }
});

test("catalog keeps separate PIN, provider, store and observation histories without exposing provenance", (t) => {
  const { read } = fixture(t);
  const observations = [
    row,
    { ...row, pin: "110001" },
    { ...row, provider: "zepto" },
    { ...row, storeId: "shop-2" },
    { ...row, observedAt: "2025-03-02T12:00:00.000Z" },
  ];
  assert.deepEqual(read({ ...file, observations }), {
    mode: "catalog",
    observations,
  });
  assert.equal(loadCatalog({}), undefined);
});

test("rejects malformed files or missing provenance without leaking data", (t) => {
  const { read } = fixture(t);
  for (const input of [
    { observations: [row] },
    { ...file, authorizationRef: " " },
    { ...file, authorizationRef: "ref\u200f1" },
    { ...file, mode: "catalog" },
    { ...file, observations: [] },
  ]) {
    assert.throws(() => read(input), invalid);
  }
  for (const change of [
    { pin: "012345" },
    { provider: "other" },
    { storeId: "" },
    { sku: " " },
    { label: "Milk\n" },
    { label: "Milk\u202e123" },
    { pack: "\u2066500 ml\u2069" },
    { pack: "X".repeat(129) },
    { available: "yes" },
    { pricePaise: 0 },
    { pricePaise: 29.5 },
    { pricePaise: Number.MAX_SAFE_INTEGER + 1 },
    { observedAt: "2025-02-30T12:00:00.000Z" },
    { observedAt: "2025-03-01T12:00:00+05:30" },
    { observedAt: new Date(Date.now() + 86_400_000).toISOString() },
    { unexpected: true },
  ]) {
    assert.throws(
      () => read({ ...file, observations: [{ ...row, ...change }] }),
      invalid,
    );
  }
});

test("rejects duplicate timestamps, conflicting stock and inconsistent SKU metadata", (t) => {
  const { read } = fixture(t);
  for (const change of [
    {},
    { available: false },
    { pricePaise: 3000 },
    { storeId: "shop-2", pack: "1 L" },
    { provider: "zepto", variant: "Whole" },
    { pin: "110001", label: "Other Milk" },
  ]) {
    assert.throws(
      () => read({ ...file, observations: [row, { ...row, ...change }] }),
      invalid,
    );
  }
});

test("rejects valid catalogs in the repo, including through symlinks", (t) => {
  const local = fixture(t, fileURLToPath(new URL("../dist/", import.meta.url)));
  assert.throws(() => local.read(file), invalid);
  const { path } = fixture(t);
  symlinkSync(local.path, path);
  assert.throws(() => loadCatalog({ THRIFTTO_CATALOG_PATH: path }), invalid);
});

test("rejects missing, non-file, malformed and oversized inputs", (t) => {
  const { path } = fixture(t);
  const read = () => loadCatalog({ THRIFTTO_CATALOG_PATH: path });
  assert.throws(read, invalid);
  assert.throws(
    () => loadCatalog({ THRIFTTO_CATALOG_PATH: tmpdir() }),
    invalid,
  );
  writeFileSync(path, '{"authorizationRef":"private-ref"');
  assert.throws(read, invalid);
  writeFileSync(path, `${JSON.stringify(file)}${" ".repeat(4 * 1024 * 1024)}`);
  assert.throws(read, invalid);
  const observations = Array.from({ length: 10_001 }, (_, i) => ({
    ...row,
    storeId: `shop-${i}`,
  }));
  writeFileSync(path, JSON.stringify({ ...file, observations }));
  assert.throws(read, invalid);
});
