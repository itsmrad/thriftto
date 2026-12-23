// Test-only entry: the app's own store page at checkout, over a made-up page. Nothing in it is patched.
import { registerRootComponent } from "expo";
import { createElement } from "react";
import { LogBox } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { StorePage } from "./Stores";

LogBox.ignoreAllLogs();
const nothing = () => {};
registerRootComponent(() =>
  createElement(
    SafeAreaProvider,
    null,
    createElement(StorePage, {
      page: {
        provider: "zepto",
        mode: "checkout",
        uri: "http://shop.localhost:9090/shop",
      },
      reconcile: undefined,
      done: nothing,
      unverified: nothing,
      close: nothing,
      reduced: true,
    }),
  ),
);
