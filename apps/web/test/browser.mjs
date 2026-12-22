// What only a real browser shows. Run by `corepack pnpm test:integration`, which CI runs.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

const web = join(import.meta.dirname, "..");

test("Back keeps the page after the skip link and after a link within the page", async (t) => {
  if (!existsSync(join(web, ".next/BUILD_ID")))
    execFileSync(
      "corepack",
      ["pnpm", "--filter", "@thriftto/web...", "run", "build"],
      { cwd: web, stdio: "inherit" },
    );
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  const next = createRequire(join(web, "package.json")).resolve(
    "next/dist/bin/next",
  );
  const server = spawn(
    process.execPath,
    [next, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: web,
      stdio: "ignore",
      env: { ...process.env, NODE_ENV: "production", THRIFTTO_API_PORT: "9" },
    },
  );
  t.after(() => server.kill());
  const url = `http://127.0.0.1:${port}`;
  for (let tries = 0; !(await fetch(url).catch(() => undefined)); tries++) {
    if (tries === 150) throw new Error("The built website didn't start");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  // Waits for the page's scripts, which run the skip link and the links.
  await page.goto(`${url}/help`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Skip to content" }).press("Enter");
  await page.locator("footer").getByRole("link", { name: "Privacy" }).click();
  await page.waitForURL(`${url}/privacy`);
  await page.waitForFunction(() => document.activeElement?.id === "content");
  await page.goBack();
  await page.waitForURL(`${url}/help`);
  await page.waitForFunction(() => document.title.startsWith("Help"));
  await page.getByRole("heading", { level: 1, name: "Help" }).waitFor();

  // A link to a part of the same page, pressed with the keyboard.
  await page.goto(url, { waitUntil: "networkidle" });
  const title = page.getByRole("heading", {
    level: 1,
    name: /^Compare before/,
  });
  await page
    .getByRole("link", { name: "How to read a price", exact: true })
    .press("Enter");
  await page.waitForFunction(
    () =>
      location.hash === "#how" &&
      Math.abs(document.getElementById("how").getBoundingClientRect().top) < 5,
  );
  await page.locator("footer").getByRole("link", { name: "Help" }).click();
  await page.waitForURL(`${url}/help`);
  await page.goBack();
  await page.waitForURL(`${url}/#how`);
  await title.waitFor();
});
