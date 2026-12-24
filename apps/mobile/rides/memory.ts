import AsyncStorage from "@react-native-async-storage/async-storage";
import { madeUp } from "./build.ts";
import { createLoads } from "./loads.ts";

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
