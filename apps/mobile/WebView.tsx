import { type ComponentType, createElement, type Ref } from "react";
import { WebView as NativeWebView } from "react-native-webview";

export type WebView = NativeWebView;
type Source = { uri?: string | null; html?: string; baseUrl?: string };

const EMPTY_PAGE = { html: "" };

/** Whether a web view can load this address: iOS closes the whole app over one that has no host, such as about:blank. */
export const hosted = (uri: string | null | undefined) =>
  /^https?:\/\/[^\s/?#@:\\]+(?::\d+)?(?:[/?#]|$)/i.test(uri ?? "");

/**
 * The app's only way to a web view. Any address without a host becomes an empty page, which ends the page before it.
 * Both platforms then report "about:blank" as the address.
 */
export function WebView({
  source,
  ...props
}: {
  ref?: Ref<WebView>;
  source: Source;
}) {
  return createElement(
    NativeWebView as unknown as ComponentType<{ source: Source }>,
    {
      ...props,
      source:
        source.html !== undefined || hosted(source.uri) ? source : EMPTY_PAGE,
    },
  );
}
