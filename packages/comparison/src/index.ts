import { loadCatalog } from "./catalog.js";
import { createCatalogSearch } from "./engine.js";

export {
  DataUnavailableError,
  InvalidSearchError,
  type SearchResult,
} from "./engine.js";

export function createSearch(env: NodeJS.ProcessEnv = process.env) {
  return createCatalogSearch(loadCatalog(env));
}
