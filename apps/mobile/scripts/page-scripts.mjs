import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as esbuild from "esbuild";

const FOLDERS = ["shop", "rides"];

/** Page scripts read the page. They never call a store or touch cookies and storage. */
export function checkScript(entry, code, marker, listing = false) {
  if (
    /(?:\.\s*|\[\s*["'`])cookie\b|localStorage|sessionStorage|indexedDB|\bfetch\s*\(|\beval\s*\(/i.test(
      code,
    ) ||
    /\{[^{}]*\bcookie\b[^{}]*\}\s*=[^=>]/.test(code) ||
    /\b(?:sendBeacon|WebSocket|EventSource|cookieStore|Function)\b|\bimport\s*\(/.test(
      code,
    ) ||
    (listing
      ? /new\s+XMLHttpRequest|\.send\s*\(|headers|getResponseHeader|postMessage/i.test(
          code,
        )
      : // The listing script watches the page's own calls. The others have no use for the name.
        /XMLHttpRequest/i.test(code) || /\bfetch\b/.test(code))
  ) {
    throw new Error(`${entry} bundle uses a forbidden API`);
  }
  if (
    !code.includes(marker) ||
    (!listing && !code.includes("ReactNativeWebView"))
  ) {
    throw new Error(`${entry} bundle is missing the postMessage contract`);
  }
}

/** Finds every `<name>-<kind>.ts` directly inside shop/ and rides/, by name. */
function find(app, kind) {
  const found = {};
  for (const folder of FOLDERS) {
    const path = join(app, folder);
    if (!existsSync(path)) continue;
    for (const file of readdirSync(path).sort()) {
      const entry = `${folder}/${file}`;
      if (!file.endsWith(`-${kind}.ts`)) {
        const Kind = kind[0].toUpperCase() + kind.slice(1);
        if (
          new RegExp(`[-_.]${kind}\\.\\w+$`, "i").test(file) ||
          new RegExp(`${Kind}\\.\\w+$`).test(file)
        )
          throw new Error(`${entry}: the name must end in -${kind}.ts`);
        continue;
      }
      const name = file.slice(0, -`-${kind}.ts`.length);
      if (!/^[a-z0-9-]+$/.test(name))
        throw new Error(`${entry}: use lower-case letters, digits and dashes`);
      if (name in found)
        throw new Error(`${entry}: ${name} already has one in ${found[name]}`);
      found[name] = entry;
    }
  }
  return found;
}

/** Lists every adapter, the default export of `<name>-source.ts`. */
export function sourceList(app) {
  const entries = Object.values(find(app, "source"));
  return `${entries.map((entry, index) => `import source${index} from "./${entry}";\n`).join("")}export const sources = [${entries.map((_, index) => `source${index}`).join(", ")}] as const;\n`;
}

/** Bundles every `<name>-inject.ts`, keyed by name. */
export function pageScripts(app) {
  const scripts = {};
  for (const [source, entry] of Object.entries(find(app, "inject"))) {
    const result = esbuild.buildSync({
      absWorkingDir: app,
      entryPoints: [entry],
      bundle: true,
      define: { __DEV__: "false" },
      minifySyntax: true,
      format: "iife",
      platform: "browser",
      target: "es2020",
      write: false,
      legalComments: "none",
      metafile: true,
    });
    const output = Object.values(result.metafile.outputs)[0];
    if (
      Object.keys(output.inputs).some((input) =>
        input.includes("node_modules/zod/"),
      )
    )
      throw new Error(`${entry} bundle contains zod; import only its types`);
    const code = result.outputFiles[0].text.trim();
    checkScript(entry, code, "thriftto-page");
    scripts[source] = `${code}\ntrue;`;
  }
  return scripts;
}
