import {
  getCustomTabsSupportingBrowsersAsync,
  openBrowserAsync,
} from "expo-web-browser";
import { Platform } from "react-native";

const DOUBLE_TAP_MS = 1000;
let tapped = 0;
/** The call the phone hasn't answered yet. An iPhone answers once its sheet is closed, Android once it is open. */
let waiting: object | undefined;

/**
 * Opens `url` in the phone's own browser sheet over thriftto, for a user's tap only. thriftto sees
 * nothing of what happens there. `outside` is the way without a sheet.
 */
export async function openSheet(url: string, outside: () => void) {
  const now = Date.now();
  if (Math.abs(now - tapped) < DOUBLE_TAP_MS) return;
  tapped = now;
  if (waiting) {
    // Our button can be tapped, so no sheet lies over it, though the phone never said so.
    waiting = undefined;
    return outside();
  }
  const call = {};
  waiting = call;
  let opened = false;
  try {
    if (Platform.OS === "ios")
      opened = (await openBrowserAsync(url)).type !== "locked";
    else {
      // Without a browser's name Android may give the address to the store's app.
      const { preferredBrowserPackage: browserPackage } =
        await getCustomTabsSupportingBrowsersAsync();
      if (waiting !== call) return;
      if (browserPackage) {
        // In thriftto's own task: closing it leads back here, and there is never a second one.
        await openBrowserAsync(url, { browserPackage, createTask: false });
        opened = true;
      }
    }
  } catch {}
  if (waiting !== call) return;
  waiting = undefined;
  if (!opened) outside();
}
