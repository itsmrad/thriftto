import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { pickTheme } from "../src/app/(site)/theme.ts";
import { defaultTheme } from "../src/app/themes.ts";

const web = join(import.meta.dirname, "..");

test("only the preview lets a visitor pick a theme", () => {
  const ids = [defaultTheme, "other"];
  delete process.env.THRIFTTO_PREVIEW;
  assert.equal(pickTheme("other", ids), defaultTheme);
  process.env.THRIFTTO_PREVIEW = "1";
  assert.equal(pickTheme("other", ids), "other");
  assert.equal(pickTheme("nope", ids), defaultTheme);
  assert.equal(pickTheme(undefined, ids), defaultTheme);
  delete process.env.THRIFTTO_PREVIEW;
});

const named =
  "black|white|gr[ae]y|silver|red|green|blue|yellow|orange|purple|pink|teal|navy|maroon|olive|lime|aqua|cyan|magenta|fuchsia|brown|gold|beige|ivory";

/** Colours written out instead of taken from the theme. */
function fixedColours(file: string, text: string) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const patterns = [
    /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})\b/gi,
    /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi,
    file.endsWith(".css")
      ? new RegExp(`:[^;{}]*(?<![-\\w])(?:${named})(?![-\\w])[^;{}]*;`, "gi")
      : new RegExp(
          `(?:color|fill|stroke|background)\\w*\\s*[:=]\\s*\\{?\\s*["'](?:${named})["']`,
          "gi",
        ),
  ];
  return patterns.flatMap((pattern) => code.match(pattern) ?? []);
}

test("the new site takes every colour from the theme", () => {
  for (const [file, text] of [
    ["a.css", "a { color: #fff; }"],
    ["a.css", "a { border: 1px solid white; }"],
    ["a.css", "a { box-shadow: 0 0 1px rgb(0 0 0 / 0.4); }"],
    ["a.tsx", '<path fill="red" />'],
  ] as const)
    assert.equal(fixedColours(file, text).length, 1, text);
  assert.deepEqual(
    fixedColours("a.css", "a { white-space: nowrap; color: var(--ink); }"),
    [],
  );

  const app = join(web, "src/app");
  const files = [
    "global-not-found.tsx",
    ...readdirSync(join(app, "(site)"), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(tsx?|css)$/.test(file))
      .map((file) => join("(site)", file)),
  ];
  assert.ok(files.includes(join("(site)", "site.css")));
  for (const file of files)
    assert.deepEqual(
      fixedColours(file, readFileSync(join(app, file), "utf8")),
      [],
      file,
    );
});

// The rest runs the built site: `corepack pnpm check` builds before it tests.
const servers: ChildProcess[] = [];
let site = "";
let preview = "";

async function start(env: Record<string, string>) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
  const server = spawn(
    process.execPath,
    [next, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: web,
      stdio: "ignore",
      // No API listens on port 9, so the old pages never read a real catalogue.
      env: {
        ...process.env,
        NODE_ENV: "production",
        THRIFTTO_API_PORT: "9",
        THRIFTTO_PREVIEW: "",
        ...env,
      },
    },
  );
  servers.push(server);
  const url = `http://127.0.0.1:${port}`;
  for (let tries = 0; tries < 150; tries++) {
    if (await fetch(url).catch(() => undefined)) return url;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The built website didn't start");
}

before(async () => {
  assert.ok(
    existsSync(join(web, ".next/BUILD_ID")),
    "Build the website first: corepack pnpm build",
  );
  site = await start({});
  preview = await start({ THRIFTTO_PREVIEW: "1" });
});
after(() => {
  for (const server of servers) server.kill();
});

async function get(path: string, base = site, cookie = "") {
  const response = await fetch(`${base}${path}`, { headers: { cookie } });
  return { response, html: await response.text() };
}

const heading = (html: string) => /<h1[^>]*>([^<]*)/.exec(html)?.[1];
const themes = (html: string) =>
  [...html.matchAll(/<link rel="stylesheet" href="\/themes\/([^"]+)\.css"/g)]
    .map((match) => match[1])
    .join();

function assertScriptsAllowed(response: Response, html: string) {
  const policy = response.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  assert.ok(nonce, "no nonce in the policy");
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  assert.ok(scripts.length);
  for (const tag of scripts) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
}

const pages = [
  ["/", 200, "thriftto"],
  ["/help", 200, "Help"],
  ["/privacy", 200, "Privacy"],
  ["/nothing-here", 404, "This page doesn’t exist"],
  ["/help/nothing", 404, "This page doesn’t exist"],
] as const;

test("new pages answer with their heading, one theme and runnable scripts", async () => {
  for (const [path, status, title] of pages) {
    const { response, html } = await get(path);
    assert.equal(response.status, status, path);
    assert.equal(heading(html), title, path);
    assert.match(html, /<html lang="en-IN"/, path);
    assert.match(html, /<meta name="robots" content="noindex/, path);
    assert.equal(themes(html), defaultTheme, path);
    assertScriptsAllowed(response, html);
  }
});

test("no link on the new pages is dead", async () => {
  const seen = new Set<string>();
  for (const [from] of pages) {
    const { html } = await get(from);
    for (const [, href = ""] of html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) {
      if (href.startsWith("#"))
        assert.ok(html.includes(`id="${href.slice(1)}"`), `${from} ${href}`);
      else if (href.startsWith("/")) seen.add(href);
      else assert.match(href, /^https:\/\/github\.com\/itsmrad\/thriftto\//);
    }
  }
  assert.deepEqual([...seen].sort(), ["/", "/help", "/privacy"]);
  for (const path of [...seen, `/themes/${defaultTheme}.css`])
    assert.equal((await get(path)).response.status, 200, path);
});

test("today's search and list work at their addresses", async () => {
  for (const [path, title] of [
    ["/search", "Compare grocery prices across seven delivery apps"],
    ["/search?pin=560001&q=milk", "Prices are unavailable right now."],
    ["/list", "Paste a list"],
  ] as const) {
    const { response, html } = await get(path);
    assert.equal(response.status, 200, path);
    assert.ok(heading(html)?.startsWith(title), path);
    assert.match(html, /<form[^>]*action="\/search"|<textarea/, path);
    assert.equal(themes(html), "", path);
    assertScriptsAllowed(response, html);
  }
});

test("a failed price search offers another try; a refused one doesn't", async () => {
  const offers = async (path: string) =>
    /<button[^>]*>Try again<\/button>/.test((await get(path)).html);
  assert.equal(await offers("/search?pin=560001&q=milk"), true);
  assert.equal(await offers("/search?pin=560001&q=milk&sku=a"), true);
  assert.equal(await offers("/search?pin=000000&q=milk"), false);
});

test("the preview remembers a theme; the site ignores it", async () => {
  const picked = await get(`/help?theme=${defaultTheme}`, preview);
  assert.match(
    picked.response.headers.get("set-cookie") ?? "",
    new RegExp(`^theme=${defaultTheme};`),
  );
  const unknown = await get("/help?theme=nope", preview);
  assert.equal(themes(unknown.html), defaultTheme);
  assert.equal(
    themes((await get("/privacy", preview, "theme=nope")).html),
    defaultTheme,
  );
  const ignored = await get(`/help?theme=${defaultTheme}`);
  assert.equal(ignored.response.headers.get("set-cookie"), null);
});
