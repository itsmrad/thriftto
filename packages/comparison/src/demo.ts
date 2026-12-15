import {
  type SearchResult as CatalogResult,
  createCatalogSearch,
} from "./engine.js";
import { sampleCatalog } from "./samples.js";
import type { DemoProvider } from "./types.js";

export { InvalidSearchError } from "./engine.js";
export { DEMO_AREAS } from "./samples.js";
export { type DemoProvider as Provider, PROVIDERS } from "./types.js";

type Group = CatalogResult["groups"][number];
type Offer = Group["offers"][number] & { provider: DemoProvider };
export type SearchResult = Omit<CatalogResult, "groups"> & {
  groups: (Omit<Group, "offers"> & { offers: Offer[] })[];
};

export function createDemoSearch(
  demoTime = Date.now(),
): (input: unknown) => SearchResult {
  return createCatalogSearch(sampleCatalog(demoTime), () => demoTime) as (
    input: unknown,
  ) => SearchResult;
}
