import { readMyntraProduct, readMyntraSearch } from "@thriftto/capture";

/** Set by the app just before this script: the one-time code and the kind of page it asked for. */
declare const thriftto: { id: string; page: "search" | "product" };

function answer() {
  try {
    const read = (
      thriftto.page === "search" ? readMyntraSearch : readMyntraProduct
    )(
      document,
      new URL(location.href),
      new Date().toISOString(),
      // The page's own data, taken as a value: a getter is not run.
      Object.getOwnPropertyDescriptor(window, "__myx")?.value,
    );
    // The app adds the time itself.
    return { ...read, at: undefined };
  } catch {
    return { state: "changed", code: "readerFailed" };
  }
}

(
  window as unknown as {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
).ReactNativeWebView.postMessage(
  JSON.stringify({
    type: "thriftto-page",
    id: thriftto.id,
    href: location.href,
    answer: answer(),
  }),
);
