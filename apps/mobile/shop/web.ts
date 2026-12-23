import type { ComponentType, Ref } from "react";
import { WebView } from "react-native-webview";
import { mock } from "../mock-origin.ts";

type Event<T> = { nativeEvent: T };
// Platform prop types intersect to never under exactOptionalPropertyTypes.
export const Web = WebView as unknown as ComponentType<{
  ref?: Ref<WebView>;
  source: { uri: string };
  style?: object;
  originWhitelist?: string[];
  sharedCookiesEnabled?: boolean;
  setSupportMultipleWindows?: boolean;
  javaScriptCanOpenWindowsAutomatically?: boolean;
  allowsBackForwardNavigationGestures?: boolean;
  onShouldStartLoadWithRequest?: (request: {
    url: string;
    isTopFrame?: boolean;
  }) => boolean;
  onNavigationStateChange?: (page: { canGoBack: boolean }) => void;
  onLoad?: (event: Event<{ url: string }>) => void;
  onMessage?: (event: Event<{ url: string; data: string }>) => void;
  onHttpError?: (event: Event<{ statusCode: number }>) => void;
  onError?: (event: Event<{ code: number; description: string }>) => void;
}>;

// Development only: the saved pages of scripts/mock-stores.mjs stand in for the shop's.
export const toPage = (url: string) =>
  mock ? `${mock}/shop/${encodeURIComponent(url)}` : url;

/** The shop address a mock page stands for. Android's messages name only the origin. */
export function fromPage(href: string, asked: string) {
  if (!mock) return href;
  if (href === toPage(asked)) return asked;
  return href === mock || href === `${mock}/` ? new URL(asked).origin : "";
}

export const inPage = (code: string, asked: string) =>
  mock
    ? `((location)=>{${code}})(new URL(${JSON.stringify(asked)}));true;`
    : code;
