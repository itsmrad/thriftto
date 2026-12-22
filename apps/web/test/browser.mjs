// What only a real browser shows. Run by `corepack pnpm test:integration`, which CI runs.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer as createApi } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

const web = join(import.meta.dirname, "..");

test("Back and keyboard focus keep their place", async (t) => {
  if (!existsSync(join(web, ".next/BUILD_ID")))
    execFileSync(
      "corepack",
      ["pnpm", "--filter", "@thriftto/web...", "run", "build"],
      { cwd: web, stdio: "inherit" },
    );
  // A price API that always fails, and can be made to take its time.
  let held = Promise.resolve();
  const api = createApi(async (_request, response) => {
    await held;
    response.writeHead(503).end();
  }).listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());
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
      env: {
        ...process.env,
        NODE_ENV: "production",
        THRIFTTO_API_PORT: String(api.address().port),
      },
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

  // The old pages' skip link, then a link and Back.
  await page.goto(`${url}/search`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Skip to content" }).press("Enter");
  await page.getByRole("link", { name: /^Paste a shopping list/ }).click();
  await page.waitForURL(`${url}/list`);
  await page.goBack();
  await page.waitForURL(`${url}/search`);
  await page.getByRole("heading", { level: 1, name: /^Compare/ }).waitFor();

  // The price API fails here, so every search and every retry ends in the error heading.
  const focused = (tag) =>
    page.waitForFunction((tag) => document.activeElement?.tagName === tag, tag);
  const box = page.getByRole("searchbox");
  await page.goto(`${url}/search?pin=560001&q=milk`, {
    waitUntil: "networkidle",
  });
  assert.equal(
    await page.evaluate(() => document.activeElement.tagName),
    "BODY",
  );
  await page.getByRole("button", { name: "Try again" }).press("Enter");
  await focused("H1");
  for (const words of ["eggs", "eggs"]) {
    await box.fill(words);
    await box.press("Enter");
    await page.waitForURL(/q=eggs/);
    await focused("H1");
  }
  // Somebody typing while prices load keeps both the focus and the words.
  let release;
  held = new Promise((resolve) => {
    release = resolve;
  });
  const loading = page.getByText("Checking prices…");
  await box.fill("rice");
  await box.press("Enter");
  await page.waitForURL(/q=rice/);
  await loading.waitFor();
  // The new words brought a new box; typing starts at its end.
  await box.press("End");
  await box.pressSequentially(" flour");
  release();
  await loading.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Try again" }).waitFor();
  await page.waitForTimeout(200);
  assert.equal(await box.inputValue(), "rice flour");
  assert.equal(await box.evaluate((el) => el === document.activeElement), true);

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
  await page.waitForFunction(() => document.activeElement?.id === "how");
  await page.locator("footer").getByRole("link", { name: "Help" }).click();
  await page.waitForURL(`${url}/help`);
  await page.goBack();
  await page.waitForURL(`${url}/#how`);
  await title.waitFor();
});
