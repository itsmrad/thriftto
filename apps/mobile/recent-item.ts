import { mediaUrl, PROVIDERS, type Provider } from "./capture.ts";

export type RecentItem = {
  label: string;
  pack: string;
  provider?: Provider;
  imageUrl?: string;
};

export function recentItem(value: unknown): RecentItem | undefined {
  if (!value || typeof value !== "object") return;
  const { label, pack, provider, imageUrl } = value as Record<string, unknown>;
  if (typeof label !== "string" || !label || label.length > 128) return;
  if (typeof pack !== "string" || pack.length > 32) return;
  const store = PROVIDERS.find((entry) => entry === provider);
  const photo = mediaUrl(store, imageUrl);
  return store && photo
    ? { label, pack, provider: store, imageUrl: photo }
    : { label, pack };
}
