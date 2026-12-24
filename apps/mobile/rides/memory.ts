import AsyncStorage from "@react-native-async-storage/async-storage";
import { madeUp } from "./build.ts";
import { createLoads } from "./loads.ts";
import { createRunning } from "./running.ts";
import { RIDES_ON } from "./switch.ts";

const KEY = "thriftto-ride-loads";

/** A build with made-up companies keeps its count only while it runs. */
export const loads = createLoads(
  madeUp
    ? { read: async () => null, write: async () => {} }
    : {
        read: () => AsyncStorage.getItem(KEY),
        write: (value) => AsyncStorage.setItem(KEY, value),
      },
);

/** A build with made-up companies keeps its own, also when the app is closed. */
const RUNNING = `thriftto-rides-running${madeUp ? "-made-up" : ""}`;

export const running = createRunning(
  {
    read: () => AsyncStorage.getItem(RUNNING),
    write: (value) => AsyncStorage.setItem(RUNNING, value),
  },
  RIDES_ON,
);
