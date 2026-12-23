import { createContext, type RefObject } from "react";
import type { Provider } from "./capture";
import type { Area } from "./location";

export type PlaceWatch = {
  area: Pick<Area, "pin" | "locality"> | undefined;
  /** Amazon said that its user is signed in. */
  amazonUser: boolean;
  /** Prices for that user came from a page whose header doesn't show our PIN. */
  unproven: (provider: Provider) => void;
  /** A page whose prices were read, or that was to take an item, surely shows another place. */
  away: (provider: Provider) => void;
};
/** Every hidden price or basket page asks here, whoever opened it. A ref, so that a page that is loading is left alone. */
export const PlaceWatchContext = createContext<
  Pick<RefObject<PlaceWatch | undefined>, "current">
>({ current: undefined });
