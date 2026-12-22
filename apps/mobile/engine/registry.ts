import type { Adapter, SourceId } from "../../../packages/core/src/source.ts";
import { pageScripts, sources } from "../capture.bundle.ts";

const adapters: readonly Adapter[] = sources;

export const adapterFor = (id: SourceId) =>
  adapters.find((adapter) => adapter.id === id);
export const scriptFor = (id: SourceId) => pageScripts[id];
