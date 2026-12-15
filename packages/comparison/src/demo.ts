import { createCatalogSearch, type SearchResult } from "./engine.js";
import { sampleCatalog } from "./samples.js";

export { InvalidSearchError, type SearchResult } from "./engine.js";
export { DEMO_AREAS } from "./samples.js";
export { PROVIDERS, type Provider } from "./types.js";

export function createDemoSearch(): (input: unknown) => SearchResult {
  const demoTime = Date.now();
  return createCatalogSearch(sampleCatalog(demoTime), () => demoTime);
}
