import { createContext, type RefObject } from "react";
import type { Provider } from "./capture";
import type { Area } from "./location";

export type PlaceWatch = {
  area: Pick<Area, "pin" | "locality"> | undefined;
  /** A page whose prices were read, or that was to take an item, surely shows another place. */
  away: (provider: Provider) => void;
  /** The other place in its header that the user has said yes to: there it is no other place. */
  yes?: (provider: Provider) => string | undefined;
};
/** Every hidden price or basket page asks here, whoever opened it. A ref, so that a page that is loading is left alone. */
export const PlaceWatchContext = createContext<
  Pick<RefObject<PlaceWatch | undefined>, "current">
>({ current: undefined });
