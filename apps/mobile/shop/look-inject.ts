import { lookAt } from "./look-page";

/** Set by the app just before this script: the one-time code, and when it looks. */
declare const thriftto: { id: string; page: "afterAnswer" | "atDone" };

(
  window as unknown as {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
).ReactNativeWebView.postMessage(
  JSON.stringify({
    type: "thriftto-page",
    id: thriftto.id,
    look: thriftto.page,
    page: lookAt(window, document),
  }),
);
