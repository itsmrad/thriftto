import { explanation, type Request, status } from "@thriftto/comparison/assist";
import { useCallback, useEffect, useMemo, useState } from "react";
import { assist, matchProducts } from "./assist";
import type { Provider, ReviewItem } from "./capture";
import { productsByName } from "./shopping";

export type Ask = (input: Request, signal: AbortSignal) => Promise<unknown>;
export function useAssistant() {
  const [enabled, setEnabled] = useState(false);
  const ask = useCallback<Ask>(
    (input, signal) => assist(input, signal, () => setEnabled(false)),
    [],
  );
  useEffect(() => {
    const controller = new AbortController();
    void ask({ task: "status" }, controller.signal).then((answer) => {
      if (!controller.signal.aborted)
        setEnabled(status.safeParse(answer).success);
    });
    return () => controller.abort();
  }, [ask]);
  return enabled ? ask : undefined;
}

export function useProducts(
  items: readonly ReviewItem[],
  connected: readonly Provider[],
  ask: Ask | undefined,
) {
  const groups = useMemo(
    () => productsByName(items, connected),
    [items, connected],
  );
  const [matches, setMatches] = useState<{
    source: typeof groups;
    result: typeof groups;
  }>();
  useEffect(() => {
    if (!ask || groups.length < 2) return;
    const controller = new AbortController();
    void matchProducts(groups, (input) => ask(input, controller.signal)).then(
      (result) => {
        if (!controller.signal.aborted) setMatches({ source: groups, result });
      },
    );
    return () => controller.abort();
  }, [ask, groups]);
  return ask && matches?.source === groups ? matches.result : groups;
}

export function useExplanation(
  ask: Ask | undefined,
  totalPaise: number | null | undefined,
  savingsPaise: number | null | undefined,
  orders: number,
) {
  const [summary, setSummary] = useState("");
  useEffect(() => {
    setSummary("");
    if (!ask || !totalPaise || !savingsPaise || savingsPaise < 0 || !orders)
      return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void ask(
        { task: "savings", totalPaise, savingsPaise, orders },
        controller.signal,
      ).then((answer) => {
        if (!controller.signal.aborted)
          setSummary(explanation.safeParse(answer).data?.sentence ?? "");
      });
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ask, totalPaise, savingsPaise, orders]);
  return summary;
}
