import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react";
import type { Tracker } from "../history/tracker.ts";

/** The app hands the tracker in here. Without one, no price history is shown. */
export const PriceTracker = createContext<Tracker | null>(null);

/** What `load` gives, read anew after each change; undefined until it is there. */
export function useTracked<T>(
  id: string,
  load: (tracker: Tracker) => Promise<T>,
): T | undefined {
  const tracker = useContext(PriceTracker);
  const [found, setFound] = useState<{ id: string; value: T }>();
  const read = useEffectEvent(load);
  useEffect(() => {
    if (!tracker) return;
    let live = true;
    const run = () =>
      void read(tracker).then((value) => {
        if (live) setFound({ id, value });
      });
    run();
    const stop = tracker.subscribe(run);
    return () => {
      live = false;
      stop();
    };
  }, [tracker, id]);
  return found?.id === id ? found.value : undefined;
}
