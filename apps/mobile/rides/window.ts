import { useLayoutEffect, useRef, useState } from "react";

/**
 * Whether a window of ours that is asked for is really on the screen. Android gives every key to
 * the window on top, so a company's page may lie in the app's own window only while it is there.
 */
export function useWindow(asked: boolean) {
  const [shown, setShown] = useState(false);
  /** What is asked for now: a window that is gone may still say late that it is there. */
  const now = useRef(asked);
  useLayoutEffect(() => {
    now.current = asked;
    if (!asked) setShown(false);
  }, [asked]);
  return { there: asked && shown, onShow: () => setShown(now.current) };
}
