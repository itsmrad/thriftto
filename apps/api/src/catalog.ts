import { statSync } from "node:fs";
import { createSearches, loadCatalog } from "@thriftto/comparison";
import { createAssistant } from "./assist.js";
import { ingestConfig } from "./ingest.js";
import { createApiServer } from "./server.js";

function version(path: string) {
  const { dev, ino, size, mtimeNs, ctimeNs } = statSync(path, { bigint: true });
  return `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`;
}

export function createConfiguredServer(env: NodeJS.ProcessEnv) {
  const path = env.THRIFTTO_CATALOG_PATH;
  let loaded = path && version(path);
  let current = createSearches(loadCatalog(env));
  const ingest = ingestConfig(env);
  const assistant = createAssistant(env);
  if (!path)
    return createApiServer(current.search, current.prices, ingest, assistant);

  const unavailable = createSearches(undefined);
  function refresh() {
    try {
      const next = version(path as string);
      if (next !== loaded) {
        loaded = next;
        current = unavailable;
        const searches = createSearches(
          loadCatalog({ THRIFTTO_CATALOG_PATH: path }),
        );
        if (version(path as string) === next) current = searches;
      }
      return current;
    } catch {
      return unavailable;
    }
  }
  return createApiServer(
    (input) => refresh().search(input),
    (input) => refresh().prices(input),
    ingest,
    assistant,
  );
}
