// Test-only entry, copied over apps/mobile/index.ts on the runner: the real app, without
// the development warning toasts over the screen. The warnings still reach the log.
import { registerRootComponent } from "expo";
import { LogBox } from "react-native";

import App from "./App";

LogBox.ignoreAllLogs();
registerRootComponent(App);
