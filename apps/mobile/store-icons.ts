import AsyncStorage from "@react-native-async-storage/async-storage";
// expo/fetch, not Image: React Native's Image on Android sends the web views' cookies.
import { fetch } from "expo/fetch";
import { useEffect, useSyncExternalStore } from "react";
import type { Provider } from "./products";

/** The only host an icon may come from: Apple's picture server. */
const PICTURES = "https://is1-ssl.mzstatic.com/";

/**
 * One line per store: the icon of its app. A store without a line keeps its letter. Nothing about
 * the person, the place, a search or the app may go into an address. For test versions: the terms
 * for these pictures must be read before publishing in the app shops.
 */
export const storeIcons: Partial<Record<Provider, string>> = {
  blinkit: `${PICTURES}image/thumb/Purple211/v4/d8/35/04/d8350415-8c74-39ca-78d3-8bca4ee8e19c/AppIcon-0-0-1x_U007ephone-0-1-0-sRGB-85-220.png/192x192bb.png`,
  zepto: `${PICTURES}image/thumb/Purple211/v4/5c/e8/43/5ce84341-6c0f-5324-f58f-28d6ee960f08/Default-0-0-1x_U007emarketing-0-7-0-85-220.png/192x192bb.png`,
  instamart: `${PICTURES}image/thumb/Purple211/v4/9c/38/b8/9c38b8e4-e0b3-635d-fc5d-3c8735f0c033/AppIcon_Instamart-0-0-1x_U007ephone-0-1-0-85-220.png/192x192bb.png`,
  bigbasket: `${PICTURES}image/thumb/Purple211/v4/58/b4/7a/58b47abc-4468-e25a-3602-e3cdae0eea4f/AppIcon-0-0-1x_U007emarketing-0-9-0-sRGB-85-220.png/192x192bb.png`,
  "amazon-now": `${PICTURES}image/thumb/Purple211/v4/33/1d/11/331d11fe-c5b5-2508-dd39-5e1dd1254ad0/AppIcon-0-0-1x_U007epad-0-1-0-0-85-220.png/192x192bb.png`,
  "flipkart-minutes": `${PICTURES}image/thumb/Purple221/v4/97/ca/13/97ca131c-a56e-be87-b12d-4151b5807720/AppIcon-0-0-1x_U007ephone-0-1-85-220.png/192x192bb.png`,
  jiomart: `${PICTURES}image/thumb/Purple211/v4/88/ad/2b/88ad2bce-ca10-7ea8-f7b8-613f03f3e549/AppIcon-0-0-1x_U007emarketing-0-7-0-85-220.png/192x192bb.png`,
};

const MAX_BYTES = 200_000;
const TIMEOUT_MS = 8_000;
const DAY_MS = 86_400_000;
const KEEP_MS = 30 * DAY_MS;

type Saved = { url: string; until: number; data?: string };

const ready = new Map<Provider, string>();
const asked = new Set<Provider>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function show(provider: Provider, data: string) {
  ready.set(provider, data);
  for (const listener of listeners) listener();
}

/** A data address, or null if the server answered with anything else. Throws if nothing answered. */
async function download(url: string): Promise<string | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    // No cookies, no headers of ours, and no other address than the one in the list:
    // "manual" hands a redirect back unfollowed, as an answer that is no picture.
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "manual",
      signal: stop.signal,
    });
    let bytes = "";
    const reader = response.status === 200 && response.body?.getReader();
    while (reader && bytes.length <= MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const byte of value) bytes += String.fromCharCode(byte);
    }
    // The first bytes decide, not the type the answer claims.
    const type = bytes.startsWith("\x89PNG\r\n\x1a\n")
      ? "png"
      : bytes.startsWith("\xff\xd8\xff")
        ? "jpeg"
        : bytes.startsWith("RIFF") && bytes.startsWith("WEBP", 8)
          ? "webp"
          : undefined;
    if (type && bytes.length <= MAX_BYTES)
      return `data:image/${type};base64,${btoa(bytes)}`;
    stop.abort();
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function load(provider: Provider) {
  const url = storeIcons[provider];
  if (!url?.startsWith(PICTURES)) return;
  const key = `thriftto.storeIcon.${provider}`;
  let saved: Saved | undefined;
  try {
    const kept: Saved | null = JSON.parse(
      (await AsyncStorage.getItem(key)) ?? "null",
    );
    if (kept?.url === url) saved = kept;
  } catch {}
  if (saved?.data) show(provider, saved.data);
  if (saved && Date.now() < saved.until) return;
  let data: string | null;
  try {
    data = await download(url);
  } catch {
    // Offline or too slow: the next app start may try again.
    return;
  }
  if (data) show(provider, data);
  // A refusal, or an answer that is no picture, rests the address for a day, also after a restart.
  const next: Saved = data
    ? { url, until: Date.now() + KEEP_MS, data }
    : { ...saved, url, until: Date.now() + DAY_MS };
  await AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined);
}

/** The store's icon once the phone has it. Asked for at most once per app start. */
export function useStoreIcon(provider: Provider) {
  useEffect(() => {
    if (asked.has(provider)) return;
    asked.add(provider);
    void load(provider);
  }, [provider]);
  return useSyncExternalStore(subscribe, () => ready.get(provider));
}
