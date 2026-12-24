import AsyncStorage from "@react-native-async-storage/async-storage";
import { priceHistory } from "./tracker.ts";

export type { Story } from "./history.ts";
export type { ProductRead, ReadProduct, Tracker, Watched } from "./tracker.ts";

export const tracker = priceHistory(AsyncStorage);
