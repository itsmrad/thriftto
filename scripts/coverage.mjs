import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { cartScript, locationScript } from "../apps/mobile/capture.bundle.ts";

const dir = mkdtempSync(resolve(".coverage-"));
try {
  writeFileSync(`${dir}/cart.js`, cartScript);
  writeFileSync(`${dir}/location.js`, locationScript);
  // The passes share the folder, but each writes and reports only its own files.
  const results = await Promise.all(
    [
      [
        "packages/capture/dist/**/*.js",
        91.39,
        "packages/capture/test/*.test.ts",
      ],
      [
        "apps/mobile/basket/*.ts",
        98.56,
        "apps/mobile/test/{basket,recheck,fees,item-prices}.test.ts",
      ],
      [`${dir}/cart.js`, 50.91, "apps/mobile/test/cart.test.ts"],
      [
        `${dir}/location.js`,
        96.98,
        "apps/mobile/test/{location-sync.test.ts,minutes-place.test.mjs}",
      ],
    ].map(
      ([pattern, floor, tests]) =>
        new Promise((done) => {
          execFile(
            process.execPath,
            [
              "--import",
              "./scripts/coverage-vm.mjs",
              "--experimental-test-coverage",
              `--test-coverage-include=${pattern}`,
              "--test",
              tests,
            ],
            {
              env: { ...process.env, COVERAGE_DIR: dir, NO_COLOR: "1" },
              maxBuffer: Number.POSITIVE_INFINITY,
            },
            (error, stdout, stderr) =>
              done({ pattern, floor, error, stdout, stderr }),
          );
        }),
    ),
  );
  for (const { pattern, floor, error, stdout, stderr } of results) {
    const report = stdout.slice(stdout.indexOf("start of coverage report"));
    console.log(report);
    const lines = Number(report.match(/all files\s+\|\s+([\d.]+)/)?.[1]);
    if (error || !/\.(?:js|ts)\s+\|/.test(report) || !(lines >= floor)) {
      console.error(
        `${pattern}: required ${floor}% lines, got ${lines}%`,
        stderr,
      );
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(dir, { recursive: true });
}
