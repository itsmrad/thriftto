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
    (listing
      ? /new\s+XMLHttpRequest|\.send\s*\(|headers|getResponseHeader|postMessage/i.test(
          code,
        )
      : /XMLHttpRequest/i.test(code))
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

/** Bundles every `<source>-inject.ts` directly inside shop/ and rides/, keyed by source. */
export function pageScripts(app) {
  const scripts = {};
  for (const folder of FOLDERS) {
    const path = join(app, folder);
    if (!existsSync(path)) continue;
    for (const file of readdirSync(path).sort()) {
      const source = file.match(/^([a-z0-9-]+)-inject\.ts$/)?.[1];
      if (!source) continue;
      const entry = `${folder}/${file}`;
      if (source in scripts)
        throw new Error(`${entry}: ${source} already has a page script`);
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
  }
  return scripts;
}
