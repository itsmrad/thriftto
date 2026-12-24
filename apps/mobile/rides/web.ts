/** The one way a ride company's page is put on screen. */
import type { ComponentType } from "react";
import { WebView } from "../WebView";

type Loaded = { nativeEvent: { url: string } };

export type WebProps = {
  source: { uri: string };
  style?: object;
  originWhitelist: string[];
  setSupportMultipleWindows: boolean;
  javaScriptCanOpenWindowsAutomatically: boolean;
  geolocationEnabled: boolean;
  allowFileAccess: boolean;
  injectedJavaScript?: string;
  onShouldStartLoadWithRequest: (request: { url: string }) => boolean;
  onNavigationStateChange?: (nav: { url: string }) => void;
  onMessage?: (event: { nativeEvent: { data: string; url: string } }) => void;
  onHttpError?: (event: { nativeEvent: { statusCode: number } }) => void;
  onError?: (event: Loaded) => void;
  /** A page's process stopped: Android says it the first way, an iPhone the second. */
  onRenderProcessGone?: () => void;
  onContentProcessDidTerminate?: () => void;
};

// Platform prop types intersect to never under exactOptionalPropertyTypes.
export const Web = WebView as unknown as ComponentType<WebProps>;

export function sameOrigin(a: string, b: string) {
  const [x, y] = [URL.parse(a)?.origin, URL.parse(b)?.origin];
  return !!x && x !== "null" && x === y;
}

/** An address to compare with another, however it is written. Nothing when it can't be read. */
export function address(url: string) {
  try {
    return decodeURIComponent(new URL(url).href);
  } catch {
    return undefined;
  }
}

/** A page stays on its own origin: never another app, a browser, a call or another site. */
export function webProps(page: string) {
  return {
    source: { uri: page },
    // react-native-webview hands an address outside this list to another app, so list them all.
    originWhitelist: ["*"],
    setSupportMultipleWindows: false,
    javaScriptCanOpenWindowsAutomatically: false,
    geolocationEnabled: false,
    allowFileAccess: false,
    onShouldStartLoadWithRequest: ({ url }: { url: string }) =>
      sameOrigin(url, page),
  };
}
