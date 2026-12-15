import { loadCatalog } from "./catalog.js";
import { createCatalogSearch } from "./engine.js";

export { loadCatalog } from "./catalog.js";
export {
  type CoverageStatus,
  createPriceSearch,
  createSearches,
  DataUnavailableError,
  InvalidSearchError,
  type PriceSearchResult,
  type SearchResult,
} from "./engine.js";

export function createSearch(env: NodeJS.ProcessEnv = process.env) {
  return createCatalogSearch(loadCatalog(env));
}
